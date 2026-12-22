// SFTP operations. Transfers are streamed and never load whole files into memory.
import { createReadStream, createWriteStream } from 'node:fs'
import { osFromRelease, type OsId } from '../../shared/osDetect'
import { mkdir, readdir, stat, unlink } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { posix } from 'node:path'
import { Transform, type TransformCallback } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import type { FileEntryWithStats, SFTPWrapper, Stats } from 'ssh2'
import { AppErrorException, toAppError } from '../../shared/errors'
import { parseShellHistory, type ShellKind } from '../../shared/shellHistory'
import type { RemoteEntry, ShellHistory, TransferDirection, TransferEvent } from '../../shared/types'

const S_IFMT = 0o170000
const S_IFDIR = 0o040000
const S_IFLNK = 0o120000

function p<T>(fn: (cb: (err: Error | null | undefined, value?: T) => void) => void): Promise<T> {
  return new Promise<T>((resolve, reject) => fn((err, value) => (err ? reject(err) : resolve(value as T))))
}

export function realpath(sftp: SFTPWrapper, path: string): Promise<string> {
  return p<string>((cb) => sftp.realpath(path, cb))
}

export function statRemote(sftp: SFTPWrapper, path: string): Promise<Stats> {
  return p<Stats>((cb) => sftp.stat(path, cb))
}

function readdirRemote(sftp: SFTPWrapper, path: string): Promise<FileEntryWithStats[]> {
  return p<FileEntryWithStats[]>((cb) => sftp.readdir(path, cb))
}

export async function listDir(sftp: SFTPWrapper, path: string): Promise<RemoteEntry[]> {
  const list = await readdirRemote(sftp, path)
  const entries = await Promise.all(
    list
      .filter((e) => e.filename !== '.' && e.filename !== '..')
      .map(async (e): Promise<RemoteEntry> => {
        const full = posix.join(path, e.filename)
        const mode = e.attrs.mode ?? 0
        const isLink = (mode & S_IFMT) === S_IFLNK
        let isDir = (mode & S_IFMT) === S_IFDIR
        let size = e.attrs.size ?? 0
        if (isLink) {
          try {
            const target = await statRemote(sftp, full)
            isDir = target.isDirectory()
            size = target.size
          } catch {
            // broken link: show as a file
          }
        }
        return { name: e.filename, path: full, isDir, isLink, size, mtime: (e.attrs.mtime ?? 0) * 1000, mode }
      })
  )
  entries.sort((a, b) => (a.isDir === b.isDir ? a.name.localeCompare(b.name) : a.isDir ? -1 : 1))
  return entries
}

export function mkdirRemote(sftp: SFTPWrapper, path: string): Promise<void> {
  return p<void>((cb) => sftp.mkdir(path, cb))
}

export function renameRemote(sftp: SFTPWrapper, from: string, to: string): Promise<void> {
  return p<void>((cb) => sftp.rename(from, to, cb))
}

export async function removeRemote(sftp: SFTPWrapper, path: string, isDir: boolean): Promise<void> {
  if (!isDir) {
    await p<void>((cb) => sftp.unlink(path, cb))
    return
  }
  const list = await readdirRemote(sftp, path)
  for (const e of list) {
    if (e.filename === '.' || e.filename === '..') continue
    const full = posix.join(path, e.filename)
    const mode = e.attrs.mode ?? 0
    // Do not follow symlinks when deleting: remove the link itself.
    await removeRemote(sftp, full, (mode & S_IFMT) === S_IFDIR)
  }
  await p<void>((cb) => sftp.rmdir(path, cb))
}

// ---------- transfers ----------

interface FileJob {
  local: string
  remote: string
  size: number
}

class Progress extends Transform {
  constructor(private readonly onBytes: (n: number) => void) {
    super()
  }
  override _transform(chunk: Buffer, _enc: BufferEncoding, cb: TransformCallback): void {
    this.onBytes(chunk.length)
    cb(null, chunk)
  }
}

export class Transfer {
  private aborter = new AbortController()
  private lastEmit = 0
  readonly event: TransferEvent

  constructor(
    id: string,
    sessionId: string,
    direction: TransferDirection,
    name: string,
    private readonly emit: (ev: TransferEvent) => void,
    /** A copy's source session: closing it cancels the copy too. */
    readonly otherSessionId?: string
  ) {
    this.event = { id, sessionId, direction, name, total: 0, transferred: 0, state: 'running' }
  }

  get signal(): AbortSignal {
    return this.aborter.signal
  }

  cancel(): void {
    this.aborter.abort()
  }

  addBytes(n: number): void {
    this.event.transferred += n
    const now = Date.now()
    if (now - this.lastEmit > 120) {
      this.lastEmit = now
      this.emit({ ...this.event })
    }
  }

  finish(state: TransferEvent['state'], error?: TransferEvent['error']): void {
    this.event.state = state
    if (error) this.event.error = error
    this.emit({ ...this.event })
  }

  report(): void {
    this.emit({ ...this.event })
  }
}

async function collectLocal(localPath: string, remoteDir: string, jobs: FileJob[], dirs: string[]): Promise<void> {
  const st = await stat(localPath)
  const remote = posix.join(remoteDir, basename(localPath))
  if (st.isDirectory()) {
    dirs.push(remote)
    for (const name of await readdir(localPath)) {
      await collectLocal(join(localPath, name), remote, jobs, dirs)
    }
  } else if (st.isFile()) {
    jobs.push({ local: localPath, remote, size: st.size })
  }
}

async function collectRemote(
  sftp: SFTPWrapper,
  remotePath: string,
  isDir: boolean,
  localDir: string,
  jobs: FileJob[],
  dirs: string[]
): Promise<void> {
  const local = join(localDir, posix.basename(remotePath))
  if (!isDir) {
    const st = await statRemote(sftp, remotePath)
    jobs.push({ local, remote: remotePath, size: st.size })
    return
  }
  dirs.push(local)
  for (const e of await listDir(sftp, remotePath)) {
    if (e.isLink && e.isDir) continue // avoid symlink loops
    await collectRemote(sftp, e.path, e.isDir, local, jobs, dirs)
  }
}

async function ensureRemoteDir(sftp: SFTPWrapper, dir: string): Promise<void> {
  try {
    await mkdirRemote(sftp, dir)
  } catch (err) {
    try {
      const st = await statRemote(sftp, dir)
      if (st.isDirectory()) return
    } catch {
      // fallthrough
    }
    throw err
  }
}

export async function upload(sftp: SFTPWrapper, transfer: Transfer, localPaths: string[], remoteDir: string): Promise<void> {
  const jobs: FileJob[] = []
  const dirs: string[] = []
  let current: FileJob | null = null
  try {
    for (const lp of localPaths) await collectLocal(lp, remoteDir, jobs, dirs)
    transfer.event.total = jobs.reduce((s, j) => s + j.size, 0)
    transfer.report()
    for (const d of dirs) {
      if (transfer.signal.aborted) break
      await ensureRemoteDir(sftp, d)
    }
    for (const job of jobs) {
      if (transfer.signal.aborted) break
      current = job
      await pipeline(createReadStream(job.local), new Progress((n) => transfer.addBytes(n)), sftp.createWriteStream(job.remote), {
        signal: transfer.signal
      })
      current = null
    }
    if (transfer.signal.aborted) throw new AppErrorException({ code: 'transferCancelled' })
    transfer.finish('done')
  } catch (err) {
    if (current) {
      const partial = current.remote
      await p<void>((cb) => sftp.unlink(partial, cb)).catch(() => undefined)
    }
    if (transfer.signal.aborted) transfer.finish('cancelled')
    else transfer.finish('error', toAppError(err))
  }
}

export async function download(
  sftp: SFTPWrapper,
  transfer: Transfer,
  items: { path: string; isDir: boolean }[],
  localDir: string
): Promise<void> {
  const jobs: FileJob[] = []
  const dirs: string[] = []
  let current: FileJob | null = null
  try {
    for (const item of items) await collectRemote(sftp, item.path, item.isDir, localDir, jobs, dirs)
    transfer.event.total = jobs.reduce((s, j) => s + j.size, 0)
    transfer.report()
    for (const d of dirs) await mkdir(d, { recursive: true })
    for (const job of jobs) {
      if (transfer.signal.aborted) break
      current = job
      await pipeline(sftp.createReadStream(job.remote), new Progress((n) => transfer.addBytes(n)), createWriteStream(job.local), {
        signal: transfer.signal
      })
      current = null
    }
    if (transfer.signal.aborted) throw new AppErrorException({ code: 'transferCancelled' })
    transfer.finish('done')
  } catch (err) {
    if (current) await unlink(current.local).catch(() => undefined)
    if (transfer.signal.aborted) transfer.finish('cancelled')
    else transfer.finish('error', toAppError(err))
  }
}

/** Remote files under the given items, with where each goes on the destination server. */
async function collectCopy(
  sftp: SFTPWrapper,
  path: string,
  isDir: boolean,
  dstDir: string,
  jobs: { src: string; dst: string; size: number }[],
  dirs: string[]
): Promise<void> {
  const dst = posix.join(dstDir, posix.basename(path))
  if (!isDir) {
    const st = await statRemote(sftp, path)
    jobs.push({ src: path, dst, size: st.size })
    return
  }
  dirs.push(dst)
  for (const e of await listDir(sftp, path)) {
    if (e.isLink && e.isDir) continue // avoid symlink loops
    await collectCopy(sftp, e.path, e.isDir, dst, jobs, dirs)
  }
}

/**
 * Copies files and folders from one server to another (or within one), streamed through the app:
 * nothing is written to this PC. Copying a folder into itself is refused.
 */
export async function copyRemote(
  src: SFTPWrapper,
  dst: SFTPWrapper,
  sameServer: boolean,
  transfer: Transfer,
  items: { path: string; isDir: boolean }[],
  dstDir: string
): Promise<void> {
  const jobs: { src: string; dst: string; size: number }[] = []
  const dirs: string[] = []
  let current: { dst: string } | null = null
  try {
    for (const item of items) {
      const target = posix.join(dstDir, posix.basename(item.path))
      if (sameServer && (target === item.path || (item.isDir && (dstDir + '/').startsWith(item.path.replace(/\/+$/, '') + '/'))))
        throw new AppErrorException({ code: 'fileExists', params: { path: target } })
      await collectCopy(src, item.path, item.isDir, dstDir, jobs, dirs)
    }
    transfer.event.total = jobs.reduce((s, j) => s + j.size, 0)
    transfer.report()
    for (const d of dirs) {
      if (transfer.signal.aborted) break
      await ensureRemoteDir(dst, d)
    }
    for (const job of jobs) {
      if (transfer.signal.aborted) break
      current = job
      await pipeline(src.createReadStream(job.src), new Progress((n) => transfer.addBytes(n)), dst.createWriteStream(job.dst), {
        signal: transfer.signal
      })
      current = null
    }
    if (transfer.signal.aborted) throw new AppErrorException({ code: 'transferCancelled' })
    transfer.finish('done')
  } catch (err) {
    if (current) {
      const partial = current.dst
      await p<void>((cb) => dst.unlink(partial, cb)).catch(() => undefined)
    }
    if (transfer.signal.aborted) transfer.finish('cancelled')
    else transfer.finish('error', toAppError(err))
  }
}

/** Downloads one remote file to a local path (for editing). */
export async function fetchFile(sftp: SFTPWrapper, remote: string, local: string): Promise<void> {
  await pipeline(sftp.createReadStream(remote), createWriteStream(local))
}

/** Writes a local file over a remote one, keeping the remote file (and its permissions) in place. */
export async function pushFile(sftp: SFTPWrapper, local: string, remote: string): Promise<void> {
  await pipeline(createReadStream(local), sftp.createWriteStream(remote))
}

// ---------- shell history (read-only) ----------

const HISTORY_TAIL = 512 * 1024
const HISTORY_FILES: { rel: string; kind: ShellKind }[] = [
  { rel: '.bash_history', kind: 'bash' },
  { rel: '.zsh_history', kind: 'zsh' },
  { rel: '.local/share/fish/fish_history', kind: 'fish' }
]

/** Every SFTP server accepts reads of this size (OpenSSH allows more). */
const READ_CHUNK = 32 * 1024

async function readChunk(sftp: SFTPWrapper, handle: Buffer, position: number, length: number): Promise<Buffer> {
  const buf = Buffer.alloc(length)
  let done = 0
  while (done < length) {
    const n = await new Promise<number>((resolve, reject) =>
      sftp.read(handle, buf, done, length - done, position + done, (err, bytes) => (err ? reject(err) : resolve(bytes)))
    )
    if (n <= 0) break
    done += n
  }
  return buf.subarray(0, done)
}

/** Reads the end of a remote file (at most `max` bytes). Chunks are requested together: one round trip, not one each. */
async function readTail(sftp: SFTPWrapper, path: string, size: number, max: number): Promise<Buffer> {
  const start = Math.max(0, size - max)
  const handle = await p<Buffer>((cb) => sftp.open(path, 'r', cb))
  try {
    const chunks: Promise<Buffer>[] = []
    for (let at = start; at < size; at += READ_CHUNK) chunks.push(readChunk(sftp, handle, at, Math.min(READ_CHUNK, size - at)))
    return Buffer.concat(await Promise.all(chunks))
  } finally {
    // Not awaited: nothing depends on the answer.
    void p<void>((cb) => sftp.close(handle, cb)).catch(() => undefined)
  }
}

/**
 * The server shell's own history (newest first), from the most recently written of
 * ~/.bash_history, ~/.zsh_history and fish's history. null when there is none.
 * Paths are relative: SFTP sessions start in the home folder. Round trips are kept to three
 * (stat, open, read), because on a distant server each one is noticeable.
 */
export async function readShellHistory(sftp: SFTPWrapper): Promise<ShellHistory | null> {
  const found = (
    await Promise.all(
      HISTORY_FILES.map(async ({ rel, kind }) => {
        const st = await statRemote(sftp, rel).catch(() => null)
        return st?.isFile() ? { path: rel, kind, size: st.size, mtime: st.mtime } : null
      })
    )
  ).filter((f) => f !== null)
  const pick = found.sort((a, b) => b.mtime - a.mtime)[0]
  if (!pick) return null
  const data = await readTail(sftp, pick.path, pick.size, HISTORY_TAIL)
  return {
    file: pick.path,
    commands: parseShellHistory(data.toString('utf8'), pick.kind, pick.size > HISTORY_TAIL)
  }
}

/**
 * The server's system: /etc/os-release on Linux and the BSDs, a macOS-only file, or a Windows
 * drive in the SFTP home path. Read only, small files, nothing run. '' when it cannot tell.
 */
export async function detectRemoteOs(sftp: SFTPWrapper): Promise<OsId | ''> {
  const read = (path: string): Promise<string | null> =>
    new Promise((resolve) => {
      sftp.stat(path, (err, st) => {
        if (err || !st.isFile() || st.size > 64 * 1024) return resolve(null)
        sftp.readFile(path, (e, buf) => resolve(e ? null : buf.toString('utf8')))
      })
    })
  for (const p of ['/etc/os-release', '/usr/lib/os-release']) {
    const text = await read(p)
    const os = text ? osFromRelease(text) : ''
    if (os) return os
  }
  if ((await read('/System/Library/CoreServices/SystemVersion.plist')) !== null) return 'macos'
  const home = await new Promise<string>((resolve) => sftp.realpath('.', (err, p) => resolve(err ? '' : p)))
  if (/^\/?[A-Za-z]:/.test(home)) return 'windows'
  return ''
}