// Ranks history commands for what is being typed: "migrate" finds "php artisan migrate --force".

export const MIN_QUERY = 2

/**
 * Commands that contain the typed text (case-insensitive), best first: those that start with it,
 * then those where it starts a word, then any other match. Within a group, earlier sources and
 * earlier (newer) entries win. The exact text itself is never suggested.
 */
export function suggest(input: string, sources: readonly (readonly string[])[], max = 6): string[] {
  const query = input.trimStart()
  if (query.trim().length < MIN_QUERY) return []
  const q = query.toLowerCase()
  const seen = new Set<string>()
  const groups: string[][] = [[], [], []]
  for (const list of sources) {
    for (const cmd of list) {
      if (seen.has(cmd) || cmd.includes('\n')) continue
      seen.add(cmd)
      const lower = cmd.toLowerCase()
      if (lower === q.trimEnd()) continue
      const at = lower.indexOf(q)
      if (at < 0) continue
      const group = at === 0 ? 0 : /[\s/._:=-]/.test(lower[at - 1] ?? '') ? 1 : 2
      groups[group]?.push(cmd)
    }
  }
  return groups.flat().slice(0, max)
}

/**
 * What to send to the shell to put the suggestion on the line: end-of-line + clear-line (Ctrl+E,
 * Ctrl+U), then the whole command. Never just the missing end: the typed text is read from the
 * screen and may lag what was really typed, which would leave a wrong command ("upt" → "upttime").
 */
export function acceptKeys(suggestion: string): string {
  return '\x05\x15' + suggestion
}

/**
 * Snippets for what is being typed: the text found in the name or the command. Only one-line
 * snippets: accepting puts the command on the prompt line, and a line break would run part of it.
 */
export function suggestSnippets<T extends { name: string; command: string }>(input: string, snippets: readonly T[], max = 3): T[] {
  const q = input.trim().toLowerCase()
  if (q.length < MIN_QUERY) return []
  const starts: T[] = []
  const contains: T[] = []
  for (const s of snippets) {
    const command = s.command.trim()
    if (!command || /[\r\n]/.test(command) || command.toLowerCase() === q) continue
    const name = s.name.toLowerCase()
    const cmd = command.toLowerCase()
    if (name.startsWith(q) || cmd.startsWith(q)) starts.push(s)
    else if (name.includes(q) || cmd.includes(q)) contains.push(s)
  }
  return [...starts, ...contains].slice(0, max)
}
