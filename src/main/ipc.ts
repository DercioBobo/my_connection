// Registers every IPC handler. Each payload is validated before use, and only
// messages from our own window are accepted.
import { basename } from 'node:path'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { BrowserWindow, clipboard, dialog, ipcMain, shell, type IpcMainEvent, type IpcMainInvokeEvent } from 'electron'
import {
  ackSchema,
  Channels as C,
  clipboardTextSchema,
  connectSchema,
  duplicateSchema,
  hostInputSchema,
  commandAddSchema,
  commandKeySchema,
  commandRemoveSchema,
  importCommitSchema,
  keyInputSchema,
  keyInspectSchema,
  knownHostRemoveSchema,
  promptResponseSchema,
  resizeSchema,
  sessionIdSchema,
  settingsPatchSchema,
  sftpCopySchema,
  forwardInputSchema,
  sftpDownloadSchema,
  sftpEditResolveSchema,
  localPathSchema,
  sftpPathSchema,
  sftpRemoveSchema,
  sftpRenameSchema,
  sftpUploadSchema,
  snippetInputSchema,
  transferIdSchema,
  urlSchema,
  writeSchema
} from '../shared/ipcSchemas'
import { toAppError } from '../shared/errors'
import type { ForwardRule, KeyEntry, PromptResponse, RemoteEntry, Result } from '../shared/types'
import { id as idSchema, type Validator } from '../shared/validate'
import { buildImportPreview } from './importSsh'
import { isLocalDir, listLocal, localHome } from './localFs'
import { discoverKeys, inspectKey } from './keyVault'
import type { IpcPrompter } from './prompter'
import type { SessionManager } from './sessionManager'
import type { AppStore } from './store/appStore'

export interface IpcContext {
  getWindow(): BrowserWindow | null
  isTrustedUrl(url: string): boolean
  store: AppStore
  manager: SessionManager
  prompter: IpcPrompter
  onSettingsChanged(): void
  allowClose(): void
  version: string
  dataDir: string
}

function trusted(ctx: IpcContext, e: IpcMainInvokeEvent | IpcMainEvent): boolean {
  const win = ctx.getWindow()
  if (!win || e.sender !== win.webContents) return false
  const url = e.senderFrame?.url ?? ''
  return ctx.isTrustedUrl(url)
}

export function registerIpc(ctx: IpcContext): void {
  const handle = <T>(channel: string, schema: Validator<T> | null, fn: (arg: T) => unknown): void => {
    ipcMain.handle(channel, async (e, payload: unknown) => {
      if (!trusted(ctx, e)) throw new Error('Rejected IPC from untrusted sender')
      let arg: T
      try {
        arg = schema ? schema(payload) : (undefined as T)
      } catch (err) {
        // Only the validation message is logged, never the payload itself.
        console.warn(`[ipc] invalid payload on ${channel}: ${(err as Error).message}`)
        throw new Error('Invalid request')
      }
      return fn(arg)
    })
  }
  const on = <T>(channel: string, schema: Validator<T>, fn: (arg: T) => void): void => {
    ipcMain.on(channel, (e, payload: unknown) => {
      if (!trusted(ctx, e)) return
      try {
        fn(schema(payload))
      } catch (err) {
        console.warn(`[ipc] invalid payload on ${channel}: ${(err as Error).message}`)
      }
    })
  }
  const { store, manager, prompter } = ctx

  // ---- app ----
  handle(C.bootstrap, null, () => ({
    forwards: store.forwards(),
    forwardStatus: manager.forwards.statusList(),
    hosts: store.hosts(),
    snippets: store.snippets(),
    settings: store.settings(),
    knownHosts: store.knownHosts(),
    history: store.history(),
    keys: store.keys(),
    encryptionAvailable: store.encryptionAvailable,
    version: ctx.version,
    dataDir: ctx.dataDir
  }))
  handle(C.openExternal, urlSchema, async (url) => {
    const parsed = new URL(url)
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') await shell.openExternal(parsed.toString())
  })
  handle(C.clipboardRead, null, () => clipboard.readText())
  handle(C.clipboardWrite, clipboardTextSchema, (text) => clipboard.writeText(text))
  handle(C.pickKeyFile, null, async () => {
    const win = ctx.getWindow()
    if (!win) return null
    const res = await dialog.showOpenDialog(win, {
      defaultPath: join(homedir(), '.ssh'),
      properties: ['openFile', 'showHiddenFiles', 'dontAddToRecent']
    })
    return res.canceled || res.filePaths.length === 0 ? null : res.filePaths[0]
  })
  handle(C.pickFiles, null, async () => {
    const win = ctx.getWindow()
    if (!win) return []
    const res = await dialog.showOpenDialog(win, { properties: ['openFile', 'multiSelections', 'dontAddToRecent'] })
    return res.canceled ? [] : res.filePaths
  })
  handle(C.confirmClose, null, () => {
    ctx.allowClose()
  })

  // ---- hosts ----
  handle(C.hostsSave, hostInputSchema, (input) => store.saveHost(input))
  handle(C.hostsDuplicate, duplicateSchema, ({ id, copySuffix }) => store.duplicateHost(id, copySuffix))
  handle(C.hostsDelete, idSchema, async (id) => {
    await store.deleteHost(id)
    // Its forwarding rules went with it.
    manager.forwards.sync()
    const win = ctx.getWindow()
    if (win && !win.isDestroyed()) win.webContents.send(C.forwardsChanged, store.forwards())
  })

  // ---- port forwarding ----
  handle(C.forwardsSave, forwardInputSchema, async (input): Promise<Result<ForwardRule>> => {
    if (input.type !== 'dynamic' && (!input.destHost || input.destPort < 1))
      return { ok: false, error: { code: 'unknown', params: { detail: 'destination' } } }
    if (input.type !== 'remote' && input.bindPort < 1) return { ok: false, error: { code: 'unknown', params: { detail: 'port' } } }
    const rule = await store.saveForward(input)
    if (!rule) return { ok: false, error: { code: 'hostMissing' } }
    manager.forwards.sync()
    return { ok: true, value: rule }
  })
  handle(C.forwardsDelete, idSchema, async (id) => {
    manager.forwards.stop(id)
    await store.deleteForward(id)
    manager.forwards.sync()
  })
  handle(C.forwardsStart, idSchema, (id) => manager.forwards.start(id))
  handle(C.forwardsStop, idSchema, (id) => manager.forwards.stop(id))

  // ---- snippets ----
  handle(C.snippetsSave, snippetInputSchema, (input) => store.saveSnippet(input))
  handle(C.snippetsDelete, idSchema, (id) => store.deleteSnippet(id))

  // ---- settings ----
  handle(C.settingsSet, settingsPatchSchema, async (patch) => {
    const s = await store.updateSettings(patch)
    ctx.onSettingsChanged()
    return s
  })
  handle(C.knownHostsRemove, knownHostRemoveSchema, async ({ hostPort, keyType }) => {
    await store.removeKnownHost(hostPort, keyType)
    return store.knownHosts()
  })

  // ---- command history ----
  handle(C.commandsList, commandKeySchema, (key) => store.listCommands(key))
  handle(C.commandsAdd, commandAddSchema, ({ key, command }) => store.addCommand(key, command))
  handle(C.commandsRemove, commandRemoveSchema, ({ key, id: entryId }) => store.removeCommand(key, entryId))
  handle(C.commandsClear, commandKeySchema, (key) => store.clearCommands(key))

  // ---- key vault ----
  handle(C.keysInspect, keyInspectSchema, ({ path, passphrase }) => inspectKey(path, passphrase))
  handle(C.keysDiscover, null, () =>
    discoverKeys(
      homedir(),
      store.keys().map((k) => k.path)
    )
  )
  handle(C.keysSave, keyInputSchema, async (input): Promise<Result<KeyEntry>> => {
    const check = await inspectKey(input.path, input.passphrase || undefined)
    // Refuse files the app cannot use; a missing passphrase is fine (asked when connecting).
    if (check.status === 'missing') return { ok: false, error: { code: 'keyNotFound', params: { path: input.path } } }
    if (check.status === 'ppkV3') return { ok: false, error: { code: 'keyPpkUnsupported', params: { path: input.path } } }
    if (check.status === 'unsupported') return { ok: false, error: { code: 'keyUnsupported', params: { path: input.path } } }
    if (check.status === 'badPassphrase') return { ok: false, error: { code: 'keyBadPassphrase', params: { path: input.path } } }
    return { ok: true, value: await store.saveKey(input, check) }
  })
  handle(C.keysDelete, idSchema, async (keyId) => {
    const hosts = await store.deleteKey(keyId)
    return { keys: store.keys(), hosts }
  })

  // ---- history ----
  handle(C.historyRemove, idSchema, (entryId) => store.removeHistory(entryId))
  handle(C.historyClear, null, () => store.clearHistory())

  // ---- import ----
  handle(C.importPreview, null, () => buildImportPreview(store.hosts()))
  handle(C.importCommit, importCommitSchema, (list) =>
    store.addHosts(
      list.map((c) => ({
        name: c.alias,
        address: c.address,
        port: c.port,
        username: c.username,
        authMethod: c.authMethod,
        keyPath: c.keyPath,
        group: 'ssh config',
        color: 'slate' as const
      }))
    )
  )

  // ---- ssh ----
  handle(C.sshConnect, connectSchema, (req) => manager.connect(req))
  handle(C.sshReconnect, sessionIdSchema, (id) => manager.reconnect(id))
  handle(C.sshClose, sessionIdSchema, (id) => manager.close(id))
  handle(C.sshDisconnect, sessionIdSchema, (id) => manager.disconnect(id))
  on(C.sshWrite, writeSchema, ({ sessionId, data }) => manager.write(sessionId, data))
  on(C.sshResize, resizeSchema, ({ sessionId, cols, rows }) => manager.resize(sessionId, cols, rows))
  on(C.sshAck, ackSchema, ({ sessionId, bytes }) => manager.ack(sessionId, bytes))

  // ---- prompts ----
  handle(C.promptRespond, promptResponseSchema, ({ id, response }) =>
    prompter.respond(id, response as PromptResponse)
  )

  // ---- sftp ----
  handle(C.sftpHome, sessionIdSchema, (id) => manager.home(id))
  handle(C.sftpList, sftpPathSchema, ({ sessionId, path }) => manager.list(sessionId, path))
  handle(C.sftpMkdir, sftpPathSchema, ({ sessionId, path }) => manager.mkdir(sessionId, path))
  handle(C.sftpRename, sftpRenameSchema, ({ sessionId, from, to }) => manager.rename(sessionId, from, to))
  handle(C.sftpRemove, sftpRemoveSchema, ({ sessionId, path, isDir }) => manager.remove(sessionId, path, isDir))
  handle(C.sftpUpload, sftpUploadSchema, ({ sessionId, localPaths, remoteDir }) =>
    manager.upload(
      sessionId,
      localPaths,
      remoteDir,
      localPaths.length === 1 ? basename(localPaths[0]) : `${localPaths.length} items`
    )
  )
  handle(C.sftpDownload, sftpDownloadSchema, async ({ sessionId, items, localDir }) => {
    const win = ctx.getWindow()
    if (!win || items.length === 0) return null
    const name = items.length === 1 ? items[0].path.split('/').pop() || items[0].path : `${items.length} items`
    if (localDir !== undefined) {
      if (!(await isLocalDir(localDir))) return { ok: false, error: { code: 'noSuchFile', params: { path: localDir } } } as const
      return manager.download(sessionId, items, localDir, name)
    }
    const res = await dialog.showOpenDialog(win, {
      properties: ['openDirectory', 'createDirectory', 'dontAddToRecent']
    })
    if (res.canceled || res.filePaths.length === 0) return null
    return manager.download(sessionId, items, res.filePaths[0], name)
  })
  handle(C.sftpCopy, sftpCopySchema, ({ fromSession, items, toSession, toDir }) =>
    manager.copy(
      fromSession,
      items,
      toSession,
      toDir,
      items.length === 1 ? items[0].path.split('/').pop() || items[0].path : `${items.length} items`
    )
  )
  handle(C.sftpEdit, sftpPathSchema, ({ sessionId, path }) => manager.edit(sessionId, path))
  handle(C.sftpEditResolve, sftpEditResolveSchema, ({ id, overwrite }) => manager.editResolve(id, overwrite))
  handle(C.localHome, null, () => localHome())
  handle(C.localList, localPathSchema, async (path): Promise<Result<RemoteEntry[]>> => {
    try {
      return { ok: true, value: await listLocal(path) }
    } catch (err) {
      return { ok: false, error: toAppError(err) }
    }
  })
  handle(C.sftpCancel, transferIdSchema, (id) => manager.cancelTransfer(id))
}
