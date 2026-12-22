// Owns all SSH sessions and SFTP transfers for the window.
import { randomUUID } from 'node:crypto'
import { ForwardManager } from './forward'
import type { SFTPWrapper } from 'ssh2'
import { AppErrorException, toAppError } from '../shared/errors'
import type {
  ConnectRequest,
  DataEvent,
  HistoryEntry,
  Host,
  KeyEntry,
  KnownHost,
  RemoteEntry,
  Result,
  CommandsChanged,
  StatusEvent,
  EditEvent,
  ForwardStatus,
  TransferEvent
} from '../shared/types'
import { detectAgent } from './ssh/agent'
import { RemoteEditor } from './remoteEdit'
import {
  copyRemote,
  download,
  listDir,
  readShellHistory,
  detectRemoteOs,
  mkdirRemote,
  realpath,
  removeRemote,
  renameRemote,
  Transfer,
  upload
} from './ssh/sftp'
import { SshSession, type ResolvedTarget } from './ssh/session'
import type { IpcPrompter } from './prompter'
import type { AppStore } from './store/appStore'

export interface ManagerEvents {
  data(ev: DataEvent): void
  status(ev: StatusEvent): void
  transfer(ev: TransferEvent): void
  edit(ev: EditEvent): void
  hostChanged(host: Host): void
  knownHostsChanged(list: KnownHost[]): void
  historyChanged(list: HistoryEntry[]): void
  keysChanged(list: KeyEntry[]): void
  commandsChanged(ev: CommandsChanged): void
  forward(status: ForwardStatus): void
}

async function wrap<T>(fn: () => Promise<T>): Promise<Result<T>> {
  try {
    return { ok: true, value: await fn() }
  } catch (err) {
    return { ok: false, error: toAppError(err) }
  }
}

export class SessionManager {
  private sessions = new Map<string, SshSession>()
  private lastSize = new Map<string, { cols: number; rows: number }>()
  private transfers = new Map<string, Transfer>()
  private readonly editor: RemoteEditor
  /** The saved host of each session (quick connections have none). */
  private hostOf = new Map<string, string>()
  readonly forwards: ForwardManager

  constructor(
    private readonly store: AppStore,
    private readonly prompter: IpcPrompter,
    private readonly events: ManagerEvents,
    editing: { dir: string; openFile: (path: string) => Promise<void> }
  ) {
    this.editor = new RemoteEditor(editing.dir, (id) => this.sftp(id), editing.openFile, (ev) => events.edit(ev))
    this.forwards = new ForwardManager({
      rules: () => this.store.forwards(),
      sessionsFor: (hostId) =>
        [...this.sessions]
          .filter(([id]) => this.hostOf.get(id) === hostId)
          .map(([id, s]) => ({ id, client: s.connectedClient }))
          .filter((x): x is { id: string; client: NonNullable<typeof x.client> } => x.client !== null),
      emit: (status) => events.forward(status)
    })
    void this.editor.cleanStale()
  }

  get liveCount(): number {
    let n = 0
    for (const s of this.sessions.values()) if (s.status !== 'disconnected') n++
    return n
  }

  /** The vault key a connection uses, if any. */
  private vaultKeyFor(req: ConnectRequest): { id: string; path: string } | undefined {
    const host = req.hostId ? this.store.getHost(req.hostId) : undefined
    const method = host ? host.authMethod : req.quick?.authMethod
    const keyId = host ? host.keyId : req.quick?.keyId
    if (method !== 'key' || !keyId) return undefined
    const key = this.store.getKey(keyId)
    return key ? { id: key.id, path: key.path } : undefined
  }

  private resolveTarget(req: ConnectRequest): ResolvedTarget {
    const vaultKey = this.vaultKeyFor(req)
    const vaultPassphrase = vaultKey ? this.store.getSecret(vaultKey.id, 'passphrase') : undefined
    if (req.hostId) {
      const host = this.store.getHost(req.hostId)
      if (!host) throw new AppErrorException({ code: 'hostMissing' })
      return {
        address: host.address,
        port: host.port,
        username: host.username,
        authMethod: host.authMethod,
        keyPath: vaultKey?.path ?? host.keyPath,
        password: req.password ?? this.store.getSecret(host.id, 'password'),
        passphrase: req.passphrase ?? vaultPassphrase ?? this.store.getSecret(host.id, 'passphrase'),
        label: `${host.username}@${host.address}`,
        canRemember: this.store.encryptionAvailable
      }
    }
    if (req.quick) {
      return {
        address: req.quick.address,
        port: req.quick.port,
        username: req.quick.username,
        authMethod: req.quick.authMethod ?? 'auto',
        keyPath: req.quick.authMethod === 'key' ? (vaultKey?.path ?? req.quick.keyPath ?? '') : '',
        password: req.password,
        passphrase: req.passphrase ?? vaultPassphrase,
        label: `${req.quick.username}@${req.quick.address}`,
        // Only a vault key's passphrase can be remembered for a quick connection.
        canRemember: !!vaultKey && this.store.encryptionAvailable
      }
    }
    throw new AppErrorException({ code: 'hostMissing' })
  }

  connect(req: ConnectRequest): Result<true> {
    try {
      if (this.sessions.has(req.sessionId)) throw new AppErrorException({ code: 'unknown', params: { detail: 'duplicate session' } })
      const target = this.resolveTarget(req)
      const settings = this.store.settings()
      const hostId = req.hostId
      const vaultKey = this.vaultKeyFor(req)
      const session = new SshSession(
        req.sessionId,
        target,
        {
          prompter: this.prompter,
          knownHosts: {
            list: () => this.store.knownHosts(),
            add: (entry) => {
              void this.store.addKnownHost(entry).then(() => this.events.knownHostsChanged(this.store.knownHosts()))
            }
          },
          detectAgent,
          rememberSecret: (kind, value) => {
            // A passphrase belongs to the key: saved on the vault entry, it serves every host using it.
            if (kind === 'passphrase' && vaultKey) {
              void this.store.setSecret(vaultKey.id, kind, value).then(() => this.events.keysChanged(this.store.keys()))
            } else if (hostId) {
              void this.store.setSecret(hostId, kind, value).then(() => this.emitHost(hostId))
            }
          },
          onStatus: (ev) => {
            if (ev.status !== 'connected') this.forwards.sessionDown(req.sessionId)
            this.events.status({ ...ev, sessionId: req.sessionId })
          },
          onData: (data) => this.events.data({ sessionId: req.sessionId, data }),
          onConnected: () => {
            if (hostId) void this.store.touchHost(hostId).then((h) => h && this.events.hostChanged(h))
            this.recordHistory(req)
            this.syncServerHistory(req)
            if (hostId) this.detectOs(req.sessionId, hostId)
            const client = this.sessions.get(req.sessionId)?.connectedClient
            if (hostId && client) this.forwards.sessionUp(req.sessionId, hostId, client)
          }
        },
        { keepaliveInterval: settings.keepaliveInterval, keepaliveCountMax: 3 }
      )
      this.sessions.set(req.sessionId, session)
      if (hostId) this.hostOf.set(req.sessionId, hostId)
      this.lastSize.set(req.sessionId, { cols: req.cols, rows: req.rows })
      void session.connect(req.cols, req.rows)
      return { ok: true, value: true }
    } catch (err) {
      return { ok: false, error: toAppError(err) }
    }
  }

  private recordHistory(req: ConnectRequest): void {
    const host = req.hostId ? this.store.getHost(req.hostId) : undefined
    const where = host ?? req.quick
    if (!where) return
    void this.store
      .addHistory({
        hostId: host?.id ?? null,
        name: host?.name ?? '',
        username: where.username,
        address: where.address,
        port: where.port,
        authMethod: host?.authMethod ?? req.quick?.authMethod ?? null,
        keyPath: host?.keyPath ?? req.quick?.keyPath ?? ''
      })
      .then((list) => this.events.historyChanged(list))
      .catch(() => undefined)
  }

  /** The key a host's command history is kept under (the renderer uses the same: store/commandHistory.ts). */
  private commandKey(req: ConnectRequest): string | null {
    if (req.hostId) return `host:${req.hostId}`
    const q = req.quick
    return q ? `quick:${q.username}@${q.address}:${q.port}` : null
  }

  /**
   * Once per connection, in the background: reads the end of the server shell's history file over
   * SFTP and merges the commands not seen before into this host's saved history. Failing (no SFTP,
   * no file, no permission) just leaves the history as it is.
   */
  private syncServerHistory(req: ConnectRequest): void {
    const key = this.commandKey(req)
    if (!key || !this.store.settings().commandHistory) return
    void (async () => {
      const session = this.sessions.get(req.sessionId)
      if (!session) return
      const found = await readShellHistory(await session.sftp())
      if (!found?.commands.length) return
      const list = await this.store.mergeServerCommands(key, found.commands)
      if (list) this.events.commandsChanged({ key, list })
    })().catch(() => undefined)
  }

  /** Once per connection, in the background: which system the server runs, for the host's logo. */
  private detectOs(sessionId: string, hostId: string): void {
    void (async () => {
      const session = this.sessions.get(sessionId)
      if (!session) return
      const os = await detectRemoteOs(await session.sftp())
      if (!os) return
      const h = await this.store.setHostOs(hostId, os)
      if (h) this.events.hostChanged(h)
    })().catch(() => undefined)
  }

  private emitHost(hostId: string): void {
    const h = this.store.hosts().find((x) => x.id === hostId)
    if (h) this.events.hostChanged(h)
  }

  reconnect(sessionId: string): Result<true> {
    const s = this.sessions.get(sessionId)
    if (!s) return { ok: false, error: { code: 'hostMissing' } }
    const settings = this.store.settings()
    s.updateOptions({ keepaliveInterval: settings.keepaliveInterval, keepaliveCountMax: 3 })
    const size = this.lastSize.get(sessionId) ?? { cols: 80, rows: 24 }
    void s.connect(size.cols, size.rows)
    return { ok: true, value: true }
  }

  write(sessionId: string, data: string): void {
    this.sessions.get(sessionId)?.write(data)
  }

  resize(sessionId: string, cols: number, rows: number): void {
    this.lastSize.set(sessionId, { cols, rows })
    this.sessions.get(sessionId)?.resize(cols, rows)
  }

  ack(sessionId: string, chars: number): void {
    this.sessions.get(sessionId)?.ack(chars)
  }

  /** Ends the connection but keeps the session for a later reconnect. */
  disconnect(sessionId: string): void {
    this.sessions.get(sessionId)?.close()
  }

  /** Closes and forgets a session (tab or pane closed). */
  close(sessionId: string): void {
    const s = this.sessions.get(sessionId)
    if (!s) return
    for (const t of this.transfers.values()) if (t.event.sessionId === sessionId || t.otherSessionId === sessionId) t.cancel()
    this.editor.stopSession(sessionId)
    this.sessions.delete(sessionId)
    this.forwards.sessionDown(sessionId)
    this.hostOf.delete(sessionId)
    s.close()
    this.lastSize.delete(sessionId)
    // Give a graceful close a moment, then make sure everything is released.
    setTimeout(() => s.dispose(), 3000).unref?.()
  }

  closeAll(): void {
    this.forwards.stopAll()
    for (const id of [...this.sessions.keys()]) this.close(id)
    this.editor.stopAll()
  }

  // ---------- SFTP ----------

  private sftp(sessionId: string): Promise<SFTPWrapper> {
    const s = this.sessions.get(sessionId)
    if (!s) return Promise.reject(new AppErrorException({ code: 'sftpFailed' }))
    return s.sftp()
  }

  home(sessionId: string): Promise<Result<string>> {
    return wrap(async () => realpath(await this.sftp(sessionId), '.'))
  }

  list(sessionId: string, path: string): Promise<Result<RemoteEntry[]>> {
    return wrap(async () => listDir(await this.sftp(sessionId), path))
  }

  mkdir(sessionId: string, path: string): Promise<Result<true>> {
    return wrap(async () => {
      await mkdirRemote(await this.sftp(sessionId), path)
      return true as const
    })
  }

  rename(sessionId: string, from: string, to: string): Promise<Result<true>> {
    return wrap(async () => {
      await renameRemote(await this.sftp(sessionId), from, to)
      return true as const
    })
  }

  remove(sessionId: string, path: string, isDir: boolean): Promise<Result<true>> {
    return wrap(async () => {
      await removeRemote(await this.sftp(sessionId), path, isDir)
      return true as const
    })
  }

  private newTransfer(sessionId: string, direction: TransferEvent['direction'], name: string, otherSessionId?: string): Transfer {
    const id = randomUUID()
    const t = new Transfer(id, sessionId, direction, name, (ev) => {
      this.events.transfer(ev)
      if (ev.state !== 'running') this.transfers.delete(ev.id)
    }, otherSessionId)
    this.transfers.set(id, t)
    return t
  }

  async upload(sessionId: string, localPaths: string[], remoteDir: string, name: string): Promise<Result<string>> {
    return wrap(async () => {
      const sftp = await this.sftp(sessionId)
      const t = this.newTransfer(sessionId, 'upload', name)
      void upload(sftp, t, localPaths, remoteDir)
      return t.event.id
    })
  }

  async download(sessionId: string, items: { path: string; isDir: boolean }[], localDir: string, name: string): Promise<Result<string>> {
    return wrap(async () => {
      const sftp = await this.sftp(sessionId)
      const t = this.newTransfer(sessionId, 'download', name)
      void download(sftp, t, items, localDir)
      return t.event.id
    })
  }

  /** Server to server (or within one server): streamed through the app, nothing written to this PC. */
  async copy(
    fromSession: string,
    items: { path: string; isDir: boolean }[],
    toSession: string,
    toDir: string,
    name: string
  ): Promise<Result<string>> {
    return wrap(async () => {
      const [src, dst] = await Promise.all([this.sftp(fromSession), this.sftp(toSession)])
      const t = this.newTransfer(toSession, 'copy', name, fromSession)
      void copyRemote(src, dst, fromSession === toSession, t, items, toDir)
      return t.event.id
    })
  }

  /** Opens a remote file in a local app; each save goes back to the server. */
  edit(sessionId: string, path: string): Promise<Result<string>> {
    return wrap(() => this.editor.start(sessionId, path))
  }

  editResolve(id: string, overwrite: boolean): Promise<void> {
    return this.editor.resolve(id, overwrite)
  }

  cancelTransfer(id: string): void {
    this.transfers.get(id)?.cancel()
  }
}
