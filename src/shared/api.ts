// The typed API the preload script exposes on window.api.
import type {
  BootstrapData,
  CommandEntry,
  ConnectRequest,
  DataEvent,
  EditEvent,
  ForwardRule,
  ForwardRuleInput,
  ForwardState,
  ForwardStatus,
  HistoryEntry,
  Host,
  HostInput,
  ImportCandidate,
  ImportPreview,
  KeyCheck,
  KeyEntry,
  KeyInput,
  KeySuggestion,
  KnownHost,
  PromptRequest,
  PromptResponse,
  RemoteEntry,
  Result,
  Settings,
  CommandsChanged,
  Snippet,
  SnippetInput,
  StatusEvent,
  TransferEvent
} from './types'

export type Unsubscribe = () => void

export interface MyConnectionApi {
  app: {
    bootstrap(): Promise<BootstrapData>
    openExternal(url: string): Promise<void>
    readClipboard(): Promise<string>
    writeClipboard(text: string): Promise<void>
    pickKeyFile(): Promise<string | null>
    pickFiles(): Promise<string[]>
    /** Path of a file dropped from Explorer (empty string if not a local file). */
    pathForFile(file: File): string
    onCloseRequested(cb: () => void): Unsubscribe
    confirmClose(): Promise<void>
  }
  hosts: {
    save(input: HostInput): Promise<Host>
    duplicate(id: string, copySuffix: string): Promise<Host | null>
    remove(id: string): Promise<void>
    onChanged(cb: (host: Host) => void): Unsubscribe
  }
  forwards: {
    save(input: ForwardRuleInput): Promise<Result<ForwardRule>>
    remove(id: string): Promise<void>
    /** Starts now if the host is connected; 'waiting' means it starts when the host connects. */
    start(id: string): Promise<ForwardState>
    stop(id: string): Promise<void>
    /** The whole list, when it changes outside the window's own saves (a host was deleted). */
    onChanged(cb: (list: ForwardRule[]) => void): Unsubscribe
    onStatus(cb: (status: ForwardStatus) => void): Unsubscribe
  }
  snippets: {
    save(input: SnippetInput): Promise<Snippet>
    remove(id: string): Promise<void>
  }
  settings: {
    set(patch: Partial<Settings>): Promise<Settings>
  }
  knownHosts: {
    remove(hostPort: string, keyType: string): Promise<KnownHost[]>
    onChanged(cb: (list: KnownHost[]) => void): Unsubscribe
  }
  commands: {
    list(key: string): Promise<CommandEntry[]>
    add(key: string, command: string): Promise<CommandEntry[]>
    remove(key: string, id: string): Promise<CommandEntry[]>
    clear(key: string): Promise<CommandEntry[]>
    /** A host's list changed in main (server history merged after connecting). */
    onChanged(cb: (ev: CommandsChanged) => void): Unsubscribe
  }
  keys: {
    save(input: KeyInput): Promise<Result<KeyEntry>>
    /** Hosts that used the key get its file path back; they are returned so the UI can update. */
    remove(id: string): Promise<{ keys: KeyEntry[]; hosts: Host[] }>
    inspect(path: string, passphrase?: string): Promise<KeyCheck>
    discover(): Promise<KeySuggestion[]>
    onChanged(cb: (list: KeyEntry[]) => void): Unsubscribe
  }
  history: {
    remove(id: string): Promise<HistoryEntry[]>
    clear(): Promise<HistoryEntry[]>
    onChanged(cb: (list: HistoryEntry[]) => void): Unsubscribe
  }
  importSsh: {
    preview(): Promise<ImportPreview>
    commit(candidates: Omit<ImportCandidate, 'duplicate'>[]): Promise<Host[]>
  }
  ssh: {
    connect(req: ConnectRequest): Promise<Result<true>>
    reconnect(sessionId: string): Promise<Result<true>>
    write(sessionId: string, data: string): void
    resize(sessionId: string, cols: number, rows: number): void
    ack(sessionId: string, chars: number): void
    /** Ends the connection but keeps the session so it can reconnect. */
    disconnect(sessionId: string): Promise<void>
    /** Ends the connection and forgets the session. */
    close(sessionId: string): Promise<void>
    onData(cb: (ev: DataEvent) => void): Unsubscribe
    onStatus(cb: (ev: StatusEvent) => void): Unsubscribe
  }
  prompts: {
    onRequest(cb: (req: PromptRequest) => void): Unsubscribe
    onCancel(cb: (id: string) => void): Unsubscribe
    respond(id: string, response: PromptResponse): Promise<boolean>
  }
  sftp: {
    home(sessionId: string): Promise<Result<string>>
    list(sessionId: string, path: string): Promise<Result<RemoteEntry[]>>
    mkdir(sessionId: string, path: string): Promise<Result<true>>
    rename(sessionId: string, from: string, to: string): Promise<Result<true>>
    remove(sessionId: string, path: string, isDir: boolean): Promise<Result<true>>
    upload(sessionId: string, localPaths: string[], remoteDir: string): Promise<Result<string>>
    /** Downloads into localDir, or asks for a folder first (resolves null if the user cancels). */
    download(sessionId: string, items: { path: string; isDir: boolean }[], localDir?: string): Promise<Result<string> | null>
    /** Server to server (or within one), streamed through the app. */
    copy(fromSession: string, items: { path: string; isDir: boolean }[], toSession: string, toDir: string): Promise<Result<string>>
    /** Opens a remote file in its local app; every save is uploaded back. */
    edit(sessionId: string, path: string): Promise<Result<string>>
    /** Answer to a conflict: overwrite the server copy with the local save, or not. */
    editResolve(id: string, overwrite: boolean): Promise<void>
    onEdit(cb: (ev: EditEvent) => void): Unsubscribe
    cancel(transferId: string): Promise<void>
    onProgress(cb: (ev: TransferEvent) => void): Unsubscribe
  }
  /** This PC's folders, read-only (the two-pane file page). */
  local: {
    home(): Promise<string>
    /** '' lists the drives. */
    list(path: string): Promise<Result<RemoteEntry[]>>
  }
}
