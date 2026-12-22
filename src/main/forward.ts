// Port forwarding over open SSH connections: local (ssh -L), remote (ssh -R) and dynamic
// SOCKS (ssh -D). A rule runs on a connected session of its host. Starting a rule whose host is
// not connected leaves it waiting; it starts as soon as that host connects (the window opens
// the connection), and goes back to waiting if the connection drops, until stopped.
import { connect as netConnect, createServer, type Server, type Socket } from 'node:net'
import type { Duplex } from 'node:stream'
import type { Client } from 'ssh2'
import { parseGreeting, parseRequest, replyFor } from './socks'
import type { AppError, ForwardRule, ForwardStatus } from '../shared/types'

export interface ForwardDeps {
  rules(): ForwardRule[]
  /** Connected sessions of a host. */
  sessionsFor(hostId: string): { id: string; client: Client }[]
  emit(status: ForwardStatus): void
}

interface Tunnel {
  rule: ForwardRule
  sessionId: string
  client: Client
  server?: Server
  /** The server port of a remote forward, once the server accepted it. */
  remotePort?: number
  /** Connections through it (the local side). */
  conns: Set<Duplex>
}

/** Joins a local socket and an SSH channel; either closing closes both. */
function join(a: Duplex, b: Duplex): void {
  a.on('error', () => undefined)
  b.on('error', () => undefined)
  a.pipe(b)
  b.pipe(a)
  const end = (): void => {
    a.destroy()
    b.destroy()
  }
  a.on('close', end)
  b.on('close', end)
}

function listenError(err: NodeJS.ErrnoException, port: number): AppError {
  if (err.code === 'EADDRINUSE') return { code: 'portInUse', params: { port } }
  if (err.code === 'EACCES') return { code: 'portDenied', params: { port } }
  return { code: 'unknown', params: { detail: err.message } }
}

export class ForwardManager {
  /** Rules the user started (or that start with their host): run whenever their host is connected. */
  private wanted = new Set<string>()
  private tunnels = new Map<string, Tunnel>()
  private statuses = new Map<string, ForwardStatus>()
  private hooked = new WeakSet<Client>()

  constructor(private readonly deps: ForwardDeps) {}

  statusList(): ForwardStatus[] {
    return this.deps.rules().map((r) => this.statuses.get(r.id) ?? { id: r.id, state: 'stopped', connections: 0 })
  }

  /** Starts a rule now if its host is connected; otherwise it waits for a connection. */
  start(id: string): ForwardStatus['state'] {
    const rule = this.rule(id)
    if (!rule) return 'stopped'
    this.wanted.add(id)
    const t = this.tunnels.get(id)
    if (t) return this.statuses.get(id)?.state ?? 'starting'
    const session = this.deps.sessionsFor(rule.hostId)[0]
    if (session) {
      this.open(rule, session.id, session.client)
      return 'starting'
    }
    this.set(id, { state: 'waiting', connections: 0, error: undefined, port: undefined, sessionId: undefined })
    return 'waiting'
  }

  stop(id: string): void {
    this.wanted.delete(id)
    this.close(id)
    if (this.rule(id)) this.set(id, { state: 'stopped', connections: 0, error: undefined, port: undefined, sessionId: undefined })
  }

  /** After rules were saved or deleted: drops tunnels of deleted rules, restarts changed ones. */
  sync(): void {
    const rules = new Map(this.deps.rules().map((r) => [r.id, r]))
    for (const id of [...this.wanted]) if (!rules.has(id)) this.wanted.delete(id)
    for (const [id, t] of [...this.tunnels]) {
      const rule = rules.get(id)
      if (!rule) {
        this.close(id)
        continue
      }
      if (JSON.stringify(rule) !== JSON.stringify(t.rule)) {
        this.close(id)
        if (rule.hostId === t.rule.hostId) this.open(rule, t.sessionId, t.client)
        else this.start(id)
      }
    }
    for (const id of [...this.statuses.keys()]) if (!rules.has(id)) this.statuses.delete(id)
  }

  /** A session of a host connected: its auto-start rules and the ones waiting for it start. */
  sessionUp(sessionId: string, hostId: string, client: Client): void {
    this.hook(client)
    for (const rule of this.deps.rules()) {
      if (rule.hostId !== hostId) continue
      if (rule.autoStart) this.wanted.add(rule.id)
      if (this.wanted.has(rule.id) && !this.tunnels.has(rule.id)) this.open(rule, sessionId, client)
    }
  }

  /** A session closed or dropped: its tunnels move to another session of the host, or wait. */
  sessionDown(sessionId: string): void {
    for (const [id, t] of [...this.tunnels]) {
      if (t.sessionId !== sessionId) continue
      this.close(id)
      if (!this.wanted.has(id)) continue
      const other = this.deps.sessionsFor(t.rule.hostId).find((s) => s.id !== sessionId)
      if (other) this.open(t.rule, other.id, other.client)
      else this.set(id, { state: 'waiting', connections: 0, port: undefined, sessionId: undefined })
    }
  }

  stopAll(): void {
    for (const id of [...this.tunnels.keys()]) this.close(id)
    this.wanted.clear()
  }

  // ---- internals ----

  private rule(id: string): ForwardRule | undefined {
    return this.deps.rules().find((r) => r.id === id)
  }

  private set(id: string, patch: Partial<ForwardStatus>): void {
    const prev = this.statuses.get(id) ?? { id, state: 'stopped' as const, connections: 0 }
    const next: ForwardStatus = { ...prev, ...patch, id }
    for (const k of Object.keys(next) as (keyof ForwardStatus)[]) if (next[k] === undefined) delete next[k]
    this.statuses.set(id, next)
    this.deps.emit(next)
  }

  private live(t: Tunnel): boolean {
    return this.tunnels.get(t.rule.id) === t
  }

  private track(t: Tunnel, conn: Duplex): void {
    t.conns.add(conn)
    this.set(t.rule.id, { connections: t.conns.size })
    conn.on('close', () => {
      t.conns.delete(conn)
      if (this.live(t)) this.set(t.rule.id, { connections: t.conns.size })
    })
  }

  /** A connection through a working tunnel failed: shown on the rule, the tunnel keeps running. */
  private connFailed(t: Tunnel, host: string, port: number): void {
    if (this.live(t)) this.set(t.rule.id, { error: { code: 'forwardRefused', params: { detail: `${host}:${port}` } } })
  }

  private failed(t: Tunnel, error: AppError): void {
    if (!this.live(t)) return
    this.close(t.rule.id)
    // A rule that cannot listen stays stopped until the user starts it again (after fixing the port).
    this.wanted.delete(t.rule.id)
    this.set(t.rule.id, { state: 'error', error, connections: 0, port: undefined, sessionId: undefined })
  }

  private open(rule: ForwardRule, sessionId: string, client: Client): void {
    const t: Tunnel = { rule, sessionId, client, conns: new Set() }
    this.hook(client)
    this.tunnels.set(rule.id, t)
    this.set(rule.id, { state: 'starting', connections: 0, error: undefined, port: undefined, sessionId })
    if (rule.type === 'remote') return this.openRemote(t)

    const server = createServer((sock) => (rule.type === 'dynamic' ? this.socks(t, sock) : this.direct(t, sock)))
    t.server = server
    server.on('error', (err: NodeJS.ErrnoException) => this.failed(t, listenError(err, rule.bindPort)))
    server.listen(rule.bindPort, rule.bindHost, () => {
      if (!this.live(t)) return server.close()
      const addr = server.address()
      this.set(rule.id, { state: 'active', port: typeof addr === 'object' && addr ? addr.port : rule.bindPort })
    })
  }

  /** Local forward: each connection to the local port opens a channel to destHost:destPort from the server. */
  private direct(t: Tunnel, sock: Socket): void {
    this.track(t, sock)
    sock.on('error', () => undefined)
    const { destHost, destPort } = t.rule
    t.client.forwardOut(sock.remoteAddress ?? '127.0.0.1', sock.remotePort ?? 0, destHost, destPort, (err, channel) => {
      if (err) {
        this.connFailed(t, destHost, destPort)
        return sock.destroy()
      }
      if (sock.destroyed) return channel.close()
      join(sock, channel)
    })
  }

  /** Dynamic forward: a SOCKS proxy; each request opens a channel to where the client asked. */
  private socks(t: Tunnel, sock: Socket): void {
    this.track(t, sock)
    sock.on('error', () => undefined)
    let buf = Buffer.alloc(0)
    let greeted = false
    const onData = (chunk: Buffer): void => {
      buf = Buffer.concat([buf, chunk])
      for (;;) {
        const r = greeted ? parseRequest(buf) : parseGreeting(buf)
        if (r.kind === 'more') {
          if (buf.length > 1024) sock.destroy()
          return
        }
        if (r.kind === 'bad') {
          if (r.reply) sock.end(r.reply)
          else sock.destroy()
          return
        }
        if (r.kind === 'greeting') {
          sock.write(r.reply)
          buf = buf.subarray(r.used)
          greeted = true
          continue
        }
        sock.off('data', onData)
        sock.pause()
        const rest = buf.subarray(r.used)
        t.client.forwardOut('127.0.0.1', 0, r.host, r.port, (err, channel) => {
          if (err) {
            this.connFailed(t, r.host, r.port)
            return sock.end(replyFor(r.version, false))
          }
          if (sock.destroyed) return channel.close()
          sock.write(replyFor(r.version, true))
          if (rest.length) channel.write(rest)
          join(sock, channel)
        })
        return
      }
    }
    sock.on('data', onData)
  }

  /** Remote forward: the server listens; its connections arrive as 'tcp connection' (see hook). */
  private openRemote(t: Tunnel): void {
    const { bindHost, bindPort } = t.rule
    t.client.forwardIn(bindHost, bindPort, (err, port) => {
      if (!this.live(t)) {
        if (!err) t.client.unforwardIn(bindHost, port || bindPort, () => undefined)
        return
      }
      if (err) return this.failed(t, { code: 'forwardRefused', params: { detail: `${bindHost}:${bindPort}` } })
      t.remotePort = port || bindPort
      this.set(t.rule.id, { state: 'active', port: t.remotePort })
    })
  }

  private hook(client: Client): void {
    if (this.hooked.has(client)) return
    this.hooked.add(client)
    client.on('tcp connection', (info, accept, reject) => {
      const t = [...this.tunnels.values()].find((x) => x.client === client && x.rule.type === 'remote' && x.remotePort === info.destPort)
      if (!t) return reject()
      const channel = accept()
      const sock = netConnect(t.rule.destPort, t.rule.destHost)
      sock.on('error', () => this.connFailed(t, t.rule.destHost, t.rule.destPort))
      this.track(t, channel)
      join(sock, channel)
    })
  }

  private close(id: string): void {
    const t = this.tunnels.get(id)
    if (!t) return
    this.tunnels.delete(id)
    t.server?.close()
    if (t.rule.type === 'remote' && t.remotePort !== undefined) {
      try {
        t.client.unforwardIn(t.rule.bindHost, t.remotePort, () => undefined)
      } catch {
        // connection already gone
      }
    }
    for (const c of t.conns) c.destroy()
    t.conns.clear()
  }
}
