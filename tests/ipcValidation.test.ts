import { describe, expect, it } from 'vitest'
import {
  connectSchema,
  hostInputSchema,
  promptResponseSchema,
  settingsPatchSchema,
  sftpUploadSchema,
  urlSchema,
  writeSchema
} from '../src/shared/ipcSchemas'
import { ValidationError } from '../src/shared/validate'

const host = {
  name: 'Prod',
  address: 'prod.example.com',
  port: 22,
  username: 'root',
  authMethod: 'password',
  keyPath: '',
  group: 'Work',
  color: 'red'
}

describe('IPC validation', () => {
  it('accepts a valid host and strips nothing', () => {
    expect(hostInputSchema(host)).toEqual(host)
  })

  it('rejects unknown keys (no prototype pollution or smuggling)', () => {
    expect(() => hostInputSchema({ ...host, isAdmin: true })).toThrow(ValidationError)
    expect(() => hostInputSchema(JSON.parse('{"__proto__": {"x": 1}}'))).toThrow(ValidationError)
  })

  it('rejects wrong types and ranges', () => {
    expect(() => hostInputSchema({ ...host, port: '22' })).toThrow(/port/)
    expect(() => hostInputSchema({ ...host, port: 70000 })).toThrow(/port/)
    expect(() => hostInputSchema({ ...host, authMethod: 'telnet' })).toThrow(/authMethod/)
    expect(() => hostInputSchema({ ...host, color: 'neon' })).toThrow(/color/)
    expect(() => hostInputSchema({ ...host, address: 'a b' })).toThrow(/address/)
    expect(() => hostInputSchema({ ...host, name: 'x\u0000y' })).toThrow(/name/)
    expect(() => hostInputSchema(null)).toThrow()
    expect(() => hostInputSchema([])).toThrow()
  })

  it('validates connect requests', () => {
    expect(connectSchema({ sessionId: 'abc-123', hostId: 'h1', cols: 80, rows: 24 })).toBeTruthy()
    expect(() => connectSchema({ sessionId: '../etc', cols: 80, rows: 24 })).toThrow(/sessionId/)
    expect(() => connectSchema({ sessionId: 's', cols: 0, rows: 24 })).toThrow(/cols/)
    expect(() =>
      connectSchema({ sessionId: 's', quick: { address: 'h', port: 22, username: 'a b' }, cols: 80, rows: 24 })
    ).toThrow(/username/)
  })

  it('allows control characters in terminal input but limits size', () => {
    expect(writeSchema({ sessionId: 's', data: '\x03\x1b[A' }).data).toBe('\x03\x1b[A')
    expect(() => writeSchema({ sessionId: 's', data: 'x'.repeat(1024 * 1024 + 1) })).toThrow()
  })

  it('validates prompt responses by kind', () => {
    expect(promptResponseSchema({ id: 'p1', response: { kind: 'hostkey', accept: true } })).toBeTruthy()
    expect(() => promptResponseSchema({ id: 'p1', response: { kind: 'hostkey', accept: 'yes' } })).toThrow()
    expect(() => promptResponseSchema({ id: 'p1', response: { kind: 'other' } })).toThrow()
    expect(
      promptResponseSchema({ id: 'p1', response: { kind: 'answers', answers: ['123456'] } })
    ).toBeTruthy()
  })

  it('validates settings patches', () => {
    expect(settingsPatchSchema({ fontSize: 16 })).toEqual({ fontSize: 16 })
    expect(() => settingsPatchSchema({ fontSize: 100 })).toThrow()
    expect(() => settingsPatchSchema({ terminalScheme: 'matrix' })).toThrow()
  })

  it('only accepts http(s) URLs to open externally', () => {
    expect(urlSchema('https://example.com')).toBe('https://example.com')
    expect(() => urlSchema('file:///C:/Windows/System32/calc.exe')).toThrow()
    expect(() => urlSchema('javascript:alert(1)')).toThrow()
  })

  it('limits upload batch size', () => {
    expect(() =>
      sftpUploadSchema({ sessionId: 's', localPaths: Array(501).fill('C:\\a'), remoteDir: '/tmp' })
    ).toThrow()
  })
})
