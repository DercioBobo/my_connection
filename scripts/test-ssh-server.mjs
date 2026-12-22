// A small local SSH server for trying My Connection without a real server,
// and for the end-to-end script. It is NOT a real shell: it understands a few
// demo commands. Run: npm run test-server  (listens on 127.0.0.1:2222)
//
//   user "demo"  password "demo"                 -> password login
//   user "twofa" password "demo" + code "123456" -> keyboard-interactive (2FA)
import * as fs from 'node:fs'
import { connect as netConnect, createServer as createNetServer } from 'node:net'
import { mkdirSync, mkdtempSync, existsSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import ssh2 from 'ssh2'

const { Server, utils } = ssh2
const { OPEN_MODE, STATUS_CODE } = utils.sftp

function hostKey() {
  const file = join(tmpdir(), 'myconn-test-hostkey')
  if (existsSync(file)) return readFileSync(file, 'utf8')
  const key = utils.generateKeyPairSync('ed25519').private
  writeFileSync(file, key)
  return key
}

function attachSftp(sftp, root) {
  const handles = new Map()
  let next = 1
  const resolve = (p) => join(root, String(p).replace(/^\/+/, ''))
  const attrs = (st) => ({ mode: st.mode, uid: 0, gid: 0, size: st.size, atime: Math.floor(st.atimeMs / 1000), mtime: Math.floor(st.mtimeMs / 1000) })
  const fail = (id, err) => sftp.status(id, err?.code === 'ENOENT' ? STATUS_CODE.NO_SUCH_FILE : STATUS_CODE.FAILURE)
  const handle = (v) => {
    const id = next++
    handles.set(id, v)
    const b = Buffer.alloc(4)
    b.writeUInt32BE(id)
    return b
  }
  const get = (h) => handles.get(h.readUInt32BE(0))
  const ok = (id, fn) => {
    try {
      fn()
      sftp.status(id, STATUS_CODE.OK)
    } catch (e) {
      fail(id, e)
    }
  }
  sftp.on('REALPATH', (id, p) => {
    const path = p === '.' || p === '' ? '/' : p.replace(/\/+$/, '') || '/'
    sftp.name(id, [{ filename: path, longname: path, attrs: {} }])
  })
  sftp.on('OPEN', (id, filename, flags) => {
    try {
      const mode = flags & OPEN_MODE.WRITE ? (flags & OPEN_MODE.APPEND ? 'a' : 'w') : 'r'
      sftp.handle(id, handle({ fd: fs.openSync(resolve(filename), mode) }))
    } catch (e) {
      fail(id, e)
    }
  })
  sftp.on('WRITE', (id, h, offset, data) => ok(id, () => fs.writeSync(get(h).fd, data, 0, data.length, offset)))
  sftp.on('READ', (id, h, offset, length) => {
    const buf = Buffer.alloc(length)
    const n = fs.readSync(get(h).fd, buf, 0, length, offset)
    if (n === 0) sftp.status(id, STATUS_CODE.EOF)
    else sftp.data(id, buf.subarray(0, n))
  })
  sftp.on('CLOSE', (id, h) => {
    const k = h.readUInt32BE(0)
    const v = handles.get(k)
    if (v?.fd !== undefined) fs.closeSync(v.fd)
    handles.delete(k)
    sftp.status(id, STATUS_CODE.OK)
  })
  const stat = (id, p) => {
    try {
      sftp.attrs(id, attrs(fs.statSync(resolve(p))))
    } catch (e) {
      fail(id, e)
    }
  }
  sftp.on('STAT', stat)
  sftp.on('LSTAT', stat)
  sftp.on('FSTAT', (id, h) => sftp.attrs(id, attrs(fs.fstatSync(get(h).fd))))
  sftp.on('SETSTAT', (id) => sftp.status(id, STATUS_CODE.OK))
  sftp.on('FSETSTAT', (id) => sftp.status(id, STATUS_CODE.OK))
  sftp.on('OPENDIR', (id, p) => {
    try {
      if (!fs.statSync(resolve(p)).isDirectory()) throw new Error('not a dir')
      sftp.handle(id, handle({ dir: resolve(p) }))
    } catch (e) {
      fail(id, e)
    }
  })
  sftp.on('READDIR', (id, h) => {
    const v = get(h)
    if (v.done) return sftp.status(id, STATUS_CODE.EOF)
    v.done = true
    sftp.name(
      id,
      fs.readdirSync(v.dir).map((name) => ({ filename: name, longname: name, attrs: attrs(fs.statSync(join(v.dir, name))) }))
    )
  })
  sftp.on('MKDIR', (id, p) => ok(id, () => fs.mkdirSync(resolve(p))))
  sftp.on('REMOVE', (id, p) => ok(id, () => fs.unlinkSync(resolve(p))))
  sftp.on('RMDIR', (id, p) => ok(id, () => fs.rmdirSync(resolve(p))))
  sftp.on('RENAME', (id, a, b) => ok(id, () => fs.renameSync(resolve(a), resolve(b))))
}

const HELP = [
  'Demo commands:',
  '  ls          list the SFTP folder',
  '  size        print the terminal size the server knows',
  '  colors      print ANSI colours',
  '  utf8        print UTF-8 text',
  '  seq N       print numbers 1..N (try seq 200000)',
  '  clear       clear the screen',
  '  exit        end the session'
].join('\r\n')

function runShell(stream, state, root, log) {
  // Like bash on Debian/Ubuntu: the window title is "user@host: folder".
  const prompt = () => stream.write(`\x1b]0;${state.user}@test: ~/demo\x07\x1b[32m${state.user}@test\x1b[0m:\x1b[34m~\x1b[0m$ `)
  stream.write(`Welcome to the My Connection test server.\r\nType "help" for commands.\r\n`)
  prompt()
  let line = ''
  stream.on('data', (buf) => {
    for (const ch of buf.toString('utf8')) {
      if (ch === '\r') {
        stream.write('\r\n')
        const [cmd, arg] = line.trim().split(/\s+/)
        log.commands.push(line.trim())
        line = ''
        if (cmd === 'help') stream.write(HELP + '\r\n')
        else if (cmd === 'ls') stream.write(fs.readdirSync(root).filter((f) => !f.startsWith('.')).join('  ') + '\r\n')
        else if (cmd === 'size') stream.write(`cols=${state.cols} rows=${state.rows}\r\n`)
        else if (cmd === 'colors') {
          for (let i = 30; i < 38; i++) stream.write(`\x1b[${i}m██ ${i}\x1b[0m  `)
          stream.write('\r\n')
        } else if (cmd === 'utf8') stream.write('Olá, mundo! € ✓ 日本語 🚀\r\n')
        else if (cmd === 'seq') {
          const n = Math.min(Number(arg) || 10, 2_000_000)
          let out = ''
          for (let i = 1; i <= n; i++) {
            out += i + '\r\n'
            if (out.length > 65536) {
              stream.write(out)
              out = ''
            }
          }
          stream.write(out)
        } else if (cmd === 'clear') stream.write('\x1b[2J\x1b[H')
        else if (cmd === 'exit') {
          stream.exit(0)
          stream.end()
          return
        } else if (cmd) stream.write(`${cmd}: command not found (try "help")\r\n`)
        prompt()
      } else if (ch === '\x7f' || ch === '\b') {
        if (line.length) {
          line = line.slice(0, -1)
          stream.write('\b \b')
        }
      } else if (ch === '\x15') {
        // Ctrl+U: erase the line (cursor is always at the end here, so Ctrl+E is a no-op)
        stream.write('\b \b'.repeat(line.length))
        line = ''
      } else if (ch === '\x05') {
        // Ctrl+E: end of line
      } else if (ch === '\x03') {
        line = ''
        stream.write('^C\r\n')
        prompt()
      } else if (ch >= ' ' || ch === '\t') {
        line += ch
        stream.write(ch)
      }
    }
  })
}

/** Port forwarding as sshd does it: direct-tcpip (ssh -L, -D) and tcpip-forward (ssh -R). */
function attachForwarding(client, log) {
  client.on('tcpip', (accept, reject, info) => {
    log.forwards = (log.forwards ?? 0) + 1
    const sock = netConnect(info.destPort, info.destIP)
    sock.on('error', () => reject())
    sock.on('connect', () => {
      const ch = accept()
      sock.pipe(ch).pipe(sock)
    })
  })
  const listening = new Map()
  client.on('request', (accept, reject, name, info) => {
    if (name === 'tcpip-forward') {
      const srv = createNetServer((sock) => {
        client.forwardOut(info.bindAddr, srv.address().port, sock.remoteAddress ?? '', sock.remotePort ?? 0, (err, ch) => {
          if (err) return sock.destroy()
          sock.pipe(ch).pipe(sock)
        })
      })
      srv.on('error', () => reject?.())
      srv.listen(info.bindPort, '127.0.0.1', () => {
        listening.set(srv.address().port, srv)
        accept?.(srv.address().port)
      })
    } else if (name === 'cancel-tcpip-forward') {
      listening.get(info.bindPort)?.close()
      listening.delete(info.bindPort)
      accept?.()
    } else reject?.()
  })
  client.on('close', () => listening.forEach((srv) => srv.close()))
}

/**
 * authorizedKeys: public keys (OpenSSH lines) accepted for the user "keyuser".
 */
export async function startTestServer({ port = 2222, key, authorizedKeys = [], log = { commands: [], sizes: [], clients: new Set() } } = {}) {
  const allowed = authorizedKeys.map((k) => utils.parseKey(k)).filter((k) => !(k instanceof Error))
  const root = mkdtempSync(join(tmpdir(), 'myconn-sftp-'))
  mkdirSync(join(root, 'projects'))
  // The shell's own history, as bash keeps it (read by the history panel's Server tab and suggestions).
  writeFileSync(join(root, '.bash_history'), '#1700000000\nphp artisan migrate\ndocker compose exec app php artisan migrate:status\nuptime\n')
  writeFileSync(join(root, 'readme.txt'), 'Files in this folder live in a temporary directory on your PC.\n')
  const server = new Server({ hostKeys: [key ?? hostKey()] }, (client) => {
    log.clients.add(client)
    client.on('close', () => log.clients.delete(client))
    client.on('error', () => {})
    let user = ''
    client.on('authentication', (ctx) => {
      user = ctx.username
      if (process.env.MYCONN_TEST_AUTH_TRACE) console.log('AUTH', ctx.method, ctx.method === 'password' ? 'len=' + ctx.password.length : '')
      if (ctx.username === 'demo' && ctx.method === 'password' && ctx.password === 'demo') return ctx.accept()
      if (ctx.username === 'keyuser' && ctx.method === 'publickey') {
        const match = allowed.find((k) => k.type === ctx.key.algo && k.getPublicSSH().equals(ctx.key.data))
        if (!match) return ctx.reject(['publickey'])
        // Without a signature the client only asks whether the key would do.
        if (ctx.signature && match.verify(ctx.blob, ctx.signature, ctx.hashAlgo) !== true) return ctx.reject(['publickey'])
        log.keyLogins = (log.keyLogins ?? 0) + (ctx.signature ? 1 : 0)
        return ctx.accept()
      }
      if (ctx.username === 'twofa' && ctx.method === 'keyboard-interactive') {
        return ctx.prompt(
          [
            { prompt: 'Password: ', echo: false },
            { prompt: 'Verification code: ', echo: true }
          ],
          'Two-factor login',
          (answers) => (answers[0] === 'demo' && answers[1] === '123456' ? ctx.accept() : ctx.reject(['keyboard-interactive']))
        )
      }
      ctx.reject(ctx.username === 'twofa' ? ['keyboard-interactive'] : ctx.username === 'keyuser' ? ['publickey'] : ['password'])
    })
    client.on('ready', () => {
      attachForwarding(client, log)
      client.on('session', (accept) => {
        const session = accept()
        const state = { user, cols: 80, rows: 24 }
        session.on('pty', (acc, _rej, info) => {
          state.cols = info.cols
          state.rows = info.rows
          log.sizes.push({ cols: info.cols, rows: info.rows })
          acc?.()
        })
        session.on('window-change', (acc, _rej, info) => {
          state.cols = info.cols
          state.rows = info.rows
          log.sizes.push({ cols: info.cols, rows: info.rows })
          acc?.()
        })
        session.on('sftp', (acc) => attachSftp(acc(), root))
        session.on('shell', (acc) => runShell(acc(), state, root, log))
      })
    })
  })
  await new Promise((r) => server.listen(port, '127.0.0.1', r))
  return { server, root, log, port: server.address().port }
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { port, root } = await startTestServer({ port: Number(process.env.PORT) || 2222 })
  console.log(`Test SSH server on 127.0.0.1:${port}`)
  console.log('  demo / demo            (password)')
  console.log('  twofa / demo + 123456  (2FA, keyboard-interactive)')
  console.log(`  SFTP folder: ${root}`)
}
