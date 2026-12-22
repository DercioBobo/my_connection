import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { AppStore, type Cipher } from '../src/main/store/appStore'
import { flushWrites } from '../src/main/store/atomicFile'
import { AUTO_HOST_COLORS, pickHostColor } from '../src/shared/types'

const cipher: Cipher = { available: () => true, encrypt: (s) => s, decrypt: (s) => s }
const base = { address: 'h', port: 22, username: 'u', authMethod: 'password' as const, keyPath: '', group: '' }

describe('automatic host colours', () => {
  it('are soft: never red, orange, amber or grey', () => {
    for (const c of ['red', 'orange', 'amber', 'slate']) expect(AUTO_HOST_COLORS).not.toContain(c)
  })

  it('picks the soft colour used least, in order on a tie', () => {
    expect(pickHostColor([])).toBe('moss')
    expect(pickHostColor(['moss', 'red', 'red'])).toBe('sage')
    expect(pickHostColor([...AUTO_HOST_COLORS, 'moss'])).toBe('sage')
  })

  it('gives grey hosts from older versions a colour once, then leaves grey alone', async () => {
    const data = mkdtempSync(join(tmpdir(), 'myconn-colors-'))
    try {
      const host = (id: string, color: string) => ({ id, name: id, ...base, keyId: '', color, createdAt: 1, updatedAt: 1, lastConnectedAt: null })
      writeFileSync(
        join(data, 'config.json'),
        JSON.stringify({ version: 1, hosts: [host('a', 'slate'), host('b', 'red'), host('c', 'slate')], snippets: [], settings: {}, keys: [] })
      )
      const store = new AppStore(data, cipher)
      await store.load()
      expect(store.hosts().map((h) => h.color)).toEqual(['moss', 'red', 'sage'])
      // Grey chosen by hand afterwards is kept.
      await store.saveHost({ ...base, id: 'a', name: 'a', color: 'slate' })
      await flushWrites()
      expect(JSON.parse(readFileSync(join(data, 'config.json'), 'utf8')).autoColors).toBe(true)
      const again = new AppStore(data, cipher)
      await again.load()
      expect(again.hosts()[0].color).toBe('slate')

      // Imported hosts are spread over the soft colours.
      const added = await again.addHosts([
        { ...base, name: 'x', color: 'slate' },
        { ...base, name: 'y', color: 'slate' }
      ])
      expect(added.map((h) => h.color)).toEqual(['moss', 'seafoam'])
      await flushWrites()
    } finally {
      rmSync(data, { recursive: true, force: true })
    }
  })
})
