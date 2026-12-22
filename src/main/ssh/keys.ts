// Loads a private key from disk (in memory only for the connection attempt) and
// checks that ssh2 can parse it. Never logs or persists key material.
import { readFile, stat } from 'node:fs/promises'
import { utils } from 'ssh2'
import { AppErrorException } from '../../shared/errors'

const MAX_KEY_SIZE = 256 * 1024

export type KeyLoad =
  | { kind: 'ok'; key: Buffer }
  | { kind: 'needsPassphrase' }
  | { kind: 'badPassphrase' }

export async function loadPrivateKey(path: string, passphrase?: string): Promise<KeyLoad> {
  let data: Buffer
  try {
    const st = await stat(path)
    if (!st.isFile() || st.size > MAX_KEY_SIZE) {
      throw new AppErrorException({ code: 'keyUnsupported', params: { path } })
    }
    data = await readFile(path)
  } catch (err) {
    if (err instanceof AppErrorException) throw err
    throw new AppErrorException({ code: 'keyNotFound', params: { path } })
  }
  const text = data.toString('utf8')
  const isPpk = /^PuTTY-User-Key-File-(\d+):/m.exec(text)
  if (isPpk && isPpk[1] !== '2') {
    throw new AppErrorException({ code: 'keyPpkUnsupported', params: { path } })
  }
  const parsed = utils.parseKey(data, passphrase)
  if (parsed instanceof Error) {
    const msg = parsed.message
    if (/no passphrase given|encrypted/i.test(msg) && !passphrase) return { kind: 'needsPassphrase' }
    if (/bad passphrase|decrypt|integrity check failed/i.test(msg) && passphrase) return { kind: 'badPassphrase' }
    if (isPpk) throw new AppErrorException({ code: 'keyPpkUnsupported', params: { path } })
    throw new AppErrorException({ code: 'keyUnsupported', params: { path } })
  }
  const key = Array.isArray(parsed) ? parsed[0] : parsed
  if (!key || !key.isPrivateKey()) {
    throw new AppErrorException({ code: 'keyUnsupported', params: { path } })
  }
  return { kind: 'ok', key: data }
}
