import { spawn } from 'node:child_process'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { app, BrowserWindow, Menu, nativeTheme, safeStorage, shell } from 'electron'
import { AppErrorException } from '../shared/errors'
import { Channels as C } from '../shared/ipcSchemas'
import { registerIpc } from './ipc'
import { IpcPrompter } from './prompter'
import { applySessionSecurity, hardenWebContents } from './security'
import { SessionManager } from './sessionManager'
import { flushWrites } from './store/atomicFile'
import { AppStore, type Cipher } from './store/appStore'

const devServerUrl = !app.isPackaged ? process.env['ELECTRON_RENDERER_URL'] : undefined
const indexHtml = join(__dirname, '../renderer/index.html')
const indexUrl = pathToFileURL(indexHtml).toString()

function isAppUrl(url: string): boolean {
  if (devServerUrl) {
    try {
      return new URL(url).origin === new URL(devServerUrl).origin
    } catch {
      return false
    }
  }
  return url.split(/[?#]/)[0] === indexUrl
}

const cipher: Cipher = {
  available: () => {
    try {
      return safeStorage.isEncryptionAvailable()
    } catch {
      return false
    }
  },
  encrypt: (plain) => safeStorage.encryptString(plain).toString('base64'),
  decrypt: (encoded) => safeStorage.decryptString(Buffer.from(encoded, 'base64'))
}

// Development and automated tests can use a separate data folder.
if (!app.isPackaged && process.env['MYCONN_USER_DATA']) app.setPath('userData', process.env['MYCONN_USER_DATA'])

let mainWindow: BrowserWindow | null = null
let allowClose = false

if (!app.requestSingleInstanceLock()) {
  app.quit()
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore()
      mainWindow.focus()
    }
  })
  void start()
}

function titleBarColors(): { color: string; symbolColor: string } {
  return nativeTheme.shouldUseDarkColors
    ? { color: '#18181b', symbolColor: '#d4d4d8' }
    : { color: '#f4f4f5', symbolColor: '#3f3f46' }
}

/** Opens a file with the app Windows uses for its type; Notepad when there is none. */
async function openFile(path: string): Promise<void> {
  const failed = await shell.openPath(path)
  if (!failed) return
  if (process.platform !== 'win32') throw new AppErrorException({ code: 'openFailed' })
  await new Promise<void>((resolve, reject) => {
    const child = spawn('notepad.exe', [path], { detached: true, stdio: 'ignore' })
    child.once('error', () => reject(new AppErrorException({ code: 'openFailed' })))
    child.once('spawn', () => {
      child.unref()
      resolve()
    })
  })
}

async function start(): Promise<void> {
  app.setAppUserModelId('com.myconnection.app')
  Menu.setApplicationMenu(null)
  hardenWebContents(isAppUrl)
  await app.whenReady()
  applySessionSecurity(devServerUrl)

  const store = new AppStore(app.getPath('userData'), cipher)
  await store.load()
  nativeTheme.themeSource = store.settings().theme

  const send = (channel: string, payload?: unknown): void => {
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send(channel, payload)
  }
  const prompter = new IpcPrompter(
    (req) => send(C.prompt, req),
    (id) => send(C.promptCancel, id)
  )
  const manager = new SessionManager(store, prompter, {
    data: (ev) => send(C.sshData, ev),
    status: (ev) => send(C.sshStatus, ev),
    transfer: (ev) => send(C.sftpProgress, ev),
    hostChanged: (h) => send(C.hostsChanged, h),
    knownHostsChanged: (list) => send(C.knownHostsChanged, list),
    historyChanged: (list) => send(C.historyChanged, list),
    commandsChanged: (ev) => send(C.commandsChanged, ev),
    keysChanged: (list) => send(C.keysChanged, list),
    edit: (ev) => send(C.sftpEditEvent, ev),
    forward: (status) => send(C.forwardStatus, status)
  }, {
    dir: join(app.getPath('temp'), 'my-connection-edit'),
    openFile
  })

  registerIpc({
    getWindow: () => mainWindow,
    isTrustedUrl: isAppUrl,
    store,
    manager,
    prompter,
    version: app.getVersion(),
    dataDir: app.getPath('userData'),
    onSettingsChanged: () => {
      nativeTheme.themeSource = store.settings().theme
    },
    allowClose: () => {
      allowClose = true
      mainWindow?.close()
    }
  })

  nativeTheme.on('updated', () => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.setTitleBarOverlay({ ...titleBarColors(), height: 40 })
      mainWindow.setBackgroundColor(titleBarColors().color)
    }
  })

  createWindow(manager)

  app.on('window-all-closed', () => {
    manager.closeAll()
    void flushWrites().finally(() => app.quit())
  })
}

function createWindow(manager: SessionManager): void {
  const colors = titleBarColors()
  mainWindow = new BrowserWindow({
    width: 1280,
    height: 800,
    minWidth: 760,
    minHeight: 480,
    show: false,
    title: 'My Connection',
    backgroundColor: colors.color,
    titleBarStyle: 'hidden',
    titleBarOverlay: { ...colors, height: 40 },
    icon: join(__dirname, '../../resources/icon.png'),
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      nodeIntegrationInWorker: false,
      webSecurity: true,
      allowRunningInsecureContent: false,
      webviewTag: false,
      spellcheck: false,
      devTools: !app.isPackaged
    }
  })

  mainWindow.once('ready-to-show', () => mainWindow?.show())

  mainWindow.on('close', (e) => {
    if (allowClose || manager.liveCount === 0) return
    e.preventDefault()
    mainWindow?.webContents.send(C.closeRequested)
  })
  mainWindow.on('closed', () => {
    mainWindow = null
  })

  if (!app.isPackaged) {
    mainWindow.webContents.on('before-input-event', (_e, input) => {
      if (input.type === 'keyDown' && input.key === 'F12') mainWindow?.webContents.toggleDevTools()
    })
  }

  if (devServerUrl) void mainWindow.loadURL(devServerUrl)
  else void mainWindow.loadFile(indexHtml)
}
