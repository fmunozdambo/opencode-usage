/**
 * OpenCode Desktop GUI part: OpenCode Go usage windows and Console credit
 * balance.
 *
 * Reads the active Console / OpenCode Go credential from the OpenCode server
 * Desktop uses and calls the read-only usage and billing endpoints from
 * Desktop. The sidebar uses OpenCode's native chrome tokens, sizing, and row
 * rhythm; it shows the compact 5-hour, weekly, and monthly Go usage bars with
 * reset countdowns plus the Console balance. The title bar, panel, and
 * Settings page show the fuller breakdown.
 */
const plugin = require("@opencode/plugin")
const ui = require("@opencode/ui")
const { fetchSnapshot, hashKey, selectRelevantCredentials, selectToken } = require("./usage")

const WINDOW_ORDER = ["rolling", "weekly", "monthly"]
const WINDOW_NAMES = { rolling: "5-hour", weekly: "Weekly", monthly: "Monthly" }
const WINDOW_SHORT = { rolling: "5h", weekly: "wk", monthly: "mo" }

// Native bordered card: `ui.frame` takes its border in layout like CSS border-box.
const CARD = Object.freeze({
  w: "full",
  pad: 12,
  gap: 8,
  fill: "surface-1",
  border: "border-weak",
  borderWidth: 1,
  radius: 8,
})

// Match Desktop's native chrome type: UI (13/440), UI medium (13/530), and
// 11 pt metadata, all on a 16 pt line box. Sidebar rows use 8 pt insets and
// section headers use a 24 pt row height.
const SIDEBAR = Object.freeze({ w: "full", gap: 2 })
const SIDEBAR_HEAD = Object.freeze({ size: 13, weight: "regular", lineHeight: 16, tracking: -0.04 })
const SIDEBAR_TEXT = Object.freeze({ size: 13, weight: "regular", lineHeight: 16, tracking: -0.04 })
const SIDEBAR_META = Object.freeze({ size: 11, weight: "regular", lineHeight: 16, tabular: true })

function isNum(value) {
  return typeof value === "number" && Number.isFinite(value)
}

function createFormat(I18n) {
  return {
    money(value) {
      if (!isNum(value)) return "—"
      return I18n.Number(value, {
        style: "currency",
        currency: "USD",
        maxFraction: 2,
        localePattern: true,
      })
    },
    percent(value) {
      const n = Number(value)
      const used = Number.isFinite(n) ? n : 0
      return I18n.Number(used / 100, { style: "percent", maxFraction: 0 })
    },
    monthDayTime(ms) {
      return I18n.Date(ms, "monthDayTime")
    },
    time(ms) {
      return I18n.Date(ms, "time")
    },
  }
}

function usedPercent(window) {
  const used = Number(window?.percent)
  return Number.isFinite(used) ? Math.max(0, used) : 0
}

function barPercent(window) {
  return Math.max(0, Math.min(100, usedPercent(window)))
}

function percentText(window, format) {
  return `${format.percent(usedPercent(window))} used`
}

function isLimited(window) {
  const status = String(window?.status ?? "")
  return usedPercent(window) >= 100 || status === "rate-limited" || status === "limit_reached"
}

// Usage colors relative to 100%: neutral under 80, orange high at 80+,
// red critical at 95+ (or once the window is rate-limited).
const HIGH_PERCENT = 80
const CRITICAL_PERCENT = 95

function toneForWindow(window) {
  if (isLimited(window) || usedPercent(window) >= CRITICAL_PERCENT) return "danger"
  if (usedPercent(window) >= HIGH_PERCENT) return "warning"
  return "neutral"
}

function toneForBalance(available) {
  if (!isNum(available)) return "neutral"
  if (available <= 0) return "danger"
  if (available < 5) return "warning"
  return "neutral"
}

function toneColor(tone) {
  if (tone === "danger") return "status-danger"
  if (tone === "warning") return "status-warning"
  if (tone === "success") return "status-success"
  return "text-chrome"
}

function shortError(value, max) {
  const limit = max ?? 90
  const text = String(value ?? "").replace(/\s+/g, " ").trim()
  if (text.length <= limit) return text
  return `${text.slice(0, limit - 1)}…`
}

function errorText(error) {
  if (error instanceof Error) return error.message
  if (typeof error === "string") return error
  if (error && typeof error === "object") {
    if (typeof error.message === "string" && error.message.length > 0) return error.message
    if (typeof error.type === "string" && error.type.length > 0) return error.type
    try {
      return JSON.stringify(error)
    } catch {
      return String(error)
    }
  }
  return String(error)
}

function orderedWindows(windows) {
  const list = Array.isArray(windows) ? windows : []
  const out = []
  for (const id of WINDOW_ORDER) {
    const match = list.find((item) => item && item.id === id)
    if (match) out.push(match)
  }
  for (const item of list) {
    if (item && WINDOW_ORDER.indexOf(item.id) === -1) out.push(item)
  }
  return out
}

function closestWindowSummary(snapshot, format) {
  if (!snapshot?.usage?.ok) return null
  const windows = orderedWindows(snapshot.usage.windows)
  if (windows.length === 0) return null
  let closest = windows[0]
  for (const window of windows.slice(1)) {
    if (usedPercent(window) > usedPercent(closest)) closest = window
  }
  const short = WINDOW_SHORT[closest.id] ?? closest.label ?? String(closest.id)
  return { window: closest, text: `${short} ${format.percent(usedPercent(closest))}` }
}

function balanceValue(balance) {
  if (!balance || !balance.ok) return undefined
  const available = balance.availableUsd
  return isNum(available) ? available : balance.balanceUsd
}

function countdown(iso, now) {
  if (!iso) return ""
  const target = Date.parse(iso)
  if (!Number.isFinite(target)) return ""
  const remaining = target - now
  if (remaining <= 0) return "now"
  const minutes = Math.floor(remaining / 60000)
  const hours = Math.floor(minutes / 60)
  const days = Math.floor(hours / 24)
  if (days > 0) return `${days}d ${String(hours % 24).padStart(2, "0")}h`
  if (hours > 0) return `${hours}h ${String(minutes % 60).padStart(2, "0")}m`
  return `${minutes}m`
}

function resetDetail(iso, now, format) {
  const when = formatReset(iso, format)
  if (!when) return ""
  const left = countdown(iso, now)
  if (!left) return `resets ${when}`
  return left === "now" ? `resets ${when} (now)` : `resets ${when} (in ${left})`
}

function formatReset(iso, format) {
  if (typeof iso !== "string") return ""
  const ms = Date.parse(iso)
  if (!Number.isFinite(ms)) return ""
  return format.monthDayTime(ms)
}

function formatTime(ms, format) {
  if (!isNum(ms)) return ""
  return format.time(ms)
}

function compactSummary(snapshot, format) {
  if (!snapshot) return ""
  const parts = []
  if (snapshot.balance && snapshot.balance.ok) {
    const available = balanceValue(snapshot.balance)
    if (isNum(available)) parts.push(format.money(available))
  }
  if (snapshot.usage && snapshot.usage.ok) {
    for (const window of orderedWindows(snapshot.usage.windows)) {
      if (!window || !window.id) continue
      const short = WINDOW_SHORT[window.id] ?? window.label ?? window.id
      parts.push(`${short} ${format.percent(usedPercent(window))}`)
    }
  }
  return parts.join(" · ")
}

function serverFailure(response) {
  const body = response && response.json
  if (body && typeof body === "object") {
    if (typeof body.message === "string" && body.message.length > 0) return body.message
    if (typeof body.error === "string" && body.error.length > 0) return body.error
    if (typeof body.type === "string" && body.type.length > 0) return body.type
  }
  if (response && typeof response.error === "string" && response.error.length > 0) return response.error
  const text = response && typeof response.text === "string" ? response.text.trim() : ""
  if (text.length > 0) return text.slice(0, 200)
  return `server request failed (${response && response.status ? response.status : "no response"})`
}

function parseResponseJson(response) {
  if (!response) return undefined
  if (response.json !== undefined) return response.json
  if (typeof response.text === "string" && response.text.trim().length > 0) {
    try {
      return JSON.parse(response.text)
    } catch {
      return undefined
    }
  }
  return undefined
}

module.exports = plugin.defineWindow((ctx) => {
  const Server = ctx.GetService("Server")
  const Http = ctx.GetService("Http")
  const Layout = ctx.GetService("Layout")
  const Toast = ctx.GetService("Toast")
  const Theme = ctx.GetService("Theme")
  const App = ctx.GetService("App")
  const I18n = ctx.GetService("I18n")
  const Sessions = ctx.GetService("Sessions")
  const format = createFormat(I18n)

  const changed = ctx.CreateSignal()
  const options = ctx.options ?? {}
  const configured = options.refreshSeconds === undefined ? 60 : Number(options.refreshSeconds)
  const refreshSeconds = Number.isFinite(configured) ? Math.max(15, configured) : 60
  const configuredCache = options.cacheSeconds === undefined ? 15 : Number(options.cacheSeconds)
  const cacheSeconds = Number.isFinite(configuredCache) ? Math.max(0, configuredCache) : 15
  const cacheMs = cacheSeconds * 1000
  let sidebarExpanded = options.sidebarCollapsed !== true

  let state = { loading: true, refreshing: false, snapshot: undefined, error: undefined }
  let disposed = false
  let attempt = 0
  let cache
  let titlebarContribution
  let pollTask
  let eventTask
  const subscriptions = []

  function connectSubscription(emitter, callback) {
    if (!emitter || typeof emitter.Connect !== "function") return
    const handle = emitter.Connect(callback)
    if (handle && typeof handle.Disconnect === "function") subscriptions.push(handle)
  }

  function presentationVersion() {
    const theme = Theme.Current()
    const dark = typeof Theme.IsDark === "function" ? Theme.IsDark() : theme.scheme === "dark"
    return `${theme.id}|${theme.scheme}|${dark}|${I18n.Locale().id}|${App.Locale()}`
  }

  function version() {
    return `${changed.Version()}|${presentationVersion()}`
  }

  function bump() {
    changed.Fire()
    if (titlebarContribution) titlebarContribution.Refresh()
  }

  async function resolveCredentialToken() {
    let response
    try {
      response = await Server.RequestAsync("GET", "/api/credential", null, { timeout: 15 })
    } catch (error) {
      throw new Error(`Cannot read the OpenCode credential: ${errorText(error)}`)
    }
    if (!response || !response.ok) {
      throw new Error(`Cannot read the OpenCode credential: ${serverFailure(response)}`)
    }
    const body = parseResponseJson(response)
    const rawCredentials =
      body && typeof body === "object" && Array.isArray(body.data)
        ? body.data
        : Array.isArray(body)
          ? body
          : []
    // `/api/credential` returns every stored integration credential. Drop
    // unrelated entries immediately so only OpenCode credentials are retained.
    const credentials = selectRelevantCredentials(rawCredentials)
    const resolved = selectToken(credentials)
    if (!resolved) {
      throw new Error(
        "No OpenCode Console or OpenCode Go credential found. Sign in to OpenCode Console in OpenCode.",
      )
    }
    return resolved
  }

  async function requestCredentialRefresh() {
    try {
      // Resolving usage limits on the server runs the OAuth refresh path and
      // persists a renewed token; we ignore its body and re-read the credential.
      const response = await Server.RequestAsync("GET", "/api/experimental/usage/limits", null, { timeout: 20 })
      return Boolean(response && response.ok)
    } catch {
      return false
    }
  }

  async function fetchUsageSnapshot(force) {
    let resolved = await resolveCredentialToken()
    const keyFor = (value) => `${value.identity}:${hashKey(value.token)}`
    if (!force && cache && cache.key === keyFor(resolved) && Date.now() - cache.at < cacheMs) {
      return cache.snapshot
    }
    let snapshot = await fetchSnapshot(Http, resolved)
    if (snapshot && snapshot.unauthorized) {
      await requestCredentialRefresh()
      const retried = await resolveCredentialToken()
      if (retried.token !== resolved.token || retried.identity !== resolved.identity) {
        resolved = retried
        snapshot = await fetchSnapshot(Http, resolved)
      }
    }
    if (snapshot.ok) cache = { key: keyFor(resolved), at: Date.now(), snapshot }
    return snapshot
  }

  async function load(force) {
    const mine = ++attempt
    state = { snapshot: state.snapshot, loading: !state.snapshot, refreshing: force, error: state.error }
    bump()
    try {
      const snapshot = await fetchUsageSnapshot(force)
      if (disposed || mine !== attempt) return "superseded"
      state = {
        loading: false,
        refreshing: false,
        snapshot,
        error: snapshot && snapshot.ok === false ? snapshot.error ?? "Usage unavailable" : undefined,
      }
      bump()
      return "ok"
    } catch (error) {
      if (disposed || mine !== attempt) return "superseded"
      state = {
        loading: false,
        refreshing: false,
        snapshot: state.snapshot,
        error: errorText(error),
      }
      bump()
      return "error"
    }
  }

  async function refreshWithToast() {
    const result = await load(true)
    if (disposed || result === "superseded") return
    const snapshot = state.snapshot
    const summary = compactSummary(snapshot, format)
    if (result === "ok" && snapshot) {
      const failed = snapshot.ok === false
      const partial = []
      if (!failed) {
        if (snapshot.usage && snapshot.usage.ok === false) {
          partial.push(`Go usage: ${shortError(snapshot.usage.error ?? "unavailable", 120)}`)
        }
        if (snapshot.balance && snapshot.balance.ok === false) {
          partial.push(`Console balance: ${shortError(snapshot.balance.error ?? "unavailable", 120)}`)
        }
      }
      const problem = failed
        ? shortError(snapshot.error ?? state.error ?? "Usage unavailable", 300)
        : partial.join(" · ")
      Toast.Show({
        title: "OpenCode Usage",
        description: problem || summary || "Updated",
        variant: problem ? "error" : "success",
      })
      return
    }
    Toast.Show({
      title: "OpenCode Usage",
      description: shortError(state.error ?? "Usage unavailable", 300),
      variant: "error",
    })
  }

  function openUsage() {
    const routed = Sessions.Routed()
    if (routed) {
      Layout.OpenPanel("usage", { sessionId: routed.id, mode: "select" })
      return
    }
    Layout.OpenSettings("opencode-usage")
  }

  function sidebarWindow(view, window, now) {
    const name = WINDOW_NAMES[window.id] ?? window.label ?? String(window.id)
    const tone = toneForWindow(window)
    const right = [
      ui.metric({
        key: `usage-percent-${window.id}`,
        value: usedPercent(window),
        text: percentText(window, format),
        ...SIDEBAR_TEXT,
        weight: "medium",
        tabular: true,
        animate: true,
        color: toneColor(tone),
      }),
    ]
    if (window.resetsAt) {
      const left = countdown(window.resetsAt, now)
      if (left) {
        right.push(
          ui.text(left === "now" ? "resets now" : `resets ${left}`, {
            ...SIDEBAR_META,
            color: "text-faint",
            truncate: true,
            shrink: true,
            minW: 0,
          }),
        )
      }
    }
    const content = ui.col({ key: window.id, w: "full", px: 8, gap: 2 }, [
      ui.row({ w: "full", align: "center", justify: "between", gap: 6 }, [
        ui.text(name, {
          ...SIDEBAR_TEXT,
          color: "text-muted",
          truncate: true,
          shrink: true,
          minW: 0,
        }),
        ui.row({ align: "center", gap: 4, shrink: true, minW: 0 }, right),
      ]),
      ui.progressBar({
        value: barPercent(window),
        max: 100,
        tone,
        height: 3,
        label: `Go ${name} usage`,
      }),
    ])

    return content
  }

  function renderSidebar(view) {
    return view.Memo("opencode-usage-sidebar", `${version()}|${sidebarExpanded ? "open" : "closed"}`, () => {
      const snapshot = state.snapshot
      const now = Date.now()
      const collapsed = !sidebarExpanded
      const closest = collapsed ? closestWindowSummary(snapshot, format) : null
      const toggleLabel = sidebarExpanded ? "Collapse OpenCode Usage" : "Expand OpenCode Usage"
      const headerToggle = [
        ui.text("OpenCode Usage", {
          ...SIDEBAR_HEAD,
          color: "text-faint",
          hoverGroupColor: "text-muted",
          truncate: true,
          shrink: true,
          minW: 0,
          ...(closest ? { grow: 1 } : {}),
        }),
      ]
      if (closest) {
        headerToggle.push(
          ui.metric({
            key: "closest-usage",
            value: usedPercent(closest.window),
            text: closest.text,
            ...SIDEBAR_META,
            weight: "medium",
            tabular: true,
            animate: true,
            color: toneColor(toneForWindow(closest.window)),
          }),
        )
      }
      headerToggle.push(
        ui.icon(sidebarExpanded ? "chevron-down" : "chevron-right", {
          size: 12,
          color: "icon-weaker",
          hoverGroupColor: "icon-weak",
        }),
      )
      const children = [
        ui.row({ w: "full", h: 24, align: "center", gap: 2, pr: 2 }, [
          ui.row(
            {
              key: "toggle",
              grow: 1,
              h: 24,
              align: "center",
              gap: 4,
              pl: 8,
              pr: 4,
              minW: 0,
              radius: 4,
              hoverGroup: true,
              role: "button",
              label: toggleLabel,
              onPress: view.Handler(() => {
                sidebarExpanded = !sidebarExpanded
                bump()
              }),
            },
            headerToggle,
          ),
          ui.iconButton({
            key: "refresh",
            icon: "refresh",
            label: "Refresh OpenCode usage and balance",
            size: "small",
            variant: "ghost-muted",
            disabled: state.loading || state.refreshing,
            onPress: view.Handler(() => {
              void refreshWithToast()
            }),
          }),
        ]),
      ]

      if (!sidebarExpanded) return ui.col(SIDEBAR, children)

      if (!snapshot) {
        children.push(
          ui.col({ w: "full", px: 8 }, [
            state.error
              ? ui.text(shortError(state.error, 80), {
                  ...SIDEBAR_META,
                  color: "status-danger",
                  wrap: true,
                })
              : ui.text("Loading usage…", {
                  ...SIDEBAR_META,
                  color: "text-faint",
                }),
          ]),
        )
        return ui.col(SIDEBAR, children)
      }

      const available = balanceValue(snapshot.balance)
      if (snapshot.balance && snapshot.balance.ok && isNum(available)) {
        const tone = toneForBalance(available)
        children.push(
          ui.row(
            {
              key: "balance",
              w: "full",
              h: 28,
              px: 8,
              radius: 6,
              align: "center",
              justify: "between",
              gap: 8,
              hover: "surface-hover",
              role: "button",
              label: "Open Console balance",
              onPress: view.Handler(openUsage),
            },
            [
              ui.text("Console balance", {
                ...SIDEBAR_TEXT,
                color: "text-muted",
                truncate: true,
                shrink: true,
                minW: 0,
              }),
              ui.metric({
                key: "balance-amount",
                value: available,
                text: format.money(available),
                ...SIDEBAR_TEXT,
                weight: "medium",
                tabular: true,
                animate: true,
                color: toneColor(tone),
              }),
            ],
          ),
        )
      } else if (snapshot.balance && snapshot.balance.error) {
        children.push(
          ui.col({ w: "full", px: 8 }, [
            ui.text(`Balance: ${shortError(snapshot.balance.error, 60)}`, {
              ...SIDEBAR_META,
              color: "status-danger",
              wrap: true,
            }),
          ]),
        )
      }

      if (snapshot.usage && snapshot.usage.ok) {
        const windows = orderedWindows(snapshot.usage.windows)
        if (windows.length === 0) {
          children.push(
            ui.col({ w: "full", px: 8 }, [
              ui.text("OpenCode Go usage unavailable", {
                ...SIDEBAR_META,
                color: "status-danger",
                wrap: true,
              }),
            ]),
          )
        } else {
          for (const window of windows) children.push(sidebarWindow(view, window, now))
        }
      } else if (snapshot.usage && snapshot.usage.error) {
        children.push(
          ui.col({ w: "full", px: 8 }, [
            ui.text(`Go: ${shortError(snapshot.usage.error, 60)}`, {
              ...SIDEBAR_META,
              color: "status-danger",
              wrap: true,
            }),
          ]),
        )
      }

      if (state.error && snapshot.ok !== false) {
        children.push(
          ui.col({ w: "full", px: 8 }, [
            ui.text(`Refresh failed: ${shortError(state.error, 60)}`, {
              ...SIDEBAR_META,
              color: "status-warning",
              wrap: true,
            }),
          ]),
        )
      }

      return ui.col(SIDEBAR, children)
    })
  }

  function renderBalanceCard(view, snapshot) {
    const balance = snapshot.balance
    if (!balance) return null
    if (!balance.ok) {
      return ui.frame(CARD, [
        ui.text("Console balance", { size: 13, weight: "medium", lineHeight: 16, color: "text-weak" }),
        ui.text(shortError(balance.error ?? "Unavailable", 120), { size: 13, color: "status-danger", lineHeight: 16, wrap: true }),
      ])
    }
    const available = balanceValue(balance)
    const tone = toneForBalance(available)
    const header = [
      ui.col({ gap: 2 }, [
        ui.text("Console balance", { size: 12, color: "text-weak" }),
        ui.metric({
          key: "balance-card-amount",
          value: available,
          text: format.money(available),
          size: 22,
          weight: "semibold",
          tabular: true,
          animate: true,
          color: toneColor(tone),
        }),
      ]),
    ]
    if (isNum(balance.creditLimitUsd) && balance.creditLimitUsd > 0) {
      header.push(ui.badge({ text: `credit limit ${format.money(balance.creditLimitUsd)}`, variant: "neutral" }))
    }
    const children = [ui.row({ w: "full", align: "center", justify: "between", gap: 12 }, header)]
    const mode = [balance.billingMode, balance.mode].filter(Boolean).join(" · ")
    if (mode) children.push(ui.text(mode, { size: 12, color: "text-weaker" }))
    return ui.frame(CARD, children)
  }

  function renderGoCard(view, snapshot) {
    const usage = snapshot.usage
    if (!usage) return null
    if (!usage.ok) {
      return ui.frame(CARD, [
        ui.text("OpenCode Go", { size: 13, weight: "medium", lineHeight: 16, color: "text-weak" }),
        ui.text(shortError(usage.error ?? "Unavailable", 120), { size: 13, color: "status-danger", lineHeight: 16, wrap: true }),
      ])
    }
    const windows = orderedWindows(usage.windows)
    const children = [ui.text("OpenCode Go", { size: 13, weight: "medium", lineHeight: 16, color: "text-weak" })]
    if (windows.length === 0) {
      children.push(ui.text("No usage windows returned", { size: 12, lineHeight: 16, color: "text-weaker" }))
    }

    const now = Date.now()
    for (const window of windows) {
      const name = WINDOW_NAMES[window.id] ?? window.label ?? String(window.id)
      const tone = toneForWindow(window)
      const reset = window.resetsAt ? resetDetail(window.resetsAt, now, format) : ""
      const group = [
        ui.row({ w: "full", align: "center", justify: "between", gap: 8 }, [
          ui.text(name, { size: 13, weight: "medium", lineHeight: 16, color: "text-strong" }),
          ui.metric({
            key: `usage-card-percent-${window.id}`,
            value: usedPercent(window),
            text: percentText(window, format),
            size: 13,
            weight: "medium",
            lineHeight: 16,
            tabular: true,
            animate: true,
            color: toneColor(tone),
          }),
        ]),
        ui.progressBar({
          value: barPercent(window),
          max: 100,
          tone,
          height: 6,
          label: `Go ${name} usage`,
        }),
      ]
      if (reset) group.push(ui.text(reset, { size: 11, lineHeight: 16, color: "text-weaker", tabular: true }))
      children.push(ui.col({ w: "full", gap: 4 }, group))
    }

    const plan = snapshot.plan
    if (plan && plan.ok) {
      const parts = []
      if (plan.termEndsAt) {
        const renews = formatReset(plan.termEndsAt, format)
        if (renews) parts.push(`renews ${renews}`)
      }
      if (typeof plan.useBalance === "boolean") parts.push(`extra usage ${plan.useBalance ? "on" : "off"}`)
      if (parts.length > 0) children.push(ui.text(parts.join(" · "), { size: 12, lineHeight: 16, color: "text-weaker" }))
    }

    return ui.frame(CARD, children)
  }

  function renderOverview(view, options) {
    const memoKey = options && options.key ? options.key : "opencode-usage-overview"
    return view.Memo(memoKey, version(), () => {
      const snapshot = state.snapshot
      const pad = options && options.pad !== undefined ? options.pad : 16
      const scroll = Boolean(options && options.scroll)
      const showRefresh = !options || options.showRefresh !== false
      const children = []

      const headerActions = []
      if (snapshot && snapshot.fetchedAt) {
        headerActions.push(
          ui.text(`Updated ${formatTime(snapshot.fetchedAt, format)}`, { size: 12, color: "text-weaker", tabular: true }),
        )
      }
      if (showRefresh) {
        headerActions.push(
          ui.button({
            text: "Refresh",
            icon: "refresh",
            size: "small",
            variant: "outline",
            loading: state.loading || state.refreshing,
            onPress: view.Handler(() => {
              void refreshWithToast()
            }),
          }),
        )
      }

      children.push(
        ui.row({ w: "full", align: "center", justify: "between", gap: 12 }, [
          ui.col({ gap: 2 }, [
            ui.text("OpenCode Usage", { size: 15, weight: "semibold", lineHeight: 20, color: "text-strong" }),
            ui.text("OpenCode Go usage windows and Console credit balance", {
              size: 12,
              lineHeight: 16,
              color: "text-weak",
            }),
          ]),
          ui.row({ align: "center", gap: 8 }, headerActions),
        ]),
      )

      if (!snapshot) {
        if (state.error) {
          children.push(
            ui.frame(CARD, [
              ui.text("Usage unavailable", { size: 13, weight: "semibold", color: "status-danger" }),
              ui.text(shortError(state.error, 240), { size: 12, color: "text-weak", wrap: true }),
            ]),
          )
        } else {
          children.push(
            ui.frame(CARD, [ui.text("Loading usage and balance…", { size: 13, color: "text-weak" })]),
          )
        }
      } else {
        if (state.error && snapshot.ok !== false) {
          children.push(
            ui.text(`Refresh failed: ${shortError(state.error, 200)}`, {
              size: 12,
              color: "status-warning",
              wrap: true,
            }),
          )
        }
        const balanceCard = renderBalanceCard(view, snapshot)
        if (balanceCard) children.push(balanceCard)
        const goCard = renderGoCard(view, snapshot)
        if (goCard) children.push(goCard)
      }

      children.push(
        ui.text(
          "Uses the active OpenCode Console sign-in from OpenCode and requests usage and billing directly from Desktop. Credentials stay in memory.",
          {
            size: 11,
            color: "text-weaker",
            wrap: true,
          },
        ),
      )

      const container = { w: "full", pad, gap: 12 }
      if (scroll) {
        container.scrollY = true
        container.h = "full"
      }
      return ui.col(container, children)
    })
  }

  ctx.AddSlot({
    id: "sidebar-usage",
    at: "sidebar.footer",
    order: 60,
    render: (view) => renderSidebar(view),
  })

  titlebarContribution = ctx.AddTitlebarItem({
    id: "summary",
    alwaysInTitlebar: true,
    show: () => {
      const summary = compactSummary(state.snapshot, format)
      if (!summary) return null
      return {
        label: summary,
        title: "OpenCode Usage — open balance and Go usage",
        icon: "dollar",
        busy: state.refreshing,
      }
    },
    run: () => openUsage(),
  })

  ctx.AddPanel({
    id: "usage",
    title: "Usage & Balance",
    description: "OpenCode Go usage windows and Console credit balance",
    icon: "dollar",
    width: 400,
    order: 80,
    mobile: { title: "Usage", order: 80, kind: "tab", icon: "dollar", cached: true },
    render: (view) => renderOverview(view, { key: "opencode-usage-overview-panel", pad: 16, scroll: true }),
  })

  ctx.AddSettingsPage({
    id: "opencode-usage",
    title: "OpenCode Usage",
    description: "OpenCode Go usage windows and Console credit balance",
    icon: "dollar",
    render: (view) =>
      renderOverview(view, {
        key: "opencode-usage-overview-settings",
        pad: 16,
        scroll: false,
        showRefresh: false,
      }),
    renderActions: (view) =>
      ui.button({
        text: "Refresh",
        icon: "refresh",
        size: "small",
        variant: "outline",
        loading: state.loading || state.refreshing,
        onPress: view.Handler(() => {
          void refreshWithToast()
        }),
      }),
  })

  ctx.AddCommand({
    id: "open",
    title: "OpenCode Usage: Open usage & balance",
    description: "Open the OpenCode Go usage windows and Console balance",
    keywords: "go usage percent limits balance credits console billing",
    group: "OpenCode Usage",
    run: () => openUsage(),
  })

  ctx.AddCommand({
    id: "refresh",
    title: "OpenCode Usage: Refresh usage & balance",
    description: "Refetch the OpenCode Go usage windows and Console balance",
    group: "OpenCode Usage",
    run: async () => {
      await refreshWithToast()
    },
  })

  connectSubscription(Theme.Changed, () => {
    if (!disposed) bump()
  })
  connectSubscription(I18n.Changed, () => {
    if (!disposed) bump()
  })
  connectSubscription(App.LocaleChanged, () => {
    if (!disposed) bump()
  })

  ctx.Disposing.Connect(() => {
    disposed = true
    if (eventTask) task.cancel(eventTask)
    if (pollTask) task.cancel(pollTask)
    for (const handle of subscriptions.splice(0)) {
      try {
        handle.Disconnect()
      } catch {}
    }
  })

  connectSubscription(Server.OnEvent("session.execution.succeeded"), () => {
    if (disposed) return
    if (eventTask) task.cancel(eventTask)
    eventTask = task.delay(1.5, () => {
      if (!disposed && !state.loading && !state.refreshing) void load(false)
    })
  })

  pollTask = task.spawn(async () => {
    while (!disposed) {
      await task.wait(refreshSeconds)
      if (disposed) break
      if (!state.loading && !state.refreshing) await load(false)
    }
  })

  void load(false)
})
