/**
 * OpenCode Desktop GUI part: OpenCode Go remaining allowance and Console
 * credit balance.
 *
 * Values come from the server part over the `opencode-usage` RPC, so the
 * credential stays on the server. Built-in Desktop `/usage` shows Go
 * percentages; this adds the Console balance and dollar amounts in the
 * sidebar, title bar, panel, and Settings page.
 */
const plugin = require("@opencode/plugin")
const ui = require("@opencode/ui")

const RPC_ID = "opencode-usage"
const WINDOW_ORDER = ["rolling", "weekly", "monthly"]
const WINDOW_NAMES = { rolling: "5-hour", weekly: "Weekly", monthly: "Monthly" }
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]

const CARD = Object.freeze({
  w: "full",
  pad: 12,
  gap: 8,
  fill: "surface-1",
  border: "border-weak",
  borderWidth: 1,
  radius: 8,
})

function isNum(value) {
  return typeof value === "number" && Number.isFinite(value)
}

function money(value) {
  if (!isNum(value)) return "—"
  return `${value < 0 ? "-" : ""}$${Math.abs(value).toFixed(2)}`
}

function leftPercent(window) {
  const used = Number(window?.percent)
  if (!Number.isFinite(used)) return 0
  return Math.max(0, Math.min(100, Math.round(100 - used)))
}

function usedPercent(window) {
  const used = Number(window?.percent)
  return Number.isFinite(used) ? used : 0
}

function isLimited(window) {
  const status = String(window?.status ?? "")
  return usedPercent(window) >= 100 || status === "rate-limited" || status === "limit_reached"
}

function toneForWindow(window) {
  if (isLimited(window)) return "danger"
  if (usedPercent(window) >= 80) return "warning"
  return "success"
}

function toneForBalance(available) {
  if (!isNum(available)) return "neutral"
  if (available <= 0) return "danger"
  if (available < 5) return "warning"
  return "success"
}

function toneColor(tone) {
  if (tone === "danger") return "status-danger"
  if (tone === "warning") return "status-warning"
  if (tone === "success") return "status-success"
  return "text-base"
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

function monthlyWindow(snapshot) {
  if (!snapshot || !snapshot.usage || !snapshot.usage.ok) return undefined
  const windows = orderedWindows(snapshot.usage.windows)
  return windows.find((item) => item.id === "monthly")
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

function formatReset(iso) {
  const ms = Date.parse(iso)
  if (!Number.isFinite(ms)) return String(iso ?? "")
  const date = new Date(ms)
  const hh = String(date.getHours()).padStart(2, "0")
  const mm = String(date.getMinutes()).padStart(2, "0")
  return `${MONTHS[date.getMonth()]} ${date.getDate()}, ${hh}:${mm}`
}

function formatTime(ms) {
  if (!isNum(ms)) return ""
  const date = new Date(ms)
  return `${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`
}

function compactSummary(snapshot) {
  if (!snapshot) return ""
  const parts = []
  if (snapshot.balance && snapshot.balance.ok) {
    const available = balanceValue(snapshot.balance)
    if (isNum(available)) parts.push(money(available))
  }
  if (snapshot.usage && snapshot.usage.ok) {
    const monthly = monthlyWindow(snapshot)
    if (monthly && isNum(monthly.remainingUsd)) parts.push(`Go ${money(monthly.remainingUsd)}`)
  }
  return parts.join(" · ")
}

function unwrapRpc(value) {
  let current = value
  for (let depth = 0; depth < 3; depth += 1) {
    if (!current || typeof current !== "object") return current
    if ("output" in current) {
      current = current.output
      continue
    }
    if (current.data && typeof current.data === "object" && "output" in current.data) {
      current = current.data.output
      continue
    }
    return current
  }
  return current
}

function rpcFailure(response) {
  const body = response.json
  if (body && typeof body === "object") {
    if (typeof body.message === "string" && body.message.length > 0) return body.message
    if (typeof body.type === "string" && body.type.length > 0) return body.type
  }
  if (typeof response.error === "string" && response.error.length > 0) return response.error
  const text = typeof response.text === "string" ? response.text.trim() : ""
  if (text.length > 0) return text.slice(0, 200)
  return `RPC failed (${response.status})`
}

module.exports = plugin.defineWindow((ctx) => {
  const Server = ctx.GetService("Server")
  const Servers = ctx.GetService("Servers")
  const Layout = ctx.GetService("Layout")
  const Toast = ctx.GetService("Toast")
  const Theme = ctx.GetService("Theme")
  const App = ctx.GetService("App")
  const Sessions = ctx.GetService("Sessions")

  const changed = ctx.CreateSignal()
  const options = ctx.options ?? {}
  const configured = Number(options.refreshSeconds ?? 60)
  const refreshSeconds = Number.isFinite(configured) && configured > 0 ? Math.max(15, configured) : 60

  let state = { loading: true, refreshing: false, snapshot: undefined, error: undefined }
  let disposed = false
  let attempt = 0
  let titlebarContribution
  let pollTask
  let eventTask

  function presentationVersion() {
    const theme = Theme.Current()
    return `${theme.id}|${theme.scheme}|${App.Locale()}`
  }

  function version() {
    return `${changed.Version()}|${presentationVersion()}`
  }

  function bump() {
    changed.Fire()
    if (titlebarContribution) titlebarContribution.Refresh()
  }

  async function rpcCall(method, input) {
    const targets = []
    const current = Servers.Current()
    if (current) targets.push({ server: current })
    if (!targets.some((item) => item.server === "local")) targets.push({ server: "local" })

    let lastError = "usage RPC unavailable"
    for (const target of targets) {
      let response
      try {
        response = await Server.RpcAsync(RPC_ID, method, input, target)
      } catch (error) {
        lastError = errorText(error)
        continue
      }
      if (response.ok) {
        const value = unwrapRpc(response.json)
        if (value && typeof value === "object") return value
        throw new Error("usage RPC returned no result")
      }
      lastError = rpcFailure(response)
      if (response.status !== 404) break
    }
    throw new Error(lastError)
  }

  async function load(force) {
    const mine = ++attempt
    state = { snapshot: state.snapshot, loading: !state.snapshot, refreshing: force, error: state.error }
    bump()
    try {
      const snapshot = await rpcCall(force ? "refresh" : "usage", {})
      if (disposed || mine !== attempt) return false
      state = {
        loading: false,
        refreshing: false,
        snapshot,
        error: snapshot && snapshot.ok === false ? snapshot.error ?? "Usage unavailable" : undefined,
      }
      bump()
      return true
    } catch (error) {
      if (disposed || mine !== attempt) return false
      state = {
        loading: false,
        refreshing: false,
        snapshot: state.snapshot,
        error: errorText(error),
      }
      bump()
      return false
    }
  }

  async function refreshWithToast() {
    const ok = await load(true)
    const snapshot = state.snapshot
    const summary = compactSummary(snapshot)
    if (ok && snapshot) {
      const failed = snapshot.ok === false
      Toast.Show({
        title: "OpenCode Usage",
        description: failed ? shortError(state.error ?? "Usage unavailable", 300) : summary || "Updated",
        variant: failed ? "error" : "success",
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

  function renderSidebar(view) {
    return view.Memo("opencode-usage-sidebar", version(), () => {
      const snapshot = state.snapshot
      const children = [
        ui.row({ w: "full", align: "center", justify: "between", gap: 6 }, [
          ui.row({ align: "center", gap: 6 }, [
            ui.icon("dollar", { size: 14, color: "icon-weak" }),
            ui.text("OpenCode Usage", { size: 12, weight: "semibold", color: "text-weak" }),
          ]),
          ui.iconButton({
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

      if (!snapshot) {
        if (state.error) {
          children.push(ui.text(shortError(state.error, 80), { size: 12, color: "status-danger", wrap: true }))
        } else {
          children.push(ui.text("Loading usage and balance…", { size: 12, color: "text-weaker" }))
        }
        return ui.col(CARD, children)
      }

      const available = balanceValue(snapshot.balance)
      if (snapshot.balance && snapshot.balance.ok && isNum(available)) {
        const tone = toneForBalance(available)
        children.push(
          ui.row({ w: "full", align: "center", justify: "between", gap: 8 }, [
            ui.text("Console balance", { size: 12, color: "text-weak" }),
            ui.text(money(available), { size: 14, weight: "semibold", tabular: true, color: toneColor(tone) }),
          ]),
        )
      } else if (snapshot.balance && snapshot.balance.error) {
        children.push(
          ui.text(`Balance: ${shortError(snapshot.balance.error, 60)}`, { size: 11, color: "status-danger", wrap: true }),
        )
      }

      const monthly = monthlyWindow(snapshot)
      if (snapshot.usage && snapshot.usage.ok && monthly) {
        const tone = toneForWindow(monthly)
        const amount = isNum(monthly.remainingUsd)
          ? `${money(monthly.remainingUsd)} left`
          : `${leftPercent(monthly)}% left`
        children.push(
          ui.row({ w: "full", align: "center", justify: "between", gap: 8 }, [
            ui.text("Go plan", { size: 12, color: "text-weak" }),
            ui.text(amount, { size: 13, weight: "semibold", tabular: true, color: toneColor(tone) }),
          ]),
        )
        if (isNum(monthly.remainingUsd) && isNum(monthly.limitUsd) && monthly.limitUsd > 0) {
          children.push(
            ui.progressBar({
              value: Math.max(0, Math.min(monthly.limitUsd, monthly.remainingUsd)),
              max: monthly.limitUsd,
              tone,
              height: 4,
              label: "Go monthly remaining",
            }),
          )
        }
      } else if (snapshot.usage && snapshot.usage.error) {
        children.push(
          ui.text(`Go: ${shortError(snapshot.usage.error, 60)}`, { size: 11, color: "status-danger", wrap: true }),
        )
      }

      if (state.error && snapshot.ok !== false) {
        children.push(ui.text(`Refresh failed: ${shortError(state.error, 60)}`, { size: 11, color: "status-warning", wrap: true }))
      }

      return ui.col(CARD, children)
    })
  }

  function renderBalanceCard(view, snapshot) {
    const balance = snapshot.balance
    if (!balance) return null
    if (!balance.ok) {
      return ui.col(CARD, [
        ui.text("Console balance", { size: 12, weight: "semibold", color: "text-weak" }),
        ui.text(shortError(balance.error ?? "Unavailable", 120), { size: 13, color: "status-danger", wrap: true }),
      ])
    }
    const available = balanceValue(balance)
    const tone = toneForBalance(available)
    const header = [
      ui.col({ gap: 2 }, [
        ui.text("Console balance", { size: 12, color: "text-weak" }),
        ui.text(money(available), { size: 22, weight: "semibold", tabular: true, color: toneColor(tone) }),
      ]),
    ]
    if (isNum(balance.creditLimitUsd) && balance.creditLimitUsd > 0) {
      header.push(ui.badge({ text: `credit limit ${money(balance.creditLimitUsd)}`, variant: "neutral" }))
    }
    const children = [ui.row({ w: "full", align: "center", justify: "between", gap: 12 }, header)]
    const mode = [balance.billingMode, balance.mode].filter(Boolean).join(" · ")
    if (mode) children.push(ui.text(mode, { size: 12, color: "text-weaker" }))
    return ui.col(CARD, children)
  }

  function renderGoCard(view, snapshot) {
    const usage = snapshot.usage
    if (!usage) return null
    if (!usage.ok) {
      return ui.col(CARD, [
        ui.text("OpenCode Go", { size: 12, weight: "semibold", color: "text-weak" }),
        ui.text(shortError(usage.error ?? "Unavailable", 120), { size: 13, color: "status-danger", wrap: true }),
      ])
    }
    const windows = orderedWindows(usage.windows)
    const monthly = windows.find((item) => item.id === "monthly")
    const children = [ui.text("OpenCode Go", { size: 12, weight: "semibold", color: "text-weak" })]

    if (monthly && isNum(monthly.remainingUsd)) {
      const tone = toneForWindow(monthly)
      children.push(
        ui.row({ w: "full", align: "center", gap: 6 }, [
          ui.text(money(monthly.remainingUsd), {
            size: 22,
            weight: "semibold",
            tabular: true,
            color: toneColor(tone),
          }),
          ui.text(isNum(monthly.limitUsd) ? `left of ${money(monthly.limitUsd)}` : "left", {
            size: 12,
            color: "text-weak",
          }),
        ]),
      )
      if (isNum(monthly.limitUsd) && monthly.limitUsd > 0) {
        children.push(
          ui.progressBar({
            value: Math.max(0, Math.min(monthly.limitUsd, monthly.remainingUsd)),
            max: monthly.limitUsd,
            tone,
            height: 6,
            label: "Go monthly remaining",
          }),
        )
      }
    }

    const now = Date.now()
    for (const window of windows) {
      const tone = toneForWindow(window)
      const amount = isNum(window.remainingUsd)
        ? `${money(window.remainingUsd)} left${isNum(window.limitUsd) ? ` of ${money(window.limitUsd)}` : ""}`
        : `${leftPercent(window)}% left`
      const reset = window.resetsAt ? `resets in ${countdown(window.resetsAt, now)}` : ""
      const right = []
      if (reset) right.push(ui.text(reset, { size: 12, color: "text-weaker" }))
      right.push(ui.text(amount, { size: 12, weight: "medium", tabular: true, color: toneColor(tone) }))
      children.push(
        ui.row({ w: "full", align: "center", justify: "between", gap: 8 }, [
          ui.text(WINDOW_NAMES[window.id] ?? window.label ?? String(window.id), { size: 12, color: "text-weak" }),
          ui.row({ align: "center", gap: 8 }, right),
        ]),
      )
    }

    const plan = snapshot.plan
    if (plan && plan.ok) {
      const parts = []
      if (plan.termEndsAt) parts.push(`renews ${formatReset(plan.termEndsAt)}`)
      if (typeof plan.useBalance === "boolean") parts.push(`extra usage ${plan.useBalance ? "on" : "off"}`)
      if (parts.length > 0) children.push(ui.text(parts.join(" · "), { size: 12, color: "text-weaker" }))
    }

    return ui.col(CARD, children)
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
          ui.text(`Updated ${formatTime(snapshot.fetchedAt)}`, { size: 12, color: "text-weaker", tabular: true }),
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
            ui.text("OpenCode Usage", { size: 16, weight: "semibold", color: "text-strong" }),
            ui.text("OpenCode Go remaining allowance and Console credit balance", {
              size: 12,
              color: "text-weak",
            }),
          ]),
          ui.row({ align: "center", gap: 8 }, headerActions),
        ]),
      )

      if (!snapshot) {
        if (state.error) {
          children.push(
            ui.col(CARD, [
              ui.text("Usage unavailable", { size: 13, weight: "semibold", color: "status-danger" }),
              ui.text(shortError(state.error, 240), { size: 12, color: "text-weak", wrap: true }),
            ]),
          )
        } else {
          children.push(
            ui.col(CARD, [ui.text("Loading usage and balance…", { size: 13, color: "text-weak" })]),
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
        if (!balanceCard && !goCard && snapshot.error) {
          children.push(
            ui.col(CARD, [
              ui.text(shortError(snapshot.error, 240), { size: 13, color: "status-danger", wrap: true }),
            ]),
          )
        }
      }

      children.push(
        ui.text("Reads the active OpenCode Console sign-in on the local server. Nothing is stored by this plugin.", {
          size: 11,
          color: "text-weaker",
          wrap: true,
        }),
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
    at: "sidebar.section",
    order: 60,
    render: (view) => renderSidebar(view),
  })

  titlebarContribution = ctx.AddTitlebarItem({
    id: "summary",
    alwaysInTitlebar: true,
    show: () => {
      const summary = compactSummary(state.snapshot)
      if (!summary) return null
      return {
        label: summary,
        title: "OpenCode Usage — open balance and Go allowance",
        icon: "dollar",
        busy: state.refreshing,
      }
    },
    run: () => openUsage(),
  })

  ctx.AddPanel({
    id: "usage",
    title: "Usage & Balance",
    description: "OpenCode Go remaining allowance and Console credit balance",
    icon: "dollar",
    width: 400,
    order: 80,
    mobile: { title: "Usage", order: 80, kind: "tab", icon: "dollar", cached: true },
    render: (view) => renderOverview(view, { key: "opencode-usage-overview-panel", pad: 16, scroll: true }),
  })

  ctx.AddSettingsPage({
    id: "opencode-usage",
    title: "OpenCode Usage",
    description: "OpenCode Go remaining allowance and Console credit balance",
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
    description: "Open the OpenCode Go remaining allowance and Console balance",
    keywords: "go balance credits usage console billing",
    group: "OpenCode Usage",
    run: () => openUsage(),
  })

  ctx.AddCommand({
    id: "refresh",
    title: "OpenCode Usage: Refresh usage & balance",
    description: "Refetch the OpenCode Go allowance and Console balance",
    group: "OpenCode Usage",
    run: async () => {
      await refreshWithToast()
    },
  })

  ctx.Disposing.Connect(() => {
    disposed = true
    if (eventTask) task.cancel(eventTask)
    if (pollTask) task.cancel(pollTask)
  })

  Server.OnEvent("session.execution.succeeded").Connect(() => {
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
