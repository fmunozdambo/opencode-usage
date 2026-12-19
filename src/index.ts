import { Plugin } from "@opencode/plugin"
import { UsageRpc } from "./rpc.ts"
import { hashKey, sharedFetcher } from "./shared.ts"
import { fetchSnapshot, type UsageSnapshot } from "./usage.ts"

const INTEGRATIONS = ["opencode", "opencode-go"] as const

interface ResolvedToken {
  token: string
  source: string
  identity: string
}

/**
 * Resolve a bearer token from OpenCode's credential store.
 *
 * The Console sign-in (`opencode`, OAuth) works for both the Go usage endpoint
 * and the Console billing/go-status endpoints. A plain `opencode-go` API key
 * also works for usage, and for billing when the key has billing:read.
 */
async function resolveToken(ctx: any): Promise<ResolvedToken | null> {
  for (const integrationID of INTEGRATIONS) {
    try {
      const connection = await ctx.integration.connection.active(integrationID)
      if (!connection) continue
      const credential = await ctx.integration.connection.resolve(connection)
      if (!credential) continue
      const token =
        credential.type === "oauth"
          ? credential.access
          : credential.type === "key"
            ? credential.key
            : undefined
      if (typeof token === "string" && token.length > 0) {
        const connectionID = connection && typeof connection === "object" && "id" in connection ? String(connection.id) : "active"
        return {
          token,
          source: integrationID,
          identity: `${integrationID}:${connectionID}`,
        }
      }
    } catch {
      // Try the next integration.
    }
  }
  const envKey = process.env.OPENCODE_API_KEY
  if (typeof envKey === "string" && envKey.trim().length > 0) {
    return { token: envKey.trim(), source: "env", identity: "env" }
  }
  return null
}

const fetchShared = sharedFetcher<UsageSnapshot>("snapshot")

export default Plugin.define({
  id: "opencode-usage",
  async setup(ctx) {
    const configured = Number(ctx.options?.refreshSeconds ?? 60)
    const pollSeconds = Number.isFinite(configured) && configured > 0 ? Math.max(15, configured) : 60
    const configuredCache =
      ctx.options?.cacheSeconds === undefined ? 15 : Number(ctx.options.cacheSeconds)
    const cacheSeconds = Number.isFinite(configuredCache) && configuredCache >= 0 ? configuredCache : 15
    const cacheMs = cacheSeconds * 1000

    async function load(force: boolean): Promise<UsageSnapshot> {
      const resolved = await resolveToken(ctx)
      if (!resolved) {
        const error = "No OpenCode Console or OpenCode Go credential found. Run /connect and sign in to OpenCode."
        return {
          ok: false,
          fetchedAt: Date.now(),
          error,
          usage: { ok: false, error, windows: [] },
          balance: { ok: false, error },
          plan: { ok: false, error },
        }
      }
      const cacheKey = `${resolved.identity}:${hashKey(resolved.token)}`
      return fetchShared(cacheKey, cacheMs, force, () => fetchSnapshot(resolved.token))
    }

    await ctx.rpc.register(UsageRpc, {
      usage: async () => load(false),
      refresh: async () => load(true),
    })
  },
})
