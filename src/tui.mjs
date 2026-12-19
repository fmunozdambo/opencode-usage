/**
 * TUI part: OpenCode Go usage windows (5-hour, weekly, monthly) and Console
 * balance.
 *
 * Each Go window is shown as a used-percentage progress bar with its reset
 * countdown, alongside the Console credit balance.
 */
import { Plugin, usePlugin } from "@opencode/plugin/tui"
import { jsx } from "@opentui/solid/jsx-runtime"
import { Show, createSignal } from "solid-js"
import { UsageRpc } from "./rpc.ts"

const [state, setState] = createSignal({ loading: true })

const WINDOW_ORDER = ["rolling", "weekly", "monthly"]
const WINDOW_NAMES = { rolling: "5-hour", weekly: "Weekly", monthly: "Monthly" }
const WINDOW_SHORT = { rolling: "5h", weekly: "wk", monthly: "mo" }

function errorText(error) {
  if (error instanceof Error) return error.message
  if (typeof error === "string") return error
  if (error && typeof error === "object") {
    const detail = error
    if (typeof detail.message === "string" && detail.message.length > 0) return detail.message
    if (typeof detail.type === "string" && detail.type.length > 0) return detail.type
    try {
      return JSON.stringify(error)
    } catch {
      return String(error)
    }
  }
  return String(error)
}

function shortError(value, max = 42) {
  const text = String(value ?? "").replace(/\s+/g, " ").trim()
  if (text.length <= max) return text
  return `${text.slice(0, max - 1)}…`
}

function fmtUsd(value) {
  if (typeof value !== "number" || !Number.isFinite(value)) return "—"
  const negative = value < 0
  const fixed = Math.abs(value).toFixed(2)
  return `${negative ? "-" : ""}$${fixed}`
}

function orderedWindows(snapshot) {
  if (!snapshot?.usage?.ok) return []
  const list = Array.isArray(snapshot.usage.windows) ? snapshot.usage.windows : []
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

function usedPercent(window) {
  const used = Number(window?.percent)
  return Number.isFinite(used) ? Math.max(0, used) : 0
}

function barPercent(window) {
  return Math.max(0, Math.min(100, usedPercent(window)))
}

function percentText(window) {
  return `${Math.round(usedPercent(window))}% used`
}

function progressBar(percent, width = 12) {
  const filled = Math.round((Math.max(0, Math.min(100, percent)) / 100) * width)
  return `${"█".repeat(filled)}${"░".repeat(width - filled)}`
}

function countdown(iso, now = Date.now()) {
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

function isLimited(window) {
  const status = String(window?.status ?? "")
  return usedPercent(window) >= 100 || status === "rate-limited" || status === "limit_reached"
}

function colorFor(window, theme) {
  const feedback = theme?.text?.feedback
  if (isLimited(window)) return feedback?.error?.base ?? theme?.text?.base
  if (usedPercent(window) >= 80) return feedback?.warning?.base ?? theme?.text?.base
  return feedback?.success?.base ?? theme?.text?.base
}

function balanceColor(balance, theme) {
  const feedback = theme?.text?.feedback
  const available = balance?.availableUsd ?? balance?.balanceUsd
  if (typeof available !== "number") return theme?.text?.base
  if (available <= 0) return feedback?.error?.base ?? theme?.text?.base
  if (available < 5) return feedback?.warning?.base ?? theme?.text?.base
  return feedback?.success?.base ?? theme?.text?.base
}

function compact(snapshot) {
  if (!snapshot) return ""
  const parts = []
  const balance = snapshot.balance
  if (balance?.ok) {
    const available = balance.availableUsd ?? balance.balanceUsd
    if (typeof available === "number") parts.push(fmtUsd(available))
  }
  if (snapshot.usage?.ok) {
    for (const window of orderedWindows(snapshot)) {
      const short = WINDOW_SHORT[window.id] ?? window.label ?? String(window.id)
      parts.push(`${short} ${Math.round(usedPercent(window))}%`)
    }
  }
  return parts.join(" · ")
}

function providerAllowed(context) {
  try {
    const selected = context.ui?.model?.current?.()
    const provider = selected?.providerID
    if (!provider) return true
    return provider === "opencode" || provider === "opencode-go" || String(provider).startsWith("opencode-")
  } catch {
    return true
  }
}

function WindowRow(props) {
  const context = usePlugin()
  const theme = () => context.theme
  const item = () => props.window

  return jsx("box", {
    flexDirection: "column",
    get children() {
      const window = item()
      const name = WINDOW_NAMES[window.id] ?? window.label ?? String(window.id)
      const tone = colorFor(window, theme())
      const reset = window.resetsAt ? `  resets in ${countdown(window.resetsAt)}` : ""
      return [
        jsx("box", {
          flexDirection: "row",
          get children() {
            return [
              jsx("text", {
                get fg() {
                  return theme().text.muted
                },
                children: name.padEnd(7),
              }),
              jsx("text", {
                get fg() {
                  return tone
                },
                children: ` ${progressBar(barPercent(window))} `,
              }),
              jsx("text", {
                get fg() {
                  return tone
                },
                children: percentText(window),
              }),
            ]
          },
        }),
        ...(reset
          ? [
              jsx("text", {
                get fg() {
                  return theme().text.faint
                },
                children: reset,
              }),
            ]
          : []),
      ]
    },
  })
}

function Panel(props) {
  const context = usePlugin()
  const theme = () => context.theme
  const snapshot = () => state().snapshot
  const balance = () => snapshot()?.balance
  const topError = () => state().error ?? (snapshot() && snapshot().ok === false ? snapshot().error : undefined)
  const headerTail = () => {
    if (!props.collapsed) return ""
    const summary = compact(snapshot())
    return summary ? ` · ${summary}` : ""
  }

  return jsx("box", {
    flexDirection: "column",
    get children() {
      return [
        jsx("box", {
          flexDirection: "row",
          onMouseDown: props.onToggle,
          get children() {
            return [
              jsx("text", {
                get fg() {
                  return theme().text.muted
                },
                children: props.collapsed ? "▸ " : "▾ ",
              }),
              jsx("text", {
                get fg() {
                  return theme().text.base
                },
                children: "OpenCode Usage",
              }),
              jsx("text", {
                get fg() {
                  return theme().text.faint
                },
                get children() {
                  return headerTail()
                },
              }),
            ]
          },
        }),
        jsx(Show, {
          get when() {
            return !props.collapsed
          },
          get children() {
            return [
              jsx(Show, {
                get when() {
                  return state().loading && !snapshot()
                },
                get children() {
                  return jsx("text", {
                    get fg() {
                      return theme().text.faint
                    },
                    children: "Loading…",
                  })
                },
              }),
              jsx(Show, {
                get when() {
                  return topError()
                },
                get children() {
                  return jsx("text", {
                    get fg() {
                      return theme().text.feedback.error.base
                    },
                    get children() {
                      return shortError(topError())
                    },
                  })
                },
              }),
              jsx(Show, {
                get when() {
                  return snapshot()?.usage?.ok
                },
                get children() {
                  const windows = orderedWindows(snapshot())
                  if (windows.length === 0) {
                    return jsx("text", {
                      get fg() {
                        return theme().text.feedback.error.base
                      },
                      children: "Go: no usage windows returned",
                    })
                  }
                  return [
                    jsx("text", {
                      get fg() {
                        return theme().text.muted
                      },
                      children: "OpenCode Go",
                    }),
                    ...windows.map((window) => jsx(WindowRow, { window })),
                  ]
                },
              }),
              jsx(Show, {
                get when() {
                  return snapshot()?.usage && !snapshot().usage.ok && snapshot().usage.error
                },
                get children() {
                  return jsx("text", {
                    get fg() {
                      return theme().text.feedback.error.base
                    },
                    get children() {
                      return `Go: ${shortError(snapshot()?.usage?.error, 36)}`
                    },
                  })
                },
              }),
              jsx("text", {
                get fg() {
                  return theme().text.faint
                },
                children: "─".repeat(28),
              }),
              jsx(Show, {
                get when() {
                  return balance()?.ok
                },
                get children() {
                  return jsx("box", {
                    flexDirection: "row",
                    get children() {
                      return [
                        jsx("text", {
                          get fg() {
                            return theme().text.muted
                          },
                          children: "Console balance",
                        }),
                        jsx("text", {
                          get fg() {
                            return balanceColor(balance(), theme())
                          },
                          get children() {
                            const info = balance()
                            const available = info?.availableUsd ?? info?.balanceUsd
                            return ` ${fmtUsd(available)}`
                          },
                        }),
                      ]
                    },
                  })
                },
              }),
              jsx(Show, {
                get when() {
                  return balance() && !balance().ok && balance().error
                },
                get children() {
                  return jsx("text", {
                    get fg() {
                      return theme().text.faint
                    },
                    get children() {
                      return `Balance: ${shortError(balance()?.error, 32)}`
                    },
                  })
                },
              }),
            ]
          },
        }),
      ]
    },
  })
}

function Footer() {
  const context = usePlugin()
  const theme = () => context.theme
  const line = () => compact(state().snapshot)
  const color = () => {
    const snapshot = state().snapshot
    if (!snapshot?.ok) return theme().text.feedback.error.base
    const windows = orderedWindows(snapshot)
    if (windows.some(isLimited)) return theme().text.feedback.error.base
    if (windows.some((window) => usedPercent(window) >= 80)) return theme().text.feedback.warning.base
    return theme().text.muted
  }

  return jsx(Show, {
    get when() {
      return line() && providerAllowed(context)
    },
    get children() {
      return jsx("box", {
        flexDirection: "row",
        paddingLeft: 1,
        get children() {
          return [
            jsx("text", {
              get fg() {
                return color()
              },
              get children() {
                return line()
              },
            }),
            jsx("text", {
              get fg() {
                return theme().text.faint
              },
              children: " · ",
            }),
          ]
        },
      })
    },
  })
}

export default Plugin.define({
  id: "opencode-usage.tui",
  setup(context) {
    const configured = Number(context.options?.refreshSeconds ?? 60)
    const seconds = Number.isFinite(configured) && configured > 0 ? Math.max(15, configured) : 60
    const intervalMs = seconds * 1000

    const [ui, updateUI] = context.storage.store("panel", { initial: { collapsed: false } })
    const toggle = () =>
      void updateUI((draft) => {
        draft.collapsed = !draft.collapsed
      })

    let disposed = false
    let eventTimer
    let retryTimer

    function currentError() {
      const current = state()
      return current.error ?? (current.snapshot?.ok === false ? current.snapshot?.error : undefined)
    }

    async function poll(force) {
      try {
        const client = context.client.rpc(UsageRpc)
        const result = force ? await client.refresh({}) : await client.usage({})
        if (disposed) return false
        setState({
          loading: false,
          snapshot: result,
          error: result?.ok === false ? (result.error ?? result.usage?.error ?? "usage unavailable") : undefined,
        })
        return true
      } catch (error) {
        if (disposed) return false
        setState((previous) => ({
          ...previous,
          loading: false,
          error: errorText(error),
        }))
        return false
      }
    }

    async function pollWithRetry(remaining) {
      const ok = await poll(false)
      if (!ok && !disposed && remaining > 0) {
        retryTimer = setTimeout(() => void pollWithRetry(remaining - 1), 1500)
      }
      return ok
    }

    context.keymap.layer(() => ({
      mode: "global",
      commands: [
        {
          id: "opencode-usage.refresh",
          title: "Refresh OpenCode usage (toast)",
          group: "OpenCode Usage",
          palette: true,
          run: async () => {
            const ok = await poll(true)
            const snapshot = state().snapshot
            const summary = !ok
              ? (currentError() ?? "usage unavailable")
              : compact(snapshot) || snapshot?.error || "usage unavailable"
            context.ui.toast.show({
              title: "OpenCode Usage",
              message: summary,
              variant: ok && snapshot?.ok ? "info" : "error",
            })
          },
        },
        {
          id: "opencode-usage.toggle",
          title: "Collapse or expand OpenCode usage",
          group: "OpenCode Usage",
          palette: true,
          run: () => toggle(),
        },
      ],
    }))

    let stopEvent
    try {
      stopEvent = context.data.on("session.execution.succeeded", () => {
        clearTimeout(eventTimer)
        eventTimer = setTimeout(() => void poll(false), 1500)
      })
    } catch {
      // Event bus unavailable; the poll timer still refreshes.
    }

    void pollWithRetry(3)
    const pollTimer = setInterval(() => void poll(false), intervalMs)

    context.ui.slot({
      append: "sidebar.content",
      render: () =>
        jsx(Panel, {
          get collapsed() {
            return ui.collapsed
          },
          onToggle: toggle,
        }),
    })
    context.ui.slot({ append: "home.footer.status", render: () => jsx(Footer) })
    context.ui.slot({ append: "prompt.footer.status", render: () => jsx(Footer) })

    return () => {
      disposed = true
      clearTimeout(eventTimer)
      clearTimeout(retryTimer)
      clearInterval(pollTimer)
      stopEvent?.()
    }
  },
})
