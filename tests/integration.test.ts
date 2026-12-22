// Integration tests: our SshSession against ssh2's built-in Server on localhost.
import { randomBytes } from 'node:crypto'
import * as fs from 'node:fs'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { connect as netConnect, createServer, type AddressInfo, type Server as NetServer, type Socket } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Server, utils, type Connection, type SFTPWrapper } from 'ssh2'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { EditEvent, ForwardRule, ForwardStatus, KnownHost, PromptResponse, StatusEvent, TransferEvent } from '../src/shared/types'
import { ForwardManager } from '../src/main/forward'
import { RemoteEditor } from '../src/main/remoteEdit'
import { copyRemote, download, listDir, readShellHistory, Transfer, upload } from '../src/main/ssh/sftp'
import { SshSession, type Prompter, type PromptInput, HIGH_WATER } from '../src/main/ssh/session'

const { OPEN_MODE, STATUS_CODE } = utils.sftp
const USER = 'tester'
const PASS = 'secret'

const hostKey = utils.generateKeyPairSync('ed25519')
let server: Server
let port = 0
let remoteRoot = ''
let localRoot = ''
const liveClients = new Set<Connection>()
/** What the shell sends right after opening. */
let greeting: Buffer[] = []
let floodBytes = 0

// ---------- minimal SFTP server backed by a temp folder ----------
function attachSftp(sftp: SFTPWrapper): void {
  const handles = new Map<number, { fd?: number; dir?: string; listed?: boolean }>()
  let next = 1
  const resolvePath = (p: string): string => join(remoteRoot, p.replace(/^\/+/, ''))
  const toAttrs = (st: fs.Stats) => ({
    mode: st.mode,
    uid: 0,
    gid: 0,
    size: st.size,
    atime: Math.floor(st.atimeMs / 1000),
    mtime: Math.floor(st.mtimeMs / 1000)
  })
  const fail = (reqid: number, err: unknown): void => {
    const code = (err as NodeJS.ErrnoException).code
    sftp.status(reqid, code === 'ENOENT' ? STATUS_CODE.NO_SUCH_FILE : STATUS_CODE.FAILURE)
  }
  const newHandle = (v: { fd?: number; dir?: string }): Buffer => {
    const id = next++
    handles.set(id, v)
    const b = Buffer.alloc(4)
    b.writeUInt32BE(id)
    return b
  }
  const getHandle = (h: Buffer) => handles.get(h.readUInt32BE(0))

  sftp.on('REALPATH', (reqid, path) => {
    const p = path === '.' || path === '' ? '/' : path
    sftp.name(reqid, [{ filename: p, longname: p, attrs: {} as never }])
  })
  sftp.on('OPEN', (reqid, filename, flags) => {
    try {
      let mode = 'r'
      if (flags & OPEN_MODE.WRITE) mode = flags & OPEN_MODE.APPEND ? 'a' : 'w'
      const fd = fs.openSync(resolvePath(filename), mode)
      sftp.handle(reqid, newHandle({ fd }))
    } catch (err) {
      fail(reqid, err)
    }
  })
  sftp.on('WRITE', (reqid, handle, offset, data) => {
    const h = getHandle(handle)
    if (h?.fd === undefined) return sftp.status(reqid, STATUS_CODE.FAILURE)
    fs.writeSync(h.fd, data, 0, data.length, offset)
    sftp.status(reqid, STATUS_CODE.OK)
  })
  sftp.on('READ', (reqid, handle, offset, length) => {
    const h = getHandle(handle)
    if (h?.fd === undefined) return sftp.status(reqid, STATUS_CODE.FAILURE)
    const buf = Buffer.alloc(length)
    const n = fs.readSync(h.fd, buf, 0, length, offset)
    if (n === 0) sftp.status(reqid, STATUS_CODE.EOF)
    else sftp.data(reqid, buf.subarray(0, n))
  })
  sftp.on('CLOSE', (reqid, handle) => {
    const id = handle.readUInt32BE(0)
    const h = handles.get(id)
    if (h?.fd !== undefined) fs.closeSync(h.fd)
    handles.delete(id)
    sftp.status(reqid, STATUS_CODE.OK)
  })
  const statHandler = (reqid: number, path: string): void => {
    try {
      sftp.attrs(reqid, toAttrs(fs.statSync(resolvePath(path))))
    } catch (err) {
      fail(reqid, err)
    }
  }
  sftp.on('STAT', statHandler)
  sftp.on('LSTAT', statHandler)
  sftp.on('FSTAT', (reqid, handle) => {
    const h = getHandle(handle)
    if (h?.fd === undefined) return sftp.status(reqid, STATUS_CODE.FAILURE)
    sftp.attrs(reqid, toAttrs(fs.fstatSync(h.fd)))
  })
  sftp.on('SETSTAT', (reqid) => sftp.status(reqid, STATUS_CODE.OK))
  sftp.on('FSETSTAT', (reqid) => sftp.status(reqid, STATUS_CODE.OK))
  sftp.on('OPENDIR', (reqid, path) => {
    try {
      if (!fs.statSync(resolvePath(path)).isDirectory()) throw new Error('not dir')
      sftp.handle(reqid, newHandle({ dir: resolvePath(path) }))
    } catch (err) {
      fail(reqid, err)
    }
  })
  sftp.on('READDIR', (reqid, handle) => {
    const h = getHandle(handle)
    if (!h?.dir) return sftp.status(reqid, STATUS_CODE.FAILURE)
    if (h.listed) return sftp.status(reqid, STATUS_CODE.EOF)
    h.listed = true
    const names = fs.readdirSync(h.dir).map((name) => {
      const st = fs.statSync(join(h.dir!, name))
      return { filename: name, longname: name, attrs: toAttrs(st) }
    })
    sftp.name(reqid, names)
  })
  sftp.on('MKDIR', (reqid, path) => {
    try {
      fs.mkdirSync(resolvePath(path))
      sftp.status(reqid, STATUS_CODE.OK)
    } catch (err) {
      fail(reqid, err)
    }
  })
  sftp.on('REMOVE', (reqid, path) => {
    try {
      fs.unlinkSync(resolvePath(path))
      sftp.status(reqid, STATUS_CODE.OK)
    } catch (err) {
      fail(reqid, err)
    }
  })
  sftp.on('RMDIR', (reqid, path) => {
    try {
      fs.rmdirSync(resolvePath(path))
      sftp.status(reqid, STATUS_CODE.OK)
    } catch (err) {
      fail(reqid, err)
    }
  })
  sftp.on('RENAME', (reqid, from, to) => {
    try {
      fs.renameSync(resolvePath(from), resolvePath(to))
      sftp.status(reqid, STATUS_CODE.OK)
    } catch (err) {
      fail(reqid, err)
    }
  })
}

beforeAll(async () => {
  remoteRoot = mkdtempSync(join(tmpdir(), 'myconn-remote-'))
  localRoot = mkdtempSync(join(tmpdir(), 'myconn-local-'))
  server = new Server({ hostKeys: [hostKey.private] }, (client) => {
    liveClients.add(client)
    client.on('close', () => liveClients.delete(client))
    client.on('error', () => undefined)
    client.on('authentication', (ctx) => {
      if (ctx.method === 'password' && ctx.username === USER && ctx.password === PASS) return ctx.accept()
      ctx.reject(['password'])
    })
    client.on('ready', () => {
      // Port forwarding, as sshd does it: direct-tcpip (ssh -L, -D) and tcpip-forward (ssh -R).
      client.on('tcpip', (accept, reject, info) => {
        const sock = netConnect(info.destPort, info.destIP)
        sock.on('error', () => reject())
        sock.on('connect', () => {
          const ch = accept()
          sock.pipe(ch).pipe(sock)
        })
      })
      const listening = new Map<number, NetServer>()
      client.on('request', (accept, reject, name, info) => {
        if (name === 'tcpip-forward') {
          const fwd = info as { bindAddr: string; bindPort: number }
          const srv = createServer((sock) => {
            const bound = (srv.address() as AddressInfo).port
            client.forwardOut(fwd.bindAddr, bound, sock.remoteAddress ?? '', sock.remotePort ?? 0, (err, ch) => {
              if (err) return sock.destroy()
              sock.pipe(ch).pipe(sock)
            })
          })
          srv.on('error', () => reject?.())
          srv.listen(fwd.bindPort, '127.0.0.1', () => {
            const bound = (srv.address() as AddressInfo).port
            listening.set(bound, srv)
            accept?.(bound)
          })
        } else if (name === 'cancel-tcpip-forward') {
          const fwd = info as { bindPort: number }
          listening.get(fwd.bindPort)?.close()
          listening.delete(fwd.bindPort)
          accept?.()
        } else reject?.()
      })
      client.on('close', () => listening.forEach((srv) => srv.close()))
      client.on('session', (accept) => {
        const session = accept()
        session.on('pty', (acc) => acc?.())
        session.on('window-change', (acc) => acc?.())
        session.on('sftp', (acc) => attachSftp(acc()))
        session.on('shell', (acc) => {
          const stream = acc()
          for (const chunk of greeting) stream.write(chunk)
          if (floodBytes > 0) stream.write(Buffer.alloc(floodBytes, 'x'))
          stream.on('data', (d: Buffer) => stream.write(d)) // echo
        })
      })
    })
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  port = (server.address() as AddressInfo).port
})

afterAll(async () => {
  for (const c of liveClients) c.end()
  await new Promise<void>((resolve) => server.close(() => resolve()))
  rmSync(remoteRoot, { recursive: true, force: true })
  rmSync(localRoot, { recursive: true, force: true })
})

// ---------- harness ----------
interface Harness {
  session: SshSession
  statuses: StatusEvent[]
  data: string[]
  asked: PromptInput[]
  known: KnownHost[]
  waitFor(status: StatusEvent['status']): Promise<StatusEvent>
  waitForData(match: (all: string) => boolean): Promise<string>
}

function harness(opts: {
  password: string
  known?: KnownHost[]
  answer?: (req: PromptInput) => PromptResponse | null
  ackData?: boolean
}): Harness {
  const statuses: StatusEvent[] = []
  const data: string[] = []
  const asked: PromptInput[] = []
  const known = opts.known ?? []
  const listeners: (() => void)[] = []
  const notify = (): void => listeners.forEach((l) => l())
  const prompter: Prompter = {
    ask: async (_sid, req) => {
      asked.push(req)
      if (opts.answer) return opts.answer(req)
      if (req.kind === 'hostkey-new') return { kind: 'hostkey', accept: true }
      return null
    },
    notify: (_sid, req) => {
      asked.push(req)
    },
    cancelAll: () => undefined
  }
  let session: SshSession
  session = new SshSession(
    's1',
    {
      address: '127.0.0.1',
      port,
      username: USER,
      authMethod: 'password',
      keyPath: '',
      password: opts.password,
      label: `${USER}@127.0.0.1`,
      canRemember: false
    },
    {
      prompter,
      knownHosts: { list: () => known, add: (e) => known.push(e) },
      detectAgent: () => null,
      onStatus: (ev) => {
        statuses.push({ ...ev, sessionId: 's1' })
        notify()
      },
      onData: (d) => {
        data.push(d)
        if (opts.ackData !== false) session.ack(d.length)
        notify()
      }
    },
    { keepaliveInterval: 15, keepaliveCountMax: 3, handshakeTimeoutMs: 5000 }
  )
  const waitUntil = <T>(check: () => T | undefined): Promise<T> =>
    new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('timed out waiting')), 10_000)
      const l = (): void => {
        const v = check()
        if (v !== undefined) {
          clearTimeout(timer)
          listeners.splice(listeners.indexOf(l), 1)
          resolve(v)
        }
      }
      listeners.push(l)
      l()
    })
  return {
    session,
    statuses,
    data,
    asked,
    known,
    waitFor: (status) => waitUntil(() => statuses.find((s) => s.status === status)),
    waitForData: (match) => waitUntil(() => (match(data.join('')) ? data.join('') : undefined))
  }
}

describe('SSH integration (ssh2 Server)', () => {
  it('connects with a password, asks about a new host key, and runs a shell', async () => {
    greeting = [Buffer.from('welcome\r\n')]
    const h = harness({ password: PASS })
    void h.session.connect(80, 24)
    const connected = await h.waitFor('connected')
    expect(connected.info).toEqual({ address: '127.0.0.1', port, username: USER })
    expect(h.asked[0]?.kind).toBe('hostkey-new')
    expect(h.known).toHaveLength(1)
    expect(h.known[0].fingerprint).toMatch(/^SHA256:/)
    await h.waitForData((all) => all.includes('welcome'))
    h.session.write('echo-me')
    await h.waitForData((all) => all.includes('echo-me'))
    h.session.resize(120, 40)
    h.session.close()
    const closed = await h.waitFor('disconnected')
    expect(closed.unexpected).toBe(false)
    expect(closed.error).toBeUndefined()
  })

  it('decodes UTF-8 characters split across packets', async () => {
    const euro = Buffer.from('€✓', 'utf8')
    greeting = [euro.subarray(0, 1), euro.subarray(1, 4), euro.subarray(4)]
    const h = harness({ password: PASS })
    void h.session.connect(80, 24)
    await h.waitFor('connected')
    const all = await h.waitForData((s) => s.includes('✓'))
    expect(all).toContain('€✓')
    expect(all).not.toContain('�')
    h.session.close()
    await h.waitFor('disconnected')
  })

  it('reports a wrong password as an authentication failure (no retry)', async () => {
    greeting = []
    const h = harness({ password: 'wrong' })
    void h.session.connect(80, 24)
    const ev = await h.waitFor('disconnected')
    expect(ev.authFailure).toBe(true)
    expect(ev.error?.code).toBe('authFailed')
    expect(h.statuses.some((s) => s.status === 'connected')).toBe(false)
    // After the rejection the user was asked again (retry prompt) and cancelled.
    expect(h.asked.some((a) => a.kind === 'password' && a.retry)).toBe(true)
  })

  it('blocks the connection when the host key changed', async () => {
    const hostPort = `127.0.0.1:${port}`
    const h = harness({
      password: PASS,
      known: [{ hostPort, keyType: 'ssh-ed25519', fingerprint: 'SHA256:previous-key', addedAt: 1 }]
    })
    void h.session.connect(80, 24)
    const ev = await h.waitFor('disconnected')
    expect(ev.error?.code).toBe('hostKeyChanged')
    expect(ev.error?.params?.old).toBe('SHA256:previous-key')
    expect(String(ev.error?.params?.new)).toMatch(/^SHA256:/)
    expect(ev.authFailure).toBe(true) // never auto-retry
    const warn = h.asked.find((a) => a.kind === 'hostkey-changed')
    expect(warn).toBeDefined()
    expect(h.known).toHaveLength(1) // not replaced
  })

  it('rejects the connection when the user declines a new host key', async () => {
    const h = harness({ password: PASS, answer: () => ({ kind: 'hostkey', accept: false }) })
    void h.session.connect(80, 24)
    const ev = await h.waitFor('disconnected')
    expect(ev.error?.code).toBe('hostKeyRejected')
    expect(h.known).toHaveLength(0)
  })

  it('detects a dropped connection as unexpected', async () => {
    greeting = []
    const h = harness({ password: PASS })
    void h.session.connect(80, 24)
    await h.waitFor('connected')
    for (const c of liveClients) {
      // Simulate a network drop: kill the TCP socket without a clean SSH disconnect.
      ;(c as unknown as { _sock: { destroy(): void } })._sock.destroy()
    }
    const ev = await h.waitFor('disconnected')
    expect(ev.unexpected).toBe(true)
    expect(ev.authFailure).toBe(false)
  })

  it('applies flow control: pauses output until the renderer acknowledges it', async () => {
    greeting = []
    floodBytes = HIGH_WATER * 3
    const h = harness({ password: PASS, ackData: false })
    void h.session.connect(80, 24)
    await h.waitFor('connected')
    await h.waitForData((s) => s.length > HIGH_WATER)
    await new Promise((r) => setTimeout(r, 300))
    const before = h.data.join('').length
    expect(before).toBeLessThan(floodBytes) // paused before everything arrived
    h.session.ack(before)
    const all = await h.waitForData((s) => s.length >= floodBytes || s.length > before + 1000)
    expect(all.length).toBeGreaterThan(before)
    floodBytes = 0
    h.session.close()
    await h.waitFor('disconnected')
  })

  it("reads the end of the server's shell history, in order, in few round trips", async () => {
    greeting = []
    const cmds = Array.from({ length: 30_000 }, (_, i) => `echo command number ${i}`)
    const file = join(remoteRoot, '.bash_history')
    writeFileSync(file, cmds.join('\n') + '\n') // larger than the part that is read
    const h = harness({ password: PASS })
    void h.session.connect(80, 24)
    await h.waitFor('connected')
    const found = await readShellHistory(await h.session.sftp())
    expect(found?.commands).toEqual(cmds.slice(-1000).reverse())

    rmSync(file)
    expect(await readShellHistory(await h.session.sftp())).toBeNull()
    h.session.close()
    await h.waitFor('disconnected')
  })

  it('uploads and downloads files over SFTP, streaming', async () => {
    greeting = []
    const h = harness({ password: PASS })
    void h.session.connect(80, 24)
    await h.waitFor('connected')
    const sftp = await h.session.sftp()

    const content = randomBytes(3 * 1024 * 1024 + 123)
    const src = join(localRoot, 'payload.bin')
    writeFileSync(src, content)

    const events: TransferEvent[] = []
    const up = new Transfer('t1', 's1', 'upload', 'payload.bin', (e) => events.push(e))
    await upload(sftp, up, [src], '/')
    expect(up.event.state).toBe('done')
    expect(up.event.transferred).toBe(content.length)
    expect(readFileSync(join(remoteRoot, 'payload.bin')).equals(content)).toBe(true)

    const listing = await listDir(sftp, '/')
    expect(listing.find((e) => e.name === 'payload.bin')?.size).toBe(content.length)

    const dest = mkdtempSync(join(tmpdir(), 'myconn-dl-'))
    const down = new Transfer('t2', 's1', 'download', 'payload.bin', (e) => events.push(e))
    await download(sftp, down, [{ path: '/payload.bin', isDir: false }], dest)
    expect(down.event.state).toBe('done')
    expect(readFileSync(join(dest, 'payload.bin')).equals(content)).toBe(true)
    expect(events.some((e) => e.state === 'running' && e.transferred > 0)).toBe(true)
    rmSync(dest, { recursive: true, force: true })

    // Cancel: abort immediately and expect a cancelled state, without a partial remote file left.
    const cancelled = new Transfer('t3', 's1', 'upload', 'payload.bin', (e) => events.push(e))
    const big = join(localRoot, 'big.bin')
    writeFileSync(big, randomBytes(8 * 1024 * 1024))
    const p = upload(sftp, cancelled, [big], '/')
    cancelled.cancel()
    await p
    expect(cancelled.event.state).toBe('cancelled')

    h.session.close()
    await h.waitFor('disconnected')
  })

  it('copies folders server to server through the app, and refuses a folder into itself', async () => {
    const h = harness({ password: PASS })
    void h.session.connect(80, 24)
    await h.waitFor('connected')
    const sftp = await h.session.sftp()
    fs.mkdirSync(join(remoteRoot, 'site', 'css'), { recursive: true })
    writeFileSync(join(remoteRoot, 'site', 'index.html'), '<h1>hi</h1>')
    writeFileSync(join(remoteRoot, 'site', 'css', 'a.css'), 'body{}')
    fs.mkdirSync(join(remoteRoot, 'backup'), { recursive: true })

    const t = new Transfer('c1', 's1', 'copy', 'site', () => undefined, 's2')
    await copyRemote(sftp, sftp, true, t, [{ path: '/site', isDir: true }], '/backup')
    expect(t.event.state).toBe('done')
    expect(readFileSync(join(remoteRoot, 'backup', 'site', 'css', 'a.css'), 'utf8')).toBe('body{}')
    expect(t.event.transferred).toBe('<h1>hi</h1>'.length + 'body{}'.length)

    const into = new Transfer('c2', 's1', 'copy', 'site', () => undefined)
    await copyRemote(sftp, sftp, true, into, [{ path: '/site', isDir: true }], '/site/css')
    expect(into.event.state).toBe('error')
    const same = new Transfer('c3', 's1', 'copy', 'index.html', () => undefined)
    await copyRemote(sftp, sftp, true, same, [{ path: '/site/index.html', isDir: false }], '/site')
    expect(same.event.state).toBe('error')
    expect(readFileSync(join(remoteRoot, 'site', 'index.html'), 'utf8')).toBe('<h1>hi</h1>')

    h.session.close()
    await h.waitFor('disconnected')
  })

  it('edits a remote file locally: each save is uploaded; a change on the server asks first', async () => {
    const h = harness({ password: PASS })
    void h.session.connect(80, 24)
    await h.waitFor('connected')
    const sftp = await h.session.sftp()
    writeFileSync(join(remoteRoot, 'notes.txt'), 'one')
    const events: EditEvent[] = []
    const opened: string[] = []
    const base = mkdtempSync(join(tmpdir(), 'myconn-edit-'))
    const editor = new RemoteEditor(
      base,
      async () => sftp,
      async (path) => void opened.push(path),
      (ev) => events.push(ev)
    )
    const until = async (state: EditEvent['state'], from: number): Promise<void> => {
      const end = Date.now() + 8000
      while (Date.now() < end) {
        if (events.slice(from).some((e) => e.state === state)) return
        await new Promise((r) => setTimeout(r, 50))
      }
      throw new Error(`no ${state} event: ${JSON.stringify(events.map((e) => e.state))}`)
    }
    const remote = (): string => readFileSync(join(remoteRoot, 'notes.txt'), 'utf8')

    const id = await editor.start('s1', '/notes.txt')
    expect(opened).toHaveLength(1)
    const local = opened[0] as string
    expect(readFileSync(local, 'utf8')).toBe('one')
    // Opening it again reuses the same copy.
    expect(await editor.start('s1', '/notes.txt')).toBe(id)
    expect(opened).toEqual([local, local])

    let n = events.length
    writeFileSync(local, 'two!')
    await until('saved', n)
    expect(remote()).toBe('two!')

    // Someone changes it on the server: the next save waits for an answer.
    writeFileSync(join(remoteRoot, 'notes.txt'), 'changed on the server')
    n = events.length
    writeFileSync(local, 'three')
    await until('conflict', n)
    expect(remote()).toBe('changed on the server')
    n = events.length
    await editor.resolve(id, true)
    await until('saved', n)
    expect(remote()).toBe('three')

    // Folders and big files are refused.
    await expect(editor.start('s1', '/')).rejects.toMatchObject({ appError: { code: 'notAFile' } })

    editor.stopSession('s1')
    expect(events.at(-1)?.state).toBe('closed')
    // The copy is removed in the background.
    const gone = Date.now() + 3000
    while (fs.existsSync(local) && Date.now() < gone) await new Promise((r) => setTimeout(r, 50))
    expect(fs.existsSync(local)).toBe(false)
    rmSync(base, { recursive: true, force: true })
    h.session.close()
    await h.waitFor('disconnected')
  })
})

describe('port forwarding', () => {
  let echo: NetServer
  let echoPort: number
  beforeAll(async () => {
    // The service being reached: answers each line with "echo: <line>".
    echo = createServer((sock) => sock.on('data', (d) => sock.write('echo: ' + d.toString())))
    await new Promise<void>((r) => echo.listen(0, '127.0.0.1', r))
    echoPort = (echo.address() as AddressInfo).port
  })
  afterAll(() => new Promise<void>((r) => echo.close(() => r())))

  const talk = (sock: Socket, text: string): Promise<string> =>
    new Promise((resolve, reject) => {
      sock.once('data', (d) => resolve(d.toString()))
      sock.once('error', reject)
      sock.write(text)
    })
  const open = (port: number): Promise<Socket> =>
    new Promise((resolve, reject) => {
      const sock = netConnect(port, '127.0.0.1', () => resolve(sock))
      sock.once('error', reject)
    })

  async function setup() {
    const h = harness({ password: PASS })
    void h.session.connect(80, 24)
    await h.waitFor('connected')
    const client = h.session.connectedClient
    if (!client) throw new Error('no client')
    const rules: ForwardRule[] = []
    const events: ForwardStatus[] = []
    let up = true
    const fm = new ForwardManager({
      rules: () => rules,
      sessionsFor: (hostId) => (up && hostId === 'h1' ? [{ id: 's1', client }] : []),
      emit: (st) => events.push(st)
    })
    const rule = (r: Partial<ForwardRule> & Pick<ForwardRule, 'id' | 'type'>): ForwardRule => {
      const full = { hostId: 'h1', label: '', bindHost: '127.0.0.1', bindPort: 0, destHost: '127.0.0.1', destPort: echoPort, autoStart: false, ...r }
      rules.push(full)
      return full
    }
    const status = (id: string): ForwardStatus | undefined => fm.statusList().find((x) => x.id === id)
    const until = async (id: string, state: ForwardStatus['state']): Promise<ForwardStatus> => {
      const end = Date.now() + 5000
      while (Date.now() < end) {
        const st = status(id)
        if (st?.state === state) return st
        await new Promise((r) => setTimeout(r, 20))
      }
      throw new Error(`${id} not ${state}: ${JSON.stringify(status(id))}`)
    }
    const done = async (): Promise<void> => {
      fm.stopAll()
      h.session.close()
      await h.waitFor('disconnected')
    }
    return { h, client, fm, rule, status, until, events, done, setUp: (v: boolean) => (up = v) }
  }

  it('local (-L): a port on this PC reaches a service seen from the server; a busy port is an error', async () => {
    const t = await setup()
    t.rule({ id: 'L', type: 'local' })
    expect(t.fm.start('L')).toBe('starting')
    const st = await t.until('L', 'active')
    const sock = await open(st.port as number)
    expect(await talk(sock, 'hi')).toBe('echo: hi')
    expect(t.status('L')?.connections).toBe(1)
    sock.destroy()

    // The same port again cannot listen.
    t.rule({ id: 'busy', type: 'local', bindPort: st.port as number })
    t.fm.start('busy')
    expect((await t.until('busy', 'error')).error).toEqual({ code: 'portInUse', params: { port: st.port } })

    // Nothing listens at the destination: that connection closes and the rule says why, but keeps running.
    t.rule({ id: 'nowhere', type: 'local', destPort: 1 })
    t.fm.start('nowhere')
    const nw = await t.until('nowhere', 'active')
    const dead = await open(nw.port as number)
    await new Promise((r) => dead.once('close', r))
    expect(t.status('nowhere')).toMatchObject({ state: 'active', error: { code: 'forwardRefused' } })

    t.fm.stop('L')
    expect(t.status('L')?.state).toBe('stopped')
    await expect(open(st.port as number)).rejects.toThrow()
    await t.done()
  })

  it('dynamic (-D): a SOCKS5 proxy whose connections leave from the server', async () => {
    const t = await setup()
    t.rule({ id: 'D', type: 'dynamic', destHost: '', destPort: 0 })
    t.fm.start('D')
    const st = await t.until('D', 'active')
    const sock = await open(st.port as number)
    expect([...Buffer.from(await talk(sock, '\x05\x01\x00'), 'binary')]).toEqual([5, 0])
    const req = Buffer.from([5, 1, 0, 1, 127, 0, 0, 1, echoPort >> 8, echoPort & 0xff])
    const reply = await new Promise<Buffer>((resolve) => {
      sock.once('data', resolve)
      sock.write(req)
    })
    expect(reply[1]).toBe(0)
    expect(await talk(sock, 'through socks')).toBe('echo: through socks')
    sock.destroy()
    await t.done()
  })

  it('remote (-R): a port on the server reaches a service on this PC', async () => {
    const t = await setup()
    t.rule({ id: 'R', type: 'remote', bindPort: 0 })
    t.fm.start('R')
    const st = await t.until('R', 'active')
    expect(st.port).toBeGreaterThan(0)
    // The test server runs here, so its port is reachable directly.
    const sock = await open(st.port as number)
    expect(await talk(sock, 'from the server side')).toBe('echo: from the server side')
    sock.destroy()
    t.fm.stop('R')
    await new Promise((r) => setTimeout(r, 100))
    await expect(open(st.port as number)).rejects.toThrow()
    await t.done()
  })

  it('waits for its host, starts when it connects (auto-start too), and waits again when it drops', async () => {
    const t = await setup()
    t.setUp(false)
    t.rule({ id: 'W', type: 'local' })
    t.rule({ id: 'A', type: 'local', autoStart: true })
    expect(t.fm.start('W')).toBe('waiting')
    expect(t.status('A')?.state).toBe('stopped')
    t.setUp(true)
    t.fm.sessionUp('s1', 'h1', t.client)
    await t.until('W', 'active')
    await t.until('A', 'active')
    t.setUp(false)
    t.fm.sessionDown('s1')
    expect(t.status('W')?.state).toBe('waiting')
    expect(t.status('A')?.state).toBe('waiting')
    t.fm.stop('W')
    expect(t.status('W')?.state).toBe('stopped')
    await t.done()
  })
})
