/**
 * Desktop data layer for OpenCode Usage.
 *
 * Reads the active Console / OpenCode Go credential from the OpenCode server
 * Desktop uses and calls the read-only usage and billing endpoints from
 * Desktop. The credential stays in memory.
 */

const DEFAULT_CONSOLE_SERVER = "https://opencode.ai/console"
const INTEGRATIONS = ["opencode", "opencode-go"]
const USER_AGENT = "opencode-usage-desktop/0.5.5"
const TIMEOUT_SECONDS = 15
const MICRO_CENTS_PER_USD = 100_000_000

const WINDOWS = [
  { id: "rolling", label: "5h", meter: "fiveHour" },
  { id: "weekly", label: "wk", meter: "week" },
  { id: "monthly", label: "mo", meter: "month" },
]

function isNum(value) {
  return typeof value === "number" && Number.isFinite(value)
}

function errorMessage(error) {
  if (error instanceof Error) {
    return error.name === "AbortError" || error.name === "TimeoutError" ? "request timed out" : error.message
  }
  if (typeof error === "string") return error
  if (error && typeof error === "object") {
    const detail = error
    if (typeof detail.message === "string" && detail.message.length > 0) {
      return typeof detail.type === "string" && detail.type.length > 0
        ? `${detail.type}: ${detail.message}`
        : detail.message
    }
    if (typeof detail.type === "string" && detail.type.length > 0) return detail.type
    try {
      return JSON.stringify(error) ?? String(error)
    } catch {
      return String(error)
    }
  }
  return String(error)
}

function messageOf(body) {
  const error = body && typeof body === "object" ? body.error : undefined
  if (typeof error === "string") return error
  if (error && typeof error === "object") {
    if (typeof error.message === "string") return error.message
    if (typeof error.type === "string") return error.type
    if (typeof error.code === "string") return error.code
  }
  if (body && typeof body === "object") {
    if (typeof body.message === "string") return body.message
    if (typeof body.type === "string") return body.type
    if (typeof body.error === "string") return body.error
  }
  if (typeof body === "string" && body.trim().length > 0) return body.trim().slice(0, 160)
  return undefined
}

function parseUsd(value) {
  if (value === undefined || value === null || value === "") return undefined
  const parsed = Number(value)
  if (!Number.isFinite(parsed)) return undefined
  return parsed / MICRO_CENTS_PER_USD
}

function parseMaybeJson(text) {
  if (typeof text !== "string" || text.trim().length === 0) return undefined
  try {
    return JSON.parse(text)
  } catch {
    return undefined
  }
}

function credentialObject(entry) {
  let value = entry && typeof entry === "object" ? entry.value : undefined
  if (typeof value === "string") {
    const trimmed = value.trim()
    if (trimmed.length === 0 || !trimmed.startsWith("{")) return null
    try {
      value = JSON.parse(trimmed)
    } catch {
      return null
    }
  }
  return value && typeof value === "object" ? value : null
}

function credentialToken(entry) {
  const raw = entry && typeof entry === "object" ? entry.value : undefined
  let value = raw
  if (typeof value === "string") {
    const trimmed = value.trim()
    if (trimmed.length === 0) return null
    if (trimmed.startsWith("{")) {
      try {
        value = JSON.parse(trimmed)
      } catch {
        return trimmed
      }
    } else {
      return trimmed
    }
  }
  if (!value || typeof value !== "object") return null
  const preferred = value.type === "oauth" ? ["access", "token"] : value.type === "key" ? ["key", "token"] : []
  for (const key of [...preferred, "access", "key", "token", "apiKey", "access_token"]) {
    if (typeof value[key] === "string" && value[key].trim().length > 0) return value[key].trim()
  }
  return null
}

/**
 * Normalize the Console server recorded on a credential, matching OpenCode's
 * ConsoleAccess.server behavior. Credentials default to https://opencode.ai/console.
 */
function consoleTarget(metadata) {
  const configured = metadata && typeof metadata.server === "string" ? metadata.server.trim() : ""
  let server = configured || DEFAULT_CONSOLE_SERVER
  server = server.replace(/^https:\/\/console\.opencode\.ai(?=\/|$)/i, DEFAULT_CONSOLE_SERVER)
  const scheme = /^([a-z][a-z0-9+.-]*):/i.exec(server)
  if (scheme && !/^https?$/i.test(scheme[1])) {
    throw new Error("Unsupported Console server protocol in credential")
  }
  const match = /^(https?):\/\/([^/?#@\s]+)(\/[^?#\s]*)?$/i.exec(server)
  if (!match) throw new Error("Invalid Console server URL in credential")
  const protocol = match[1].toLowerCase()
  const authority = match[2]
  const path = match[3] ? match[3].replace(/\/+$/, "") : ""
  const origin = `${protocol}://${authority}`
  const normalized = `${origin}${path}`
  return {
    server: normalized,
    origin,
    usageUrl: `${origin}/zen/go/v1/usage`,
    goStatusUrl: `${normalized}/api/go/status`,
    billingUrl: `${normalized}/api/billing/status`,
  }
}

/** Keep only OpenCode Console and OpenCode Go credential entries. */
function selectRelevantCredentials(credentials) {
  const list = Array.isArray(credentials) ? credentials : []
  return list.filter((entry) => entry && INTEGRATIONS.includes(entry.integrationID))
}

/**
 * Pick the active Console OAuth credential, falling back to an OpenCode Go key.
 * `credentials` is the `data` array from `GET /api/credential`.
 */
function selectToken(credentials) {
  const list = selectRelevantCredentials(credentials)
  for (const integrationID of INTEGRATIONS) {
    const candidates = list.filter((entry) => entry.integrationID === integrationID)
    if (candidates.length === 0) continue
    const active =
      candidates.find((entry) => entry.active === true) ??
      (candidates.every((entry) => typeof entry.active !== "boolean") ? candidates[0] : undefined)
    if (!active) continue
    const token = credentialToken(active)
    if (!token) continue
    const value = credentialObject(active)
    const metadata = value && value.metadata && typeof value.metadata === "object" ? value.metadata : {}
    const target = consoleTarget(metadata)
    const orgID = typeof metadata.orgID === "string" && metadata.orgID.trim().length > 0 ? metadata.orgID.trim() : undefined
    const connectionID = active.id ?? "active"
    return {
      token,
      source: integrationID,
      identity: `${integrationID}:${connectionID}:${target.server}:${orgID ?? ""}`,
      server: target.server,
      origin: target.origin,
      usageUrl: target.usageUrl,
      goStatusUrl: target.goStatusUrl,
      billingUrl: target.billingUrl,
      orgID,
    }
  }
  return null
}

function hashKey(value) {
  let hash = 2166136261
  for (let i = 0; i < value.length; i += 1) {
    hash ^= value.charCodeAt(i)
    hash = Math.imul(hash, 16777619)
  }
  return (hash >>> 0).toString(36)
}

async function requestJson(Http, url, token, extraHeaders) {
  let response
  try {
    response = await Http.FetchAsync({
      url,
      method: "GET",
      headers: {
        accept: "application/json",
        authorization: `Bearer ${token}`,
        "user-agent": USER_AGENT,
        ...(extraHeaders || {}),
      },
      timeout: TIMEOUT_SECONDS,
    })
  } catch (error) {
    return { ok: false, error: errorMessage(error) }
  }
  if (!response || typeof response !== "object") {
    return { ok: false, error: "empty response from server" }
  }
  const body = response.json !== undefined ? response.json : parseMaybeJson(response.text)
  if (!response.ok) {
    const reason = messageOf(body) ?? (response.status ? `HTTP ${response.status}` : response.error) ?? "request failed"
    return {
      ok: false,
      status: response.status,
      body,
      error:
        response.status === 401
          ? `unauthorized (401): ${reason} (missing or expired credential)`
          : reason,
    }
  }
  if (body === undefined) {
    return {
      ok: false,
      status: response.status,
      error: `non-JSON response${response.status ? ` (HTTP ${response.status})` : ""}`,
    }
  }
  return { ok: true, status: response.status, body }
}

function parseUsage(body) {
  const usage = body && typeof body === "object" ? body.usage : undefined
  if (!usage || typeof usage !== "object") {
    return { ok: false, error: messageOf(body) ?? "unexpected response from the usage endpoint", windows: [] }
  }
  const windows = []
  for (const item of WINDOWS) {
    const raw = usage[item.id]
    if (!raw || typeof raw !== "object") continue
    const percent = Number(raw.percent)
    windows.push({
      id: item.id,
      label: item.label,
      percent: Number.isFinite(percent) ? percent : 0,
      status: typeof raw.status === "string" ? raw.status : "unknown",
      ...(typeof raw.resetsAt === "string" ? { resetsAt: raw.resetsAt } : {}),
    })
  }
  if (windows.length === 0) return { ok: false, error: "usage response had no windows", windows: [] }
  return { ok: true, windows }
}

function parseGoStatus(result) {
  if (!result.ok) {
    return { ok: false, error: result.error, plan: { ok: false, error: result.error }, meters: {} }
  }
  const body = result.body ?? {}
  const plan = { ok: true }
  if (typeof body.termEndsAt === "string") plan.termEndsAt = body.termEndsAt
  if (typeof body.useBalance === "boolean") plan.useBalance = body.useBalance
  if (typeof body.cancelAtPeriodEnd === "boolean") plan.cancelAtPeriodEnd = body.cancelAtPeriodEnd
  if (typeof body.resumability === "string") plan.resumability = body.resumability
  if (typeof body.product === "string") plan.product = body.product
  if (typeof body.renewalProduct === "string") plan.renewalProduct = body.renewalProduct
  if (typeof body.renewalCurrency === "string") plan.currency = body.renewalCurrency.toUpperCase()

  const meters = {}
  const access = body.access && typeof body.access === "object" ? body.access : {}
  const rawMeters = access.meters && typeof access.meters === "object" ? access.meters : {}
  for (const item of WINDOWS) {
    const meter = rawMeters[item.meter]
    if (!meter || typeof meter !== "object") continue
    const limitUsd = parseUsd(meter.limitMicroCents)
    const usedUsd = parseUsd(meter.usedMicroCents)
    if (limitUsd === undefined || usedUsd === undefined) continue
    meters[item.id] = {
      limitUsd,
      usedUsd,
      remainingUsd: Math.max(0, limitUsd - usedUsd),
      ...(typeof meter.resetsAt === "string" ? { resetsAt: meter.resetsAt } : {}),
    }
  }
  return { ok: true, plan, meters }
}

function parseBalance(result) {
  if (!result.ok) return { ok: false, error: result.error }
  const body = result.body ?? {}
  const availableUsd = parseUsd(body.availableMicroCents)
  const balanceUsd = parseUsd(body.balanceMicroCents)
  if (availableUsd === undefined && balanceUsd === undefined) {
    return { ok: false, error: "billing response had no balance" }
  }
  const balance = { ok: true }
  if (availableUsd !== undefined) balance.availableUsd = availableUsd
  if (balanceUsd !== undefined) balance.balanceUsd = balanceUsd
  const creditLimitUsd = parseUsd(body.creditLimitMicroCents)
  if (creditLimitUsd !== undefined) balance.creditLimitUsd = creditLimitUsd
  if (typeof body.billingMode === "string") balance.billingMode = body.billingMode
  if (typeof body.mode === "string") balance.mode = body.mode
  return balance
}

async function fetchSnapshot(Http, credential) {
  const consoleHeaders = credential.orgID ? { "x-org-id": credential.orgID } : undefined
  const usageHeaders = credential.orgID ? { "x-opencode-org-id": credential.orgID } : undefined
  const [usageResult, goResult, billingResult] = await Promise.all([
    requestJson(Http, credential.usageUrl, credential.token, usageHeaders),
    requestJson(Http, credential.goStatusUrl, credential.token, consoleHeaders),
    requestJson(Http, credential.billingUrl, credential.token, consoleHeaders),
  ])

  let usage = parseUsage(usageResult.body)
  if (!usage.ok) usage = { ok: false, error: usageResult.error ?? usage.error, windows: [] }

  const go = parseGoStatus(goResult)
  const balance = parseBalance(billingResult)

  // If the usage endpoint failed but go/status worked, rebuild the meters from
  // the dollar amounts go/status reports.
  if ((!usage.ok || usage.windows.length === 0) && Object.keys(go.meters).length > 0) {
    const windows = []
    for (const item of WINDOWS) {
      const meter = go.meters[item.id]
      if (!meter) continue
      const percent = meter.limitUsd > 0 ? Math.min(999, (meter.usedUsd / meter.limitUsd) * 100) : 0
      windows.push({
        id: item.id,
        label: item.label,
        percent: Math.round(percent * 10) / 10,
        status: percent >= 100 ? "rate-limited" : "ok",
        ...(meter.resetsAt ? { resetsAt: meter.resetsAt } : {}),
        limitUsd: meter.limitUsd,
        usedUsd: meter.usedUsd,
        remainingUsd: meter.remainingUsd,
      })
    }
    if (windows.length > 0) usage = { ok: true, windows }
  }

  // Merge the dollar amounts from go/status into the usage windows.
  if (usage.ok) {
    for (const window of usage.windows) {
      const meter = go.meters[window.id]
      if (!meter) continue
      window.limitUsd = meter.limitUsd
      window.usedUsd = meter.usedUsd
      window.remainingUsd = meter.remainingUsd
      if (!window.resetsAt && meter.resetsAt) window.resetsAt = meter.resetsAt
    }
  } else if (usageResult.error) {
    usage.error = usageResult.error
  }

  const ok = usage.ok || balance.ok
  const errors = [
    !usage.ok && usage.error ? `Go usage: ${usage.error}` : undefined,
    !balance.ok && balance.error ? `Console balance: ${balance.error}` : undefined,
  ].filter(Boolean)

  return {
    ok,
    fetchedAt: Date.now(),
    unauthorized: [usageResult, goResult, billingResult].some((result) => !result.ok && result.status === 401),
    ...(ok ? {} : { error: errors.join(" · ") || "usage unavailable" }),
    usage,
    balance,
    plan: go.plan,
  }
}

module.exports = {
  DEFAULT_CONSOLE_SERVER,
  consoleTarget,
  fetchSnapshot,
  hashKey,
  isNum,
  selectRelevantCredentials,
  selectToken,
}
