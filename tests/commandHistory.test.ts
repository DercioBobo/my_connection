import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { AppStore, COMMANDS_MAX, type Cipher } from '../src/main/store/appStore'
import { flushWrites } from '../src/main/store/atomicFile'

const cipher: Cipher = {
  available: () => true,
  encrypt: (s) => 'enc:' + Buffer.from(s).toString('base64'),
  decrypt: (s) => Buffer.from(s.slice(4), 'base64').toString()
}

async function withStore(c: Cipher, fn: (store: AppStore, dir: string) => Promise<void>): Promise<void> {
  const dir = mkdtempSync(join(tmpdir(), 'myconn-cmd-'))
  try {
    const store = new AppStore(dir, c)
    await store.load()
    await fn(store, dir)
  } finally {
    await flushWrites()
    rmSync(dir, { recursive: true, force: true })
  }
}

describe('command history store', () => {
  it('keeps commands per host, newest first, moving repeats to the top', async () => {
    await withStore(cipher, async (store) => {
      await store.addCommand('host:a', 'ls -la')
      await store.addCommand('host:a', 'df -h')
      const list = await store.addCommand('host:a', 'ls -la')
      expect(list.map((e) => e.command)).toEqual(['ls -la', 'df -h'])
      expect(store.listCommands('host:b')).toEqual([])
    })
  })

  it('is encrypted on disk and survives a reload', async () => {
    await withStore(cipher, async (store, dir) => {
      await store.addCommand('quick:root@h:22', 'cat /etc/hosts')
      await flushWrites()
      const raw = readFileSync(join(dir, 'commands.json'), 'utf8')
      expect(raw).not.toContain('cat /etc/hosts')
      const again = new AppStore(dir, cipher)
      await again.load()
      expect(again.listCommands('quick:root@h:22').map((e) => e.command)).toEqual(['cat /etc/hosts'])
    })
  })

  it('without OS encryption keeps commands in memory only', async () => {
    const none: Cipher = { available: () => false, encrypt: () => '', decrypt: () => '' }
    await withStore(none, async (store, dir) => {
      const list = await store.addCommand('host:a', 'whoami')
      expect(list).toHaveLength(1)
      await flushWrites()
      expect(existsSync(join(dir, 'commands.json'))).toBe(false)
    })
  })

  it('removes, clears, caps the list, and forgets a deleted host', async () => {
    await withStore(cipher, async (store) => {
      for (let i = 0; i < COMMANDS_MAX + 5; i++) await store.addCommand('host:a', `echo ${i}`)
      const list = store.listCommands('host:a')
      expect(list).toHaveLength(COMMANDS_MAX)
      expect(list[0]?.command).toBe(`echo ${COMMANDS_MAX + 4}`)
      const after = await store.removeCommand('host:a', list[0]!.id)
      expect(after[0]?.command).toBe(`echo ${COMMANDS_MAX + 3}`)
      expect(await store.clearCommands('host:a')).toEqual([])

      const host = await store.saveHost({
        name: 'x',
        address: 'x.example',
        port: 22,
        username: 'u',
        authMethod: 'password',
        keyPath: '',
        group: '',
        color: 'slate'
      })
      await store.addCommand(`host:${host.id}`, 'uptime')
      await store.deleteHost(host.id)
      expect(store.listCommands(`host:${host.id}`)).toEqual([])
    })
  })
})

describe('server shell history merged into the host history', () => {
  it('first sync: server commands go below what was run here, marked as from the server', async () => {
    await withStore(cipher, async (store) => {
      await store.addCommand('host:a', 'ls')
      const list = await store.mergeServerCommands('host:a', ['uptime', 'ls', 'php artisan migrate'])
      expect(list?.map((e) => [e.command, !!e.fromServer])).toEqual([
        ['ls', false],
        ['uptime', true],
        ['php artisan migrate', true]
      ])
    })
  })

  it('later syncs add only new server commands, on top; nothing new = no write', async () => {
    await withStore(cipher, async (store) => {
      await store.mergeServerCommands('host:a', ['b', 'a'])
      expect(await store.mergeServerCommands('host:a', ['b', 'a'])).toBeNull()
      const list = await store.mergeServerCommands('host:a', ['c', 'b', 'a'])
      expect(list?.map((e) => e.command)).toEqual(['c', 'b', 'a'])
    })
  })

  it('a removed or cleared command does not come back on the next sync, even after a reload', async () => {
    await withStore(cipher, async (store, dir) => {
      const list = (await store.mergeServerCommands('host:a', ['secret-ish', 'ok'])) ?? []
      await store.removeCommand('host:a', list.find((e) => e.command === 'secret-ish')!.id)
      await flushWrites()
      const again = new AppStore(dir, cipher)
      await again.load()
      expect(await again.mergeServerCommands('host:a', ['secret-ish', 'ok'])).toBeNull()
      expect(again.listCommands('host:a').map((e) => e.command)).toEqual(['ok'])
      await again.clearCommands('host:a')
      expect(await again.mergeServerCommands('host:a', ['secret-ish', 'ok'])).toBeNull()
      expect(again.listCommands('host:a')).toEqual([])
    })
  })

  it('running an imported command here makes it a normal entry at the top', async () => {
    await withStore(cipher, async (store) => {
      await store.mergeServerCommands('host:a', ['uptime', 'df -h'])
      const list = await store.addCommand('host:a', 'df -h')
      expect(list.map((e) => [e.command, !!e.fromServer])).toEqual([
        ['df -h', false],
        ['uptime', true]
      ])
    })
  })

  it('reads history files saved before (a plain list)', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'myconn-cmd-old-'))
    try {
      const { writeFileSync } = await import('node:fs')
      writeFileSync(join(dir, 'commands.json'), JSON.stringify({ 'host:a': cipher.encrypt(JSON.stringify([{ id: '1', command: 'ls', at: 1 }])) }))
      const store = new AppStore(dir, cipher)
      await store.load()
      expect(store.listCommands('host:a').map((e) => e.command)).toEqual(['ls'])
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})
