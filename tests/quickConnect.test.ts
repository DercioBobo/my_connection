import { describe, expect, it } from 'vitest'
import { parseQuickConnect } from '../src/shared/quickConnect'

const ok = (input: string) => {
  const r = parseQuickConnect(input)
  if (!r.ok) throw new Error(`expected ok for "${input}", got ${r.reason}`)
  return r.value
}

describe('parseQuickConnect allowNoUser', () => {
  it('returns an empty user instead of failing', () => {
    expect(parseQuickConnect('example.com:2200', { allowNoUser: true })).toEqual({
      ok: true,
      value: { username: '', address: 'example.com', port: 2200 }
    })
  })
  it('still reads the user when given', () => {
    expect(parseQuickConnect('ssh -p 2 bob@h', { allowNoUser: true })).toEqual({ ok: true, value: { username: 'bob', address: 'h', port: 2 } })
  })
})

describe('parseQuickConnect', () => {
  it('parses user@host', () => {
    expect(ok('root@example.com')).toEqual({ username: 'root', address: 'example.com', port: 22 })
  })

  it('parses user@host:port', () => {
    expect(ok('deploy@10.0.0.5:2222')).toEqual({ username: 'deploy', address: '10.0.0.5', port: 2222 })
  })

  it('parses ssh -p PORT user@host', () => {
    expect(ok('ssh -p 2222 user@host')).toEqual({ username: 'user', address: 'host', port: 2222 })
  })

  it('parses flags after the destination and joined flag values', () => {
    expect(ok('ssh user@host -p2200')).toEqual({ username: 'user', address: 'host', port: 2200 })
  })

  it('supports -l and ignores unrelated flags', () => {
    expect(ok('ssh -v -A -i ~/.ssh/id_ed25519 -l admin box.lan')).toEqual({
      username: 'admin',
      address: 'box.lan',
      port: 22
    })
  })

  it('supports -o Port= and -o User=', () => {
    expect(ok('ssh -o Port=2022 -o User=ops srv')).toEqual({ username: 'ops', address: 'srv', port: 2022 })
  })

  it('supports ssh:// URIs', () => {
    expect(ok('ssh://me@host.example:2022')).toEqual({ username: 'me', address: 'host.example', port: 2022 })
  })

  it('supports bracketed IPv6 with port and bare IPv6', () => {
    expect(ok('root@[2001:db8::1]:2200')).toEqual({ username: 'root', address: '2001:db8::1', port: 2200 })
    expect(ok('root@2001:db8::1')).toEqual({ username: 'root', address: '2001:db8::1', port: 22 })
  })

  it('trims whitespace and ignores remote commands', () => {
    expect(ok('  ssh root@h uptime  ')).toEqual({ username: 'root', address: 'h', port: 22 })
  })

  it('rejects empty input', () => {
    expect(parseQuickConnect('   ')).toEqual({ ok: false, reason: 'empty' })
  })

  it('rejects missing user', () => {
    expect(parseQuickConnect('example.com')).toEqual({ ok: false, reason: 'noUser' })
  })

  it('rejects bad ports', () => {
    expect(parseQuickConnect('root@host:99999')).toEqual({ ok: false, reason: 'badPort' })
    expect(parseQuickConnect('ssh -p abc root@host')).toEqual({ ok: false, reason: 'badPort' })
    expect(parseQuickConnect('ssh root@host -p')).toEqual({ ok: false, reason: 'badPort' })
  })

  it('rejects missing host', () => {
    expect(parseQuickConnect('ssh -p 22')).toEqual({ ok: false, reason: 'noHost' })
  })

  it('rejects malformed hosts', () => {
    expect(parseQuickConnect('root@ho st').ok).toBe(true) // "st" is treated as a remote command
    expect(parseQuickConnect('root@host/evil').ok).toBe(false)
    expect(parseQuickConnect('@host').ok).toBe(false)
  })
})
