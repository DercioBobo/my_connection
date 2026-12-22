// Read-only view of this PC's folders for the two-pane file page. Nothing here writes or deletes:
// local files only take part as the source or destination of a transfer.
import { access, readdir, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import type { RemoteEntry } from '../shared/types'

/** '' is the list of drives (Windows) or '/' elsewhere. */
export const ROOTS = ''

export function localHome(): string {
  return homedir()
}

async function drives(): Promise<RemoteEntry[]> {
  if (process.platform !== 'win32') return listLocal('/')
  const letters = 'CDEFGHIJKLMNOPQRSTUVWXYZAB'.split('')
  const found = await Promise.all(
    letters.map(async (l) => {
      const path = `${l}:\\`
      try {
        await access(path)
        return { name: `${l}:`, path, isDir: true, isLink: false, size: 0, mtime: 0, mode: 0 }
      } catch {
        return null
      }
    })
  )
  return found.filter((d) => d !== null)
}

/** Folders first, then files, by name. Entries that cannot be read (system files, no permission) are left out. */
export async function listLocal(path: string): Promise<RemoteEntry[]> {
  if (path === ROOTS) return drives()
  const dirents = await readdir(path, { withFileTypes: true })
  const entries = await Promise.all(
    dirents.map(async (d): Promise<RemoteEntry | null> => {
      const full = join(path, d.name)
      try {
        const st = await stat(full)
        return {
          name: d.name,
          path: full,
          isDir: st.isDirectory(),
          isLink: d.isSymbolicLink(),
          size: st.size,
          mtime: st.mtimeMs,
          mode: 0
        }
      } catch {
        return null
      }
    })
  )
  return entries.filter((e) => e !== null).sort((a, b) => (a.isDir === b.isDir ? a.name.localeCompare(b.name) : a.isDir ? -1 : 1))
}

/** True for an existing folder given as a full path (where a download may write). */
export async function isLocalDir(path: string): Promise<boolean> {
  if (!/^([A-Za-z]:[\\/]|\/)/.test(path)) return false
  return (await stat(path).catch(() => null))?.isDirectory() ?? false
}
