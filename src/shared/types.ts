import type { OsId } from './osDetect'
// Types shared by main, preload and renderer. No runtime code here.

export type AuthMethod = 'password' | 'key' | 'agent' | 'keyboard-interactive'

/** Soft colours, given to new hosts automatically: none reads as an error or a warning. */
export const AUTO_HOST_COLORS = ['moss', 'sage', 'seafoam', 'sky', 'periwinkle', 'lavender', 'orchid'] as const
/** Strong colours, only chosen by hand (red to mark production, for instance). */
export const STRONG_HOST_COLORS = ['blue', 'teal', 'green', 'amber', 'orange', 'red', 'purple'] as const
export const HOST_COLORS = ['slate', ...AUTO_HOST_COLORS, ...STRONG_HOST_COLORS] as const
export type HostColor = (typeof HOST_COLORS)[number]

/** The soft colour used least among these hosts' colours (the first such in the list on a tie). */
export function pickHostColor(used: readonly HostColor[]): HostColor {
  let best: HostColor = AUTO_HOST_COLORS[0]
  let bestCount = Infinity
  for (const c of AUTO_HOST_COLORS) {
    const n = used.filter((u) => u === c).length
    if (n < bestCount) [best, bestCount] = [c, n]
  }
  return best
}

/** A host as the renderer sees it. Secrets are never included, only flags. */
export interface Host {
  id: string
  name: string
  address: string
  port: number
  username: string
  authMethod: AuthMethod
  /** Path to a private key file. The key contents are never stored. */
  keyPath: string
  /** A key from the vault (wins over keyPath); '' when not used. */
  keyId: string
  group: string
  color: HostColor
  createdAt: number
  updatedAt: number
  lastConnectedAt: number | null
  /** The server's system, found when connecting ('' until then). Shown as a logo. */
  os: OsId | ''
  hasPassword: boolean
  hasPassphrase: boolean
}

/** What the renderer sends to create or update a host. */
export interface HostInput {
  id?: string
  name: string
  address: string
  port: number
  username: string
  authMethod: AuthMethod
  keyPath: string
  /** A vault key id, or '' / omitted for none. */
  keyId?: string
  group: string
  color: HostColor
  /** undefined = keep current, '' = forget, otherwise save (encrypted). */
  password?: string
  passphrase?: string
}

// ---------- command history ----------

/** A command run in a terminal, as it appeared on screen when Enter was pressed. */
export interface CommandEntry {
  id: string
  command: string
  /** When it was run here; for commands imported from the server, when they were imported. */
  at: number
  /** Imported from the server shell's own history (its time there is unknown). */
  fromServer?: boolean
}

export interface CommandsChanged {
  key: string
  list: CommandEntry[]
}

/** The server shell's own history file (what ↑ shows there), newest first. */
export interface ShellHistory {
  file: string
  commands: string[]
}

/** Whose history: "host:<id>" for a saved host, "quick:user@address:port" otherwise. */
export type CommandHistoryKey = string

// ---------- key vault ----------

/**
 * A private key kept in the vault: a name, where the file is, and what it is.
 * Only the path is stored, never the key. Its passphrase can be saved encrypted.
 */
export interface KeyEntry {
  id: string
  name: string
  path: string
  /** e.g. ssh-ed25519; '' if unknown (encrypted key without a saved passphrase and no .pub file). */
  keyType: string
  /** SHA256:... of the public key, like ssh-keygen -l; '' if unknown. */
  fingerprint: string
  hasPassphrase: boolean
  createdAt: number
  updatedAt: number
}

export interface KeyInput {
  id?: string
  name: string
  path: string
  /** undefined = keep, '' = forget, otherwise save (encrypted). */
  passphrase?: string
}

export type KeyStatus = 'ok' | 'needsPassphrase' | 'badPassphrase' | 'missing' | 'unsupported' | 'ppkV3'

export interface KeyCheck {
  status: KeyStatus
  keyType: string
  fingerprint: string
}

/** A private key file found in ~/.ssh that is not in the vault yet. */
export interface KeySuggestion {
  path: string
  name: string
}

export interface Snippet {
  id: string
  name: string
  command: string
  createdAt: number
  updatedAt: number
}

export interface SnippetInput {
  id?: string
  name: string
  command: string
}

export type ThemeMode = 'system' | 'light' | 'dark'
export type Language = 'pt-PT' | 'en'
export const TERMINAL_SCHEMES = [
  'neutral',
  'one-dark',
  'dracula',
  'tokyo-night',
  'catppuccin-mocha',
  'github-dark',
  'nord',
  'gruvbox-dark',
  'monokai',
  'solarized-dark',
  'github-light',
  'catppuccin-latte',
  'gruvbox-light',
  'solarized-light'
] as const
export type TerminalScheme = (typeof TERMINAL_SCHEMES)[number]

export interface Settings {
  theme: ThemeMode
  language: Language
  fontSize: number
  terminalScheme: TerminalScheme
  scrollback: number
  /** Seconds between keepalive packets. */
  keepaliveInterval: number
  /** Remember the commands run in each host (encrypted on disk). */
  commandHistory: boolean
  /** Suggest commands from history while typing at a prompt. */
  suggestions: boolean
}

export const DEFAULT_SETTINGS: Settings = {
  theme: 'system',
  language: 'pt-PT',
  fontSize: 14,
  terminalScheme: 'neutral',
  scrollback: 5000,
  keepaliveInterval: 15,
  commandHistory: true,
  suggestions: true
}

export interface KnownHost {
  /** `${address}:${port}` */
  hostPort: string
  keyType: string
  /** "SHA256:..." */
  fingerprint: string
  addedAt: number
}

/** One successful connection. No secrets: only where and how. */
export interface HistoryEntry {
  id: string
  at: number
  hostId: string | null
  name: string
  username: string
  address: string
  port: number
  authMethod: AuthMethod | null
  keyPath: string
}

// ---------- Port forwarding ----------

/**
 * local: a port on this PC reaches a host:port seen from the server (ssh -L).
 * remote: a port on the server reaches a host:port seen from this PC (ssh -R).
 * dynamic: a SOCKS proxy on this PC; each connection goes out through the server (ssh -D).
 */
export type ForwardType = 'local' | 'remote' | 'dynamic'
export const FORWARD_TYPES = ['local', 'remote', 'dynamic'] as const

export interface ForwardRule {
  id: string
  hostId: string
  label: string
  type: ForwardType
  /** Where it listens: on this PC (local, dynamic) or on the server (remote). */
  bindHost: string
  bindPort: number
  /** Where connections go: seen from the server (local) or from this PC (remote). Unused for dynamic. */
  destHost: string
  destPort: number
  /** Starts by itself whenever this host connects. */
  autoStart: boolean
}
export type ForwardRuleInput = Omit<ForwardRule, 'id'> & { id?: string }

/** stopped; waiting: wanted, for a connection to the host; active: listening. */
export type ForwardState = 'stopped' | 'waiting' | 'starting' | 'active' | 'error'
export interface ForwardStatus {
  id: string
  state: ForwardState
  /** Why it stopped (error), or why the last connection through it failed (while active). */
  error?: AppError
  /** Connections open through it now. */
  connections: number
  /** The port actually listening (a remote forward asked for port 0 gets one from the server). */
  port?: number
  sessionId?: string
}

export interface BootstrapData {
  forwards: ForwardRule[]
  forwardStatus: ForwardStatus[]
  hosts: Host[]
  snippets: Snippet[]
  settings: Settings
  knownHosts: KnownHost[]
  history: HistoryEntry[]
  keys: KeyEntry[]
  encryptionAvailable: boolean
  version: string
  dataDir: string
}

// ---------- SSH ----------

export type SessionStatus = 'connecting' | 'connected' | 'disconnected'

export interface QuickTarget {
  address: string
  port: number
  username: string
  /** Omitted: try agent, then password, then keyboard-interactive. */
  authMethod?: AuthMethod
  keyPath?: string
  /** A vault key (wins over keyPath). */
  keyId?: string
}

export interface ConnectRequest {
  sessionId: string
  hostId?: string
  quick?: QuickTarget
  /** Secrets typed just now, for this connection only (kept in main memory, never stored here). */
  password?: string
  passphrase?: string
  cols: number
  rows: number
}

/** A user-facing error: a translation key plus parameters. */
export interface AppError {
  code: ErrorCode
  params?: Record<string, string | number>
}

export type ErrorCode =
  | 'connRefused'
  | 'hostNotFound'
  | 'timeout'
  | 'unreachable'
  | 'connReset'
  | 'authFailed'
  | 'authCancelled'
  | 'hostKeyRejected'
  | 'hostKeyChanged'
  | 'keepaliveTimeout'
  | 'keyNotFound'
  | 'keyUnsupported'
  | 'keyPpkUnsupported'
  | 'keyBadPassphrase'
  | 'agentUnavailable'
  | 'hostMissing'
  | 'sftpFailed'
  | 'permissionDenied'
  | 'noSuchFile'
  | 'fileExists'
  | 'transferCancelled'
  | 'fileTooBig'
  | 'notAFile'
  | 'openFailed'
  | 'portInUse'
  | 'portDenied'
  | 'forwardRefused'
  | 'unknown'

export interface StatusEvent {
  sessionId: string
  status: SessionStatus
  /** Present when status is disconnected. */
  error?: AppError
  /** True if the disconnect was not requested by the user. */
  unexpected?: boolean
  /** True if the failure was an authentication failure (never auto-retry). */
  authFailure?: boolean
  /** Info about the remote, present when connected. */
  info?: { address: string; port: number; username: string }
}

export interface DataEvent {
  sessionId: string
  data: string
}

// ---------- Prompts (main asks renderer) ----------

export type PromptRequest =
  | {
      id: string
      sessionId: string
      kind: 'hostkey-new'
      hostPort: string
      keyType: string
      fingerprint: string
      otherKnownTypes: string[]
    }
  | {
      id: string
      sessionId: string
      kind: 'hostkey-changed'
      hostPort: string
      keyType: string
      oldFingerprint: string
      newFingerprint: string
    }
  | {
      id: string
      sessionId: string
      kind: 'password' | 'passphrase'
      target: string
      canRemember: boolean
      retry: boolean
    }
  | {
      id: string
      sessionId: string
      kind: 'keyboard-interactive'
      target: string
      name: string
      instructions: string
      prompts: { prompt: string; echo: boolean }[]
    }

export type PromptResponse =
  | { kind: 'hostkey'; accept: boolean }
  | { kind: 'secret'; value: string | null; remember: boolean }
  | { kind: 'answers'; answers: string[] | null }

// ---------- SFTP ----------

export interface RemoteEntry {
  name: string
  path: string
  isDir: boolean
  isLink: boolean
  size: number
  mtime: number
  mode: number
}

/** copy: from one server to another (or within one), streamed through the app. */
export type TransferDirection = 'upload' | 'download' | 'copy'
export type TransferState = 'running' | 'done' | 'error' | 'cancelled'

export interface TransferEvent {
  id: string
  sessionId: string
  direction: TransferDirection
  name: string
  total: number
  transferred: number
  state: TransferState
  error?: AppError
}

/** A remote file being edited in a local app; every save is uploaded back. */
export interface EditEvent {
  id: string
  sessionId: string
  path: string
  name: string
  /** conflict: the file changed on the server since it was opened (or last saved); waiting for an answer. */
  state: 'opened' | 'saving' | 'saved' | 'conflict' | 'error' | 'closed'
  error?: AppError
}

export type Result<T> = { ok: true; value: T } | { ok: false; error: AppError }

// ---------- ssh config import ----------

export interface ImportCandidate {
  alias: string
  address: string
  port: number
  username: string
  keyPath: string
  authMethod: AuthMethod
  /** True if a host with the same address/port/user already exists. */
  duplicate: boolean
}

export interface ImportPreview {
  path: string
  found: boolean
  candidates: ImportCandidate[]
  skipped: string[]
}
