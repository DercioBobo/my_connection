// Parses a shell's own history file (what ↑ walks through on the server): bash, zsh or fish.
// Returns commands newest first, each once (its most recent use).

export type ShellKind = 'bash' | 'zsh' | 'fish'

export const SHELL_HISTORY_MAX = 1000

function newestFirstUnique(oldestFirst: string[]): string[] {
  const seen = new Set<string>()
  const out: string[] = []
  for (let i = oldestFirst.length - 1; i >= 0 && out.length < SHELL_HISTORY_MAX; i--) {
    const cmd = (oldestFirst[i] ?? '').trim()
    if (!cmd || seen.has(cmd)) continue
    seen.add(cmd)
    out.push(cmd)
  }
  return out
}

/**
 * `partial`: the text was cut from the end of a larger file, so its first line may be a
 * fragment and is dropped.
 */
export function parseShellHistory(text: string, kind: ShellKind, partial = false): string[] {
  let lines = text.replace(/\r\n/g, '\n').split('\n')
  if (partial) lines = lines.slice(1)
  const cmds: string[] = []

  if (kind === 'fish') {
    // - cmd: git status\n  when: 1700000000
    for (const line of lines) {
      const m = /^- cmd: (.*)$/.exec(line)
      if (m?.[1] !== undefined) cmds.push(m[1].replace(/\\n/g, '\n').replace(/\\\\/g, '\\'))
    }
    return newestFirstUnique(cmds)
  }

  let current: string | null = null
  for (const raw of lines) {
    let line = raw
    if (current === null) {
      if (kind === 'bash' && /^#\d{9,}$/.test(line)) continue // HISTTIMEFORMAT timestamp
      if (kind === 'zsh') line = line.replace(/^: \d+:\d+;/, '') // EXTENDED_HISTORY prefix
      current = ''
    }
    // zsh keeps multi-line commands with a trailing backslash on each continued line.
    if (kind === 'zsh' && line.endsWith('\\')) {
      current += line.slice(0, -1) + '\n'
      continue
    }
    cmds.push(current + line)
    current = null
  }
  return newestFirstUnique(cmds)
}
