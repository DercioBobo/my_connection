import { describe, expect, it } from 'vitest'
import { decideHostKey, hostPortKey, keyTypeFromBlob, upsertKnownHost } from '../src/shared/hostKey'
import type { KnownHost } from '../src/shared/types'

const known: KnownHost[] = [
  { hostPort: 'srv:22', keyType: 'ssh-ed25519', fingerprint: 'SHA256:AAA', addedAt: 1 },
  { hostPort: 'other:2222', keyType: 'ssh-rsa', fingerprint: 'SHA256:BBB', addedAt: 1 }
]

describe('decideHostKey', () => {
  it('trusts a matching key', () => {
    expect(decideHostKey(known, 'srv:22', 'ssh-ed25519', 'SHA256:AAA')).toEqual({ kind: 'trusted' })
  })

  it('flags a changed key of the same type', () => {
    const d = decideHostKey(known, 'srv:22', 'ssh-ed25519', 'SHA256:ZZZ')
    expect(d.kind).toBe('changed')
    if (d.kind === 'changed') expect(d.old.fingerprint).toBe('SHA256:AAA')
  })

  it('asks for an unknown host', () => {
    expect(decideHostKey(known, 'new:22', 'ssh-ed25519', 'SHA256:CCC')).toEqual({ kind: 'unknown', otherKnownTypes: [] })
  })

  it('asks (with a note) when only other key types are known', () => {
    expect(decideHostKey(known, 'srv:22', 'ssh-rsa', 'SHA256:DDD')).toEqual({
      kind: 'unknown',
      otherKnownTypes: ['ssh-ed25519']
    })
  })

  it('distinguishes ports', () => {
    expect(decideHostKey(known, 'srv:2222', 'ssh-ed25519', 'SHA256:AAA').kind).toBe('unknown')
  })
})

describe('helpers', () => {
  it('builds host:port keys, bracketing IPv6 and lowercasing', () => {
    expect(hostPortKey('Srv.Example', 22)).toBe('srv.example:22')
    expect(hostPortKey('::1', 2222)).toBe('[::1]:2222')
  })

  it('reads the key type from a wire blob', () => {
    const name = Buffer.from('ssh-ed25519')
    const blob = Buffer.concat([Buffer.from([0, 0, 0, name.length]), name, Buffer.alloc(36)])
    expect(keyTypeFromBlob(blob)).toBe('ssh-ed25519')
    expect(keyTypeFromBlob(Buffer.from([0, 0, 0, 99]))).toBe('unknown')
  })

  it('upserts by host and type', () => {
    const next = upsertKnownHost(known, { hostPort: 'srv:22', keyType: 'ssh-ed25519', fingerprint: 'SHA256:NEW', addedAt: 2 })
    expect(next.filter((k) => k.hostPort === 'srv:22')).toHaveLength(1)
    expect(next.find((k) => k.hostPort === 'srv:22')?.fingerprint).toBe('SHA256:NEW')
  })
})
