import { describe, expect, it } from 'vitest'
import { completeLine, cwdFromPrompt, cwdFromTitle, matchEntries, pathWord, resolveDir } from '../src/shared/pathComplete'

describe('pathWord', () => {
  it('finds the path being typed after a file command', () => {
    expect(pathWord('cd ')).toMatchObject({ head: 'cd ', typedDir: '', dir: '', base: '', dirsOnly: true })
    expect(pathWord('cd apps/en')).toMatchObject({ head: 'cd ', typedDir: 'apps/', dir: 'apps/', base: 'en', dirsOnly: true })
    expect(pathWord('vim /etc/ngi')).toMatchObject({ dir: '/etc/', base: 'ngi', dirsOnly: false })
    expect(pathWord('sudo tail -f /var/log/sy')).toMatchObject({ head: 'sudo tail -f ', dir: '/var/log/', base: 'sy' })
  })

  it('keeps escaped spaces in one word', () => {
    expect(pathWord('cd My\\ Docs/su')).toMatchObject({ typedDir: 'My\\ Docs/', dir: 'My Docs/', base: 'su' })
  })

  it('ignores the command word, options, quotes, variables and commands that take no files', () => {
    expect(pathWord('cd')).toBeNull()
    expect(pathWord('ls -')).toBeNull()
    expect(pathWord('cat "my')).toBeNull()
    expect(pathWord('cd $HOME/')).toBeNull()
    expect(pathWord('git comm')).toBeNull()
    expect(pathWord('cd ~bob/')).toBeNull()
  })

  it('treats any word that looks like a path as one', () => {
    expect(pathWord('git add ./src/ma')).toMatchObject({ dir: './src/', base: 'ma', dirsOnly: false })
  })
})

describe('resolveDir', () => {
  it('resolves relative, home and absolute folders', () => {
    expect(resolveDir('', '/opt/app', '/home/me')).toBe('/opt/app')
    expect(resolveDir('apps/', '/opt/app', '/home/me')).toBe('/opt/app/apps')
    expect(resolveDir('../', '/opt/app', null)).toBe('/opt')
    expect(resolveDir('', '~/src', '/home/me')).toBe('/home/me/src')
    expect(resolveDir('~/', null, '/home/me')).toBe('/home/me')
    expect(resolveDir('/', null, null)).toBe('/')
  })

  it('gives up when the folder it depends on is unknown', () => {
    expect(resolveDir('apps/', null, '/home/me')).toBeNull()
    expect(resolveDir('~/x/', '/opt', null)).toBeNull()
  })
})

describe('cwdFromPrompt', () => {
  it('reads common prompts', () => {
    expect(cwdFromPrompt('bitnami@ip-172-31-10-78:/opt/bitnami/erpnext/frappe-bench$ ')).toBe('/opt/bitnami/erpnext/frappe-bench')
    expect(cwdFromPrompt('root@web:~# ')).toBe('~')
    expect(cwdFromPrompt('me@mac ~/src %')).toBe('~/src')
    expect(cwdFromPrompt('[me@centos ~]$ ')).toBe('~')
  })

  it('gives up on prompts without a usable folder', () => {
    expect(cwdFromPrompt('[me@centos app]$ ')).toBeNull()
    expect(cwdFromPrompt('$ ')).toBeNull()
  })

  it('reads folders from window titles', () => {
    expect(cwdFromTitle('~/demo')).toBe('~/demo')
    expect(cwdFromTitle('htop')).toBeNull()
  })
})

describe('matchEntries and completeLine', () => {
  const entries = [
    { name: '.cache', isDir: true },
    { name: 'apps', isDir: true },
    { name: 'Archive', isDir: true },
    { name: 'app.py', isDir: false },
    { name: 'My Docs', isDir: true }
  ]

  it('lists folders first, hidden ones last, matching the start of the name', () => {
    expect(matchEntries(entries, '', false).map((e) => e.name)).toEqual(['apps', 'Archive', 'My Docs', 'app.py', '.cache'])
    expect(matchEntries(entries, 'a', true).map((e) => e.name)).toEqual(['apps', 'Archive'])
    expect(matchEntries(entries, '.', false).map((e) => e.name)).toEqual(['.cache'])
  })

  it('builds the line with escapes and a slash after folders', () => {
    const w = pathWord('cd My')!
    expect(completeLine(w, { name: 'My Docs', isDir: true })).toBe('cd My\\ Docs/')
    expect(completeLine(pathWord('vim apps/')!, { name: 'app.py', isDir: false })).toBe('vim apps/app.py')
  })
})
