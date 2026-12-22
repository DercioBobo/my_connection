// IPC channel names and the validators main applies to every incoming payload.
import { FORWARD_TYPES, HOST_COLORS, TERMINAL_SCHEMES } from './types'
import {
  arr,
  bool,
  filePath,
  hostAddress,
  id,
  int,
  nullable,
  obj,
  oneOf,
  optional,
  port,
  remotePath,
  str,
  text,
  union,
  username,
  type Validator
} from './validate'

export const Channels = {
  bootstrap: 'app:bootstrap',
  openExternal: 'app:open-external',
  clipboardRead: 'app:clipboard-read',
  clipboardWrite: 'app:clipboard-write',
  closeRequested: 'app:close-requested',
  confirmClose: 'app:confirm-close',
  pickKeyFile: 'app:pick-key-file',
  pickFiles: 'app:pick-files',

  hostsSave: 'hosts:save',
  hostsDuplicate: 'hosts:duplicate',
  hostsDelete: 'hosts:delete',
  forwardsSave: 'forwards:save',
  forwardsDelete: 'forwards:delete',
  forwardsStart: 'forwards:start',
  forwardsStop: 'forwards:stop',
  forwardsChanged: 'forwards:changed',
  forwardStatus: 'forwards:status',
  hostsChanged: 'hosts:changed',

  snippetsSave: 'snippets:save',
  snippetsDelete: 'snippets:delete',

  settingsSet: 'settings:set',
  knownHostsRemove: 'known-hosts:remove',
  knownHostsChanged: 'known-hosts:changed',
  historyRemove: 'history:remove',
  historyClear: 'history:clear',
  historyChanged: 'history:changed',
  commandsChanged: 'commands:changed',
  commandsList: 'commands:list',
  commandsAdd: 'commands:add',
  commandsRemove: 'commands:remove',
  commandsClear: 'commands:clear',
  keysSave: 'keys:save',
  keysDelete: 'keys:delete',
  keysInspect: 'keys:inspect',
  keysDiscover: 'keys:discover',
  keysChanged: 'keys:changed',

  importPreview: 'import:preview',
  importCommit: 'import:commit',

  sshConnect: 'ssh:connect',
  sshReconnect: 'ssh:reconnect',
  sshWrite: 'ssh:write',
  sshResize: 'ssh:resize',
  sshAck: 'ssh:ack',
  sshClose: 'ssh:close',
  sshDisconnect: 'ssh:disconnect',
  sshData: 'ssh:data',
  sshStatus: 'ssh:status',

  prompt: 'prompt:request',
  promptRespond: 'prompt:respond',
  promptCancel: 'prompt:cancel',

  sftpHome: 'sftp:home',
  sftpList: 'sftp:list',
  sftpMkdir: 'sftp:mkdir',
  sftpRename: 'sftp:rename',
  sftpRemove: 'sftp:remove',
  sftpUpload: 'sftp:upload',
  sftpDownload: 'sftp:download',
  sftpCancel: 'sftp:cancel',
  sftpProgress: 'sftp:progress',
  sftpCopy: 'sftp:copy',
  sftpEdit: 'sftp:edit',
  sftpEditResolve: 'sftp:edit-resolve',
  sftpEditEvent: 'sftp:edit-event',
  localHome: 'local:home',
  localList: 'local:list'
} as const

const authMethod = oneOf(['password', 'key', 'agent', 'keyboard-interactive'] as const)
const secret = optional(str({ max: 1024, noControl: false }))

export const forwardInputSchema = obj({
  id: optional(id),
  hostId: id,
  label: str({ max: 100 }),
  type: oneOf(FORWARD_TYPES),
  bindHost: hostAddress,
  // 0 on a remote forward: the server picks a free port.
  bindPort: int(0, 65535),
  destHost: str({ max: 253, pattern: /^[A-Za-z0-9._:%[\]-]*$/ }),
  destPort: int(0, 65535),
  autoStart: bool()
})

export const hostInputSchema = obj({
  id: optional(id),
  name: str({ min: 1, max: 100 }),
  address: hostAddress,
  port,
  username,
  authMethod,
  keyPath: filePath,
  keyId: optional(str({ max: 64, pattern: /^[A-Za-z0-9_-]*$/ })),
  group: str({ max: 60 }),
  color: oneOf(HOST_COLORS),
  password: secret,
  passphrase: secret
})

export const commandKeySchema = str({ min: 6, max: 400, pattern: /^(host|quick):\S+$/ })
export const commandAddSchema = obj({ key: commandKeySchema, command: str({ min: 1, max: 4096 }) })
export const commandRemoveSchema = obj({ key: commandKeySchema, id })

export const keyInputSchema = obj({
  id: optional(id),
  name: str({ min: 1, max: 100 }),
  path: str({ min: 1, max: 4096 }),
  passphrase: secret
})

export const keyInspectSchema = obj({ path: str({ min: 1, max: 4096 }), passphrase: secret })

export const snippetInputSchema = obj({
  id: optional(id),
  name: str({ min: 1, max: 100 }),
  command: str({ min: 1, max: 20000, noControl: false })
})

export const settingsPatchSchema = obj({
  theme: optional(oneOf(['system', 'light', 'dark'] as const)),
  language: optional(oneOf(['pt-PT', 'en'] as const)),
  fontSize: optional(int(8, 32)),
  terminalScheme: optional(oneOf(TERMINAL_SCHEMES)),
  scrollback: optional(int(100, 100000)),
  keepaliveInterval: optional(int(5, 300)),
  commandHistory: optional(bool()),
  suggestions: optional(bool())
})

export const connectSchema = obj({
  sessionId: id,
  hostId: optional(id),
  quick: optional(
    obj({
      address: hostAddress,
      port,
      username: str({ min: 1, max: 128, pattern: /^[^\s@:]+$/ }),
      authMethod: optional(authMethod),
      keyPath: optional(filePath),
      keyId: optional(id)
    })
  ),
  password: secret,
  passphrase: secret,
  cols: int(1, 1000),
  rows: int(1, 1000)
})

export const sessionIdSchema = id
export const writeSchema = obj({ sessionId: id, data: text(1024 * 1024) })
export const resizeSchema = obj({ sessionId: id, cols: int(1, 1000), rows: int(1, 1000) })
export const ackSchema = obj({ sessionId: id, bytes: int(0, 64 * 1024 * 1024) })

export const promptResponseSchema = obj({
  id,
  response: union<unknown>('kind', {
    hostkey: obj({ kind: oneOf(['hostkey'] as const), accept: bool() }),
    secret: obj({
      kind: oneOf(['secret'] as const),
      value: nullable(str({ max: 1024, noControl: false })),
      remember: bool()
    }),
    answers: obj({
      kind: oneOf(['answers'] as const),
      answers: nullable(arr(str({ max: 1024, noControl: false }), 20))
    })
  })
})

export const duplicateSchema = obj({ id, copySuffix: str({ max: 40 }) })
export const knownHostRemoveSchema = obj({ hostPort: str({ min: 1, max: 300 }), keyType: str({ min: 1, max: 100 }) })

export const urlSchema =str({ min: 1, max: 2048, pattern: /^https?:\/\//i })
export const clipboardTextSchema = text(10 * 1024 * 1024)

export const sftpPathSchema = obj({ sessionId: id, path: remotePath })
export const sftpRenameSchema = obj({ sessionId: id, from: remotePath, to: remotePath })
export const sftpRemoveSchema = obj({ sessionId: id, path: remotePath, isDir: bool() })
export const sftpUploadSchema = obj({
  sessionId: id,
  localPaths: arr(str({ min: 1, max: 4096 }), 500),
  remoteDir: remotePath
})
export const sftpDownloadSchema = obj({
  sessionId: id,
  items: arr(obj({ path: remotePath, isDir: bool() }), 500),
  /** Straight into this folder (the two-pane page); without it, a folder is asked for. */
  localDir: optional(str({ min: 1, max: 4096 }))
})
export const sftpCopySchema = obj({
  fromSession: id,
  items: arr(obj({ path: remotePath, isDir: bool() }), 500),
  toSession: id,
  toDir: remotePath
})
export const sftpEditResolveSchema = obj({ id, overwrite: bool() })
/** '' lists the drives. */
export const localPathSchema = filePath
export const transferIdSchema = id

export const importCommitSchema = arr(
  obj({
    alias: str({ min: 1, max: 100 }),
    address: hostAddress,
    port,
    username,
    keyPath: filePath,
    authMethod
  }),
  1000
)

export type Schema<T> = Validator<T>
