// Turns low-level errors (Node sockets, ssh2, SFTP) into user-facing error codes.
import type { AppError } from './types'

interface RawError {
  code?: unknown
  message?: unknown
  level?: unknown
}

/** SFTP status codes from the protocol. */
const SFTP_NO_SUCH_FILE = 2
const SFTP_PERMISSION_DENIED = 3

export function toAppError(err: unknown, ctx: { address?: string; port?: number } = {}): AppError {
  if (err && typeof err === 'object' && 'appError' in err) {
    return (err as { appError: AppError }).appError
  }
  const e = (err ?? {}) as RawError
  const code = typeof e.code === 'string' || typeof e.code === 'number' ? e.code : undefined
  const message = typeof e.message === 'string' ? e.message : String(err ?? '')
  const params: Record<string, string | number> = {}
  if (ctx.address) params.address = ctx.address
  if (ctx.port) params.port = ctx.port

  if (e.level === 'client-authentication') return { code: 'authFailed', params }
  switch (code) {
    case 'ECONNREFUSED':
      return { code: 'connRefused', params }
    case 'ENOTFOUND':
    case 'EAI_AGAIN':
      return { code: 'hostNotFound', params }
    case 'ETIMEDOUT':
      return { code: 'timeout', params }
    case 'EHOSTUNREACH':
    case 'ENETUNREACH':
      return { code: 'unreachable', params }
    case 'ECONNRESET':
    case 'EPIPE':
      return { code: 'connReset', params }
    case 'ENOENT':
    case SFTP_NO_SUCH_FILE:
      return { code: 'noSuchFile', params }
    case 'EACCES':
    case 'EPERM':
    case SFTP_PERMISSION_DENIED:
      return { code: 'permissionDenied', params }
    case 'EEXIST':
      return { code: 'fileExists', params }
  }
  if (/timed out while waiting for handshake/i.test(message)) return { code: 'timeout', params }
  if (/keepalive timeout/i.test(message)) return { code: 'keepaliveTimeout', params }
  if (/host key verification failed|host denied/i.test(message)) return { code: 'hostKeyRejected', params }
  if (/all configured authentication methods failed/i.test(message)) return { code: 'authFailed', params }
  if (/no such file/i.test(message)) return { code: 'noSuchFile', params }
  if (/permission denied/i.test(message)) return { code: 'permissionDenied', params }
  if (/failure/i.test(message) && code === 4) return { code: 'sftpFailed', params }
  return { code: 'unknown', params: { ...params, detail: message.slice(0, 300) } }
}

/** Error that already carries a user-facing code. */
export class AppErrorException extends Error {
  constructor(public readonly appError: AppError) {
    super(appError.code)
    this.name = 'AppErrorException'
  }
}
