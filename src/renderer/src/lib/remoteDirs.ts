// Remote folder listings for suggestions, over the session's SFTP channel. Kept a few seconds so
// typing a name does not ask the server again on every key; failures (no permission, no SFTP)
// are kept too, so they are not retried on every key either.
import type { DirEntry } from '../../../shared/pathComplete'
import { api } from './api'

const TTL_MS = 8000
const MAX_ENTRIES = 2000

interface Cached {
  at: number
  entries: DirEntry[] | null
  pending?: Promise<void>
}

const cache = new Map<string, Cached>()
const homes = new Map<string, string | null | Promise<void>>()

/** The listing if known (null: could not be read), or undefined while unknown; `onReady` is called once it arrives. */
export function listDir(sessionId: string, path: string, onReady: () => void): DirEntry[] | null | undefined {
  const key = `${sessionId}\n${path}`
  const hit = cache.get(key)
  if (hit && !hit.pending && Date.now() - hit.at < TTL_MS) return hit.entries
  if (hit?.pending) {
    void hit.pending.then(onReady)
    return hit.entries ?? undefined
  }
  const entry: Cached = { at: Date.now(), entries: hit?.entries ?? null }
  entry.pending = api.sftp
    .list(sessionId, path)
    .then((res) => {
      entry.entries = res.ok ? res.value.slice(0, MAX_ENTRIES).map((e) => ({ name: e.name, isDir: e.isDir })) : null
    })
    .catch(() => {
      entry.entries = null
    })
    .finally(() => {
      entry.at = Date.now()
      delete entry.pending
      onReady()
    })
  cache.set(key, entry)
  return hit?.entries ?? undefined
}

/** The session user's home folder (asked once), or undefined while unknown. */
export function homeDir(sessionId: string, onReady: () => void): string | null | undefined {
  const h = homes.get(sessionId)
  if (typeof h === 'string' || h === null) return h
  if (h) {
    void h.then(onReady)
    return undefined
  }
  const p = api.sftp
    .home(sessionId)
    .then((res) => void homes.set(sessionId, res.ok ? res.value : null))
    .catch(() => void homes.set(sessionId, null))
    .finally(onReady)
  homes.set(sessionId, p)
  return undefined
}

/** Forget a closed session's listings. */
export function forgetSession(sessionId: string): void {
  homes.delete(sessionId)
  for (const key of cache.keys()) if (key.startsWith(sessionId + '\n')) cache.delete(key)
}
