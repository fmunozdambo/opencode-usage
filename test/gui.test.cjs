const assert = require("node:assert/strict")
const fs = require("node:fs")
const path = require("node:path")

const ROOT = path.join(__dirname, "..")
const INIT_PATH = path.join(ROOT, "gui/init.js")
const USAGE_PATH = path.join(ROOT, "gui/usage.js")
const TOML_PATH = path.join(ROOT, "gui/plugin.toml")
const PACKAGE_PATH = path.join(ROOT, "package.json")
const snapshot = JSON.parse(fs.readFileSync(path.join(__dirname, "fixtures/usage-snapshot.json"), "utf8"))

function clone(value) {
  return JSON.parse(JSON.stringify(value))
}

function usd(value) {
  const negative = value < 0
  return `${negative ? "-" : ""}$${Math.abs(value).toFixed(2)}`
}

function rawResponses(snap) {
  const usage = { usage: {} }
  const meters = {}
  const meterNames = { rolling: "fiveHour", weekly: "week", monthly: "month" }
  for (const w of snap.usage.windows) {
    usage.usage[w.id] = { status: w.status, percent: w.percent, resetsAt: w.resetsAt }
    meters[meterNames[w.id]] = {
      limitMicroCents: Math.round(w.limitUsd * 100000000),
      usedMicroCents: Math.round(w.usedUsd * 100000000),
      resetsAt: w.resetsAt,
    }
  }
  const go = {
    termEndsAt: snap.plan.termEndsAt,
    useBalance: snap.plan.useBalance,
    cancelAtPeriodEnd: snap.plan.cancelAtPeriodEnd,
    resumability: snap.plan.resumability,
    product: snap.plan.product,
    renewalProduct: snap.plan.renewalProduct,
    renewalCurrency: snap.plan.currency,
    access: { meters },
  }
  const billing = {
    availableMicroCents: Math.round(snap.balance.availableUsd * 100000000),
    balanceMicroCents: Math.round(snap.balance.balanceUsd * 100000000),
    billingMode: snap.balance.billingMode,
    mode: snap.balance.mode,
  }
  return { usage, go, billing }
}

const monthly = snapshot.usage.windows.find((w) => w.id === "monthly")
const rolling = snapshot.usage.windows.find((w) => w.id === "rolling")
const weekly = snapshot.usage.windows.find((w) => w.id === "weekly")
const balanceText = usd(snapshot.balance.availableUsd)
const titleText = `${balanceText} · 5h ${Math.round(rolling.percent)}% · wk ${Math.round(weekly.percent)}% · mo ${Math.round(monthly.percent)}%`

function credentialResponse(entries) {
  return {
    ok: true,
    status: 200,
    json: {
      data: entries || [
        { id: "cred_old", integrationID: "opencode", active: false, value: { type: "oauth", access: "old-token" } },
        { id: "cred_mcp", integrationID: "mcp_x", active: true, value: { type: "key", key: "mcp-token" } },
        {
          id: "cred_active",
          integrationID: "opencode",
          active: true,
          value: { type: "oauth", access: "active-token", metadata: { orgID: "org_test" } },
        },
      ],
    },
    text: "",
  }
}

function makeUi() {
  function node(type, props, children) {
    return { type, props: props || {}, children: children || [] }
  }
  function layout(type) {
    return (...args) => {
      let style = {}
      let props = {}
      let children = []
      if (args.length >= 3 && typeof args[0] === "object" && typeof args[1] === "object" && !Array.isArray(args[1])) {
        style = args[0] || {}
        props = args[1] || {}
        children = args[2] || []
      } else if (args.length >= 2) {
        props = args[0] || {}
        children = typeof args[1] === "object" && !Array.isArray(args[1]) ? args[1] : args[1] || []
      } else {
        props = args[0] || {}
      }
      return node(type, Object.assign({}, style, props), Array.isArray(children) ? children : [children])
    }
  }
  return {
    row: layout("row"),
    col: layout("col"),
    box: layout("box"),
    frame: layout("frame"),
    text: (content, props) => node("text", Object.assign({ content }, props || {})),
    icon: (name, props) => node("icon", Object.assign({ name }, props || {})),
    button: (props) => node("button", props),
    iconButton: (props) => node("iconButton", props),
    progressBar: (props) => node("progressBar", props),
    metric: (props) => node("metric", props),
    badge: (props) => node("badge", props),
    spacer: (props) => node("spacer", props),
    divider: (props) => node("divider", props),
    tooltip: (props, children) => node("tooltip", props, children),
    each: (items, key, version, build) => items.map((item, i) => build(item, i)),
  }
}

function makePlugin(ui) {
  return {
    contract: "1.22",
    defineWindow(setup) {
      return { setup }
    },
    defineApp(setup) {
      return { setup }
    },
  }
}

function collect(node, type, out = []) {
  if (!node) return out
  if (Array.isArray(node)) {
    for (const item of node) collect(item, type, out)
    return out
  }
  if (typeof node !== "object") return out
  if (!type || node.type === type) out.push(node)
  for (const child of node.children || []) collect(child, type, out)
  return out
}

function nodeText(item) {
  if (!item || typeof item !== "object") return ""
  if (item.type === "text") return String(item.props.content)
  if (item.type === "metric") return String(item.props.text)
  return ""
}

function contentNodes(node) {
  return collect(node).filter((item) => item.type === "text" || item.type === "metric")
}

function texts(node) {
  return contentNodes(node).map(nodeText)
}

function makeView() {
  const cache = new Map()
  return {
    dark: true,
    reducedMotion: false,
    Memo(key, version, build) {
      const hit = cache.get(key)
      if (hit && hit.version === version) return hit.node
      const node = build()
      cache.set(key, { version, node })
      return node
    },
    Handler(callback) {
      return callback
    },
  }
}

function makeTask() {
  const state = { waits: [], delays: [], spawned: [], cancelled: 0 }
  const task = {
    spawn(callback, ...args) {
      let cancelled = false
      state.spawned.push(true)
      const promise = Promise.resolve().then(() => callback(...args))
      task._track(promise)
      return {
        cancel() {
          cancelled = true
          state.cancelled += 1
        },
        get cancelled() {
          return cancelled
        },
      }
    },
    defer(callback, ...args) {
      const timer = setTimeout(callback, 0, ...args)
      if (timer.unref) timer.unref()
      return { cancel: () => clearTimeout(timer) }
    },
    delay(seconds, callback, ...args) {
      const entry = { seconds, callback, args, cancelled: false }
      state.delays.push(entry)
      const timer = setTimeout(() => {
        if (!entry.cancelled) callback(...args)
      }, 0)
      if (timer.unref) timer.unref()
      return {
        cancel() {
          entry.cancelled = true
          clearTimeout(timer)
          state.cancelled += 1
        },
      }
    },
    wait(seconds) {
      return new Promise((resolve) => {
        const entry = { seconds, resolve }
        state.waits.push(entry)
        const timer = setTimeout(() => resolve(seconds), 60_000)
        if (timer.unref) timer.unref()
        entry.timer = timer
      })
    },
    cancel(handle) {
      if (handle && typeof handle.cancel === "function") handle.cancel()
    },
    _track(promise) {
      promise.catch(() => {})
    },
    _state: state,
    _flushWaits() {
      for (const entry of state.waits.splice(0)) {
        clearTimeout(entry.timer)
        entry.resolve(entry.seconds)
      }
    },
  }
  return task
}

function loadModule(path, requireFn) {
  const source = fs.readFileSync(path, "utf8")
  const moduleObject = { exports: {} }
  const factory = new Function("require", "module", "exports", source)
  factory(requireFn, moduleObject, moduleObject.exports)
  return moduleObject.exports
}

function createHarness(options = {}) {
  const ui = makeUi()
  const plugin = makePlugin(ui)
  const task = options.task || makeTask()
  global.task = task

  const usageModule = loadModule(USAGE_PATH, (specifier) => {
    throw new Error(`unexpected require(${specifier}) in usage module`)
  })
  const moduleObject = { exports: {} }
  const localRequire = (specifier) => {
    if (specifier === "@opencode/plugin") return plugin
    if (specifier === "@opencode/ui") return ui
    if (specifier === "./usage") return usageModule
    throw new Error(`unexpected require(${specifier}) in GUI plugin`)
  }
  const factory = new Function("require", "module", "exports", fs.readFileSync(INIT_PATH, "utf8"))
  factory(localRequire, moduleObject, moduleObject.exports)
  const exported = moduleObject.exports

  const raw = options.raw || rawResponses(snapshot)
  const state = {
    credentialCalls: [],
    httpCalls: [],
    slots: [],
    titlebar: [],
    panels: [],
    settingsPages: [],
    commands: [],
    toasts: [],
    openedPanels: [],
    openedSettings: [],
    refreshedContributions: 0,
    eventHandlers: [],
    disposeCallbacks: [],
    i18nNumberCalls: [],
    i18nDateCalls: [],
    disconnected: 0,
    routed: options.routed || null,
  }

  const signal = {
    version: 0,
    Fire() {
      this.version += 1
      state.fired = (state.fired || 0) + 1
    },
    Version() {
      return this.version
    },
    Connect() {
      return { Disconnect() {} }
    },
  }

  const localeId = options.locale || "en"
  function localeInfo() {
    if (localeId === "de") return { id: "de", tag: "de-DE", name: "Deutsch", direction: "ltr" }
    return { id: "en", tag: "en-US", name: "English", direction: "ltr" }
  }

  const services = {
    Server: {
      RequestAsync(method, path, body, requestOptions) {
        const call = { method, path, body, options: requestOptions, call: state.credentialCalls.length + 1 }
        state.credentialCalls.push(call)
        if (path === "/api/credential") {
          if (options.credentialHandler) return Promise.resolve(options.credentialHandler(call))
          return Promise.resolve(credentialResponse())
        }
        if (path === "/api/experimental/usage/limits") {
          if (options.refreshHandler) return Promise.resolve(options.refreshHandler(call))
          return Promise.resolve({ ok: true, status: 200, json: null, text: "" })
        }
        return Promise.resolve({ ok: false, status: 404, json: { message: `unexpected path ${path}` }, text: "" })
      },
      OnEvent(prefix) {
        return {
          Connect(callback) {
            state.eventHandlers.push({ prefix, callback })
            return { Disconnect() { state.disconnected += 1 } }
          },
        }
      },
    },
    Http: {
      FetchAsync(request) {
        const call = { request, call: state.httpCalls.length + 1 }
        state.httpCalls.push(call)
        if (options.httpHandler) return Promise.resolve(options.httpHandler(call))
        if (request.url === "https://opencode.ai/zen/go/v1/usage") {
          return Promise.resolve({ ok: true, status: 200, headers: {}, json: raw.usage, text: "" })
        }
        if (request.url === "https://opencode.ai/console/api/go/status") {
          return Promise.resolve({ ok: true, status: 200, headers: {}, json: raw.go, text: "" })
        }
        if (request.url === "https://opencode.ai/console/api/billing/status") {
          return Promise.resolve({ ok: true, status: 200, headers: {}, json: raw.billing, text: "" })
        }
        throw new Error(`unexpected URL ${request.url}`)
      },
    },
    Layout: {
      OpenPanel(...args) {
        state.openedPanels.push(args)
      },
      OpenSettings(...args) {
        state.openedSettings.push(args)
      },
    },
    Toast: {
      Show(spec) {
        state.toasts.push(spec)
        return { Dismiss() {}, Update() {} }
      },
    },
    Theme: {
      Current() {
        return { id: "opencode", name: "OpenCode", scheme: "dark" }
      },
      IsDark() {
        return true
      },
      Changed: {
        Connect() {
          return { Disconnect() { state.disconnected += 1 } }
        },
      },
    },
    App: {
      Locale() {
        return localeId
      },
      LocaleChanged: {
        Connect() {
          return { Disconnect() { state.disconnected += 1 } }
        },
      },
    },
    Sessions: {
      Routed() {
        return state.routed
      },
    },
    I18n: {
      Locale() {
        return localeInfo()
      },
      Number(value, format) {
        state.i18nNumberCalls.push({ value, format })
        const opts = {}
        if (format && format.style === "currency") {
          opts.style = "currency"
          opts.currency = format.currency || "USD"
          opts.maximumFractionDigits = format.maxFraction ?? 2
        } else if (format && format.style === "percent") {
          opts.style = "percent"
          opts.maximumFractionDigits = format.maxFraction ?? 0
        } else if (format && format.maxFraction !== undefined) {
          opts.maximumFractionDigits = format.maxFraction
        }
        return new Intl.NumberFormat(localeInfo().tag, opts).format(value)
      },
      Date(ms, style) {
        state.i18nDateCalls.push({ ms, style })
        const tag = localeInfo().tag
        if (style === "time") {
          return new Intl.DateTimeFormat(tag, { hour: "2-digit", minute: "2-digit" }).format(ms)
        }
        if (style === "monthDayTime") {
          return new Intl.DateTimeFormat(tag, {
            month: "short",
            day: "numeric",
            hour: "2-digit",
            minute: "2-digit",
          }).format(ms)
        }
        throw new Error(`unexpected date style ${style}`)
      },
      Changed: {
        Connect() {
          return { Disconnect() { state.disconnected += 1 } }
        },
      },
    },
  }

  const ctx = {
    id: "opencode-usage",
    half: "window",
    contract: "1.22",
    options: options.pluginOptions || {},
    CreateSignal() {
      return signal
    },
    GetService(name) {
      if (!(name in services)) throw new Error(`unknown service ${name}`)
      return services[name]
    },
    AddSlot(spec) {
      state.slots.push(spec)
      return { Withdraw() {} }
    },
    AddTitlebarItem(spec) {
      state.titlebar.push(spec)
      return {
        Refresh() {
          state.refreshedContributions += 1
        },
        Withdraw() {},
      }
    },
    AddPanel(spec) {
      state.panels.push(spec)
      return { Refresh() {}, Withdraw() {} }
    },
    AddSettingsPage(spec) {
      state.settingsPages.push(spec)
      return { Refresh() {}, Withdraw() {} }
    },
    AddCommand(spec) {
      state.commands.push(spec)
      return { Withdraw() {} }
    },
    Disposing: {
      Connect(callback) {
        state.disposeCallbacks.push(callback)
        return { Disconnect() {} }
      },
    },
  }

  exported.setup(ctx)

  const view = makeView()
  return {
    ui,
    task,
    state,
    signal,
    view,
    sidebar() {
      return state.slots.find((slot) => slot.at === "sidebar.footer").render(view, {})
    },
    titlebar() {
      return state.titlebar[0].show()
    },
    panel() {
      return state.panels[0].render(view, {})
    },
    settings() {
      return state.settingsPages[0].render(view, {})
    },
    settingsActions() {
      return state.settingsPages[0].renderActions(view)
    },
    command(id) {
      return state.commands.find((command) => command.id === id)
    },
    dispose() {
      for (const callback of state.disposeCallbacks) callback("reload")
    },
  }
}

function flush() {
  return new Promise((resolve) => setImmediate(resolve)).then(
    () => new Promise((resolve) => setImmediate(resolve)),
  )
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

async function main() {
  // Plugin manifest is GUI-only and requests only network access.
  const toml = fs.readFileSync(TOML_PATH, "utf8")
  const pkg = JSON.parse(fs.readFileSync(PACKAGE_PATH, "utf8"))
  const usageSource = fs.readFileSync(USAGE_PATH, "utf8")
  assert.equal(pkg.version, "1.0.0")
  assert.equal(pkg.license, "MIT")
  assert.match(toml, /^version = "1\.0\.0"$/m)
  assert.match(usageSource, /opencode-usage-desktop\/1\.0\.0/)
  assert.match(toml, /^capabilities = \["network"\]$/m)
  assert.ok(!toml.includes("server-rpc"))

  // 1. Happy path: GUI reads /api/credential and calls the three read-only endpoints directly.
  const harness = createHarness({ routed: null })
  assert.ok(texts(harness.sidebar()).includes("Loading usage…"))
  assert.equal(harness.titlebar(), null)

  await flush()

  assert.equal(harness.state.credentialCalls.length, 1)
  assert.deepEqual(harness.state.credentialCalls[0].method, "GET")
  assert.deepEqual(harness.state.credentialCalls[0].path, "/api/credential")
  assert.deepEqual(harness.state.credentialCalls[0].options, { timeout: 15 })
  assert.equal(harness.state.httpCalls.length, 3)
  for (const call of harness.state.httpCalls) {
    assert.equal(call.request.method, "GET")
    assert.equal(call.request.headers.authorization, "Bearer active-token")
    assert.match(call.request.headers["user-agent"], /^opencode-usage-desktop\/1\.0\.0$/)
    assert.equal(call.request.timeout, 15)
    if (call.request.url.endsWith("/zen/go/v1/usage")) {
      assert.equal(call.request.headers["x-opencode-org-id"], "org_test")
      assert.equal(call.request.headers["x-org-id"], undefined)
    } else {
      assert.equal(call.request.headers["x-org-id"], "org_test")
      assert.equal(call.request.headers["x-opencode-org-id"], undefined)
    }
  }

  const sidebarNode = harness.sidebar()
  const sidebarText = texts(sidebarNode)
  assert.ok(sidebarText.includes("OpenCode Usage"), sidebarText.join(" | "))
  assert.ok(sidebarText.includes("Console balance"))
  assert.ok(sidebarText.includes(balanceText))
  assert.ok(sidebarText.includes("5-hour"))
  assert.ok(sidebarText.includes("Weekly"))
  assert.ok(sidebarText.includes("Monthly"))
  assert.ok(sidebarText.includes(`${Math.round(rolling.percent)}% used`))
  assert.ok(sidebarText.includes(`${Math.round(weekly.percent)}% used`))
  assert.ok(sidebarText.includes(`${Math.round(monthly.percent)}% used`))
  assert.ok(sidebarText.some((line) => line.startsWith("resets ")), sidebarText.join(" | "))
  assert.ok(harness.state.i18nNumberCalls.some((call) => call.format?.style === "currency" && call.format?.currency === "USD" && call.format?.localePattern === true))
  assert.ok(harness.state.i18nNumberCalls.some((call) => call.format?.style === "percent"))
  const sidebarMetrics = collect(sidebarNode, "metric")
  const balanceMetric = sidebarMetrics.find((item) => item.props.key === "balance-amount")
  assert.ok(balanceMetric)
  assert.equal(balanceMetric.props.value, snapshot.balance.availableUsd)
  assert.equal(balanceMetric.props.text, balanceText)
  assert.equal(balanceMetric.props.animate, true)
  assert.deepEqual(
    sidebarMetrics.filter((item) => item.props.key.startsWith("usage-percent-")).map((item) => item.props.value),
    [7, 4, 23],
  )
  // Native sidebar styling: no raised card background, border, or outer padding.
  assert.equal(sidebarNode.props.fill, undefined)
  assert.equal(sidebarNode.props.border, undefined)
  assert.equal(sidebarNode.props.pad, undefined)
  const toggles = collect(sidebarNode, "row").filter((row) => row.props.role === "button")
  assert.ok(toggles.some((row) => row.props.label === "Collapse OpenCode Usage"))
  const sidebarBars = collect(sidebarNode, "progressBar")
  assert.equal(sidebarBars.length, 3)
  assert.deepEqual(sidebarBars.map((bar) => bar.props.max), [100, 100, 100])
  assert.deepEqual(sidebarBars.map((bar) => bar.props.value), [7, 4, 23])
  assert.deepEqual(sidebarBars.map((bar) => bar.props.tone), ["neutral", "neutral", "neutral"])
  assert.deepEqual(sidebarBars.map((bar) => bar.props.height), [3, 3, 3])
  assert.deepEqual(
    sidebarBars.map((bar) => bar.props.label),
    ["Go 5-hour usage", "Go Weekly usage", "Go Monthly usage"],
  )
  // Header toggle collapses the sidebar section.
  const toggleRow = collect(sidebarNode, "row").find((row) => row.props.label === "Collapse OpenCode Usage")
  toggleRow.props.onPress()
  const collapsedText = texts(harness.sidebar())
  assert.ok(collapsedText.includes("OpenCode Usage"), collapsedText.join(" | "))
  assert.ok(collapsedText.includes("mo 23%"), collapsedText.join(" | "))
  assert.ok(!collapsedText.includes("Console balance"), collapsedText.join(" | "))
  assert.ok(!collapsedText.includes("Weekly"), collapsedText.join(" | "))
  collect(harness.sidebar(), "row").find((row) => row.props.label === "Expand OpenCode Usage").props.onPress()
  assert.ok(texts(harness.sidebar()).includes("Console balance"))
  assert.ok(!texts(harness.sidebar()).includes("mo 23%"))

  const panelText = texts(harness.panel())
  assert.ok(harness.state.i18nDateCalls.some((call) => call.style === "monthDayTime"))
  assert.ok(harness.state.i18nDateCalls.some((call) => call.style === "time"))
  for (const expected of [
    "OpenCode Usage",
    "Console balance",
    balanceText,
    "prepaid · pay-as-you-go",
    "OpenCode Go",
    "5-hour",
    "Weekly",
    "Monthly",
    `${Math.round(rolling.percent)}% used`,
    `${Math.round(weekly.percent)}% used`,
    `${Math.round(monthly.percent)}% used`,
  ]) {
    assert.ok(panelText.includes(expected), `panel missing ${expected}: ${panelText.join(" | ")}`)
  }
  assert.ok(panelText.some((line) => line.includes("resets ")), panelText.join(" | "))
  assert.ok(
    !panelText.some((line) => /\$\s*[\d.,]+\s+of\s+\$/.test(line)),
    `Go detail should not show used/limit dollars: ${panelText.join(" | ")}`,
  )
  assert.ok(
    panelText.some((line) => line.includes("OpenCode Console sign-in") && line.includes("directly from Desktop")),
    panelText.join(" | "),
  )
  const panelMetrics = collect(harness.panel(), "metric")
  const panelBalanceMetric = panelMetrics.find((item) => item.props.key === "balance-card-amount")
  assert.ok(panelBalanceMetric)
  assert.equal(panelBalanceMetric.props.value, snapshot.balance.availableUsd)
  assert.equal(panelBalanceMetric.props.text, balanceText)
  assert.equal(panelBalanceMetric.props.animate, true)
  assert.deepEqual(
    panelMetrics.filter((item) => item.props.key.startsWith("usage-card-percent-")).map((item) => item.props.value),
    [7, 4, 23],
  )
  const panelBars = collect(harness.panel(), "progressBar")
  assert.equal(panelBars.length, 3)
  assert.deepEqual(panelBars.map((bar) => bar.props.value), [7, 4, 23])
  assert.deepEqual(panelBars.map((bar) => bar.props.label), ["Go 5-hour usage", "Go Weekly usage", "Go Monthly usage"])
  assert.ok(panelText.some((line) => line.startsWith("Updated ")), panelText.join(" | "))
  assert.ok(panelText.some((line) => line.startsWith("renews ") && line.includes("extra usage off")), panelText.join(" | "))
  assert.equal(collect(harness.panel(), "button").filter((b) => b.props.text === "Refresh").length, 1)

  const settingsText = texts(harness.settings())
  assert.ok(settingsText.includes(balanceText))
  assert.ok(settingsText.includes("OpenCode Go"))
  assert.equal(collect(harness.settings(), "button").filter((b) => b.props.text === "Refresh").length, 0)
  const settingsActions = harness.settingsActions()
  assert.equal(settingsActions.type, "button")
  assert.equal(settingsActions.props.text, "Refresh")

  const titlebar = harness.titlebar()
  assert.ok(titlebar)
  assert.equal(titlebar.label, titleText)
  assert.equal(titlebar.icon, "dollar")
  assert.equal(titlebar.busy, false)

  assert.deepEqual(harness.state.slots.map((slot) => slot.at), ["sidebar.footer"])
  assert.equal(harness.state.panels[0].id, "usage")
  assert.equal(harness.state.panels[0].icon, "dollar")
  assert.equal(harness.state.panels[0].mobile.kind, "tab")
  assert.equal(harness.state.panels[0].mobile.icon, "dollar")
  assert.equal(harness.state.settingsPages[0].icon, "dollar")
  assert.equal(harness.state.settingsPages[0].id, "opencode-usage")
  assert.equal(harness.state.titlebar[0].alwaysInTitlebar, true)
  assert.deepEqual(harness.state.commands.map((command) => command.id), ["open", "refresh"])

  // Usage thresholds: orange high at 80+, red critical at 95+, and collapsed
  // summary picks the window closest to 100%.
  const levelRaw = rawResponses(snapshot)
  levelRaw.usage.usage.rolling.percent = 82
  levelRaw.usage.usage.weekly.percent = 96
  levelRaw.usage.usage.monthly.percent = 50
  const levels = createHarness({ raw: levelRaw })
  await flush()
  const levelBars = collect(levels.sidebar(), "progressBar")
  assert.deepEqual(levelBars.map((bar) => bar.props.tone), ["warning", "danger", "neutral"])
  const levelTexts = contentNodes(levels.sidebar())
  const highText = levelTexts.find((node) => nodeText(node) === "82% used")
  const criticalText = levelTexts.find((node) => nodeText(node) === "96% used")
  const normalText = levelTexts.find((node) => nodeText(node) === "50% used")
  assert.equal(highText.props.color, "status-warning")
  assert.equal(criticalText.props.color, "status-danger")
  assert.equal(normalText.props.color, "text-chrome")
  collect(levels.sidebar(), "row").find((row) => row.props.label === "Collapse OpenCode Usage").props.onPress()
  const levelCollapsedTexts = contentNodes(levels.sidebar())
  assert.ok(levelCollapsedTexts.some((node) => nodeText(node) === "wk 96%"), texts(levels.sidebar()).join(" | "))
  assert.equal(levelCollapsedTexts.find((node) => nodeText(node) === "wk 96%").props.color, "status-danger")
  const levelCollapsedMetric = collect(levels.sidebar(), "metric")[0]
  assert.equal(levelCollapsedMetric.props.value, 96)
  assert.equal(levelCollapsedMetric.props.text, "wk 96%")

  // Locale-aware number, percent, and month/date formatting via the I18n service.
  const localized = createHarness({ locale: "de" })
  await flush()
  const localizedSidebar = texts(localized.sidebar())
  assert.ok(localizedSidebar.some((line) => line.includes("19,61") && line.includes("$")), localizedSidebar.join(" | "))
  assert.ok(localizedSidebar.some((line) => /7\s*%/.test(line)), localizedSidebar.join(" | "))
  const localizedPanel = texts(localized.panel())
  assert.ok(localizedPanel.some((line) => line.startsWith("resets ") && line.includes("Dez")), localizedPanel.join(" | "))
  assert.ok(localizedPanel.some((line) => line.startsWith("renews ") && line.includes("Dez")), localizedPanel.join(" | "))
  assert.ok(!localizedPanel.some((line) => /\$\s*[\d.,]+\s+of\s+\$/.test(line)), localizedPanel.join(" | "))

  // Open command: no routed session opens settings; routed session opens panel.
  harness.command("open").run()
  assert.deepEqual(harness.state.openedSettings.at(-1), ["opencode-usage"])
  harness.state.routed = { id: "ses_test" }
  harness.command("open").run()
  assert.deepEqual(harness.state.openedPanels.at(-1), ["usage", { sessionId: "ses_test", mode: "select" }])

  // Refresh bypasses cache, re-reads credential, refetches all endpoints, and shows a toast.
  const updated = clone(snapshot)
  updated.fetchedAt = snapshot.fetchedAt + 1000
  updated.balance.availableUsd = 20
  updated.balance.balanceUsd = 20
  updated.usage.windows.find((w) => w.id === "rolling").percent = 42
  updated.usage.windows.find((w) => w.id === "weekly").percent = 14
  updated.usage.windows.find((w) => w.id === "monthly").percent = 55
  const updatedRaw = rawResponses(updated)
  let useUpdated = false
  harness.state.httpCalls.length = 0
  const previousHttp = harness.ui
  assert.ok(previousHttp)
  // Swap in a handler by mutating the mock response source through a fresh harness below.
  const refreshHarness = createHarness({
    httpHandler: (call) => {
      const source = useUpdated ? updatedRaw : rawResponses(snapshot)
      if (call.request.url.endsWith("/zen/go/v1/usage")) return { ok: true, status: 200, headers: {}, json: source.usage, text: "" }
      if (call.request.url.endsWith("/console/api/go/status")) return { ok: true, status: 200, headers: {}, json: source.go, text: "" }
      return { ok: true, status: 200, headers: {}, json: source.billing, text: "" }
    },
  })
  await flush()
  useUpdated = true
  const beforeRefreshVersion = refreshHarness.signal.Version()
  await refreshHarness.command("refresh").run()
  assert.equal(refreshHarness.state.credentialCalls.length, 2)
  assert.equal(refreshHarness.state.httpCalls.length, 6)
  assert.equal(refreshHarness.state.toasts.length, 1)
  assert.equal(refreshHarness.state.toasts[0].variant, "success")
  assert.equal(refreshHarness.state.toasts[0].description, "$20.00 · 5h 42% · wk 14% · mo 55%")
  assert.ok(refreshHarness.signal.Version() > beforeRefreshVersion)
  assert.ok(refreshHarness.state.refreshedContributions > 0)
  assert.ok(texts(refreshHarness.sidebar()).includes("$20.00"))
  assert.ok(texts(refreshHarness.sidebar()).includes("42% used"))
  assert.equal(refreshHarness.titlebar().label, "$20.00 · 5h 42% · wk 14% · mo 55%")

  // Session event triggers a background load after its delay; cache serves HTTP calls but credential is re-read.
  const beforeEventCred = harness.state.credentialCalls.length
  const beforeEventHttp = harness.state.httpCalls.length
  harness.state.eventHandlers[0].callback({ type: "session.execution.succeeded", data: {} })
  await sleep(25)
  await flush()
  assert.equal(harness.state.credentialCalls.length, beforeEventCred + 1)
  assert.equal(harness.state.httpCalls.length, beforeEventHttp)

  // Dispose cancels timers and prevents event-driven loads.
  const beforeDispose = harness.state.credentialCalls.length
  harness.dispose()
  harness.state.eventHandlers[0].callback({ type: "session.execution.succeeded", data: {} })
  await sleep(20)
  assert.equal(harness.state.credentialCalls.length, beforeDispose)
  assert.ok(harness.task._state.cancelled > 0)
  assert.equal(harness.state.disconnected, 4)

  // 2. Credential request failure.
  const failing = createHarness({
    credentialHandler: () => ({ ok: false, status: 500, json: { message: "server boom" }, text: "" }),
  })
  await flush()
  assert.ok(
    texts(failing.sidebar()).some((line) => line.includes("Cannot read the OpenCode credential: server boom")),
    texts(failing.sidebar()).join(" | "),
  )
  assert.ok(texts(failing.panel()).includes("Usage unavailable"))
  assert.ok(texts(failing.panel()).some((line) => line.includes("server boom")))
  assert.equal(failing.titlebar(), null)
  await failing.command("refresh").run()
  assert.equal(failing.state.toasts.at(-1).variant, "error")
  assert.ok(failing.state.toasts.at(-1).description.includes("server boom"))

  // 3. Partial failure: billing HTTP call fails while Go usage works.
  const partialRaw = rawResponses(snapshot)
  const partial = createHarness({
    credentialHandler: () => credentialResponse(),
    httpHandler: (call) => {
      if (call.request.url.endsWith("/billing/status")) {
        return { ok: false, status: 500, headers: {}, json: { error: "billing down" }, text: "" }
      }
      if (call.request.url.endsWith("/zen/go/v1/usage")) {
        return { ok: true, status: 200, headers: {}, json: partialRaw.usage, text: "" }
      }
      return { ok: true, status: 200, headers: {}, json: partialRaw.go, text: "" }
    },
  })
  await flush()
  const partialText = texts(partial.sidebar())
  assert.ok(partialText.some((line) => line.includes("Balance: billing down")), partialText.join(" | "))
  assert.ok(partialText.includes("23% used"))
  await partial.command("refresh").run()
  assert.equal(partial.state.toasts.at(-1).variant, "error")
  assert.ok(partial.state.toasts.at(-1).description.includes("Console balance: billing down"))

  // 4. Missing credential reports a clear signed-out message.
  const signedOut = createHarness({
    credentialHandler: () => ({ ok: true, status: 200, json: { data: [] }, text: "" }),
  })
  await flush()
  assert.ok(
    texts(signedOut.sidebar()).some((line) => line.includes("No OpenCode Console or OpenCode Go credential found")),
    texts(signedOut.sidebar()).join(" | "),
  )
  assert.equal(signedOut.state.httpCalls.length, 0)

  // 5. OpenCode Go API key fallback from /api/credential.
  const apiKey = createHarness({
    credentialHandler: () =>
      credentialResponse([
        { id: "cred_go", integrationID: "opencode-go", active: true, value: { type: "key", key: "go-key-token" } },
      ]),
  })
  await flush()
  assert.equal(apiKey.state.httpCalls.length, 3)
  assert.equal(apiKey.state.httpCalls[0].request.headers.authorization, "Bearer go-key-token")

  // 6. Custom Console servers and legacy host normalization stay on the credential's server.
  const customRaw = rawResponses(snapshot)
  const customCalls = []
  const custom = createHarness({
    credentialHandler: () =>
      credentialResponse([
        {
          id: "cred_custom",
          integrationID: "opencode",
          active: true,
          value: {
            type: "oauth",
            access: "custom-token",
            metadata: { server: "https://console.example.test/console", orgID: "org_custom" },
          },
        },
      ]),
    httpHandler: (call) => {
      customCalls.push(call)
      const url = call.request.url
      if (url === "https://console.example.test/zen/go/v1/usage") {
        return { ok: true, status: 200, headers: {}, json: customRaw.usage, text: "" }
      }
      if (url === "https://console.example.test/console/api/go/status") {
        return { ok: true, status: 200, headers: {}, json: customRaw.go, text: "" }
      }
      if (url === "https://console.example.test/console/api/billing/status") {
        return { ok: true, status: 200, headers: {}, json: customRaw.billing, text: "" }
      }
      throw new Error(`custom server token sent to unexpected URL ${url}`)
    },
  })
  await flush()
  assert.equal(customCalls.length, 3)
  assert.ok(customCalls.every((call) => !call.request.url.includes("opencode.ai")))
  const customUsage = customCalls.find((call) => call.request.url === "https://console.example.test/zen/go/v1/usage")
  assert.equal(customUsage.request.headers.authorization, "Bearer custom-token")
  assert.equal(customUsage.request.headers["x-opencode-org-id"], "org_custom")
  for (const call of customCalls.filter((entry) => entry !== customUsage)) {
    assert.equal(call.request.headers["x-org-id"], "org_custom")
  }
  assert.ok(texts(custom.sidebar()).includes("23% used"))

  const legacy = createHarness({
    credentialHandler: () =>
      credentialResponse([
        {
          id: "cred_legacy",
          integrationID: "opencode",
          active: true,
          value: {
            type: "oauth",
            access: "legacy-token",
            metadata: { server: "https://console.opencode.ai", orgID: "org_legacy" },
          },
        },
      ]),
  })
  await flush()
  assert.equal(legacy.state.httpCalls.length, 3)
  assert.deepEqual(
    legacy.state.httpCalls.map((call) => call.request.url).sort(),
    [
      "https://opencode.ai/console/api/billing/status",
      "https://opencode.ai/console/api/go/status",
      "https://opencode.ai/zen/go/v1/usage",
    ],
  )

  const invalidServer = createHarness({
    credentialHandler: () =>
      credentialResponse([
        {
          id: "cred_bad",
          integrationID: "opencode",
          active: true,
          value: {
            type: "oauth",
            access: "bad-server-token",
            metadata: { server: "ftp://evil.example", orgID: "org_bad" },
          },
        },
      ]),
  })
  await flush()
  assert.equal(invalidServer.state.httpCalls.length, 0)
  assert.ok(
    texts(invalidServer.sidebar()).some((line) => line.includes("Unsupported Console server protocol")),
    texts(invalidServer.sidebar()).join(" | "),
  )

  // 6b. A 401 triggers the server refresh path; a renewed token is retried once.
  let tokenRefreshed = false
  const retryRaw = rawResponses(snapshot)
  const retry = createHarness({
    credentialHandler: () =>
      credentialResponse([
        {
          id: "cred_retry",
          integrationID: "opencode",
          active: true,
          value: {
            type: "oauth",
            access: tokenRefreshed ? "fresh-token" : "expired-token",
            metadata: { orgID: "org_retry" },
          },
        },
      ]),
    refreshHandler: (call) => {
      assert.equal(call.path, "/api/experimental/usage/limits")
      assert.equal(call.options.timeout, 20)
      tokenRefreshed = true
      return { ok: true, status: 200, json: null, text: "" }
    },
    httpHandler: (call) => {
      if (call.request.headers.authorization === "Bearer expired-token") {
        return { ok: false, status: 401, headers: {}, json: { error: "expired" }, text: "" }
      }
      assert.equal(call.request.headers.authorization, "Bearer fresh-token")
      if (call.request.url.endsWith("/zen/go/v1/usage")) return { ok: true, status: 200, headers: {}, json: retryRaw.usage, text: "" }
      if (call.request.url.endsWith("/console/api/go/status")) return { ok: true, status: 200, headers: {}, json: retryRaw.go, text: "" }
      return { ok: true, status: 200, headers: {}, json: retryRaw.billing, text: "" }
    },
  })
  await flush()
  assert.deepEqual(retry.state.credentialCalls.map((call) => call.path), [
    "/api/credential",
    "/api/experimental/usage/limits",
    "/api/credential",
  ])
  assert.equal(retry.state.httpCalls.length, 6)
  assert.ok(retry.state.httpCalls.slice(0, 3).every((call) => call.request.headers.authorization === "Bearer expired-token"))
  assert.ok(retry.state.httpCalls.slice(3).every((call) => call.request.headers.authorization === "Bearer fresh-token"))
  const retryText = texts(retry.sidebar())
  assert.ok(retryText.includes("23% used"), retryText.join(" | "))
  assert.ok(!retryText.some((line) => line.includes("unauthorized")), retryText.join(" | "))

  // 6c. Usage-only 401 recovers via go/status fallback after the refresh check.
  const unauthorizedRaw = rawResponses(snapshot)
  const unauthorized = createHarness({
    httpHandler: (call) => {
      if (call.request.url.endsWith("/zen/go/v1/usage")) {
        return { ok: false, status: 401, headers: {}, json: { error: "bad token" }, text: "" }
      }
      if (call.request.url.endsWith("/console/api/go/status")) {
        return { ok: true, status: 200, headers: {}, json: unauthorizedRaw.go, text: "" }
      }
      return { ok: true, status: 200, headers: {}, json: unauthorizedRaw.billing, text: "" }
    },
  })
  await flush()
  // go/status rebuilds the Go windows even when the usage endpoint returns 401.
  assert.ok(texts(unauthorized.sidebar()).includes("24% used"), texts(unauthorized.sidebar()).join(" | "))
  assert.equal(unauthorized.state.httpCalls.length, 3)
  assert.deepEqual(unauthorized.state.credentialCalls.map((call) => call.path), [
    "/api/credential",
    "/api/experimental/usage/limits",
    "/api/credential",
  ])

  // 6d. All endpoints returning 401 surface the unauthorized error message.
  const allUnauthorized = createHarness({
    httpHandler: () => ({ ok: false, status: 401, headers: {}, json: { error: "bad token" }, text: "" }),
  })
  await flush()
  const allUnauthorizedText = texts(allUnauthorized.panel())
  assert.ok(
    allUnauthorizedText.some((line) => line.includes("unauthorized (401): bad token")),
    allUnauthorizedText.join(" | "),
  )
  assert.ok(allUnauthorizedText.includes("Console balance"))
  assert.ok(allUnauthorizedText.includes("OpenCode Go"))
  assert.equal(allUnauthorized.state.httpCalls.length, 3)

  // 6e. Invalid reset/renewal dates do not render empty labels.
  const badDateRaw = rawResponses(snapshot)
  badDateRaw.usage.usage.rolling.resetsAt = "not-a-date"
  badDateRaw.go.access.meters.fiveHour.resetsAt = "not-a-date"
  badDateRaw.go.termEndsAt = "not-a-date"
  const badDate = createHarness({ raw: badDateRaw })
  await flush()
  const badDateText = [...texts(badDate.sidebar()), ...texts(badDate.panel())]
  assert.ok(!badDateText.some((line) => /^(resets|renews)\s*$/.test(line)), badDateText.join(" | "))
  assert.ok(!badDateText.some((line) => line.includes("NaN") || line.includes("Invalid Date")), badDateText.join(" | "))

  // 6f. Non-positive config values clamp to the documented minimums.
  const clamped = createHarness({ pluginOptions: { refreshSeconds: 0, cacheSeconds: -5 } })
  await flush()
  assert.equal(clamped.task._state.waits[0].seconds, 15)
  assert.equal(clamped.state.httpCalls.length, 3)
  clamped.task._flushWaits()
  await flush()
  assert.equal(clamped.state.httpCalls.length, 6)
  clamped.dispose()

  // 7. Periodic poll loop refreshes; cache avoids repeated HTTP calls.
  const pollHarness = createHarness()
  await flush()
  assert.equal(pollHarness.state.credentialCalls.length, 1)
  assert.equal(pollHarness.state.httpCalls.length, 3)
  pollHarness.task._flushWaits()
  await flush()
  assert.equal(pollHarness.state.credentialCalls.length, 2)
  assert.equal(pollHarness.state.httpCalls.length, 3)
  pollHarness.dispose()

  // 8. cacheSeconds: 0 disables the HTTP cache.
  const noCache = createHarness({ pluginOptions: { cacheSeconds: 0 } })
  await flush()
  assert.equal(noCache.state.httpCalls.length, 3)
  noCache.task._flushWaits()
  await flush()
  assert.equal(noCache.state.httpCalls.length, 6)
  noCache.dispose()

  console.log("GUI mock harness: all assertions passed")
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
