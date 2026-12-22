// Finds an SSH agent: SSH_AUTH_SOCK, the Windows OpenSSH agent pipe, or Pageant.
import { existsSync } from 'node:fs'

export const OPENSSH_PIPE = '\\\\.\\pipe\\openssh-ssh-agent'

export function detectAgent(): string | null {
  const sock = process.env.SSH_AUTH_SOCK
  if (sock && sock.trim()) return sock
  if (process.platform === 'win32') {
    try {
      if (existsSync(OPENSSH_PIPE)) return OPENSSH_PIPE
    } catch {
      // fall through to Pageant
    }
    // ssh2 talks to Pageant through its helper; if Pageant is not running the
    // agent step fails and authentication moves on.
    return 'pageant'
  }
  return null
}
