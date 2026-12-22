// Builds an import preview from ~/.ssh/config.
import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { homedir, userInfo } from 'node:os'
import { join } from 'node:path'
import { parseSshConfig } from '../shared/sshConfig'
import type { Host, ImportCandidate, ImportPreview } from '../shared/types'

const DEFAULT_KEYS = ['id_ed25519', 'id_ecdsa', 'id_rsa']

function defaultUser(): string {
  try {
    return userInfo().username || 'root'
  } catch {
    return 'root'
  }
}

export async function buildImportPreview(existing: Host[]): Promise<ImportPreview> {
  const home = homedir()
  const path = join(home, '.ssh', 'config')
  let text: string
  try {
    text = await readFile(path, 'utf8')
  } catch {
    return { path, found: false, candidates: [], skipped: [] }
  }
  const { entries, skipped } = parseSshConfig(text, home)
  const defaultKey = DEFAULT_KEYS.map((k) => join(home, '.ssh', k)).find((p) => existsSync(p)) ?? ''
  const candidates: ImportCandidate[] = entries.map((e) => {
    const username = e.user ?? defaultUser()
    const keyPath = e.identityFile ?? defaultKey
    return {
      alias: e.alias,
      address: e.hostName,
      port: e.port,
      username,
      keyPath,
      authMethod: keyPath ? 'key' : 'password',
      duplicate: existing.some(
        (h) => h.address.toLowerCase() === e.hostName.toLowerCase() && h.port === e.port && h.username === username
      )
    }
  })
  return { path, found: true, candidates, skipped }
}
