import { describe, expect, it } from 'vitest'
import { parseGreeting, parseRequest, replyFor } from '../src/main/socks'

const b = (...bytes: number[]): Buffer => Buffer.from(bytes)

describe('SOCKS for dynamic forwarding', () => {
  it('SOCKS5: accepts no-auth, refuses when only passwords are offered', () => {
    expect(parseGreeting(b(5))).toEqual({ kind: 'more' })
    expect(parseGreeting(b(5, 2, 0, 2))).toEqual({ kind: 'greeting', reply: b(5, 0), used: 4 })
    expect(parseGreeting(b(5, 1, 2))).toEqual({ kind: 'bad', reply: b(5, 0xff) })
    expect(parseGreeting(b(9))).toEqual({ kind: 'bad' })
  })

  it('SOCKS5: CONNECT to an IPv4, a name and an IPv6', () => {
    expect(parseRequest(b(5, 1, 0, 1, 10, 0, 0, 5, 0x1f, 0x90))).toEqual({
      kind: 'connect',
      version: 5,
      host: '10.0.0.5',
      port: 8080,
      used: 10
    })
    const name = Buffer.concat([b(5, 1, 0, 3, 11), Buffer.from('example.com'), b(1, 187)])
    expect(parseRequest(name)).toEqual({ kind: 'connect', version: 5, host: 'example.com', port: 443, used: name.length })
    expect(parseRequest(name.subarray(0, 8))).toEqual({ kind: 'more' })
    const v6 = Buffer.concat([b(5, 1, 0, 4), Buffer.alloc(15), b(1), b(0, 80)])
    expect(parseRequest(v6)).toMatchObject({ kind: 'connect', host: '0:0:0:0:0:0:0:1', port: 80 })
  })

  it('SOCKS5: other commands are refused with "not supported"', () => {
    expect(parseRequest(b(5, 2, 0, 1, 1, 2, 3, 4, 0, 80))).toEqual({ kind: 'bad', reply: b(5, 7, 0, 1, 0, 0, 0, 0, 0, 0) })
  })

  it('SOCKS4 and 4a CONNECT', () => {
    expect(parseGreeting(Buffer.concat([b(4, 1, 0, 22, 192, 168, 1, 9), Buffer.from('me'), b(0)]))).toEqual({
      kind: 'connect',
      version: 4,
      host: '192.168.1.9',
      port: 22,
      used: 11
    })
    const a = Buffer.concat([b(4, 1, 0, 80, 0, 0, 0, 1, 0), Buffer.from('intranet.lan'), b(0)])
    expect(parseGreeting(a)).toEqual({ kind: 'connect', version: 4, host: 'intranet.lan', port: 80, used: a.length })
    expect(parseGreeting(a.subarray(0, 12))).toEqual({ kind: 'more' })
  })

  it("replies in the client's version", () => {
    expect(replyFor(5, true)[1]).toBe(0)
    expect(replyFor(5, false)[1]).toBe(5)
    expect(replyFor(4, true)[1]).toBe(0x5a)
  })
})
