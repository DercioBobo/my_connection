// Parser for OpenSSH client config files (~/.ssh/config).
// Supports Host blocks with patterns and negation, first-value-wins semantics,
// and the keys HostName, User, Port and IdentityFile. Match blocks are skipped.

export interface SshConfigEntry {
  alias: string
  hostName: string
  user?: string
  port: number
  identityFile?: string
}

export interface SshConfigParseResult {
  entries: SshConfigEntry[]
  /** Human-readable notes about lines we did not import (e.g. Include, Match). */
  skipped: string[]
}

interface Block {
  patterns: string[]
  /** Match blocks can't be evaluated statically; they never apply. */
  isMatch: boolean
  options: [string, string][]
}

function splitArgs(rest: string): string[] {
  const out: string[] = []
  const re = /"([^"]*)"|(\S+)/g
  let m: RegExpExecArray | null
  while ((m = re.exec(rest))) out.push(m[1] ?? m[2])
  return out
}

function parseLine(line: string): [string, string] | null {
  const trimmed = line.trim()
  if (!trimmed || trimmed.startsWith('#')) return null
  const m = /^([A-Za-z][A-Za-z0-9]*)(?:\s*=\s*|\s+)(.*)$/.exec(trimmed)
  if (!m) return null
  let value = m[2].trim()
  // strip trailing comments that are separated by whitespace
  value = value.replace(/\s+#.*$/, '')
  return [m[1].toLowerCase(), value]
}

/** OpenSSH-style glob: * and ? wildcards, case-insensitive. */
export function globMatch(pattern: string, value: string): boolean {
  const re = new RegExp(
    '^' + pattern.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.') + '$',
    'i'
  )
  return re.test(value)
}

function blockMatches(block: Block, alias: string): boolean {
  if (block.isMatch) return false
  let matched = false
  for (const p of block.patterns) {
    if (p.startsWith('!')) {
      if (globMatch(p.slice(1), alias)) return false
    } else if (globMatch(p, alias)) {
      matched = true
    }
  }
  return matched
}

function expandPath(p: string, home: string, alias: string, hostName: string, user: string | undefined): string {
  let out = p
  if (out === '~') out = home
  else if (out.startsWith('~/') || out.startsWith('~\\')) out = home + out.slice(1)
  out = out
    .replace(/%d/g, home)
    .replace(/%h/g, hostName)
    .replace(/%n/g, alias)
    .replace(/%r/g, user ?? '')
    .replace(/%%/g, '%')
  return out
}

export function parseSshConfig(text: string, home: string): SshConfigParseResult {
  const blocks: Block[] = [{ patterns: ['*'], isMatch: false, options: [] }] // options before any Host apply globally
  const skipped: string[] = []
  const aliases: string[] = []

  const lines = text.split(/\r?\n/)
  lines.forEach((raw, idx) => {
    const parsed = parseLine(raw)
    if (!parsed) return
    const [key, value] = parsed
    if (key === 'host') {
      const patterns = splitArgs(value)
      blocks.push({ patterns, isMatch: false, options: [] })
      for (const p of patterns) {
        if (p.startsWith('!')) continue
        if (/[*?]/.test(p)) continue
        if (!aliases.includes(p)) aliases.push(p)
      }
    } else if (key === 'match') {
      blocks.push({ patterns: [], isMatch: true, options: [] })
      skipped.push(`Match ${value} (line ${idx + 1})`)
    } else if (key === 'include') {
      skipped.push(`Include ${value} (line ${idx + 1})`)
    } else {
      blocks[blocks.length - 1].options.push([key, value])
    }
  })

  const entries: SshConfigEntry[] = []
  for (const alias of aliases) {
    const found: Record<string, string> = {}
    for (const block of blocks) {
      if (!blockMatches(block, alias)) continue
      for (const [k, v] of block.options) {
        if (!(k in found)) found[k] = v
      }
    }
    const hostName = (found['hostname'] ?? alias).replace(/%h/g, alias)
    const portNum = found['port'] ? Number(found['port']) : 22
    if (!Number.isInteger(portNum) || portNum < 1 || portNum > 65535) {
      skipped.push(`${alias}: invalid Port ${found['port']}`)
      continue
    }
    const user = found['user'] ? splitArgs(found['user'])[0] : undefined
    const identity = found['identityfile'] ? splitArgs(found['identityfile'])[0] : undefined
    entries.push({
      alias,
      hostName,
      user,
      port: portNum,
      identityFile:
        identity && identity.toLowerCase() !== 'none' ? expandPath(identity, home, alias, hostName, user) : undefined
    })
  }
  return { entries, skipped }
}
