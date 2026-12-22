import { describe, expect, it } from 'vitest'
import { globMatch, parseSshConfig } from '../src/shared/sshConfig'

const HOME = 'C:\\Users\\me'

describe('parseSshConfig', () => {
  it('parses basic host blocks', () => {
    const { entries } = parseSshConfig(
      `
# comment
Host web
  HostName web.example.com
  User deploy
  Port 2222
  IdentityFile ~/.ssh/web_ed25519

Host db
  HostName=10.0.0.9
  User=postgres
`,
      HOME
    )
    expect(entries).toEqual([
      {
        alias: 'web',
        hostName: 'web.example.com',
        user: 'deploy',
        port: 2222,
        identityFile: `${HOME}/.ssh/web_ed25519`
      },
      { alias: 'db', hostName: '10.0.0.9', user: 'postgres', port: 22, identityFile: undefined }
    ])
  })

  it('applies Host * defaults with first-value-wins', () => {
    const { entries } = parseSshConfig(
      `
Host a
  User alice
Host *
  User nobody
  Port 2200
`,
      HOME
    )
    expect(entries).toEqual([{ alias: 'a', hostName: 'a', user: 'alice', port: 2200, identityFile: undefined }])
  })

  it('skips wildcard and negated aliases but applies their options', () => {
    const { entries } = parseSshConfig(
      `
Host *.prod !bastion.prod
  User ops
Host app.prod bastion.prod
  HostName %h.internal
`,
      HOME
    )
    expect(entries.map((e) => [e.alias, e.user, e.hostName])).toEqual([
      ['app.prod', 'ops', 'app.prod.internal'],
      ['bastion.prod', undefined, 'bastion.prod.internal']
    ])
  })

  it('handles multiple aliases on one Host line and quoted values', () => {
    const { entries } = parseSshConfig(`Host one two\n  IdentityFile "C:\\keys\\my key"\n`, HOME)
    expect(entries.map((e) => e.alias)).toEqual(['one', 'two'])
    expect(entries[0].identityFile).toBe('C:\\keys\\my key')
  })

  it('reports Match and Include as skipped and never applies Match options', () => {
    const { entries, skipped } = parseSshConfig(
      `
Include ~/.ssh/config.d/*
Host x
Match user root
  Port 9999
`,
      HOME
    )
    expect(entries[0].port).toBe(22)
    expect(skipped.length).toBe(2)
  })

  it('skips hosts with invalid ports and ignores IdentityFile none', () => {
    const { entries, skipped } = parseSshConfig(`Host bad\n Port 70000\nHost ok\n IdentityFile none\n`, HOME)
    expect(entries.map((e) => e.alias)).toEqual(['ok'])
    expect(entries[0].identityFile).toBeUndefined()
    expect(skipped[0]).toMatch(/bad/)
  })

  it('handles CRLF line endings and trailing comments', () => {
    const { entries } = parseSshConfig('Host w\r\n  User bob # the admin\r\n', HOME)
    expect(entries[0].user).toBe('bob')
  })
})

describe('globMatch', () => {
  it('matches like OpenSSH', () => {
    expect(globMatch('*.example.com', 'a.example.com')).toBe(true)
    expect(globMatch('web?', 'web1')).toBe(true)
    expect(globMatch('web?', 'web12')).toBe(false)
    expect(globMatch('a.b', 'aXb')).toBe(false)
  })
})
