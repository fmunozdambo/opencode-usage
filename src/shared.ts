export interface SharedValue {
  ok: boolean
}

export type SharedFetcher<Value extends SharedValue> = (
  key: string,
  ttlMs: number,
  force: boolean,
  fetch: () => Promise<Value>,
) => Promise<Value>

/**
 * `setup` runs once per location, and each location gets a fresh module copy.
 * `globalThis` keeps a single cache and single-flight request across every
 * location and TUI attached to this server process.
 */
export function sharedFetcher<Value extends SharedValue>(name: string): SharedFetcher<Value> {
  const slot = Symbol.for(`opencode-usage-panel.shared.v1.${name}`)
  const store = globalThis as unknown as Record<symbol, SharedFetcher<Value> | undefined>
  return (store[slot] ??= createSharedFetcher<Value>())
}

export function createSharedFetcher<Value extends SharedValue>(
  now: () => number = Date.now,
): SharedFetcher<Value> {
  let cache: { key: string; at: number; value: Value } | undefined
  let inflight: { key: string; promise: Promise<Value> } | undefined

  return async function fetchShared(key, ttlMs, force, fetch) {
    if (!force && cache?.key === key && now() - cache.at < ttlMs) {
      return cache.value
    }
    if (inflight?.key === key) return inflight.promise

    const promise = fetch()
      .then((value) => {
        if (value.ok) cache = { key, at: now(), value }
        return value
      })
      .finally(() => {
        if (inflight?.promise === promise) inflight = undefined
      })

    inflight = { key, promise }
    return promise
  }
}

export function hashKey(value: string): string {
  let hash = 2166136261
  for (let i = 0; i < value.length; i++) {
    hash ^= value.charCodeAt(i)
    hash = Math.imul(hash, 16777619)
  }
  return (hash >>> 0).toString(36)
}
