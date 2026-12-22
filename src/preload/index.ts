// Preload: exposes a small typed API. ipcRenderer itself is never exposed.
import { contextBridge, ipcRenderer, webUtils, type IpcRendererEvent } from 'electron'
import type { MyConnectionApi, Unsubscribe } from '../shared/api'
import { Channels as C } from '../shared/ipcSchemas'

function listen<T>(channel: string, cb: (payload: T) => void): Unsubscribe {
  const handler = (_e: IpcRendererEvent, payload: T): void => cb(payload)
  ipcRenderer.on(channel, handler)
  return () => {
    ipcRenderer.removeListener(channel, handler)
  }
}

const invoke = <T>(channel: string, payload?: unknown): Promise<T> => ipcRenderer.invoke(channel, payload) as Promise<T>

const api: MyConnectionApi = {
  app: {
    bootstrap: () => invoke(C.bootstrap),
    openExternal: (url) => invoke(C.openExternal, url),
    readClipboard: () => invoke(C.clipboardRead),
    writeClipboard: (text) => invoke(C.clipboardWrite, text),
    pickKeyFile: () => invoke(C.pickKeyFile),
    pickFiles: () => invoke(C.pickFiles),
    pathForFile: (file) => {
      try {
        return webUtils.getPathForFile(file)
      } catch {
        return ''
      }
    },
    onCloseRequested: (cb) => listen<void>(C.closeRequested, () => cb()),
    confirmClose: () => invoke(C.confirmClose)
  },
  hosts: {
    save: (input) => invoke(C.hostsSave, input),
    duplicate: (id, copySuffix) => invoke(C.hostsDuplicate, { id, copySuffix }),
    remove: (id) => invoke(C.hostsDelete, id),
    onChanged: (cb) => listen(C.hostsChanged, cb)
  },
  forwards: {
    save: (input) => invoke(C.forwardsSave, input),
    remove: (id) => invoke(C.forwardsDelete, id),
    start: (id) => invoke(C.forwardsStart, id),
    stop: (id) => invoke(C.forwardsStop, id),
    onChanged: (cb) => listen(C.forwardsChanged, cb),
    onStatus: (cb) => listen(C.forwardStatus, cb)
  },
  snippets: {
    save: (input) => invoke(C.snippetsSave, input),
    remove: (id) => invoke(C.snippetsDelete, id)
  },
  settings: {
    set: (patch) => invoke(C.settingsSet, patch)
  },
  knownHosts: {
    remove: (hostPort, keyType) => invoke(C.knownHostsRemove, { hostPort, keyType }),
    onChanged: (cb) => listen(C.knownHostsChanged, cb)
  },
  commands: {
    list: (key) => invoke(C.commandsList, key),
    add: (key, command) => invoke(C.commandsAdd, { key, command }),
    remove: (key, id) => invoke(C.commandsRemove, { key, id }),
    clear: (key) => invoke(C.commandsClear, key),
    onChanged: (cb) => listen(C.commandsChanged, cb)
  },
  keys: {
    save: (input) => invoke(C.keysSave, input),
    remove: (id) => invoke(C.keysDelete, id),
    inspect: (path, passphrase) => invoke(C.keysInspect, { path, passphrase }),
    discover: () => invoke(C.keysDiscover),
    onChanged: (cb) => listen(C.keysChanged, cb)
  },
  history: {
    remove: (id) => invoke(C.historyRemove, id),
    clear: () => invoke(C.historyClear),
    onChanged: (cb) => listen(C.historyChanged, cb)
  },
  importSsh: {
    preview: () => invoke(C.importPreview),
    commit: (candidates) => invoke(C.importCommit, candidates)
  },
  ssh: {
    connect: (req) => invoke(C.sshConnect, req),
    reconnect: (sessionId) => invoke(C.sshReconnect, sessionId),
    write: (sessionId, data) => ipcRenderer.send(C.sshWrite, { sessionId, data }),
    resize: (sessionId, cols, rows) => ipcRenderer.send(C.sshResize, { sessionId, cols, rows }),
    ack: (sessionId, bytes) => ipcRenderer.send(C.sshAck, { sessionId, bytes }),
    disconnect: (sessionId) => invoke(C.sshDisconnect, sessionId),
    close: (sessionId) => invoke(C.sshClose, sessionId),
    onData: (cb) => listen(C.sshData, cb),
    onStatus: (cb) => listen(C.sshStatus, cb)
  },
  prompts: {
    onRequest: (cb) => listen(C.prompt, cb),
    onCancel: (cb) => listen(C.promptCancel, cb),
    respond: (id, response) => invoke(C.promptRespond, { id, response })
  },
  sftp: {
    home: (sessionId) => invoke(C.sftpHome, sessionId),
    list: (sessionId, path) => invoke(C.sftpList, { sessionId, path }),
    mkdir: (sessionId, path) => invoke(C.sftpMkdir, { sessionId, path }),
    rename: (sessionId, from, to) => invoke(C.sftpRename, { sessionId, from, to }),
    remove: (sessionId, path, isDir) => invoke(C.sftpRemove, { sessionId, path, isDir }),
    upload: (sessionId, localPaths, remoteDir) => invoke(C.sftpUpload, { sessionId, localPaths, remoteDir }),
    download: (sessionId, items, localDir) => invoke(C.sftpDownload, { sessionId, items, localDir }),
    copy: (fromSession, items, toSession, toDir) => invoke(C.sftpCopy, { fromSession, items, toSession, toDir }),
    edit: (sessionId, path) => invoke(C.sftpEdit, { sessionId, path }),
    editResolve: (id, overwrite) => invoke(C.sftpEditResolve, { id, overwrite }),
    onEdit: (cb) => listen(C.sftpEditEvent, cb),
    cancel: (id) => invoke(C.sftpCancel, id),
    onProgress: (cb) => listen(C.sftpProgress, cb)
  },
  local: {
    home: () => invoke(C.localHome),
    list: (path) => invoke(C.localList, path)
  }
}

contextBridge.exposeInMainWorld('api', api)
