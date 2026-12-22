// Key vault helpers: what a key file is (type, fingerprint, problems) and which keys sit in ~/.ssh.
// Key material is read only to compute the public fingerprint; it is never stored or logged.
import { createHash } from 'node:crypto'
import { readdir, readFile, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { utils } from 'ssh2'
import { AppErrorException } from '../shared/errors'
import type { KeyCheck, KeySuggestion } from '../shared/types'
import { loadPrivateKey } from './ssh/keys'

const MAX_SCAN_FILE = 256 * 1024
const NOT_KEYS = new Set(['config', 'known_hosts', 'known_hosts.old', 'authorized_keys', 'authorized_keys2', 'environment'])

function fingerprint(publicBlob: Buffer): string {
  return 'SHA256:' + createHash('sha256').update(publicBlob).digest('base64').replace(/=+$/, '')
}

function describe(data: Buffer | string, passphrase?: string): { keyType: string; fingerprint: string } | null {
  const parsed = utils.parseKey(data, passphrase)
  if (parsed instanceof Error) return null
  const key = Array.isArray(parsed) ? parsed[0] : parsed
  if (!key) return null
  return { keyType: key.type, fingerprint: fingerprint(key.getPublicSSH()) }
}

/** Without the passphrase, an encrypted key can still be identified by its .pub file next to it. */
async function describeFromPub(path: string): Promise<{ keyType: string; fingerprint: string }> {
  try {
    const pub = await readFile(`${path}.pub`, 'utf8')
    return describe(pub) ?? { keyType: '', fingerprint: '' }
  } catch {
    return { keyType: '', fingerprint: '' }
  }
}

export async function inspectKey(path: string, passphrase?: string): Promise<KeyCheck> {
  try {
    const res = await loadPrivateKey(path, passphrase || undefined)
    if (res.kind === 'ok') {
      const info = describe(res.key, passphrase || undefined)
      return { status: 'ok', keyType: info?.keyType ?? '', fingerprint: info?.fingerprint ?? '' }
    }
    return { status: res.kind, ...(await describeFromPub(path)) }
  } catch (err) {
    const code = err instanceof AppErrorException ? err.appError.code : 'keyUnsupported'
    const status = code === 'keyNotFound' ? 'missing' : code === 'keyPpkUnsupported' ? 'ppkV3' : 'unsupported'
    return { status, keyType: '', fingerprint: '' }
  }
}

/** Private key files in ~/.ssh (by their header), minus the paths already in the vault. */
export async function discoverKeys(home: string, known: string[]): Promise<KeySuggestion[]> {
  const dir = join(home, '.ssh')
  const skip = new Set(known.map((p) => p.toLowerCase()))
  let names: string[]
  try {
    names = await readdir(dir)
  } catch {
    return []
  }
  const out: KeySuggestion[] = []
  for (const name of names.sort((a, b) => a.localeCompare(b))) {
    if (name.endsWith('.pub') || name.startsWith('.') || NOT_KEYS.has(name.toLowerCase())) continue
    const path = join(dir, name)
    if (skip.has(path.toLowerCase())) continue
    try {
      const st = await stat(path)
      if (!st.isFile() || st.size > MAX_SCAN_FILE) continue
      const head = (await readFile(path, 'utf8')).slice(0, 80)
      if (/-----BEGIN [A-Z ]*PRIVATE KEY-----|^PuTTY-User-Key-File-\d+:/.test(head)) out.push({ path, name })
    } catch {
      // unreadable: not offered
    }
  }
  return out
}
