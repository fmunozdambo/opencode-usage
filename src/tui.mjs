/**
 * TUI part: OpenCode Go remaining dollars + Console balance.
 *
 * Built-in `/usage` already covers the Go percentage windows, so this part
 * stays limited to what `/usage` does not show: the Go plan's remaining USD
 * amount and the Console credit balance.
 */
import { Plugin, usePlugin } from "@opencode/plugin/tui"
import { jsx } from "@opentui/solid/jsx-runtime"
import { Show, createSignal } from "solid-js"
import { UsageRpc } from "./rpc.ts"

const [state, setState] = createSignal({ loading: true })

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

function monthlyWindow(snapshot) {
  if (!snapshot?.usage?.ok) return undefined
  const windows = Array.isArray(snapshot.usage.windows) ? snapshot.usage.windows : []
  return windows.find((item) => item && item.id === "monthly")
}

function usedPercent(window) {
  const used = Number(window?.percent)
  return Number.isFinite(used) ? used : 0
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
  if (snapshot.usage?.ok) {
    const monthly = monthlyWindow(snapshot)
    if (monthly && typeof monthly.remainingUsd === "number") {
      parts.push(`Go ${fmtUsd(monthly.remainingUsd)} left`)
    }
  }
  const balance = snapshot.balance
  if (balance?.ok) {
    const available = balance.availableUsd ?? balance.balanceUsd
    if (typeof available === "number") parts.push(fmtUsd(available))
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

function Panel(props) {
  const context = usePlugin()
  const theme = () => context.theme
  const snapshot = () => state().snapshot
  const monthly = () => monthlyWindow(snapshot())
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
                  return [
                    jsx("box", {
                      flexDirection: "row",
                      get children() {
                        return [
                          jsx("text", {
                            get fg() {
                              return theme().text.muted
                            },
                            children: "Go plan",
                          }),
                          jsx("text", {
                            get fg() {
                              return colorFor(monthly(), theme())
                            },
                            get children() {
                              const item = monthly()
                              if (!item) return ""
                              return typeof item.remainingUsd === "number"
                                ? ` ${fmtUsd(item.remainingUsd)} left`
                                : ` ${100 - Math.round(usedPercent(item))}% left`
                            },
                          }),
                          jsx("text", {
                            get fg() {
                              return theme().text.faint
                            },
                            get children() {
                              const item = monthly()
                              return item && typeof item.limitUsd === "number"
                                ? ` of ${fmtUsd(item.limitUsd)}`
                                : ""
                            },
                          }),
                        ]
                      },
                    }),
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
    if (usedPercent(monthlyWindow(snapshot)) >= 80) return theme().text.feedback.warning.base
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

    void poll(false)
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
      clearInterval(pollTimer)
      stopEvent?.()
    }
  },
})
