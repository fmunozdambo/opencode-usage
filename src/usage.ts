export interface WindowInfo {
  id: string
  label: string
  percent: number
  status: string
  resetsAt?: string
  limitUsd?: number
  usedUsd?: number
  remainingUsd?: number
}

export interface UsageInfo {
  ok: boolean
  error?: string
  windows: WindowInfo[]
}

export interface BalanceInfo {
  ok: boolean
  error?: string
  availableUsd?: number
  balanceUsd?: number
  creditLimitUsd?: number
  billingMode?: string
  mode?: string
}

export interface PlanInfo {
  ok: boolean
  error?: string
  termEndsAt?: string
  useBalance?: boolean
  cancelAtPeriodEnd?: boolean
  resumability?: string
  product?: string
  renewalProduct?: string
  currency?: string
}

export interface UsageSnapshot {
  ok: boolean
  fetchedAt: number
  error?: string
  usage: UsageInfo
  balance: BalanceInfo
  plan: PlanInfo
}

export const USAGE_URL = "https://opencode.ai/zen/go/v1/usage"
export const GO_STATUS_URL = "https://opencode.ai/console/api/go/status"
export const BILLING_URL = "https://opencode.ai/console/api/billing/status"

const MICRO_CENTS_PER_USD = 100_000_000

const WINDOWS = [
  { id: "rolling", label: "5h", meter: "fiveHour" },
  { id: "weekly", label: "wk", meter: "week" },
  { id: "monthly", label: "mo", meter: "month" },
] as const

interface JsonResult {
  ok: boolean
  status?: number
  body?: unknown
  error?: string
}

function messageOf(body: unknown): string | undefined {
  const error = (body as { error?: unknown } | undefined)?.error
  if (typeof error === "string") return error
  if (error && typeof error === "object") {
    const detail = error as { message?: unknown; type?: unknown; code?: unknown }
    if (typeof detail.message === "string") return detail.message
    if (typeof detail.type === "string") return detail.type
    if (typeof detail.code === "string") return detail.code
  }
  if (typeof body === "string" && body.trim().length > 0) return body.trim().slice(0, 160)
  return undefined
}

export function errorMessage(error: unknown): string {
  if (error instanceof Error) {
    return error.name === "AbortError" || error.name === "TimeoutError" ? "request timed out" : error.message
  }
  if (typeof error === "string") return error
  if (error && typeof error === "object") {
    const detail = error as { message?: unknown; type?: unknown }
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

function parseUsd(value: unknown): number | undefined {
  if (value === undefined || value === null || value === "") return undefined
  const parsed = Number(value)
  if (!Number.isFinite(parsed)) return undefined
  return parsed / MICRO_CENTS_PER_USD
}

async function requestJson(
  url: string,
  token: string,
  fetchImpl: typeof fetch,
  timeoutMs: number,
  userAgent: string,
): Promise<JsonResult> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    const response = await fetchImpl(url, {
      method: "GET",
      headers: {
        accept: "application/json",
        authorization: `Bearer ${token}`,
        "user-agent": userAgent,
      },
      signal: controller.signal,
    })
    const text = await response.text()
    let body: unknown
    try {
      body = text ? JSON.parse(text) : {}
    } catch {
      body = undefined
    }
    if (!response.ok) {
      const reason = messageOf(body) ?? `HTTP ${response.status}`
      return {
        ok: false,
        status: response.status,
        body,
        error: response.status === 401 ? `unauthorized (401): ${reason} (missing or expired credential)` : reason,
      }
    }
    if (body === undefined) return { ok: false, status: response.status, error: `non-JSON response (HTTP ${response.status})` }
    return { ok: true, status: response.status, body }
  } catch (error) {
    return { ok: false, error: errorMessage(error) }
  } finally {
    clearTimeout(timer)
  }
}

function parseUsage(body: unknown): UsageInfo {
  const usage = (body as { usage?: Record<string, unknown> } | undefined)?.usage
  if (!usage || typeof usage !== "object") {
    return { ok: false, error: messageOf(body) ?? "unexpected response from the usage endpoint", windows: [] }
  }
  const windows: WindowInfo[] = []
  for (const item of WINDOWS) {
    const raw = usage[item.id] as { status?: unknown; percent?: unknown; resetsAt?: unknown } | undefined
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

interface ParsedGoStatus {
  ok: boolean
  error?: string
  plan: PlanInfo
  meters: Record<string, { limitUsd: number; usedUsd: number; remainingUsd: number; resetsAt?: string }>
}

function parseGoStatus(result: JsonResult): ParsedGoStatus {
  if (!result.ok) {
    return { ok: false, error: result.error, plan: { ok: false, error: result.error }, meters: {} }
  }
  const body = (result.body ?? {}) as Record<string, unknown>
  const plan: PlanInfo = { ok: true }
  if (typeof body.termEndsAt === "string") plan.termEndsAt = body.termEndsAt
  if (typeof body.useBalance === "boolean") plan.useBalance = body.useBalance
  if (typeof body.cancelAtPeriodEnd === "boolean") plan.cancelAtPeriodEnd = body.cancelAtPeriodEnd
  if (typeof body.resumability === "string") plan.resumability = body.resumability
  if (typeof body.product === "string") plan.product = body.product
  if (typeof body.renewalProduct === "string") plan.renewalProduct = body.renewalProduct
  if (typeof body.renewalCurrency === "string") plan.currency = body.renewalCurrency.toUpperCase()

  const meters: ParsedGoStatus["meters"] = {}
  const access = (body.access ?? {}) as { meters?: Record<string, unknown> }
  const rawMeters = access.meters ?? {}
  for (const item of WINDOWS) {
    const meter = rawMeters[item.meter] as Record<string, unknown> | undefined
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

function parseBalance(result: JsonResult): BalanceInfo {
  if (!result.ok) return { ok: false, error: result.error }
  const body = (result.body ?? {}) as Record<string, unknown>
  const availableUsd = parseUsd(body.availableMicroCents)
  const balanceUsd = parseUsd(body.balanceMicroCents)
  if (availableUsd === undefined && balanceUsd === undefined) {
    return { ok: false, error: "billing response had no balance" }
  }
  const balance: BalanceInfo = { ok: true }
  if (availableUsd !== undefined) balance.availableUsd = availableUsd
  if (balanceUsd !== undefined) balance.balanceUsd = balanceUsd
  const creditLimitUsd = parseUsd(body.creditLimitMicroCents)
  if (creditLimitUsd !== undefined) balance.creditLimitUsd = creditLimitUsd
  if (typeof body.billingMode === "string") balance.billingMode = body.billingMode
  if (typeof body.mode === "string") balance.mode = body.mode
  return balance
}

export interface FetchSnapshotOptions {
  fetchImpl?: typeof fetch
  timeoutMs?: number
  userAgent?: string
}

export async function fetchSnapshot(token: string, options: FetchSnapshotOptions = {}): Promise<UsageSnapshot> {
  const fetchImpl = options.fetchImpl ?? globalThis.fetch
  const timeoutMs = options.timeoutMs ?? 15_000
  const userAgent = options.userAgent ?? "opencode-usage-panel/0.2.0"

  const [usageResult, goResult, billingResult] = await Promise.all([
    requestJson(USAGE_URL, token, fetchImpl, timeoutMs, userAgent),
    requestJson(GO_STATUS_URL, token, fetchImpl, timeoutMs, userAgent),
    requestJson(BILLING_URL, token, fetchImpl, timeoutMs, userAgent),
  ])

  let usage = parseUsage(usageResult.body)
  if (!usage.ok) usage = { ok: false, error: usageResult.error ?? usage.error, windows: [] }

  const go = parseGoStatus(goResult)
  const balance = parseBalance(billingResult)

  // If the usage endpoint failed but go/status worked, rebuild the meters from
  // the dollar amounts go/status reports.
  if ((!usage.ok || usage.windows.length === 0) && Object.keys(go.meters).length > 0) {
    const windows: WindowInfo[] = []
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
    ...(ok ? {} : { error: errors.join(" · ") || "usage unavailable" }),
    usage,
    balance,
    plan: go.plan,
  }
}
