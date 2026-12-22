// Atomic JSON persistence with one backup copy.
// Write: data -> file.tmp (fsync) -> copy current file to file.bak -> rename tmp over file.
import { copyFile, open, readFile, rename, unlink } from 'node:fs/promises'

const queues = new Map<string, Promise<void>>()

export function writeJsonAtomic(path: string, data: unknown): Promise<void> {
  const prev = queues.get(path) ?? Promise.resolve()
  const next = prev.catch(() => undefined).then(() => doWrite(path, data))
  queues.set(path, next)
  void next.finally(() => {
    if (queues.get(path) === next) queues.delete(path)
  })
  return next
}

async function doWrite(path: string, data: unknown): Promise<void> {
  const tmp = `${path}.tmp`
  const json = JSON.stringify(data, null, 2)
  const fh = await open(tmp, 'w', 0o600)
  try {
    await fh.writeFile(json, 'utf8')
    await fh.sync()
  } finally {
    await fh.close()
  }
  try {
    await copyFile(path, `${path}.bak`)
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err
  }
  try {
    await rename(tmp, path)
  } catch (err) {
    await unlink(tmp).catch(() => undefined)
    throw err
  }
}

/** Reads JSON; if the main file is missing or corrupt, falls back to the backup. */
export async function readJsonWithBackup(path: string): Promise<{ data: unknown; source: 'main' | 'backup' | 'none' }> {
  try {
    return { data: JSON.parse(await readFile(path, 'utf8')), source: 'main' }
  } catch {
    try {
      return { data: JSON.parse(await readFile(`${path}.bak`, 'utf8')), source: 'backup' }
    } catch {
      return { data: undefined, source: 'none' }
    }
  }
}

/** Waits for all pending writes (used on shutdown). */
export async function flushWrites(): Promise<void> {
  await Promise.allSettled([...queues.values()])
}
