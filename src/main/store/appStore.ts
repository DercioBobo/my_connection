// Persistent app data: hosts, snippets, settings, known hosts, and encrypted secrets.
// Secrets are encrypted with an injected cipher (Electron safeStorage in the app).
import { createHash, randomUUID } from 'node:crypto'
import { isOsId, type OsId } from '../../shared/osDetect'
import { join } from 'node:path'
import { upsertKnownHost } from '../../shared/hostKey'
import {
  DEFAULT_SETTINGS,
  FORWARD_TYPES,
  HOST_COLORS,
  pickHostColor,
  TERMINAL_SCHEMES,
  type Host,
  type CommandEntry,
  type ForwardRule,
  type ForwardRuleInput,
  type HistoryEntry,
  type HostInput,
  type KeyEntry,
  type KeyInput,
  type KnownHost,
  type Settings,
  type Snippet,
  type SnippetInput
} from '../../shared/types'
import { readJsonWithBackup, writeJsonAtomic } from './atomicFile'

export interface Cipher {
  available(): boolean
  encrypt(plain: string): string
  decrypt(encoded: string): string
}

export type StoredHost = Omit<Host, 'hasPassword' | 'hasPassphrase'>
export type StoredKey = Omit<KeyEntry, 'hasPassphrase'>
type SecretKind = 'password' | 'passphrase'
type SecretMap = Record<string, Partial<Record<SecretKind, string>>>

interface ConfigFile {
  version: 1
  /** Hosts left grey by older versions were given a soft colour once. */
  autoColors?: true
  hosts: StoredHost[]
  forwards?: ForwardRule[]
  snippets: Snippet[]
  settings: Settings
  keys: StoredKey[]
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)
const s = (v: unknown, d = ''): string => (typeof v === 'string' ? v : d)
const n = (v: unknown, d: number): number => (typeof v === 'number' && Number.isFinite(v) ? v : d)

function sanitizeHost(v: unknown): StoredHost | null {
  if (!isObj(v) || typeof v.id !== 'string' || typeof v.address !== 'string') return null
  const method = v.authMethod
  return {
    id: v.id,
    name: s(v.name, v.address),
    address: v.address,
    port: Math.min(65535, Math.max(1, Math.round(n(v.port, 22)))),
    username: s(v.username),
    authMethod: method === 'password' || method === 'key' || method === 'agent' || method === 'keyboard-interactive' ? method : 'password',
    keyPath: s(v.keyPath),
    keyId: s(v.keyId),
    group: s(v.group),
    color: (HOST_COLORS as readonly string[]).includes(v.color as string) ? (v.color as StoredHost['color']) : 'slate',
    createdAt: n(v.createdAt, Date.now()),
    updatedAt: n(v.updatedAt, Date.now()),
    lastConnectedAt: typeof v.lastConnectedAt === 'number' ? v.lastConnectedAt : null,
    os: isOsId(v.os) ? v.os : ''
  }
}

export const HISTORY_MAX = 50
export const COMMANDS_MAX = 1000

/** Short fingerprint of a command, to remember which server-history commands were already imported. */
function commandHash(command: string): string {
  return createHash('sha256').update(command).digest('base64url').slice(0, 16)
}

/** One host's saved history: the entries, and the server-history commands already seen (hashed). */
interface CommandStore {
  entries: CommandEntry[]
  seen: string[]
}

function sanitizeHistory(v: unknown): HistoryEntry | null {
  if (!isObj(v) || typeof v.id !== 'string' || typeof v.address !== 'string' || typeof v.username !== 'string') return null
  const m = v.authMethod
  return {
    id: v.id,
    at: n(v.at, 0),
    hostId: typeof v.hostId === 'string' ? v.hostId : null,
    name: s(v.name),
    username: v.username,
    address: v.address,
    port: Math.min(65535, Math.max(1, Math.round(n(v.port, 22)))),
    authMethod: m === 'password' || m === 'key' || m === 'agent' || m === 'keyboard-interactive' ? m : null,
    keyPath: s(v.keyPath)
  }
}

function sanitizeSnippet(v: unknown): Snippet | null {
  if (!isObj(v) || typeof v.id !== 'string' || typeof v.command !== 'string') return null
  return {
    id: v.id,
    name: s(v.name, 'Snippet'),
    command: v.command,
    createdAt: n(v.createdAt, Date.now()),
    updatedAt: n(v.updatedAt, Date.now())
  }
}

export function sanitizeSettings(v: unknown): Settings {
  const o = isObj(v) ? v : {}
  const clamp = (x: unknown, lo: number, hi: number, d: number): number => {
    const val = Math.round(n(x, d))
    return Math.min(hi, Math.max(lo, val))
  }
  return {
    theme: o.theme === 'light' || o.theme === 'dark' || o.theme === 'system' ? o.theme : DEFAULT_SETTINGS.theme,
    language: o.language === 'en' || o.language === 'pt-PT' ? o.language : DEFAULT_SETTINGS.language,
    fontSize: clamp(o.fontSize, 8, 32, DEFAULT_SETTINGS.fontSize),
    terminalScheme: (TERMINAL_SCHEMES as readonly string[]).includes(o.terminalScheme as string)
      ? (o.terminalScheme as Settings['terminalScheme'])
      : DEFAULT_SETTINGS.terminalScheme,
    scrollback: clamp(o.scrollback, 100, 100000, DEFAULT_SETTINGS.scrollback),
    keepaliveInterval: clamp(o.keepaliveInterval, 5, 300, DEFAULT_SETTINGS.keepaliveInterval),
    commandHistory: typeof o.commandHistory === 'boolean' ? o.commandHistory : DEFAULT_SETTINGS.commandHistory,
    suggestions: typeof o.suggestions === 'boolean' ? o.suggestions : DEFAULT_SETTINGS.suggestions
  }
}

function sanitizeForward(v: unknown): ForwardRule | null {
  if (!isObj(v) || typeof v.id !== 'string' || typeof v.hostId !== 'string') return null
  const type = (FORWARD_TYPES as readonly string[]).includes(v.type as string) ? (v.type as ForwardRule['type']) : null
  if (!type) return null
  const port = (x: unknown, d: number): number => Math.min(65535, Math.max(0, Math.round(n(x, d))))
  return {
    id: v.id,
    hostId: v.hostId,
    label: s(v.label),
    type,
    bindHost: s(v.bindHost, '127.0.0.1') || '127.0.0.1',
    bindPort: port(v.bindPort, 0),
    destHost: s(v.destHost),
    destPort: port(v.destPort, 0),
    autoStart: v.autoStart === true
  }
}

function sanitizeKey(v: unknown): StoredKey | null {
  if (!isObj(v) || typeof v.id !== 'string' || typeof v.path !== 'string') return null
  return {
    id: v.id,
    name: s(v.name, 'Chave'),
    path: v.path,
    keyType: s(v.keyType),
    fingerprint: s(v.fingerprint),
    createdAt: n(v.createdAt, Date.now()),
    updatedAt: n(v.updatedAt, Date.now())
  }
}

function sanitizeKnown(v: unknown): KnownHost | null {
  if (!isObj(v) || typeof v.hostPort !== 'string' || typeof v.fingerprint !== 'string') return null
  return { hostPort: v.hostPort, keyType: s(v.keyType, 'unknown'), fingerprint: v.fingerprint, addedAt: n(v.addedAt, 0) }
}

export class AppStore {
  private hostsList: StoredHost[] = []
  private snippetList: Snippet[] = []
  private keyList: StoredKey[] = []
  private forwardList: ForwardRule[] = []
  private settingsValue: Settings = { ...DEFAULT_SETTINGS }
  private known: KnownHost[] = []
  private secrets: SecretMap = {}
  private historyList: HistoryEntry[] = []
  /** Command history per host, each list encrypted on its own. Decrypted lazily into the cache. */
  private commandsEncrypted: Record<string, string> = {}
  private commandsCache = new Map<string, CommandStore>()
  private readonly commandsPath: string
  private readonly historyPath: string
  private readonly configPath: string
  private readonly knownPath: string
  private readonly secretsPath: string

  constructor(
    dir: string,
    private readonly cipher: Cipher
  ) {
    this.configPath = join(dir, 'config.json')
    this.knownPath = join(dir, 'known_hosts.json')
    this.secretsPath = join(dir, 'secrets.json')
    this.historyPath = join(dir, 'history.json')
    this.commandsPath = join(dir, 'commands.json')
  }

  async load(): Promise<void> {
    const cfg = (await readJsonWithBackup(this.configPath)).data
    if (isObj(cfg)) {
      this.hostsList = (Array.isArray(cfg.hosts) ? cfg.hosts : []).map(sanitizeHost).filter((h): h is StoredHost => !!h)
      this.snippetList = (Array.isArray(cfg.snippets) ? cfg.snippets : []).map(sanitizeSnippet).filter((x): x is Snippet => !!x)
      this.settingsValue = sanitizeSettings(cfg.settings)
      this.keyList = (Array.isArray(cfg.keys) ? cfg.keys : []).map(sanitizeKey).filter((k): k is StoredKey => !!k)
      // Rules of hosts that no longer exist are dropped.
      this.forwardList = (Array.isArray(cfg.forwards) ? cfg.forwards : [])
        .map(sanitizeForward)
        .filter((f): f is ForwardRule => !!f && this.hostsList.some((h) => h.id === f.hostId))
      // Once: hosts saved grey (the old default) get a soft colour each. Grey chosen later stays.
      if (cfg.autoColors !== true && this.hostsList.some((h) => h.color === 'slate')) {
        const used = this.hostsList.map((h) => h.color)
        for (const h of this.hostsList) {
          if (h.color !== 'slate') continue
          h.color = pickHostColor(used)
          used.push(h.color)
        }
        await this.saveConfig()
      }
    }
    const known = (await readJsonWithBackup(this.knownPath)).data
    this.known = (Array.isArray(known) ? known : []).map(sanitizeKnown).filter((k): k is KnownHost => !!k)
    const history = (await readJsonWithBackup(this.historyPath)).data
    this.historyList = (Array.isArray(history) ? history : [])
      .map(sanitizeHistory)
      .filter((x): x is HistoryEntry => !!x)
      .slice(0, HISTORY_MAX)
    const commands = (await readJsonWithBackup(this.commandsPath)).data
    if (isObj(commands)) {
      for (const [key, value] of Object.entries(commands)) if (typeof value === 'string') this.commandsEncrypted[key] = value
    }
    const secrets = (await readJsonWithBackup(this.secretsPath)).data
    if (isObj(secrets)) {
      for (const [id, entry] of Object.entries(secrets)) {
        if (!isObj(entry)) continue
        const clean: Partial<Record<SecretKind, string>> = {}
        if (typeof entry.password === 'string') clean.password = entry.password
        if (typeof entry.passphrase === 'string') clean.passphrase = entry.passphrase
        this.secrets[id] = clean
      }
    }
  }

  get encryptionAvailable(): boolean {
    return this.cipher.available()
  }

  // ---------- hosts ----------

  private toPublic(h: StoredHost): Host {
    const sec = this.secrets[h.id] ?? {}
    return { ...h, hasPassword: !!sec.password, hasPassphrase: !!sec.passphrase }
  }

  hosts(): Host[] {
    return this.hostsList.map((h) => this.toPublic(h))
  }

  getHost(id: string): StoredHost | undefined {
    return this.hostsList.find((h) => h.id === id)
  }

  async saveHost(input: HostInput): Promise<Host> {
    const now = Date.now()
    const existing = input.id ? this.getHost(input.id) : undefined
    const host: StoredHost = {
      id: existing?.id ?? randomUUID(),
      name: input.name.trim(),
      address: input.address.trim(),
      port: input.port,
      username: input.username.trim(),
      authMethod: input.authMethod,
      keyPath: input.keyPath.trim(),
      keyId: input.keyId && this.getKey(input.keyId) ? input.keyId : '',
      group: input.group.trim(),
      color: input.color,
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
      lastConnectedAt: existing?.lastConnectedAt ?? null,
      // A new address may be a different machine: found again on the next connection.
      os: existing && existing.address === input.address.trim() && existing.port === input.port ? existing.os : ''
    }
    this.hostsList = existing ? this.hostsList.map((h) => (h.id === host.id ? host : h)) : [...this.hostsList, host]
    let secretsChanged = false
    if (input.password !== undefined) secretsChanged = this.setSecretInMemory(host.id, 'password', input.password) || secretsChanged
    if (input.passphrase !== undefined) secretsChanged = this.setSecretInMemory(host.id, 'passphrase', input.passphrase) || secretsChanged
    await this.saveConfig()
    if (secretsChanged) await this.saveSecrets()
    return this.toPublic(host)
  }

  async duplicateHost(id: string, copySuffix: string): Promise<Host | null> {
    const src = this.getHost(id)
    if (!src) return null
    const now = Date.now()
    const copy: StoredHost = {
      ...src,
      id: randomUUID(),
      name: `${src.name} ${copySuffix}`.slice(0, 100),
      createdAt: now,
      updatedAt: now,
      lastConnectedAt: null
    }
    const idx = this.hostsList.findIndex((h) => h.id === id)
    this.hostsList = [...this.hostsList.slice(0, idx + 1), copy, ...this.hostsList.slice(idx + 1)]
    if (this.secrets[id]) this.secrets[copy.id] = { ...this.secrets[id] }
    await this.saveConfig()
    if (this.secrets[copy.id]) await this.saveSecrets()
    return this.toPublic(copy)
  }

  async deleteHost(id: string): Promise<void> {
    await this.dropCommands(`host:${id}`)
    this.hostsList = this.hostsList.filter((h) => h.id !== id)
    this.forwardList = this.forwardList.filter((f) => f.hostId !== id)
    await this.saveConfig()
    if (this.secrets[id]) {
      delete this.secrets[id]
      await this.saveSecrets()
    }
  }

  /** Records the system found on connecting; null when nothing changed. */
  async setHostOs(id: string, os: OsId | ''): Promise<Host | null> {
    const h = this.getHost(id)
    if (!h || h.os === os) return null
    h.os = os
    await this.saveConfig()
    return this.toPublic(h)
  }

  // ---------- port forwarding rules ----------

  forwards(): ForwardRule[] {
    return this.forwardList
  }

  async saveForward(input: ForwardRuleInput): Promise<ForwardRule | null> {
    if (!this.getHost(input.hostId)) return null
    const dynamic = input.type === 'dynamic'
    const rule: ForwardRule = {
      id: input.id && this.forwardList.some((f) => f.id === input.id) ? input.id : randomUUID(),
      hostId: input.hostId,
      label: input.label.trim(),
      type: input.type,
      bindHost: input.bindHost.trim() || '127.0.0.1',
      bindPort: input.bindPort,
      destHost: dynamic ? '' : input.destHost.trim(),
      destPort: dynamic ? 0 : input.destPort,
      autoStart: input.autoStart
    }
    const exists = this.forwardList.some((f) => f.id === rule.id)
    this.forwardList = exists ? this.forwardList.map((f) => (f.id === rule.id ? rule : f)) : [...this.forwardList, rule]
    await this.saveConfig()
    return rule
  }

  async deleteForward(id: string): Promise<void> {
    this.forwardList = this.forwardList.filter((f) => f.id !== id)
    await this.saveConfig()
  }

  async touchHost(id: string): Promise<Host | null> {
    const h = this.getHost(id)
    if (!h) return null
    h.lastConnectedAt = Date.now()
    await this.saveConfig()
    return this.toPublic(h)
  }

  async addHosts(
    hosts: (Omit<StoredHost, 'id' | 'createdAt' | 'updatedAt' | 'lastConnectedAt' | 'keyId' | 'os'> & { keyId?: string })[]
  ): Promise<Host[]> {
    const now = Date.now()
    const added: StoredHost[] = hosts.map((h) => {
      // An imported IdentityFile that is already in the vault is linked to it.
      const vaultKey = h.keyPath ? this.keyList.find((k) => k.path.toLowerCase() === h.keyPath.toLowerCase()) : undefined
      return {
        ...h,
        keyId: h.keyId ?? vaultKey?.id ?? '',
        id: randomUUID(),
        createdAt: now,
        updatedAt: now,
        lastConnectedAt: null,
        os: ''
      }
    })
    // Imported hosts without a colour of their own get soft ones, spread out.
    const used = this.hostsList.map((h) => h.color)
    for (const h of added) {
      if (h.color !== 'slate') continue
      h.color = pickHostColor(used)
      used.push(h.color)
    }
    this.hostsList = [...this.hostsList, ...added]
    await this.saveConfig()
    return added.map((h) => this.toPublic(h))
  }

  // ---------- secrets ----------

  /** Returns a decrypted secret for use in main only. Never send it to the renderer. */
  getSecret(hostId: string, kind: SecretKind): string | undefined {
    const enc = this.secrets[hostId]?.[kind]
    if (!enc || !this.cipher.available()) return undefined
    try {
      return this.cipher.decrypt(enc)
    } catch {
      return undefined
    }
  }

  async setSecret(hostId: string, kind: SecretKind, value: string): Promise<boolean> {
    if (!this.getHost(hostId)) return false
    const changed = this.setSecretInMemory(hostId, kind, value)
    if (changed) await this.saveSecrets()
    return changed
  }

  private setSecretInMemory(hostId: string, kind: SecretKind, value: string): boolean {
    const entry = { ...(this.secrets[hostId] ?? {}) }
    if (value === '') {
      if (!entry[kind]) return false
      delete entry[kind]
    } else {
      // Without OS encryption we never persist secrets; the user is asked each time.
      if (!this.cipher.available()) return false
      entry[kind] = this.cipher.encrypt(value)
    }
    if (entry.password || entry.passphrase) this.secrets[hostId] = entry
    else delete this.secrets[hostId]
    return true
  }

  // ---------- snippets ----------

  snippets(): Snippet[] {
    return [...this.snippetList]
  }

  async saveSnippet(input: SnippetInput): Promise<Snippet> {
    const now = Date.now()
    const existing = input.id ? this.snippetList.find((x) => x.id === input.id) : undefined
    const snip: Snippet = {
      id: existing?.id ?? randomUUID(),
      name: input.name.trim(),
      command: input.command,
      createdAt: existing?.createdAt ?? now,
      updatedAt: now
    }
    this.snippetList = existing ? this.snippetList.map((x) => (x.id === snip.id ? snip : x)) : [...this.snippetList, snip]
    await this.saveConfig()
    return snip
  }

  async deleteSnippet(id: string): Promise<void> {
    this.snippetList = this.snippetList.filter((x) => x.id !== id)
    await this.saveConfig()
  }

  // ---------- settings ----------

  settings(): Settings {
    return { ...this.settingsValue }
  }

  async updateSettings(patch: Partial<Settings>): Promise<Settings> {
    this.settingsValue = sanitizeSettings({ ...this.settingsValue, ...patch })
    await this.saveConfig()
    return this.settings()
  }

  // ---------- known hosts ----------

  knownHosts(): KnownHost[] {
    return [...this.known]
  }

  async addKnownHost(entry: KnownHost): Promise<void> {
    this.known = upsertKnownHost(this.known, entry)
    await writeJsonAtomic(this.knownPath, this.known)
  }

  async removeKnownHost(hostPort: string, keyType: string): Promise<void> {
    this.known = this.known.filter((k) => !(k.hostPort === hostPort && k.keyType === keyType))
    await writeJsonAtomic(this.knownPath, this.known)
  }

  // ---------- key vault ----------

  private toPublicKey(k: StoredKey): KeyEntry {
    return { ...k, hasPassphrase: !!this.secrets[k.id]?.passphrase }
  }

  keys(): KeyEntry[] {
    return this.keyList.map((k) => this.toPublicKey(k))
  }

  getKey(id: string): StoredKey | undefined {
    return this.keyList.find((k) => k.id === id)
  }

  async saveKey(input: KeyInput, info: { keyType: string; fingerprint: string }): Promise<KeyEntry> {
    const now = Date.now()
    const existing = input.id ? this.getKey(input.id) : undefined
    const key: StoredKey = {
      id: existing?.id ?? randomUUID(),
      name: input.name.trim(),
      path: input.path.trim(),
      keyType: info.keyType || (existing?.path === input.path.trim() ? existing.keyType : ''),
      fingerprint: info.fingerprint || (existing?.path === input.path.trim() ? existing.fingerprint : ''),
      createdAt: existing?.createdAt ?? now,
      updatedAt: now
    }
    this.keyList = existing ? this.keyList.map((k) => (k.id === key.id ? key : k)) : [...this.keyList, key]
    // A different file does not keep the old file's passphrase.
    const pathChanged = !!existing && existing.path !== key.path
    let secretsChanged = false
    if (input.passphrase !== undefined) secretsChanged = this.setSecretInMemory(key.id, 'passphrase', input.passphrase)
    else if (pathChanged) secretsChanged = this.setSecretInMemory(key.id, 'passphrase', '')
    await this.saveConfig()
    if (secretsChanged) await this.saveSecrets()
    return this.toPublicKey(key)
  }

  /** Hosts that used this key keep working: they get its file path back. Returns the hosts changed. */
  async deleteKey(id: string): Promise<Host[]> {
    const key = this.getKey(id)
    if (!key) return []
    const changed: StoredHost[] = []
    this.hostsList = this.hostsList.map((h) => {
      if (h.keyId !== id) return h
      const next = { ...h, keyId: '', keyPath: key.path, updatedAt: Date.now() }
      changed.push(next)
      return next
    })
    this.keyList = this.keyList.filter((k) => k.id !== id)
    await this.saveConfig()
    if (this.secrets[id]) {
      delete this.secrets[id]
      await this.saveSecrets()
    }
    return changed.map((h) => this.toPublic(h))
  }

  // ---------- command history ----------

  private loadCommands(key: string): CommandStore {
    const cached = this.commandsCache.get(key)
    if (cached) return cached
    const store: CommandStore = { entries: [], seen: [] }
    const enc = this.commandsEncrypted[key]
    if (enc && this.cipher.available()) {
      try {
        const parsed: unknown = JSON.parse(this.cipher.decrypt(enc))
        // Older files hold just the list.
        const entries: unknown = Array.isArray(parsed) ? parsed : isObj(parsed) ? parsed.entries : []
        const seen: unknown = isObj(parsed) ? parsed.seen : []
        if (Array.isArray(entries)) {
          store.entries = entries
            .filter(
              (e): e is CommandEntry => isObj(e) && typeof e.id === 'string' && typeof e.command === 'string' && typeof e.at === 'number'
            )
            .map((e) => ({ id: e.id, command: e.command, at: e.at, ...(e.fromServer === true ? { fromServer: true } : {}) }))
        }
        if (Array.isArray(seen)) store.seen = seen.filter((h): h is string => typeof h === 'string')
      } catch {
        // unreadable: start empty
      }
    }
    this.commandsCache.set(key, store)
    return store
  }

  listCommands(key: string): CommandEntry[] {
    return [...this.loadCommands(key).entries]
  }

  /** Newest first; running the same command again moves it to the top. */
  async addCommand(key: string, command: string): Promise<CommandEntry[]> {
    const { entries, seen } = this.loadCommands(key)
    const list = [{ id: randomUUID(), command, at: Date.now() }, ...entries.filter((e) => e.command !== command)].slice(0, COMMANDS_MAX)
    return this.setCommands(key, { entries: list, seen })
  }

  async removeCommand(key: string, id: string): Promise<CommandEntry[]> {
    const { entries, seen } = this.loadCommands(key)
    return this.setCommands(key, { entries: entries.filter((e) => e.id !== id), seen })
  }

  clearCommands(key: string): Promise<CommandEntry[]> {
    // The server's commands count as seen: clearing is not undone by the next connection.
    return this.setCommands(key, { entries: [], seen: this.loadCommands(key).seen })
  }

  /** Forgets everything for a host, including what was seen on the server (the host was deleted). */
  async dropCommands(key: string): Promise<void> {
    this.commandsCache.delete(key)
    if (!(key in this.commandsEncrypted)) return
    delete this.commandsEncrypted[key]
    if (this.cipher.available()) await writeJsonAtomic(this.commandsPath, this.commandsEncrypted)
  }

  /**
   * Merges the server shell's history (newest first) into a host's history. Only commands not seen
   * on the server before are added, so a command removed here does not come back. The first time,
   * they go below what is already there (they are older); later, on top (run since the last sync).
   * Returns the new list, or null when nothing changed.
   */
  async mergeServerCommands(key: string, serverNewestFirst: readonly string[]): Promise<CommandEntry[] | null> {
    const { entries, seen } = this.loadCommands(key)
    const seenSet = new Set(seen)
    const firstSync = seen.length === 0
    const have = new Set(entries.map((e) => e.command))
    const hashes = serverNewestFirst.map(commandHash)
    const now = Date.now()
    const fresh: CommandEntry[] = []
    serverNewestFirst.forEach((command, i) => {
      if (seenSet.has(hashes[i] as string) || have.has(command)) return
      have.add(command)
      fresh.push({ id: randomUUID(), command, at: now, fromServer: true })
    })
    // Seen = the server's current list: bounded, and enough to recognise anything still in its history.
    const nextSeen = [...new Set(hashes)]
    const seenChanged = nextSeen.length !== seen.length || nextSeen.some((h) => !seenSet.has(h))
    if (!fresh.length && !seenChanged) return null
    const list = (firstSync ? [...entries, ...fresh] : [...fresh, ...entries]).slice(0, COMMANDS_MAX)
    return this.setCommands(key, { entries: list, seen: nextSeen })
  }

  private async setCommands(key: string, store: CommandStore): Promise<CommandEntry[]> {
    this.commandsCache.set(key, store)
    // Without OS encryption commands are kept for this run only, never written in plain text.
    if (!this.cipher.available()) return [...store.entries]
    if (store.entries.length || store.seen.length) this.commandsEncrypted[key] = this.cipher.encrypt(JSON.stringify(store))
    else delete this.commandsEncrypted[key]
    await writeJsonAtomic(this.commandsPath, this.commandsEncrypted)
    return [...store.entries]
  }

  // ---------- connection history ----------

  history(): HistoryEntry[] {
    return [...this.historyList]
  }

  /** Newest first. Connecting again to the same place moves it to the top instead of adding a duplicate. */
  async addHistory(entry: Omit<HistoryEntry, 'id' | 'at'>): Promise<HistoryEntry[]> {
    const same = (h: HistoryEntry): boolean =>
      h.hostId === entry.hostId &&
      h.username === entry.username &&
      h.address.toLowerCase() === entry.address.toLowerCase() &&
      h.port === entry.port
    this.historyList = [{ ...entry, id: randomUUID(), at: Date.now() }, ...this.historyList.filter((h) => !same(h))].slice(0, HISTORY_MAX)
    await writeJsonAtomic(this.historyPath, this.historyList)
    return this.history()
  }

  async removeHistory(id: string): Promise<HistoryEntry[]> {
    this.historyList = this.historyList.filter((h) => h.id !== id)
    await writeJsonAtomic(this.historyPath, this.historyList)
    return this.history()
  }

  async clearHistory(): Promise<HistoryEntry[]> {
    this.historyList = []
    await writeJsonAtomic(this.historyPath, this.historyList)
    return []
  }

  // ---------- persistence ----------

  private saveConfig(): Promise<void> {
    const data: ConfigFile = {
      version: 1,
      autoColors: true,
      hosts: this.hostsList,
      forwards: this.forwardList,
      snippets: this.snippetList,
      settings: this.settingsValue,
      keys: this.keyList
    }
    return writeJsonAtomic(this.configPath, data)
  }

  private saveSecrets(): Promise<void> {
    return writeJsonAtomic(this.secretsPath, this.secrets)
  }
}
