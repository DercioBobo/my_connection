// Splits a terminal command line into prompt and command (pure, no terminal needed).

const MAX_COMMAND = 4096

/** Typical end of a shell prompt: `user@host:~$ `, `root@h:/# `, `PS C:\> `, `% `. */
export const PROMPT_END = /^(.*?[$#%>]) /

/**
 * Takes the prompt off a command line. Tries the prompt seen when typing began, then the last
 * prompt that worked in this terminal, then a typical prompt ending. Returns the raw rest
 * (leading spaces kept), or null if no prompt can be told apart.
 */
export function stripPrompt(line: string, typedAfter: string, lastPrompt: string | null): { prompt: string; rest: string } | null {
  if (typedAfter.trim() && line.startsWith(typedAfter)) return { prompt: typedAfter, rest: line.slice(typedAfter.length) }
  if (lastPrompt && line.startsWith(lastPrompt)) return { prompt: lastPrompt, rest: line.slice(lastPrompt.length) }
  const m = PROMPT_END.exec(line)
  if (m) return { prompt: m[0], rest: line.slice(m[0].length) }
  return null
}

/** Turns the rest of the line into a command to keep, or null (empty, private, too long). */
export function toCommand(rest: string): string | null {
  if (rest.startsWith(' ')) return null
  const command = rest.trim()
  if (!command || command.length > MAX_COMMAND) return null
  return command
}
