import { createHash } from 'node:crypto'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { utils } from 'ssh2'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { discoverKeys, inspectKey } from '../src/main/keyVault'
import { AppStore, type Cipher } from '../src/main/store/appStore'
import { flushWrites } from '../src/main/store/atomicFile'

let dir: string
let plain: string
let locked: string
let pubFingerprint: string

const fp = (pubLine: string): string => {
  const k = utils.parseKey(pubLine)
  if (k instanceof Error) throw k
  return 'SHA256:' + createHash('sha256').update(k.getPublicSSH()).digest('base64').replace(/=+$/, '')
}

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), 'myconn-keys-'))
  const a = utils.generateKeyPairSync('ed25519')
  plain = join(dir, 'plain_key')
  writeFileSync(plain, a.private)
  const b = utils.generateKeyPairSync('ed25519', { passphrase: 'secret', cipher: 'aes256-ctr', rounds: 16 })
  locked = join(dir, 'locked_key')
  writeFileSync(locked, b.private)
  writeFileSync(`${locked}.pub`, b.public)
  pubFingerprint = fp(b.public)
  writeFileSync(join(dir, 'new.ppk'), 'PuTTY-User-Key-File-3: ssh-ed25519\nEncryption: none\n')
  writeFileSync(join(dir, 'junk.txt'), 'not a key')
})

afterAll(() => rmSync(dir, { recursive: true, force: true }))

describe('inspectKey', () => {
  it('identifies a plain key with its type and SHA256 fingerprint', async () => {
    const c = await inspectKey(plain)
    expect(c.status).toBe('ok')
    expect(c.keyType).toBe('ssh-ed25519')
    expect(c.fingerprint).toMatch(/^SHA256:[A-Za-z0-9+/]{43}$/)
  })

  it('an encrypted key needs its passphrase, but is identified through its .pub file', async () => {
    const c = await inspectKey(locked)
    expect(c.status).toBe('needsPassphrase')
    expect(c.fingerprint).toBe(pubFingerprint)
  })

  it('checks the passphrase', async () => {
    expect((await inspectKey(locked, 'wrong')).status).toBe('badPassphrase')
    const ok = await inspectKey(locked, 'secret')
    expect(ok.status).toBe('ok')
    expect(ok.fingerprint).toBe(pubFingerprint)
  })

  it('reports missing, PPK v3 and unreadable files', async () => {
    expect((await inspectKey(join(dir, 'nope'))).status).toBe('missing')
    expect((await inspectKey(join(dir, 'new.ppk'))).status).toBe('ppkV3')
    expect((await inspectKey(join(dir, 'junk.txt'))).status).toBe('unsupported')
  })
})

describe('discoverKeys', () => {
  it('lists private keys in ~/.ssh, skipping public keys, config files and keys already in the vault', async () => {
    const home = mkdtempSync(join(tmpdir(), 'myconn-home-'))
    try {
      const ssh = join(home, '.ssh')
      mkdirSync(ssh)
      const k = utils.generateKeyPairSync('ed25519')
      writeFileSync(join(ssh, 'id_ed25519'), k.private)
      writeFileSync(join(ssh, 'id_ed25519.pub'), k.public)
      writeFileSync(join(ssh, 'work'), k.private)
      writeFileSync(join(ssh, 'config'), 'Host x\n')
      writeFileSync(join(ssh, 'known_hosts'), '')
      const found = await discoverKeys(home, [join(ssh, 'work')])
      expect(found).toEqual([{ path: join(ssh, 'id_ed25519'), name: 'id_ed25519' }])
      expect(await discoverKeys(join(home, 'missing'), [])).toEqual([])
    } finally {
      rmSync(home, { recursive: true, force: true })
    }
  })
})

describe('AppStore key vault', () => {
  const cipher: Cipher = {
    available: () => true,
    encrypt: (s) => 'enc:' + Buffer.from(s).toString('base64'),
    decrypt: (s) => Buffer.from(s.slice(4), 'base64').toString()
  }

  it('saves a key, links hosts to it, keeps the passphrase secret, and relinks hosts on delete', async () => {
    const data = mkdtempSync(join(tmpdir(), 'myconn-store-'))
    try {
      const store = new AppStore(data, cipher)
      await store.load()
      const key = await store.saveKey({ name: 'Prod', path: locked, passphrase: 'secret' }, { keyType: 'ssh-ed25519', fingerprint: 'SHA256:x' })
      expect(key).toMatchObject({ name: 'Prod', path: locked, hasPassphrase: true })
      expect(JSON.stringify(key)).not.toContain('secret')
      expect(store.getSecret(key.id, 'passphrase')).toBe('secret')

      const host = await store.saveHost({
        name: 'web',
        address: 'web.example',
        port: 22,
        username: 'ubuntu',
        authMethod: 'key',
        keyPath: '',
        keyId: key.id,
        group: '',
        color: 'slate'
      })
      expect(host.keyId).toBe(key.id)

      // An unknown key id is not kept.
      const other = await store.saveHost({ ...host, id: undefined, name: 'x', keyId: 'missing-id' })
      expect(other.keyId).toBe('')

      // Imported hosts whose IdentityFile is in the vault are linked to it.
      const [imported] = await store.addHosts([
        { name: 'imp', address: 'i.example', port: 22, username: 'u', authMethod: 'key', keyPath: locked.toUpperCase(), group: '', color: 'slate' }
      ])
      expect(imported?.keyId).toBe(key.id)

      // Choosing another file forgets the old file's passphrase.
      const moved = await store.saveKey({ id: key.id, name: 'Prod', path: plain }, { keyType: '', fingerprint: '' })
      expect(moved.hasPassphrase).toBe(false)

      const changed = await store.deleteKey(key.id)
      expect(changed.map((h) => h.name).sort()).toEqual(['imp', 'web'])
      expect(changed.every((h) => h.keyId === '' && h.keyPath === plain)).toBe(true)
      expect(store.keys()).toEqual([])

      // Survives a reload.
      await flushWrites()
      const again = new AppStore(data, cipher)
      await again.load()
      expect(again.hosts().find((h) => h.name === 'web')?.keyPath).toBe(plain)
    } finally {
      await flushWrites()
      rmSync(data, { recursive: true, force: true })
    }
  })
})
