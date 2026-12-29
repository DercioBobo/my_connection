// One SSH connection with an interactive shell. Independent of Electron so it
// can be exercised by integration tests against ssh2's built-in Server.
import { createHash } from 'node:crypto'
import { StringDecoder } from 'node:string_decoder'
import {
  Client,
  type AnyAuthMethod,
  type AuthenticationType,
  type ClientChannel,
  type ConnectConfig,
  type KeyboardInteractiveCallback,
  type Prompt,
  type SFTPWrapper
} from 'ssh2'
import { AppErrorException, toAppError } from '../../shared/errors'
import { decideHostKey, hostPortKey, keyTypeFromBlob } from '../../shared/hostKey'
import type {
  AppError,
  AuthMethod,
  KnownHost,
  PromptRequest,
  PromptResponse,
  SessionStatus,
  StatusEvent
} from '../../shared/types'
import { loadPrivateKey } from './keys'
import { PausableTimer } from './pausableTimer'

/** Characters of unacknowledged output before we pause the remote stream. */
export const HIGH_WATER = 512 * 1024
export const LOW_WATER = 128 * 1024
const BATCH_MS = 12
const MAX_BATCH = 64 * 1024
const HANDSHAKE_MS = 20_000
const MAX_SECRET_ATTEMPTS = 3

type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never
export type PromptInput = DistributiveOmit<PromptRequest, 'id' | 'sessionId'>

export interface Prompter {
  ask(sessionId: string, req: PromptInput): Promise<PromptResponse | null>
  /** One-way notice (e.g. host key changed). Survives the session closing. */
  notify(sessionId: string, req: PromptInput): void
  cancelAll(sessionId: string): void
}

export interface KnownHostsAccess {
  list(): KnownHost[]
  add(entry: KnownHost): void
}

export interface ResolvedTarget {
  address: string
  port: number
  username: string
  authMethod: AuthMethod | 'auto'
  keyPath: string
  password?: string
  passphrase?: string
  /** Shown in prompts, e.g. "root@example.com". */
  label: string
  /** True if secrets may be remembered (saved host + encryption available). */
  canRemember: boolean
}

export interface SessionOptions {
  keepaliveInterval: number // seconds
  keepaliveCountMax: number
  handshakeTimeoutMs?: number
}

export interface SessionDeps {
  prompter: Prompter
  knownHosts: KnownHostsAccess
  detectAgent: () => string | null
  rememberSecret?: (kind: 'password' | 'passphrase', value: string) => void
  onStatus: (ev: Omit<StatusEvent, 'sessionId'>) => void
  onData: (data: string) => void
  onConnected?: () => void
}

type AuthStep = 'none' | 'password' | 'publickey' | 'agent' | 'keyboard-interactive'

/**
 * Auth steps per method. Like OpenSSH we start with "none" so the server tells us which
 * methods it accepts before we ask the user for anything (e.g. 2FA-only servers).
 */
function stepsFor(method: AuthMethod | 'auto', hasAgent: boolean): AuthStep[] {
  return ['none', ...methodSteps(method, hasAgent)]
}

function methodSteps(method: AuthMethod | 'auto', hasAgent: boolean): AuthStep[] {
  switch (method) {
    case 'password':
      return ['password', 'keyboard-interactive']
    case 'key':
      return ['publickey', 'keyboard-interactive']
    case 'agent':
      return ['agent', 'keyboard-interactive']
    case 'keyboard-interactive':
      return ['keyboard-interactive']
    case 'auto':
      return hasAgent ? ['agent', 'password', 'keyboard-interactive'] : ['password', 'keyboard-interactive']
  }
}

export function fingerprintOf(key: Buffer): string {
  return 'SHA256:' + createHash('sha256').update(key).digest('base64').replace(/=+$/, '')
}

export class SshSession {
  private client: Client | null = null
  private stream: ClientChannel | null = null
  private sftpPromise: Promise<SFTPWrapper> | null = null
  private gen = 0
  private state: SessionStatus = 'disconnected'
  private cols = 80
  private rows = 24

  // per-attempt state
  private expectedClose = false
  private shellClosed = false
  private lastError: unknown = null
  private noRetry = false
  private hadAuthReject = false

  // output batching and flow control
  private decoder = new StringDecoder('utf8')
  private pending = ''
  private flushTimer: NodeJS.Timeout | null = null
  private flushNow: NodeJS.Immediate | null = null
  private unacked = 0
  private paused = false

  constructor(
    readonly id: string,
    private target: ResolvedTarget,
    private readonly deps: SessionDeps,
    private options: SessionOptions
  ) {}

  get status(): SessionStatus {
    return this.state
  }

  get connectedClient(): Client | null {
    return this.state === 'connected' ? this.client : null
  }

  updateOptions(options: SessionOptions): void {
    this.options = options
  }

  /** Starts (or restarts) the connection. Results are reported via onStatus. */
  async connect(cols: number, rows: number): Promise<void> {
    this.cols = cols
    this.rows = rows
    this.teardown()
    const gen = ++this.gen
    this.expectedClose = false
    this.shellClosed = false
    this.lastError = null
    this.noRetry = false
    this.hadAuthReject = false
    this.decoder = new StringDecoder('utf8')
    this.pending = ''
    this.unacked = 0
    this.paused = false
    this.setState('connecting')

    const agentPath = this.deps.detectAgent()
    const remaining = stepsFor(this.target.authMethod, agentPath !== null)
    const client = new Client()
    this.client = client

    const timer = new PausableTimer(this.options.handshakeTimeoutMs ?? HANDSHAKE_MS, () => {
      if (gen !== this.gen) return
      this.lastError = new AppErrorException({
        code: 'timeout',
        params: { address: this.target.address, port: this.target.port }
      })
      client.destroy()
    })
    const ask = async (req: PromptInput): Promise<PromptResponse | null> => {
      timer.pause()
      try {
        return await this.deps.prompter.ask(this.id, req)
      } finally {
        timer.resume()
      }
    }

    let lastStep: AuthStep | null = null
    let passwordAttempts = 0

    const makeAuth = async (step: AuthStep): Promise<AnyAuthMethod | 'skip' | 'cancel'> => {
      const username = this.target.username
      if (step === 'none') return { type: 'none', username }
      if (step === 'password') {
        if (this.target.password === undefined || passwordAttempts > 0) {
          if (passwordAttempts >= MAX_SECRET_ATTEMPTS) return 'skip'
          const res = await ask({
            kind: 'password',
            target: this.target.label,
            canRemember: this.target.canRemember,
            retry: passwordAttempts > 0
          })
          if (!res || res.kind !== 'secret' || res.value === null) return 'cancel'
          this.target.password = res.value
          if (res.remember) this.deps.rememberSecret?.('password', res.value)
        }
        passwordAttempts++
        return { type: 'password', username, password: this.target.password }
      }
      if (step === 'publickey') {
        for (let attempt = 0; attempt <= MAX_SECRET_ATTEMPTS; attempt++) {
          const loaded = await loadPrivateKey(this.target.keyPath, this.target.passphrase)
          if (loaded.kind === 'ok') {
            return { type: 'publickey', username, key: loaded.key, passphrase: this.target.passphrase }
          }
          const res = await ask({
            kind: 'passphrase',
            target: this.target.keyPath,
            canRemember: this.target.canRemember,
            retry: loaded.kind === 'badPassphrase'
          })
          if (!res || res.kind !== 'secret' || res.value === null) return 'cancel'
          this.target.passphrase = res.value
          if (res.remember) this.deps.rememberSecret?.('passphrase', res.value)
        }
        throw new AppErrorException({ code: 'keyBadPassphrase', params: { path: this.target.keyPath } })
      }
      if (step === 'agent') {
        if (!agentPath) return 'skip'
        return { type: 'agent', username, agent: agentPath }
      }
      let usedSavedPassword = false
      return {
        type: 'keyboard-interactive',
        username,
        prompt: (
          name: string,
          instructions: string,
          _lang: string,
          prompts: Prompt[],
          finish: KeyboardInteractiveCallback
        ) => {
          if (gen !== this.gen) return
          if (prompts.length === 0) return finish([])
          const only = prompts.length === 1 ? prompts[0] : null
          if (
            only &&
            !only.echo &&
            /password/i.test(only.prompt) &&
            this.target.password !== undefined &&
            !usedSavedPassword &&
            passwordAttempts === 0
          ) {
            usedSavedPassword = true
            return finish([this.target.password])
          }
          void ask({
            kind: 'keyboard-interactive',
            target: this.target.label,
            name,
            instructions,
            prompts: prompts.map((p) => ({ prompt: p.prompt, echo: !!p.echo }))
          }).then((res) => {
            if (gen !== this.gen) return
            if (!res || res.kind !== 'answers' || !res.answers) {
              this.lastError = new AppErrorException({ code: this.hadAuthReject ? 'authFailed' : 'authCancelled' })
              this.noRetry = true
              client.end()
              return
            }
            finish(res.answers)
          })
        }
      }
    }

    const authHandler = (
      methodsLeft: AuthenticationType[] | null,
      partialSuccess: boolean | null,
      next: (auth: AnyAuthMethod | false) => void
    ): void => {
      if (lastStep && lastStep !== 'none' && !partialSuccess) {
        this.hadAuthReject = true
        if (lastStep === 'password' && passwordAttempts < MAX_SECRET_ATTEMPTS) remaining.unshift('password')
      }
      void (async () => {
        while (remaining.length) {
          const step = remaining.shift() as AuthStep
          const serverName = step === 'agent' ? 'publickey' : step
          if (step !== 'none' && methodsLeft && !methodsLeft.includes(serverName as AuthenticationType)) continue
          const auth = await makeAuth(step)
          if (gen !== this.gen) return
          if (auth === 'skip') continue
          if (auth === 'cancel') {
            this.lastError = new AppErrorException({ code: this.hadAuthReject ? 'authFailed' : 'authCancelled' })
            this.noRetry = true
            return next(false)
          }
          lastStep = step
          return next(auth)
        }
        next(false)
      })().catch((err: unknown) => {
        if (gen !== this.gen) return
        this.lastError = err
        this.noRetry = true
        next(false)
      })
    }

    const config: ConnectConfig = {
      host: this.target.address,
      port: this.target.port,
      username: this.target.username,
      readyTimeout: 0,
      keepaliveInterval: this.options.keepaliveInterval * 1000,
      keepaliveCountMax: this.options.keepaliveCountMax,
      authHandler: authHandler as unknown as ConnectConfig['authHandler'],
      hostVerifier: (key: Buffer, verify: (valid: boolean) => void) => {
        this.verifyHostKey(key, gen, ask).then(
          (ok) => verify(ok),
          () => verify(false)
        )
      }
    }

    client.on('ready', () => {
      if (gen !== this.gen) return
      timer.clear()
      client.shell({ term: 'xterm-256color', cols: this.cols, rows: this.rows }, (err, stream) => {
        if (gen !== this.gen) return
        if (err) {
          this.lastError = err
          client.end()
          return
        }
        this.stream = stream
        stream.on('data', (chunk: Buffer) => this.handleData(chunk, gen))
        stream.stderr.on('data', (chunk: Buffer) => this.handleData(chunk, gen))
        stream.on('close', () => {
          if (gen !== this.gen) return
          this.shellClosed = true
          client.end()
        })
        this.setState('connected')
        this.deps.onConnected?.()
      })
    })
    client.on('error', (err: Error & { level?: string }) => {
      if (gen !== this.gen) return
      // Agent errors are not fatal: authentication moves on to the next method.
      if (err.level === 'agent') return
      if (!this.lastError) this.lastError = err
      if (err.level === 'client-authentication') this.noRetry = true
    })
    client.on('close', () => {
      timer.clear()
      if (gen !== this.gen) return
      this.onClosed()
    })

    try {
      client.connect(config)
      // Send each key at once instead of waiting for the previous one to be acknowledged (Nagle).
      client.setNoDelay(true)
    } catch (err) {
      this.lastError = err
      timer.clear()
      this.onClosed()
    }
  }

  private async verifyHostKey(
    key: Buffer,
    gen: number,
    ask: (req: PromptInput) => Promise<PromptResponse | null>
  ): Promise<boolean> {
    const keyType = keyTypeFromBlob(key)
    const fingerprint = fingerprintOf(key)
    const hostPort = hostPortKey(this.target.address, this.target.port)
    const decision = decideHostKey(this.deps.knownHosts.list(), hostPort, keyType, fingerprint)
    if (decision.kind === 'trusted') return true
    if (decision.kind === 'changed') {
      this.noRetry = true
      this.lastError = new AppErrorException({
        code: 'hostKeyChanged',
        params: { old: decision.old.fingerprint, new: fingerprint, host: hostPort }
      })
      // Show the warning; the connection is blocked regardless of the answer.
      this.deps.prompter.notify(this.id, {
        kind: 'hostkey-changed',
        hostPort,
        keyType,
        oldFingerprint: decision.old.fingerprint,
        newFingerprint: fingerprint
      })
      return false
    }
    const res = await ask({
      kind: 'hostkey-new',
      hostPort,
      keyType,
      fingerprint,
      otherKnownTypes: decision.otherKnownTypes
    })
    if (gen !== this.gen) return false
    if (res && res.kind === 'hostkey' && res.accept) {
      this.deps.knownHosts.add({ hostPort, keyType, fingerprint, addedAt: Date.now() })
      return true
    }
    this.noRetry = true
    this.lastError = new AppErrorException({ code: 'hostKeyRejected', params: { host: hostPort } })
    return false
  }

  private handleData(chunk: Buffer, gen: number): void {
    if (gen !== this.gen) return
    const text = this.decoder.write(chunk)
    if (!text) return
    this.pending += text
    this.unacked += text.length
    if (this.unacked > HIGH_WATER && !this.paused && this.stream) {
      this.paused = true
      this.stream.pause()
    }
    if (this.pending.length >= MAX_BATCH) this.flush()
    else if (!this.flushTimer && !this.flushNow) {
      // Output after a pause (the echo of a key) goes out at once, together with whatever else
      // arrived with it; what follows closely is batched.
      this.flushNow = setImmediate(() => this.flushAndBatch())
    }
  }

  private flushAndBatch(): void {
    this.flush()
    this.flushTimer = setTimeout(() => {
      this.flushTimer = null
      if (this.pending) this.flushAndBatch()
    }, BATCH_MS)
  }

  private flush(): void {
    if (this.flushNow) clearImmediate(this.flushNow)
    this.flushNow = null
    if (this.flushTimer) {
      clearTimeout(this.flushTimer)
      this.flushTimer = null
    }
    if (!this.pending) return
    const data = this.pending
    this.pending = ''
    this.deps.onData(data)
  }

  /** The renderer reports how many characters it has rendered. */
  ack(chars: number): void {
    this.unacked = Math.max(0, this.unacked - chars)
    if (this.paused && this.unacked < LOW_WATER) {
      this.paused = false
      this.stream?.resume()
    }
  }

  write(data: string): void {
    if (this.state !== 'connected' || !this.stream) return
    this.stream.write(data)
  }

  resize(cols: number, rows: number): void {
    this.cols = cols
    this.rows = rows
    if (this.stream && this.state === 'connected') this.stream.setWindow(rows, cols, 0, 0)
  }

  sftp(): Promise<SFTPWrapper> {
    const client = this.connectedClient
    if (!client) return Promise.reject(new AppErrorException({ code: 'sftpFailed' }))
    if (!this.sftpPromise) {
      const gen = this.gen
      this.sftpPromise = new Promise<SFTPWrapper>((resolve, reject) => {
        client.sftp((err, sftp) => {
          if (err) {
            if (gen === this.gen) this.sftpPromise = null
            return reject(err)
          }
          sftp.on('close', () => {
            if (gen === this.gen) this.sftpPromise = null
          })
          resolve(sftp)
        })
      })
    }
    return this.sftpPromise
  }

  /** User-requested disconnect. */
  close(): void {
    this.expectedClose = true
    this.deps.prompter.cancelAll(this.id)
    const client = this.client
    if (!client) return
    if (this.state === 'connected') client.end()
    else client.destroy()
  }

  private onClosed(): void {
    this.flush()
    const rest = this.decoder.end()
    if (rest) this.deps.onData(rest)
    this.deps.prompter.cancelAll(this.id)
    const ctx = { address: this.target.address, port: this.target.port }
    const expected = this.expectedClose || (this.shellClosed && !this.lastError)
    let error: AppError | undefined
    if (this.lastError) error = toAppError(this.lastError, ctx)
    else if (!expected) error = { code: 'connReset', params: ctx }
    const authFailure = this.noRetry || error?.code === 'authFailed'
    this.stream = null
    this.client = null
    this.sftpPromise = null
    this.state = 'disconnected'
    this.deps.onStatus({ status: 'disconnected', error, unexpected: !expected, authFailure })
  }

  private setState(status: SessionStatus): void {
    this.state = status
    if (status === 'connected') {
      this.deps.onStatus({
        status,
        info: { address: this.target.address, port: this.target.port, username: this.target.username }
      })
    } else {
      this.deps.onStatus({ status })
    }
  }

  /** Drops the current client without reporting (used before reconnecting and on dispose). */
  private teardown(): void {
    if (this.flushTimer) clearTimeout(this.flushTimer)
    this.flushTimer = null
    if (this.flushNow) clearImmediate(this.flushNow)
    this.flushNow = null
    const client = this.client
    this.gen++
    this.client = null
    this.stream = null
    this.sftpPromise = null
    if (client) {
      client.removeAllListeners()
      client.on('error', () => {})
      client.destroy()
    }
  }

  dispose(): void {
    this.expectedClose = true
    this.deps.prompter.cancelAll(this.id)
    this.teardown()
    this.state = 'disconnected'
  }
}
