// End-to-end check: launches the built app (out/) with Playwright, connects to the
// local test server, and exercises the main flows. Screenshots go to e2e-shots/.
// Run: npm run build && npm run e2e
import { existsSync, mkdirSync, mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { tmpdir } from 'node:os'
import { connect as netConnect, createServer as createNetServer } from 'node:net'
import { join } from 'node:path'
import { _electron as electron } from 'playwright-core'
import ssh2 from 'ssh2'
import { startTestServer } from './test-ssh-server.mjs'

const ssh2utils = ssh2.utils
const servers = []

const OUT = process.env.E2E_OUT || 'e2e-shots'
mkdirSync(OUT, { recursive: true })
const userData = mkdtempSync(join(tmpdir(), 'myconn-e2e-'))
const results = []
let page
const step = async (name, fn) => {
  const t0 = Date.now()
  try {
    await fn()
    results.push(`PASS ${name} (${Date.now() - t0} ms)`)
    console.log(`PASS ${name}`)
  } catch (err) {
    results.push(`FAIL ${name}: ${err.message}`)
    await page?.screenshot({ path: join(OUT, 'FAIL.png') }).catch(() => undefined)
    console.log(`FAIL ${name}: ${err.message}`)
    throw err
  }
}
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
async function until(fn, ms = 10000, what = 'condition') {
  const end = Date.now() + ms
  while (Date.now() < end) {
    if (await fn()) return
    await wait(100)
  }
  throw new Error(`timed out waiting for ${what}`)
}

// A passphrase-protected key in the fake ~/.ssh, authorised on the test server for 'keyuser'.
const userKey = ssh2utils.generateKeyPairSync('ed25519', { passphrase: 'secret', cipher: 'aes256-ctr', rounds: 16 })
const keyFingerprint = (() => {
  const k = ssh2utils.parseKey(userKey.public)
  return 'SHA256:' + createHash('sha256').update(k.getPublicSSH()).digest('base64').replace(/=+$/, '')
})()
const { server, log, port, root } = await startTestServer({ port: 0, authorizedKeys: [userKey.public] })
// The demo server says it is Debian: the host card shows that logo after the first connection.
// (Its fallback place, /usr/lib: an 'etc' folder would come first in the folder suggestions tested below.)
mkdirSync(join(root, 'usr', 'lib'), { recursive: true })
writeFileSync(join(root, 'usr', 'lib', 'os-release'), 'PRETTY_NAME="Debian GNU/Linux 12"\nID=debian\n')
// A fake home folder with an SSH config to import.
const fakeHome = mkdtempSync(join(tmpdir(), 'myconn-home-'))
mkdirSync(join(fakeHome, '.ssh'))
writeFileSync(join(fakeHome, '.ssh', 'id_ed25519'), userKey.private)
writeFileSync(join(fakeHome, '.ssh', 'id_ed25519.pub'), userKey.public)
writeFileSync(
  join(fakeHome, '.ssh', 'config'),
  'Host web-prod\n  HostName 10.0.0.10\n  User deploy\n  Port 2200\n  IdentityFile ~/.ssh/id_web\n\nHost db-staging\n  HostName db.staging.lan\n  User postgres\n\nHost *\n  ServerAliveInterval 30\n'
)
const launchEnv = { ...process.env, MYCONN_USER_DATA: userData, ELECTRON_RENDERER_URL: '', USERPROFILE: fakeHome, HOME: fakeHome }
let app = await electron.launch({ args: ['out/main/index.js'], env: launchEnv })
page = await app.firstWindow()
page.on('pageerror', (e) => console.log('PAGE ERROR', e.message))
page.on('console', (m) => m.type() === 'error' && console.log('CONSOLE', m.text()))
const shot = (name) => page.screenshot({ path: join(OUT, `${name}.png`) })

try {
  await step('home screen renders with quick connect focused', async () => {
    await page.waitForSelector('#quick-connect')
    await until(() => page.evaluate(() => document.activeElement?.id === 'quick-connect'), 5000, 'focus')
    await shot('01-home-empty')
  })

  await step('security: preload exposes only window.api; no node, no ipcRenderer', async () => {
    const r = await page.evaluate(() => ({
      api: typeof window.api,
      require: typeof window.require,
      process: typeof window.process,
      ipc: typeof window.ipcRenderer,
      keys: Object.keys(window.api).sort().join(',')
    }))
    if (r.api !== 'object' || r.require !== 'undefined' || r.process !== 'undefined' || r.ipc !== 'undefined')
      throw new Error(JSON.stringify(r))
    const csp = await page.evaluate(() => document.querySelector('meta[http-equiv="Content-Security-Policy"]')?.getAttribute('content'))
    if (!csp || !csp.includes("script-src 'self'")) throw new Error('CSP meta missing')
  })

  await step('quick connect opens a dialog for the rest, then asks about the host key', async () => {
    await page.fill('#quick-connect', `ssh -p ${port} demo@127.0.0.1`)
    await page.keyboard.press('Enter')
    await page.getByRole('dialog', { name: 'Ligar a demo@127.0.0.1' }).waitFor()
    const user = await page.locator('[role=dialog] input').nth(2).inputValue()
    if (user !== 'demo') throw new Error(`username not prefilled: ${user}`)
    const focusedType = await page.evaluate(() => document.activeElement?.type)
    if (focusedType !== 'password') throw new Error(`password not focused: ${focusedType}`)
    // Typed here, used for this connection only: no second password prompt afterwards.
    await page.keyboard.type('demo')
    await shot('02a-quick-dialog')
    await page.keyboard.press('Enter')
    await page.getByRole('button', { name: /Confiar e ligar/ }).waitFor()
    await shot('02-hostkey-new')
    await page.getByRole('button', { name: /Confiar e ligar/ }).click()
    await until(() => log.sizes.length > 0, 10000, 'pty')
    if (await page.locator('[role=dialog]').count()) throw new Error('unexpected dialog after connecting')
  })

  await step('typing reaches the server; terminal renders output', async () => {
    await wait(500)
    await page.keyboard.type('help')
    await page.keyboard.press('Enter')
    await until(() => log.commands.includes('help'), 5000, 'help command')
    await page.keyboard.type('colors')
    await page.keyboard.press('Enter')
    await page.keyboard.type('utf8')
    await page.keyboard.press('Enter')
    await until(() => log.commands.includes('utf8'), 5000, 'utf8 command')
    await wait(400)
    await shot('04-terminal')
  })

  await step('resizing the window sends a new size to the server', async () => {
    const before = log.sizes.at(-1)
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1000, 640))
    await until(
      () => {
        const last = log.sizes.at(-1)
        return last && (last.cols !== before.cols || last.rows !== before.rows)
      },
      5000,
      'window-change'
    )
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1280, 800))
    await until(() => log.sizes.at(-1).cols !== log.sizes.at(-2).cols, 5000, 'window-change back')
    results.push(`  sizes seen by server: ${JSON.stringify(log.sizes)}`)
  })

  await step('huge output (seq 300000) does not freeze the window', async () => {
    await page.keyboard.type('seq 300000')
    await page.keyboard.press('Enter')
    const lat = []
    for (let i = 0; i < 20; i++) {
      const t0 = Date.now()
      await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => r(null))))
      lat.push(Date.now() - t0)
      await wait(100)
    }
    const max = Math.max(...lat)
    results.push(`  frame latency during flood: max ${max} ms, median ${lat.sort((a, b) => a - b)[10]} ms`)
    if (max > 1500) throw new Error(`UI blocked for ${max} ms`)
    await wait(3000)
    await page.keyboard.type('size')
    await page.keyboard.press('Enter')
    await until(() => log.commands.at(-1) === 'size', 20000, 'command after flood')
    await shot('05-after-flood')
  })

  await step('history panel lists the connection; reopening it can save the host', async () => {
    await page.getByRole('button', { name: 'Início' }).click()
    const entry = page.getByRole('complementary', { name: 'Histórico' }).getByRole('button', { name: `demo@127.0.0.1:${port}` })
    await entry.waitFor()
    await shot('05-history')
    await entry.click()
    await page.getByRole('dialog').waitFor()
    await page.getByLabel('Guardar como host').check()
    await page.getByLabel('Nome', { exact: true }).fill('Servidor de teste')
    await page.getByRole('radio', { name: 'Vermelho' }).click()
    await page.locator('[role=dialog] input[type=password]').fill('demo')
    await shot('06-host-editor')
    await page.getByRole('dialog').getByRole('button', { name: 'Ligar' }).click()
    await page.getByRole('dialog').waitFor({ state: 'detached' })
    await page.getByRole('tab', { name: /Servidor de teste/ }).waitFor()
    const n = log.sizes.length
    await until(() => log.sizes.length > n || log.clients.size >= 2, 10000, 'second connection')
    await wait(600)
    // The history now shows the saved host by name.
    await page.getByRole('button', { name: 'Início' }).click()
    await page.getByRole('complementary', { name: 'Histórico' }).getByText('Servidor de teste').waitFor()
    // Back to the first tab; close the second one.
    await page.getByRole('tab', { name: /Servidor de teste/ }).click()
    await page.keyboard.press('Control+Shift+W')
    await page.getByRole('dialog').getByRole('button', { name: 'Fechar' }).click()
    await page.getByRole('dialog').waitFor({ state: 'detached' })
    await page.getByRole('tab').first().click()
  })

  await step('split right opens a second session in the same tab', async () => {
    await page.locator('.xterm').first().click()
    await page.keyboard.press('Control+Shift+D')
    await page.locator('[role=dialog] input[type=password]').waitFor()
    await page.locator('[role=dialog] input[type=password]').fill('demo')
    await page.keyboard.press('Enter')
    await until(async () => (await page.locator('.xterm').count()) === 2, 5000, 'two terminals')
    await wait(800)
    await page.keyboard.type('size')
    await page.keyboard.press('Enter')
    await wait(400)
    await shot('07-split')
  })

  await step('pane headers: host and folder on each; maximise hides the other pane and gives it back', async () => {
    const headers = page.getByRole('group', { name: /^Terminal: / })
    if ((await headers.count()) !== 2) throw new Error(`expected 2 pane headers, got ${await headers.count()}`)
    await headers.first().getByText('~/demo', { exact: true }).waitFor()
    const cols = () => log.sizes.at(-1)?.cols
    const narrow = cols()
    await headers
      .nth(1)
      .getByRole('button', { name: /^Maximizar painel/ })
      .click()
    await until(async () => (await page.locator('.xterm:visible').count()) === 1, 5000, 'one visible terminal')
    await until(() => cols() > narrow * 1.5, 5000, 'maximised pane told the server its new size')
    // The keyboard goes to the maximised terminal.
    const n = log.commands.length
    await page.keyboard.type('size')
    await page.keyboard.press('Enter')
    await until(() => log.commands.length > n && log.commands.at(-1) === 'size', 5000, 'typing in the maximised pane')
    await shot('07b-pane-maximised')
    await page.keyboard.press('Control+Shift+M')
    await until(async () => (await page.locator('.xterm:visible').count()) === 2, 5000, 'both terminals back')
    await until(() => cols() < narrow * 1.5, 5000, 'size restored')
    // Double-click on a header does the same.
    await headers.first().dblclick({ position: { x: 60, y: 16 } })
    await until(async () => (await page.locator('.xterm:visible').count()) === 1, 5000, 'maximised by double-click')
    await page.keyboard.press('Control+Shift+M')
    await until(async () => (await page.locator('.xterm:visible').count()) === 2, 5000, 'both terminals back again')
    await headers.nth(1).click({ position: { x: 60, y: 16 } })
  })

  await step('split with another host: only hosts are listed; the new pane is that host, in its colour', async () => {
    await page.keyboard.press('Control+Shift+S')
    const picker = page.getByRole('dialog', { name: 'Dividir com outro host' })
    await picker.waitFor()
    const options = await picker.getByRole('option').allTextContents()
    if (options.length !== 1 || !options[0].startsWith('Servidor de teste'))
      throw new Error(`unexpected options: ${JSON.stringify(options)}`)
    await shot('07c-split-picker')
    await page.keyboard.press('Shift+Enter')
    const headers = page.getByRole('group', { name: /^Terminal: / })
    const added = page.getByRole('group', { name: 'Terminal: Servidor de teste' })
    await added.waitFor()
    const password = page.locator('[role=dialog] input[type=password]')
    await until(
      async () => (await password.count()) > 0 || (await added.getByText('~/demo').count()) > 0,
      8000,
      'password prompt or connection'
    )
    if (await password.count()) {
      await password.fill('demo')
      await page.keyboard.press('Enter')
    }
    await added.getByText('~/demo', { exact: true }).waitFor({ timeout: 8000 })
    if ((await headers.count()) !== 3) throw new Error('expected 3 panes')
    // Shift+Enter: below the pane that was active, not beside it.
    const above = await headers.nth(1).boundingBox()
    const below = await added.boundingBox()
    if (Math.abs(above.x - below.x) > 2 || below.y <= above.y) throw new Error('the new pane is not below')
    // The tab follows the active pane, and typing goes to the new host.
    await page.getByRole('tab', { name: /Servidor de teste/ }).waitFor()
    const n = log.commands.length
    await page.keyboard.type('size')
    await page.keyboard.press('Enter')
    await until(() => log.commands.length > n, 5000, 'typing in the new pane')
    await wait(200)
    await shot('07d-split-other-host')
    await added.getByRole('button', { name: 'Fechar painel' }).click()
    await page.getByRole('dialog').getByRole('button', { name: 'Fechar' }).click()
    await until(async () => (await headers.count()) === 2, 5000, 'pane closed')
    await headers.nth(1).click({ position: { x: 60, y: 16 } })
  })

  await step('SFTP panel lists files', async () => {
    await page.keyboard.press('Control+Shift+B')
    await page.getByText('readme.txt').waitFor({ timeout: 10000 })
    await shot('08-sftp')
  })

  await step('SFTP new folder and delete with confirmation', async () => {
    await page.getByRole('button', { name: 'Nova pasta' }).click()
    await page.getByPlaceholder('Nome da nova pasta').fill('e2e-folder')
    await page.keyboard.press('Enter')
    await page.getByText('e2e-folder').waitFor()
    await page.getByText('e2e-folder').click({ button: 'right' })
    await page.getByRole('menuitem', { name: 'Eliminar' }).click()
    await page.getByRole('dialog').waitFor()
    await shot('09-sftp-delete-confirm')
    await page.getByRole('dialog').getByRole('button', { name: 'Eliminar' }).click()
    await page.getByText('e2e-folder').waitFor({ state: 'detached' })
  })

  await step('SFTP upload and download stream files with progress', async () => {
    const local = join(userData, 'upload-me.bin')
    writeFileSync(local, Buffer.alloc(5 * 1024 * 1024, 7))
    // Native file dialogs cannot be clicked by Playwright: answer them from the main process.
    await app.evaluate(({ dialog }, file) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [file] })
    }, local)
    await page.getByRole('button', { name: 'Enviar ficheiros' }).click()
    await page.getByText('upload-me.bin').first().waitFor({ timeout: 15000 })
    await until(
      () => existsSync(join(root, 'upload-me.bin')) && statSync(join(root, 'upload-me.bin')).size === 5 * 1024 * 1024,
      15000,
      'uploaded file'
    )
    await page.getByText('Concluída').first().waitFor({ timeout: 15000 })
    const dlDir = join(userData, 'downloads')
    mkdirSync(dlDir, { recursive: true })
    await app.evaluate(({ dialog }, dir) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [dir] })
    }, dlDir)
    await page.locator('li', { hasText: 'readme.txt' }).click({ button: 'right' })
    await page.getByRole('menuitem', { name: 'Transferir' }).click()
    await until(() => existsSync(join(dlDir, 'readme.txt')), 10000, 'downloaded file')
    await shot('09b-sftp-transfers')
  })

  await step('files page: this PC and a server side by side; copy both ways and server to server', async () => {
    writeFileSync(join(fakeHome, 'local-note.txt'), 'from this PC\n')
    await page.getByRole('button', { name: 'Ficheiros', exact: true }).click()
    const left = page.getByRole('region', { name: 'Lado esquerdo' })
    const right = page.getByRole('region', { name: 'Lado direito' })
    // Left starts on this PC (home), right on the active session.
    await left.getByRole('option', { name: 'local-note.txt' }).waitFor({ timeout: 10000 })
    await right.getByRole('option', { name: 'readme.txt' }).waitFor({ timeout: 10000 })
    await shot('26-files-page')
    // This PC → server.
    await left.getByRole('option', { name: 'local-note.txt' }).click()
    await page.getByRole('button', { name: 'Copiar a seleção para a direita' }).click()
    await until(() => existsSync(join(root, 'local-note.txt')), 10000, 'uploaded from the files page')
    // Server → this PC, straight into the folder shown (no folder dialog).
    await right.getByRole('option', { name: 'readme.txt' }).click()
    await page.getByRole('button', { name: 'Copiar a seleção para a esquerda' }).click()
    await until(() => existsSync(join(fakeHome, 'readme.txt')), 10000, 'downloaded on the files page')
    // Server → server: the left side shows a server session too; drag a file into its projects/ folder.
    const source = page.getByLabel('Lado esquerdo: Mostrar')
    const value = await source.evaluate((el) => [...el.options].find((o) => o.value.startsWith('s:'))?.value)
    await source.selectOption(value)
    await left.getByRole('option', { name: 'projects' }).dblclick()
    await left.getByText('Esta pasta está vazia.').waitFor({ timeout: 10000 })
    await right.getByRole('option', { name: 'upload-me.bin' }).dragTo(left.getByText('Esta pasta está vazia.'))
    await until(
      () =>
        existsSync(join(root, 'projects', 'upload-me.bin')) && statSync(join(root, 'projects', 'upload-me.bin')).size === 5 * 1024 * 1024,
      15000,
      'server to server copy'
    )
    await left.getByRole('option', { name: 'upload-me.bin' }).waitFor({ timeout: 10000 })
    await shot('26b-files-copied')
    rmSync(join(root, 'projects', 'upload-me.bin'))
    await page.getByRole('tab').first().click()
  })

  await step('dropped connection shows the reconnect bar and reconnects automatically', async () => {
    for (const c of log.clients) c._sock.destroy()
    await page.getByText('Ligação perdida.').first().waitFor({ timeout: 10000 })
    await shot('10-reconnect-bar')
    await until(async () => (await page.getByText('Ligação perdida.').count()) === 0, 25000, 'reconnected')
    await wait(800)
    await shot('11-reconnected')
    await page.locator('.xterm').first().click()
    const n = log.commands.length
    await page.keyboard.type('size')
    await page.keyboard.press('Enter')
    await until(() => log.commands.length > n, 5000, 'command after reconnect')
  })

  await step('command palette opens with glass and finds the saved host', async () => {
    await page.keyboard.press('Control+Shift+P')
    await page.getByRole('combobox').fill('teste')
    await page.getByText('Servidor de teste').first().waitFor()
    await shot('12-palette')
    await page.keyboard.press('Escape')
  })

  await step('Ctrl+C reaches the shell (not stolen by the app)', async () => {
    await page.locator('.xterm').first().click()
    await page.keyboard.type('abc')
    await page.keyboard.press('Control+C')
    await page.keyboard.type('size')
    await page.keyboard.press('Enter')
    await until(() => log.commands.at(-1) === 'size', 5000, 'size after ^C')
  })

  await step(
    'command history: typed commands listed per host; double-click inserts, Run executes, leading space stays private',
    async () => {
      await page.locator('.xterm').first().click()
      await wait(200)
      for (const cmd of ['ls', 'utf8', ' seq 3']) {
        const n = log.commands.length
        await page.keyboard.type(cmd)
        await page.keyboard.press('Enter')
        await until(() => log.commands.length > n, 5000, `server ran ${cmd}`)
        await wait(150)
      }
      await page.keyboard.press('Control+Shift+H')
      const panel = page.getByRole('complementary', { name: 'Histórico de comandos' })
      const list = panel.getByRole('list', { name: 'Histórico de comandos' })
      await list.getByText('utf8', { exact: true }).waitFor()
      await list.getByText('ls', { exact: true }).waitFor()
      if (await list.getByText('seq 3', { exact: true }).count()) throw new Error('command starting with a space was saved')
      // Everything typed so far in this test (including typing ahead of the prompt and after Ctrl+C), plus the
      // server's ~/.bash_history merged in after connecting, and nothing else.
      const saved = (await list.locator('li span.font-mono').allTextContents()).sort()
      const expected = [
        'colors',
        'docker compose exec app php artisan migrate:status',
        'help',
        'ls',
        'php artisan migrate',
        'seq 300000',
        'size',
        'uptime',
        'utf8'
      ]
      if (JSON.stringify(saved) !== JSON.stringify(expected)) throw new Error(`unexpected history: ${JSON.stringify(saved)}`)
      const first = await list.locator('li').first().locator('span').first().textContent()
      if (first !== 'utf8') throw new Error(`newest command not first: ${first}`)
      await shot('23-command-history')

      // One click only selects; a double-click inserts, without Enter.
      let n = log.commands.length
      await list.getByText('utf8', { exact: true }).click()
      await wait(700)
      await list.getByText('ls', { exact: true }).dblclick()
      await wait(400)
      if (log.commands.length !== n) throw new Error('insert ran the command')
      await page.keyboard.press('Enter')
      await until(() => log.commands.length > n && log.commands.at(-1) === 'ls', 5000, 'inserted command + Enter')

      // Run executes right away.
      n = log.commands.length
      const row = list.locator('li', { hasText: 'utf8' })
      await row.hover()
      await row.getByRole('button', { name: 'Executar' }).click()
      await until(() => log.commands.length > n && log.commands.at(-1) === 'utf8', 5000, 'run from history')
      await page.keyboard.press('Control+Shift+H')
      await panel.waitFor({ state: 'detached' })
    }
  )

  await step('server shell history is merged into the same list once, marked "servidor"', async () => {
    await page.keyboard.press('Control+Shift+H')
    const panel = page.getByRole('complementary', { name: 'Histórico de comandos' })
    const list = panel.getByRole('list', { name: 'Histórico de comandos' })
    // One list (no app/server split); the only tabs are the panel switcher.
    if (await panel.getByRole('tab', { name: /servidor|app/i }).count()) throw new Error('history is split into tabs again')
    const row = list.locator('li', { hasText: 'php artisan migrate:status' })
    await row.getByText('servidor', { exact: true }).waitFor()
    const own = list.locator('li', { hasText: /^utf8/ })
    if (await own.getByText('servidor', { exact: true }).count()) throw new Error('a command run here is marked as from the server')
    // The server file is read when connecting, not when the panel opens.
    const items = await list.locator('li span.font-mono').allTextContents()
    if (items.slice(-3).join('|') !== 'uptime|docker compose exec app php artisan migrate:status|php artisan migrate')
      throw new Error(`server commands not below the ones run here: ${JSON.stringify(items)}`)
    await shot('24-server-history')
    await page.keyboard.press('Control+Shift+H')
    await panel.waitFor({ state: 'detached' })
  })

  await step('suggestions while typing: matches anywhere, ↑/↓ choose, Enter puts on the line, → accepts, Esc hides', async () => {
    await page.locator('.xterm').first().click()
    const box = page.getByRole('listbox', { name: 'Sugestões do histórico' })
    // Typed text is the start of the suggestion.
    await page.keyboard.type('upt')
    await box.getByText('uptime', { exact: true }).waitFor({ timeout: 5000 })
    let n = log.commands.length
    await page.keyboard.press('ArrowRight')
    await page.keyboard.press('Enter')
    await until(() => log.commands.length > n && log.commands.at(-1) === 'uptime', 5000, 'accepted prefix suggestion')
    // The list of the line just run goes once the shell answers; wait, so the next one is for new typing.
    await box.waitFor({ state: 'detached' })
    // → pressed before the last typed letters are echoed (a distant server): the command must still be exact.
    await page.keyboard.type('up')
    await box.getByText('uptime', { exact: true }).waitFor({ timeout: 5000 })
    n = log.commands.length
    await page.evaluate(() => {
      const input = document.activeElement
      const key = (key, keyCode) => input.dispatchEvent(new KeyboardEvent('keydown', { key, keyCode, bubbles: true, cancelable: true }))
      input.dispatchEvent(new KeyboardEvent('keypress', { key: 't', charCode: 116, keyCode: 116, bubbles: true, cancelable: true }))
      key('ArrowRight', 39)
    })
    await wait(300)
    await page.keyboard.press('Enter')
    await until(() => log.commands.length > n, 5000, 'command accepted ahead of the echo')
    if (log.commands.at(-1) !== 'uptime') throw new Error(`accepted ahead of the echo: got ${log.commands.at(-1)}`)
    // Enter, then → before the shell answers: the list on screen is for the line just run, so → is a
    // plain cursor key and must not put that old suggestion on the new line.
    await box.waitFor({ state: 'detached' })
    await page.keyboard.type('upt')
    await box.getByText('uptime', { exact: true }).waitFor({ timeout: 5000 })
    n = log.commands.length
    await page.evaluate(() => {
      const input = document.activeElement
      const key = (key, keyCode) => input.dispatchEvent(new KeyboardEvent('keydown', { key, keyCode, bubbles: true, cancelable: true }))
      key('Enter', 13)
      key('ArrowRight', 39)
    })
    await until(() => log.commands.length > n, 5000, 'line run')
    if (log.commands.at(-1) !== 'upt') throw new Error(`Enter ran ${log.commands.at(-1)}`)
    await wait(300)
    if (await box.count()) throw new Error('old list still shown after Enter')
    n = log.commands.length
    await page.keyboard.press('Enter')
    await until(() => log.commands.length > n, 5000, 'next line')
    if (log.commands.at(-1) === 'uptime') throw new Error('→ right after Enter put the old suggestion on the new line')
    await box.waitFor({ state: 'detached' })
    // Typed text in the middle of commands; Alt+↓ picks the second.
    await page.keyboard.type('migr')
    await box.getByText('php artisan migrate', { exact: true }).waitFor({ timeout: 5000 })
    const shown = await box.getByRole('option').allTextContents()
    if (shown[0] !== 'docker compose exec app php artisan migrate:status' || shown[1] !== 'php artisan migrate')
      throw new Error(`suggestion order: ${JSON.stringify(shown)}`)
    await shot('25-suggestions')
    // ↓↓ chooses the second; Enter puts it on the line without running it; Enter again runs it.
    await page.keyboard.press('ArrowDown')
    await page.keyboard.press('ArrowDown')
    await box.getByRole('option', { name: 'php artisan migrate', exact: true }).and(page.locator('[aria-selected=true]')).waitFor()
    n = log.commands.length
    await page.keyboard.press('Enter')
    await box.waitFor({ state: 'detached' })
    await wait(300)
    if (log.commands.length !== n) throw new Error('Enter on a suggestion ran the command instead of putting it on the line')
    await page.keyboard.press('Enter')
    await until(() => log.commands.length > n && log.commands.at(-1) === 'php artisan migrate', 5000, 'chosen suggestion then Enter')
    // ↑ from nothing chosen takes the last one. (First wait for the history to list the command just
    // run first: that refresh reorders the list, and the test reads which row is last.)
    await page.keyboard.type('migr')
    await box.waitFor({ timeout: 5000 })
    await until(async () => (await box.getByRole('option').first().textContent()) === 'php artisan migrate', 5000, 'history refreshed')
    const last = (await box.getByRole('option').allTextContents()).at(-1)
    await page.keyboard.press('ArrowUp')
    await box.getByRole('option', { name: last, exact: true }).and(page.locator('[aria-selected=true]')).waitFor()
    await page.keyboard.press('Escape')
    await box.waitFor({ state: 'detached' })
    await page.keyboard.press('Control+U')
    await wait(200)
    // Nothing chosen: Enter runs exactly what was typed, even with the list shown.
    await page.keyboard.type('migr')
    await box.waitFor({ timeout: 5000 })
    n = log.commands.length
    await page.keyboard.press('Enter')
    await until(() => log.commands.length > n && log.commands.at(-1) === 'migr', 5000, 'Enter with nothing chosen')
    // Esc hides; Enter still runs exactly what was typed.
    await page.keyboard.type('migr')
    await box.waitFor({ timeout: 5000 })
    await page.keyboard.press('Escape')
    await box.waitFor({ state: 'detached' })
    n = log.commands.length
    await page.keyboard.press('Enter')
    await until(() => log.commands.length > n && log.commands.at(-1) === 'migr', 5000, 'typed text unchanged')
  })

  await step("folder suggestions: cd lists the server's folders; choosing one lists inside it; files for other commands", async () => {
    mkdirSync(join(root, 'projects', 'api'), { recursive: true })
    writeFileSync(join(root, 'projects', 'app.conf'), 'demo\n')
    await page.locator('.xterm').first().click()
    const box = page.getByRole('listbox', { name: 'Sugestões do histórico' })
    await page.keyboard.type('cd ')
    await box.getByRole('option', { name: 'cd projects/', exact: true }).waitFor({ timeout: 5000 })
    if (await box.getByRole('option', { name: 'cd readme.txt' }).count()) throw new Error('cd suggested a file')
    await shot('25b-folder-suggestions')
    // → takes the folder; the list then shows what is inside it.
    await page.keyboard.press('ArrowRight')
    await box.getByRole('option', { name: 'cd projects/api/', exact: true }).waitFor({ timeout: 5000 })
    if (await box.getByRole('option', { name: 'cd projects/app.conf' }).count()) throw new Error('cd suggested a file inside')
    await page.keyboard.press('Escape')
    await page.keyboard.press('Control+U')
    await wait(200)
    // Other commands list files too, folders first.
    await page.keyboard.type('cat projects/a')
    await box.getByRole('option', { name: 'cat projects/app.conf', exact: true }).waitFor({ timeout: 5000 })
    const shown = await box.getByRole('option').allTextContents()
    if (shown[0] !== 'api/' || shown[1] !== 'app.conf') throw new Error(`folder/file order: ${JSON.stringify(shown)}`)
    await page.keyboard.press('ArrowDown')
    await page.keyboard.press('ArrowDown')
    await page.keyboard.press('Enter')
    await box.waitFor({ state: 'detached' })
    const n = log.commands.length
    await page.keyboard.press('Enter')
    await until(() => log.commands.length > n && log.commands.at(-1) === 'cat projects/app.conf', 5000, 'chosen file then Enter')
  })

  await step('snippets page: create in a centred dialog; Run and click-to-insert go back to the terminal', async () => {
    await page.getByRole('button', { name: 'Snippets' }).click()
    await page.getByRole('heading', { name: 'Snippets', level: 1 }).waitFor()
    await page.getByRole('button', { name: 'Novo snippet' }).first().click()
    const dialog = page.getByRole('dialog')
    await dialog.getByPlaceholder('Espaço em disco').fill('Tamanho')
    await dialog.getByPlaceholder('df -h').fill('size')
    await shot('12a-snippet-dialog')
    await dialog.getByRole('button', { name: 'Guardar', exact: true }).click()
    await dialog.waitFor({ state: 'detached' })
    const list = page.getByRole('list', { name: 'Snippets' })
    await list.getByText('Tamanho').waitFor()
    await page.getByText('em demo@127.0.0.1').first().waitFor()
    await shot('12b-snippets')
    const n = log.commands.length
    await list.getByRole('button', { name: /^Executar/ }).click()
    await until(() => log.commands.length > n && log.commands.at(-1) === 'size', 5000, 'snippet run')
    await page.locator('.xterm').first().waitFor({ state: 'visible' })
    // Click inserts without Enter, and shows the terminal.
    await page.getByRole('button', { name: 'Snippets' }).click()
    const m = log.commands.length
    await list.locator('li', { hasText: 'Tamanho' }).locator('button').first().click()
    await page.locator('.xterm').first().waitFor({ state: 'visible' })
    await wait(400)
    if (log.commands.length !== m) throw new Error('insert executed the command')
    await page.keyboard.press('Enter')
    await until(() => log.commands.length > m && log.commands.at(-1) === 'size', 5000, 'inserted command + Enter')
  })

  await step('history / files panels belong to the terminal: hidden on Home and other pages', async () => {
    await page.locator('.xterm').first().click()
    await page.keyboard.press('Control+Shift+H')
    const panel = page.getByRole('complementary', { name: 'Histórico de comandos' })
    await panel.waitFor()
    // One panel with tabs, in the terminal's colours.
    const tabs = page.getByRole('tablist', { name: 'Painel lateral' })
    await tabs.getByRole('tab', { name: 'Snippets' }).click()
    await page.getByRole('complementary', { name: 'Snippets' }).waitFor()
    const colours = await page.evaluate(() => {
      const aside = document.querySelector('aside[aria-label="Snippets"]')
      const term = document.querySelector('.xterm .xterm-screen canvas, .xterm')
      return [getComputedStyle(aside).backgroundColor, term && getComputedStyle(document.querySelector('.xterm')).backgroundColor]
    })
    await shot('12d-panel-snippets')
    await tabs.getByRole('tab', { name: 'Ficheiros' }).click()
    await page.getByRole('complementary', { name: 'Ficheiros' }).waitFor()
    // Theme tab: the scheme is a setting for every session; the panel takes its colours too.
    await tabs.getByRole('tab', { name: 'Tema' }).click()
    const themePanel = page.getByRole('complementary', { name: 'Tema' })
    await themePanel.getByRole('radio', { name: 'Dracula' }).click()
    await until(
      async () => (await themePanel.evaluate((el) => getComputedStyle(el).backgroundColor)) === 'rgb(40, 42, 54)',
      3000,
      'panel in Dracula colours'
    )
    await shot('12d2-panel-theme')
    await themePanel.getByRole('radio', { name: 'Neutro' }).click()
    // The one panel button closes it, then reopens the tab shown last.
    await page.getByRole('button', { name: /^Painel lateral/ }).click()
    await themePanel.waitFor({ state: 'detached' })
    await page.getByRole('button', { name: /^Painel lateral/ }).click()
    await themePanel.waitFor()
    await tabs.getByRole('tab', { name: 'Histórico de comandos' }).click()
    await panel.waitFor()
    console.log('  panel / terminal background:', JSON.stringify(colours))
    for (const name of ['Snippets', 'Início']) {
      await page.getByRole('button', { name, exact: true }).click()
      await panel.waitFor({ state: 'detached' })
      if (await page.getByRole('button', { name: /^Painel lateral/ }).count()) throw new Error(`panel button shown on ${name}`)
      await page.keyboard.press('Control+Shift+H')
      await wait(200)
      if (await panel.count()) throw new Error(`history panel opened on ${name}`)
    }
    await shot('12e-home-no-panels')
    await page.getByRole('tab').first().click()
    await panel.waitFor()
    await page.keyboard.press('Control+Shift+H')
    await panel.waitFor({ state: 'detached' })
  })

  await step('snippets are suggested while typing (by name), above history', async () => {
    await page.locator('.xterm').first().click()
    await page.keyboard.type('tama')
    const box = page.getByRole('listbox', { name: 'Sugestões do histórico' })
    const option = box.getByRole('option', { name: 'size (Snippet: Tamanho)' })
    await option.waitFor({ timeout: 5000 })
    await shot('25b-snippet-suggestion')
    await page.keyboard.press('ArrowDown')
    const n = log.commands.length
    await page.keyboard.press('Enter')
    await box.waitFor({ state: 'detached' })
    await page.keyboard.press('Enter')
    await until(() => log.commands.length > n && log.commands.at(-1) === 'size', 5000, 'snippet suggestion then Enter')
  })

  await step('wrong password: asks again, then shows a plain-language error', async () => {
    await page.getByRole('button', { name: 'Início' }).click()
    await page.fill('#quick-connect', `demo@127.0.0.1:${port}`)
    await page.keyboard.press('Enter')
    await page.locator('[role=dialog] input[type=password]').fill('wrong')
    await page.keyboard.press('Enter')
    await page.getByText('Não foi aceite. Tente outra vez.').waitFor()
    await shot('12c-wrong-password')
    await page.getByRole('dialog').getByRole('button', { name: 'Cancelar' }).click()
    await page.getByText('Autenticação recusada.', { exact: false }).waitFor()
    await shot('12d-auth-error')
    await page.getByRole('alert').getByRole('button', { name: 'Fechar' }).click()
  })

  await step('keyboard-interactive 2FA prompts for password and code', async () => {
    await page.getByRole('button', { name: 'Início' }).click()
    await page.fill('#quick-connect', `twofa@127.0.0.1:${port}`)
    await page.keyboard.press('Enter')
    await page
      .getByRole('dialog')
      .getByRole('radio', { name: 'Interativa (2FA)' })
      .or(page.getByRole('dialog').getByRole('button', { name: 'Interativa (2FA)' }))
      .first()
      .click()
    await page.getByRole('dialog').getByRole('button', { name: 'Ligar' }).click()
    await page.getByText('Verification code:').waitFor()
    const inputs = page.locator('[role=dialog] input')
    await inputs.nth(0).fill('demo')
    await inputs.nth(1).fill('123456')
    await shot('12e-2fa')
    await page.getByRole('dialog').getByRole('button', { name: 'Continuar' }).click()
    await page.getByRole('dialog').waitFor({ state: 'detached' })
    await wait(800)
    const n = log.commands.length
    await page.keyboard.type('size')
    await page.keyboard.press('Enter')
    await until(() => log.commands.length > n, 5000, '2fa session command')
    await page.keyboard.press('Control+Shift+W')
    await page.getByRole('dialog').getByRole('button', { name: 'Fechar' }).click()
    await page.getByRole('dialog').waitFor({ state: 'detached' })
  })

  await step('hosts: duplicate and delete with confirmation', async () => {
    await page.getByRole('button', { name: 'Início' }).click()
    // Found over SFTP when it connected.
    await page.locator('[role=button]', { hasText: 'Servidor de teste' }).getByRole('img', { name: 'Debian' }).waitFor({ timeout: 5000 })
    await page.getByRole('button', { name: 'Mais ações' }).first().click()
    await page.getByRole('menuitem', { name: 'Duplicar' }).click()
    await page.getByText('Servidor de teste (cópia)').waitFor()
    await page.locator('[role=button]', { hasText: 'Servidor de teste (cópia)' }).getByRole('button', { name: 'Mais ações' }).click()
    await page.getByRole('menuitem', { name: 'Eliminar' }).click()
    await page.getByRole('dialog').getByRole('button', { name: 'Eliminar' }).click()
    await page.getByText('Servidor de teste (cópia)').waitFor({ state: 'detached' })
  })

  await step('import from ~/.ssh/config shows a preview, then adds hosts', async () => {
    await page.getByRole('button', { name: 'Importar de ~/.ssh/config' }).click()
    await page.getByText('web-prod').waitFor()
    await shot('12f-import')
    await page.getByRole('button', { name: /^Importar 2/ }).click()
    // Grouped hosts sit behind their group's card; the ones without a group stay listed.
    await page.getByRole('heading', { name: /^Grupos/ }).waitFor()
    await shot('12g-home-groups')
    if (await page.getByRole('button', { name: /^db-staging, / }).count()) throw new Error('grouped host shown at top level')
    await page.getByRole('button', { name: 'Abrir grupo ssh config, 2 hosts' }).click()
    await page.getByText('db-staging').waitFor()
    await page.getByText('web-prod').waitFor()
    if (await page.getByRole('button', { name: /^Servidor de teste, / }).count()) throw new Error('ungrouped host shown inside the group')
    await shot('12h-home-group-open')
    await page.getByRole('button', { name: 'Todos os hosts' }).click()
    await page.getByRole('heading', { name: /^Grupos/ }).waitFor()
    // Search still covers every host.
    await page.getByLabel('Pesquisar hosts').fill('staging')
    await page.getByText('db-staging').waitFor()
    await page.getByLabel('Pesquisar hosts').fill('')
    // Each host shows once: recent connections are in the History panel, not repeated as cards.
    if (await page.getByRole('heading', { name: 'Recentes' }).count()) throw new Error('recent cards still shown')
    const cards = await page.locator('[role=button]', { hasText: 'Servidor de teste' }).count()
    if (cards !== 1) throw new Error(`Servidor de teste shown ${cards} times`)
    // Sorting: by name, or last used first; the choice is remembered.
    const names = () => page.locator('[role=button] .truncate.text-sm').allInnerTexts()
    const byName = await names()
    await page.getByLabel('Ordenar hosts').selectOption('recent')
    if ((await page.evaluate(() => localStorage.getItem('myconn.hostSort'))) !== 'recent') throw new Error('sort not saved')
    await page.getByLabel('Ordenar hosts').selectOption('name')
    if (JSON.stringify(await names()) !== JSON.stringify(byName)) throw new Error('sort by name not restored')
  })

  await step('known hosts: own page, with the saved host using each key; settings links to it', async () => {
    await page.getByRole('button', { name: 'Hosts conhecidos' }).click()
    await page.getByRole('heading', { name: 'Hosts conhecidos', level: 1 }).waitFor()
    const row = page.getByRole('list', { name: 'Hosts conhecidos' }).locator('li', { hasText: `127.0.0.1:${port}` })
    await row.getByText(/Usado por .*Servidor de teste/).waitFor()
    await shot('27-known-hosts')
    await row.getByRole('img', { name: 'Debian' }).waitFor()
    await page.getByRole('button', { name: 'Definições' }).click()
    await page.getByRole('button', { name: 'Abrir' }).click()
    await page.getByRole('heading', { name: 'Hosts conhecidos', level: 1 }).waitFor()
  })

  await step('left menu collapses to icons on a wide window, remembered, and expands from the logo', async () => {
    const nav = page.getByRole('navigation', { name: 'Principal' })
    const width = () => nav.evaluate((el) => el.getBoundingClientRect().width)
    if ((await width()) < 150) throw new Error('menu not wide at 1600px')
    await page.getByRole('button', { name: 'Recolher menu' }).click()
    await until(async () => (await width()) < 60, 3000, 'menu collapsed')
    await shot('28-menu-collapsed')
    if ((await page.evaluate(() => localStorage.getItem('myconn.sidebarCollapsed'))) !== '1') throw new Error('collapse not saved')
    await page.getByRole('button', { name: 'Expandir menu' }).click()
    await until(async () => (await width()) > 150, 3000, 'menu expanded')
    await page.getByRole('button', { name: 'Hosts', exact: true }).click()
  })

  await step('port forwarding: a local rule carries data through the server; a busy port says so', async () => {
    // The service behind the server: answers "echo: <what was sent>".
    const service = createNetServer((sock) => sock.on('data', (d) => sock.write('echo: ' + d.toString())))
    await new Promise((r) => service.listen(0, '127.0.0.1', r))
    const free = await new Promise((r) => {
      const probe = createNetServer().listen(0, '127.0.0.1', () => {
        const p = probe.address().port
        probe.close(() => r(p))
      })
    })
    const talk = (port, text) =>
      new Promise((resolve, reject) => {
        const sock = netConnect(port, '127.0.0.1', () => sock.write(text))
        sock.once('data', (d) => {
          resolve(d.toString())
          sock.destroy()
        })
        sock.once('error', reject)
      })

    await page.getByRole('button', { name: 'Portas', exact: true }).click()
    await page.getByRole('heading', { name: 'Reencaminhamento de portas', level: 1 }).waitFor()
    const tabsBefore = await page.locator('[role=tab]').count()
    await page.getByRole('button', { name: 'Nova regra' }).first().click()
    const dlg = page.getByRole('dialog', { name: 'Nova regra' })
    await dlg.getByLabel('Através do host').selectOption({ label: `Servidor de teste (demo@127.0.0.1)` })
    await dlg.getByLabel('Porta', { exact: true }).first().fill(String(free))
    await dlg.getByLabel('Destino, visto a partir do servidor').fill('127.0.0.1')
    await dlg.getByLabel('Porta', { exact: true }).nth(1).fill(String(service.address().port))
    await dlg.getByLabel('Nome (opcional)').fill('Serviço de teste')
    await shot('29-forward-editor')
    await dlg.getByRole('button', { name: 'Guardar' }).click()
    await dlg.waitFor({ state: 'detached' })
    const row = page.getByRole('listitem', { name: 'Serviço de teste' })
    await row.getByRole('status', { name: 'Serviço de teste: Parado' }).waitFor()
    await row.getByRole('button', { name: 'Iniciar Serviço de teste' }).click()
    await row.getByRole('status', { name: /^Serviço de teste: Ativo/ }).waitFor({ timeout: 15000 })
    // The host was not connected: its connection opened in a new tab, without leaving this page.
    if ((await page.locator('[role=tab]').count()) !== tabsBefore + 1) throw new Error('no background connection opened')
    await page.getByRole('heading', { name: 'Reencaminhamento de portas', level: 1 }).waitFor()
    const before = log.forwards ?? 0
    if ((await talk(free, 'ping')) !== 'echo: ping') throw new Error('nothing came back through the tunnel')
    if ((log.forwards ?? 0) <= before) throw new Error('the connection did not go through the SSH server')
    await shot('29b-forward-active')

    // A second rule on the same port cannot listen: it stops with the reason.
    await page.getByRole('button', { name: 'Nova regra' }).first().click()
    await dlg.getByLabel('Através do host').selectOption({ label: `Servidor de teste (demo@127.0.0.1)` })
    await dlg.getByRole('radio', { name: 'SOCKS' }).click()
    await dlg.getByLabel('Porta do proxy').fill(String(free))
    await dlg.getByLabel('Nome (opcional)').fill('Proxy ocupado')
    await dlg.getByRole('button', { name: 'Guardar' }).click()
    await dlg.waitFor({ state: 'detached' })
    const busy = page.getByRole('listitem', { name: 'Proxy ocupado' })
    await busy.getByRole('button', { name: 'Iniciar Proxy ocupado' }).click()
    await busy.getByText(`A porta ${free} já está em uso neste PC`, { exact: false }).waitFor({ timeout: 10000 })

    // Stop: the port closes.
    await row.getByRole('button', { name: 'Parar Serviço de teste' }).click()
    await row.getByRole('status', { name: 'Serviço de teste: Parado' }).waitFor()
    if (await talk(free, 'x').then(() => true, () => false)) throw new Error('port still open after Stop')
    await busy.getByRole('button', { name: 'Mais ações' }).click()
    await page.getByRole('menuitem', { name: 'Eliminar' }).click()
    await page.getByRole('dialog').getByRole('button', { name: 'Eliminar' }).click()
    await busy.waitFor({ state: 'detached' })
    service.close()
    // Close the tab the rule opened.
    await page.locator('[role=tab]').last().click()
    await page.keyboard.press('Control+Shift+W')
    await page.getByRole('dialog').getByRole('button', { name: 'Fechar', exact: true }).click()
    await until(async () => (await page.locator('[role=tab]').count()) === tabsBefore, 5000, 'rule tab closed')
  })

  await step('key vault: add a passphrase key found in ~/.ssh, then a host logs in with it, no prompts', async () => {
    await page.getByRole('button', { name: 'Cofre de chaves' }).click()
    await page.getByText('Encontradas em ~/.ssh').waitFor()
    await page.locator('li', { hasText: 'id_ed25519' }).getByRole('button', { name: 'Adicionar' }).click()
    await page.getByText('Chave protegida por frase-passe', { exact: false }).waitFor()
    await page.locator('[role=dialog] input[type=password]').fill('secret')
    await page.getByText('Chave válida.').waitFor()
    await shot('19-key-editor')
    await page.getByRole('dialog').getByRole('button', { name: 'Guardar' }).click()
    await page.getByRole('dialog').waitFor({ state: 'detached' })
    const card = page.getByRole('list', { name: 'Cofre de chaves' }).locator('li', { hasText: 'id_ed25519' })
    await card.getByText(keyFingerprint).waitFor()
    await card.getByText('frase-passe guardada').waitFor()
    if (await page.getByText('Encontradas em ~/.ssh').count()) throw new Error('added key still suggested')

    await page.getByRole('button', { name: 'Início' }).click()
    await page.getByRole('button', { name: 'Novo host' }).click()
    // The editor is a panel on the right edge, full height.
    const sheet = page.getByRole('dialog', { name: 'Novo host' })
    await sheet.waitFor()
    await wait(300)
    const box = await sheet.boundingBox()
    const vp = await page.evaluate(() => [innerWidth, innerHeight])
    if (Math.abs(box.x + box.width - vp[0]) > 2 || Math.abs(box.height - vp[1]) > 2 || box.width > 540)
      throw new Error(`not a side panel: ${JSON.stringify(box)} in ${vp}`)
    await page.getByLabel('Nome', { exact: true }).fill('Servidor com chave')
    // Esc with unsaved changes asks first; cancelling keeps what was typed.
    await page.keyboard.press('Escape')
    const discard = page.getByRole('dialog', { name: 'Descartar as alterações?' })
    await discard.waitFor()
    await discard.getByRole('button', { name: 'Cancelar' }).click()
    await discard.waitFor({ state: 'detached' })
    if ((await page.getByLabel('Nome', { exact: true }).inputValue()) !== 'Servidor com chave') throw new Error('typed name lost')
    await page.getByLabel('Endereço').fill('127.0.0.1')
    // Port and colour wait behind 'Show more'.
    if (await page.getByLabel('Porta', { exact: true }).count()) throw new Error('port shown before Show more')
    await sheet.getByRole('button', { name: /^Mostrar mais/ }).click()
    await page.getByLabel('Porta', { exact: true }).fill(String(port))
    await sheet
      .getByText(`keyuser@127.0.0.1:${port}`)
      .or(sheet.getByText(`127.0.0.1:${port}`))
      .first()
      .waitFor()
    await page.getByLabel('Utilizador').fill('keyuser')
    await page.getByRole('radio', { name: 'Chave privada' }).click()
    const chosen = await page.getByLabel('Chave', { exact: true }).evaluate((el) => el.options[el.selectedIndex].text)
    if (!chosen.includes('id_ed25519')) throw new Error(`vault key not preselected: ${chosen}`)
    await shot('20-host-vault-key')
    await page.getByRole('dialog').getByRole('button', { name: 'Guardar' }).click()
    await page.getByRole('dialog').waitFor({ state: 'detached' })

    // Editing it again: the non-default port opens 'Show more' by itself; closing unchanged asks nothing.
    await page.locator('[role=button]', { hasText: 'Servidor com chave' }).first().click()
    await page.keyboard.press('F2')
    await page.getByRole('dialog', { name: 'Editar host' }).waitFor()
    if ((await page.getByLabel('Porta', { exact: true }).inputValue()) !== String(port)) throw new Error('port not shown when editing')
    await shot('20b-host-sheet-edit')
    await page.getByRole('dialog').getByRole('button', { name: 'Fechar' }).click()
    await page.getByRole('dialog').waitFor({ state: 'detached' })

    await page.locator('[role=button]', { hasText: 'Servidor com chave' }).first().dblclick()
    await until(() => (log.keyLogins ?? 0) >= 1, 10000, 'public key login')
    await wait(800)
    if (await page.locator('[role=dialog]').count()) throw new Error('a prompt appeared during key login')
    const n = log.commands.length
    await page.keyboard.type('size')
    await page.keyboard.press('Enter')
    await until(() => log.commands.length > n, 5000, 'command over key session')
    await shot('21-key-session')
    await page.keyboard.press('Control+Shift+W')
    await page.getByRole('dialog').getByRole('button', { name: 'Fechar' }).click()
    await page.getByRole('dialog').waitFor({ state: 'detached' })
    await page.getByRole('button', { name: 'Cofre de chaves' }).click()
    await page.getByText('Usada em 1 host(s)').waitFor()
    await shot('22-vault')
  })

  await step('home shows the saved host; settings switch to English and dark', async () => {
    await page.getByRole('button', { name: 'Início' }).click()
    await page.getByText('Servidor de teste').first().waitFor()
    await shot('13-home-with-host')
    await page.getByRole('button', { name: 'Definições' }).click()
    await page.getByRole('radio', { name: 'English' }).click()
    await page.getByRole('radio', { name: 'Dark', exact: true }).click()
    await wait(400)
    await shot('14-settings-dark-en')
    await page.getByRole('button', { name: 'Hosts', exact: true }).click()
    await wait(300)
    await shot('15-home-dark')
  })

  await step('closing a live tab asks first', async () => {
    await page.locator('[role=tab]').first().click()
    await page.keyboard.press('Control+Shift+W')
    await page
      .getByText('Close the live session?')
      .or(page.getByText('There are 2 live sessions in this tab. They will all end.'))
      .first()
      .waitFor()
    await shot('16-close-confirm')
    await page.getByRole('dialog').getByRole('button', { name: 'Close', exact: true }).click()
    await until(async () => (await page.locator('[role=tab]').count()) === 0, 5000, 'tab closed')
  })

  await step('changed host key: connection is blocked with old and new fingerprints', async () => {
    server.close()
    for (const c of log.clients) c.end()
    await wait(300)
    const other = await startTestServer({ port, key: ssh2utils.generateKeyPairSync('ed25519').private, log })
    servers.push(other.server)
    await page.getByRole('button', { name: 'Home' }).click()
    await page.locator('[role=button]', { hasText: 'Servidor de teste' }).first().dblclick()
    await page.getByText('The server key has changed!').waitFor()
    await shot('17-hostkey-changed')
    await page.getByRole('dialog').getByRole('button', { name: 'Close' }).click()
    await page.getByText('Connection blocked', { exact: false }).waitFor()
    await shot('18-blocked')
  })

  await step('the history panel stays open after restarting the app', async () => {
    const fresh = await startTestServer({ port: 0, log })
    servers.push(fresh.server)
    const connect = async () => {
      await page.getByRole('button', { name: /^(Home|Início)$/ }).click()
      await page.fill('#quick-connect', `demo@127.0.0.1:${fresh.port}`)
      await page.keyboard.press('Enter')
      await page.locator('[role=dialog] input[type=password]').waitFor()
      await page.keyboard.type('demo')
      await page.keyboard.press('Enter')
      const trust = page.getByRole('button', { name: /Trust and connect|Confiar e ligar/ })
      const before = log.sizes.length
      await until(
        async () => {
          if (await trust.isVisible()) await trust.click()
          return log.sizes.length > before
        },
        10000,
        'connected after restart'
      )
    }
    await connect()
    const historyPanel = () => page.getByRole('complementary', { name: /^(Command history|Histórico de comandos)$/ })
    let panel = historyPanel()
    await page.locator('.xterm:visible').first().click()
    await page.keyboard.press('Control+Shift+H')
    await panel.waitFor()
    // Quit and start again with the same data folder.
    await app.evaluate(({ app: a }) => a.exit(0)).catch(() => undefined)
    await app.close().catch(() => undefined)
    app = await electron.launch({ args: ['out/main/index.js'], env: launchEnv })
    page = await app.firstWindow()
    await page.waitForSelector('#quick-connect')
    panel = historyPanel()
    if (await panel.count()) throw new Error('history panel shown on Home after restart')
    await connect()
    await panel.waitFor({ timeout: 5000 })
    await shot('26-history-remembered')
  })

  // Window position of a terminal cell.
  const cellAt = async (row, col) => {
    const box = await page.locator('.xterm-screen:visible').first().boundingBox()
    const { cols, rows } = log.sizes.at(-1)
    return { x: box.x + ((col + 0.5) * box.width) / cols, y: box.y + ((row + 0.5) * box.height) / rows }
  }
  const clickCell = async (row, col) => {
    const p = await cellAt(row, col)
    await page.mouse.click(p.x, p.y)
    await wait(600)
  }
  const PROMPT = 'demo@test:~$ '.length

  await step('a click moves the cursor inside the command being typed, never into the prompt or older lines', async () => {
    await page.keyboard.press('Control+Shift+H')
    await page.locator('.xterm:visible').first().click()
    await wait(500)
    await page.keyboard.type('clear')
    await page.keyboard.press('Enter')
    await wait(400)
    await page.keyboard.type('echo one three')
    await wait(400)
    await clickCell(0, PROMPT + 9)
    await page.keyboard.type('two ')
    await clickCell(0, 2) // on the prompt: start of the command
    await page.keyboard.type('X')
    await clickCell(0, PROMPT + 40) // past the end: end of the command
    await page.keyboard.type('!')
    await clickCell(5, 3) // an empty line: nothing happens
    await page.keyboard.type('?')
    await page.keyboard.press('Enter')
    await wait(400)
    const got = log.commands.at(-1)
    if (got !== 'Xecho one two three!?') throw new Error(`command is ${JSON.stringify(got)}`)
  })

  await step('a click moves the cursor in a full-screen editor, over short lines and tabs', async () => {
    await page.keyboard.type('edit')
    await page.keyboard.press('Enter')
    await wait(500)
    await clickCell(3, 4)
    await page.keyboard.type('very ')
    await wait(200)
    await clickCell(2, 17) // "indented |with"
    await page.keyboard.type('A')
    await wait(200)
    await clickCell(1, 30) // past the end of a short line
    await page.keyboard.type('B')
    await wait(200)
    await clickCell(0, 6)
    await page.keyboard.type('C')
    await wait(200)
    await page.keyboard.press('Control+X')
    await until(() => log.edited, 5000, 'editor closed')
    const expected = ['first Cline of the file', 'shortB', '\tindented Awith a tab', 'the very last line']
    if (JSON.stringify(log.edited) !== JSON.stringify(expected)) throw new Error(`file is ${JSON.stringify(log.edited)}`)
  })

  await step('Ctrl+C copies the selected text without interrupting; pressed again it interrupts', async () => {
    await wait(300)
    await page.keyboard.type('clear')
    await page.keyboard.press('Enter')
    await wait(400)
    await page.keyboard.type('copyme')
    await wait(300)
    const p = await cellAt(0, PROMPT + 2)
    await page.mouse.dblclick(p.x, p.y)
    const before = log.interrupts ?? 0
    await page.keyboard.press('Control+C')
    await wait(400)
    const copied = await app.evaluate(({ clipboard }) => clipboard.readText())
    if (copied !== 'copyme') throw new Error(`clipboard has ${JSON.stringify(copied)}`)
    if ((log.interrupts ?? 0) !== before) throw new Error('the copy also interrupted')
    await page.keyboard.press('Control+C')
    await until(() => log.interrupts === before + 1, 5000, 'interrupt')
  })
} finally {
  writeFileSync(join(OUT, 'results.txt'), results.join('\n') + '\n')
  // Skip the quit confirmation (it would wait for a human): exit the app directly.
  await app.evaluate(({ app: a }) => a.exit(0)).catch(() => undefined)
  await app.close().catch(() => undefined)
  server.close()
  for (const s2 of servers) s2.close()
  rmSync(fakeHome, { recursive: true, force: true })
  rmSync(userData, { recursive: true, force: true })
  rmSync(root, { recursive: true, force: true })
}
console.log(results.join('\n'))
