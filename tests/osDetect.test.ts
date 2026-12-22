import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { AppStore, type Cipher } from '../src/main/store/appStore'
import { flushWrites } from '../src/main/store/atomicFile'
import { isOsId, osFromRelease } from '../src/shared/osDetect'

describe('osFromRelease', () => {
  it('reads the ID field, quoted or not', () => {
    expect(osFromRelease('NAME="Ubuntu"\nVERSION_ID="24.04"\nID=ubuntu\nID_LIKE=debian\n')).toBe('ubuntu')
    expect(osFromRelease('ID="rocky"\nID_LIKE="rhel centos fedora"')).toBe('rocky')
    expect(osFromRelease("ID='almalinux'")).toBe('alma')
    expect(osFromRelease('ID=opensuse-tumbleweed')).toBe('opensuse')
    expect(osFromRelease('ID=sles')).toBe('suse')
  })

  it('falls back to the parent distribution, then to plain Linux', () => {
    expect(osFromRelease('ID=neon\nID_LIKE="ubuntu debian"')).toBe('ubuntu')
    expect(osFromRelease('ID=amzn\nID_LIKE="centos rhel fedora"')).toBe('centos')
    expect(osFromRelease('ID=someos')).toBe('linux')
  })

  it('gives nothing for an empty or unrelated file', () => {
    expect(osFromRelease('')).toBe('')
    expect(osFromRelease('NAME=x')).toBe('')
  })

  it('checks stored values', () => {
    expect(isOsId('debian')).toBe(true)
    expect(isOsId('beos')).toBe(false)
    expect(isOsId(3)).toBe(false)
  })
})

describe('AppStore host system', () => {
  const cipher: Cipher = { available: () => true, encrypt: (s) => s, decrypt: (s) => s }

  it('keeps the detected system across restarts, and forgets it when the address changes', async () => {
    const data = mkdtempSync(join(tmpdir(), 'myconn-os-'))
    try {
      const store = new AppStore(data, cipher)
      await store.load()
      const input = {
        name: 'web',
        address: 'web.example',
        port: 22,
        username: 'u',
        authMethod: 'password' as const,
        keyPath: '',
        group: '',
        color: 'slate' as const
      }
      const host = await store.saveHost(input)
      expect(host.os).toBe('')
      expect((await store.setHostOs(host.id, 'ubuntu'))?.os).toBe('ubuntu')
      expect(await store.setHostOs(host.id, 'ubuntu')).toBeNull()
      expect((await store.saveHost({ ...input, id: host.id, name: 'renamed' })).os).toBe('ubuntu')
      await flushWrites()
      const again = new AppStore(data, cipher)
      await again.load()
      expect(again.hosts()[0].os).toBe('ubuntu')
      expect((await again.saveHost({ ...input, id: host.id, address: 'other.example' })).os).toBe('')
      await flushWrites()
    } finally {
      rmSync(data, { recursive: true, force: true })
    }
  })
})
