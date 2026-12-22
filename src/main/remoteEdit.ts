// Edit a remote file in a local app: it is downloaded to a private temporary folder, opened with
// the app Windows uses for it, and every save is uploaded back. Before uploading, the server copy
// is checked: if someone else changed it since it was opened (or last saved), nothing is
// overwritten until the user says so. Temporary copies are deleted when the session closes or
// the app quits.
import { randomUUID } from 'node:crypto'
import { watch, type FSWatcher } from 'node:fs'
import { mkdir, mkdtemp, rm, stat } from 'node:fs/promises'
import { join, posix } from 'node:path'
import type { SFTPWrapper } from 'ssh2'
import { AppErrorException, toAppError } from '../shared/errors'
import type { EditEvent } from '../shared/types'
import { fetchFile, pushFile, statRemote } from './ssh/sftp'

/** Bigger files are downloaded instead: an editor would not cope, and each save would upload it all. */
export const MAX_EDIT_BYTES = 50 * 1024 * 1024
/** Editors often write a file in several steps; wait for them to finish. */
const SETTLE_MS = 400

interface Edit {
  event: EditEvent
  dir: string
  local: string
  watcher: FSWatcher | null
  timer: NodeJS.Timeout | null
  /** What the server had when last read or written by us. */
  remote: { mtime: number; size: number }
  /** The local file's mtime last uploaded (or skipped). */
  localMtime: number
  busy: boolean
  /** A save came in while uploading: check again afterwards. */
  again: boolean
  /** Waiting for the user to answer a conflict. */
  asking: boolean
}

export class RemoteEditor {
  private edits = new Map<string, Edit>()

  constructor(
    private readonly baseDir: string,
    private readonly sftpFor: (sessionId: string) => Promise<SFTPWrapper>,
    private readonly openFile: (path: string) => Promise<void>,
    private readonly emit: (ev: EditEvent) => void
  ) {}

  /** Removes copies left by a previous run that did not quit cleanly. */
  async cleanStale(): Promise<void> {
    await rm(this.baseDir, { recursive: true, force: true }).catch(() => undefined)
  }

  async start(sessionId: string, remotePath: string): Promise<string> {
    for (const e of this.edits.values()) {
      if (e.event.sessionId === sessionId && e.event.path === remotePath) {
        await this.openFile(e.local)
        return e.event.id
      }
    }
    const sftp = await this.sftpFor(sessionId)
    const st = await statRemote(sftp, remotePath)
    if (!st.isFile()) throw new AppErrorException({ code: 'notAFile' })
    if (st.size > MAX_EDIT_BYTES) throw new AppErrorException({ code: 'fileTooBig', params: { max: '50 MB' } })

    await mkdir(this.baseDir, { recursive: true })
    const dir = await mkdtemp(join(this.baseDir, 'e-'))
    const name = posix.basename(remotePath) || 'file'
    // Keep the remote name (and so its extension, which decides the app), minus characters Windows refuses.
    const local = join(dir, name.replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_'))
    try {
      await fetchFile(sftp, remotePath, local)
    } catch (err) {
      await rm(dir, { recursive: true, force: true }).catch(() => undefined)
      throw err
    }
    const edit: Edit = {
      event: { id: randomUUID(), sessionId, path: remotePath, name, state: 'opened' },
      dir,
      local,
      watcher: null,
      timer: null,
      remote: { mtime: st.mtime, size: st.size },
      localMtime: (await stat(local)).mtimeMs,
      busy: false,
      again: false,
      asking: false
    }
    this.edits.set(edit.event.id, edit)
    // Watch the folder, not the file: many editors save by replacing the file.
    edit.watcher = watch(dir, () => this.schedule(edit))
    edit.watcher.on('error', () => undefined)
    this.send(edit, 'opened')
    await this.openFile(local)
    return edit.event.id
  }

  /** The answer to a conflict: overwrite the server copy with this save, or leave the server alone. */
  async resolve(id: string, overwrite: boolean): Promise<void> {
    const edit = this.edits.get(id)
    if (!edit || !edit.asking) return
    edit.asking = false
    const local = await stat(edit.local).catch(() => null)
    if (!overwrite) {
      // This save stays local; a later save asks again (the server copy still differs).
      if (local) edit.localMtime = local.mtimeMs
      this.send(edit, 'opened')
      return
    }
    await this.upload(edit)
  }

  stopSession(sessionId: string): void {
    for (const e of [...this.edits.values()]) if (e.event.sessionId === sessionId) this.stop(e)
  }

  stopAll(): void {
    for (const e of [...this.edits.values()]) this.stop(e)
  }

  private stop(edit: Edit): void {
    edit.watcher?.close()
    if (edit.timer) clearTimeout(edit.timer)
    this.edits.delete(edit.event.id)
    void rm(edit.dir, { recursive: true, force: true }).catch(() => undefined)
    this.send(edit, 'closed')
  }

  private schedule(edit: Edit): void {
    if (edit.timer) clearTimeout(edit.timer)
    edit.timer = setTimeout(() => void this.check(edit), SETTLE_MS)
  }

  private async check(edit: Edit): Promise<void> {
    edit.timer = null
    if (!this.edits.has(edit.event.id) || edit.asking) return
    if (edit.busy) {
      edit.again = true
      return
    }
    const local = await stat(edit.local).catch(() => null)
    if (!local || local.mtimeMs === edit.localMtime) return
    edit.busy = true
    try {
      const sftp = await this.sftpFor(edit.event.sessionId)
      const now = await statRemote(sftp, edit.event.path).catch(() => null)
      if (now && (now.mtime !== edit.remote.mtime || now.size !== edit.remote.size)) {
        edit.asking = true
        this.send(edit, 'conflict')
        return
      }
    } catch (err) {
      this.send(edit, 'error', toAppError(err))
      return
    } finally {
      edit.busy = false
    }
    await this.upload(edit)
  }

  private async upload(edit: Edit): Promise<void> {
    edit.busy = true
    try {
      const before = await stat(edit.local)
      this.send(edit, 'saving')
      const sftp = await this.sftpFor(edit.event.sessionId)
      await pushFile(sftp, edit.local, edit.event.path)
      const after = await statRemote(sftp, edit.event.path)
      edit.remote = { mtime: after.mtime, size: after.size }
      edit.localMtime = before.mtimeMs
      this.send(edit, 'saved')
    } catch (err) {
      this.send(edit, 'error', toAppError(err))
    } finally {
      edit.busy = false
    }
    if (edit.again) {
      edit.again = false
      this.schedule(edit)
    }
  }

  private send(edit: Edit, state: EditEvent['state'], error?: EditEvent['error']): void {
    edit.event = { ...edit.event, state, error }
    this.emit({ ...edit.event })
  }
}
