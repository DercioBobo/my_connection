// Parses quick-connect input: "user@host:port", "ssh -p 2222 user@host", "ssh://user@host:22", etc.

export interface QuickConnectResult {
  username: string
  address: string
  port: number
}

export type QuickConnectParse =
  | { ok: true; value: QuickConnectResult }
  | { ok: false; reason: 'empty' | 'noHost' | 'badPort' | 'noUser' | 'invalid' }

/** ssh flags that take an argument (we skip the argument unless we use it). */
const FLAGS_WITH_ARG = new Set(['b', 'c', 'D', 'E', 'e', 'F', 'I', 'i', 'J', 'L', 'l', 'm', 'O', 'o', 'p', 'Q', 'R', 'S', 'W', 'w', 'B'])

function tokenize(input: string): string[] {
  const tokens: string[] = []
  let cur = ''
  let quote: '"' | "'" | null = null
  let has = false
  for (const ch of input) {
    if (quote) {
      if (ch === quote) quote = null
      else cur += ch
    } else if (ch === '"' || ch === "'") {
      quote = ch
      has = true
    } else if (/\s/.test(ch)) {
      if (has || cur) tokens.push(cur)
      cur = ''
      has = false
    } else {
      cur += ch
      has = true
    }
  }
  if (has || cur) tokens.push(cur)
  return tokens
}

function parsePort(value: string): number | null {
  if (!/^\d{1,5}$/.test(value)) return null
  const n = Number(value)
  return n >= 1 && n <= 65535 ? n : null
}

const HOST_RE = /^[A-Za-z0-9._%-]+$/
const IPV6_RE = /^[0-9A-Fa-f:.%a-zA-Z]+$/

/** Splits "user@host:port" / "user@[v6]:port" / "host" into parts. */
function parseDestination(
  dest: string
): { username?: string; address: string; port?: number } | 'badPort' | 'invalid' {
  let rest = dest
  if (/^ssh:\/\//i.test(rest)) rest = rest.slice(6).replace(/\/+$/, '')
  let username: string | undefined
  const at = rest.lastIndexOf('@')
  if (at >= 0) {
    username = rest.slice(0, at)
    rest = rest.slice(at + 1)
  }
  let address = rest
  let port: number | undefined
  if (rest.startsWith('[')) {
    const close = rest.indexOf(']')
    if (close < 0) return 'invalid'
    address = rest.slice(1, close)
    const after = rest.slice(close + 1)
    if (after) {
      if (!after.startsWith(':')) return 'invalid'
      const p = parsePort(after.slice(1))
      if (p === null) return 'badPort'
      port = p
    }
    if (!IPV6_RE.test(address)) return 'invalid'
  } else {
    const colons = (rest.match(/:/g) ?? []).length
    if (colons === 1) {
      const idx = rest.indexOf(':')
      address = rest.slice(0, idx)
      const p = parsePort(rest.slice(idx + 1))
      if (p === null) return 'badPort'
      port = p
      if (!HOST_RE.test(address)) return 'invalid'
    } else if (colons > 1) {
      // bare IPv6 address without port
      if (!IPV6_RE.test(address)) return 'invalid'
    } else if (!HOST_RE.test(address)) {
      return 'invalid'
    }
  }
  if (username !== undefined && (username === '' || /[\s:@]/.test(username))) return 'invalid'
  return { username, address, port }
}

/** allowNoUser: return username '' instead of failing, for callers that ask for it afterwards. */
export function parseQuickConnect(input: string, opts: { allowNoUser?: boolean } = {}): QuickConnectParse {
  const trimmed = input.trim()
  if (!trimmed) return { ok: false, reason: 'empty' }
  const tokens = tokenize(trimmed)
  if (tokens[0]?.toLowerCase() === 'ssh' || tokens[0]?.toLowerCase() === 'ssh.exe') tokens.shift()

  let port: number | undefined
  let loginName: string | undefined
  let destination: string | undefined

  for (let i = 0; i < tokens.length; i++) {
    const tok = tokens[i]
    if (tok.startsWith('-') && tok.length > 1) {
      // Possibly combined boolean flags like -vA, or -p2222.
      const flag = tok[1]
      if (FLAGS_WITH_ARG.has(flag)) {
        const value = tok.length > 2 ? tok.slice(2) : tokens[++i]
        if (value === undefined) return { ok: false, reason: flag === 'p' ? 'badPort' : 'invalid' }
        if (flag === 'p') {
          const p = parsePort(value)
          if (p === null) return { ok: false, reason: 'badPort' }
          port = p
        } else if (flag === 'l') {
          loginName = value
        } else if (flag === 'o') {
          const m = /^port\s*=?\s*(\S+)$/i.exec(value)
          if (m) {
            const p = parsePort(m[1])
            if (p === null) return { ok: false, reason: 'badPort' }
            port = p
          }
          const u = /^user\s*=?\s*(\S+)$/i.exec(value)
          if (u) loginName = u[1]
        }
      }
      continue
    }
    if (destination !== undefined) {
      // Anything after the destination is a remote command; ignore it.
      break
    }
    destination = tok
  }

  if (!destination) return { ok: false, reason: 'noHost' }
  const parsed = parseDestination(destination)
  if (parsed === 'badPort') return { ok: false, reason: 'badPort' }
  if (parsed === 'invalid') return { ok: false, reason: 'invalid' }
  const username = parsed.username ?? loginName ?? ''
  if (!username && !opts.allowNoUser) return { ok: false, reason: 'noUser' }
  if (/[\s:@]/.test(username)) return { ok: false, reason: 'invalid' }
  return {
    ok: true,
    // An explicit -p wins over host:port only when the destination has no port, like OpenSSH's URI rules.
    value: { username, address: parsed.address, port: parsed.port ?? port ?? 22 }
  }
}
