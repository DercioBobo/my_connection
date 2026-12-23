// Notices the commands typed in a terminal, for the per-host command history.
//
// The command is read from the screen, not from the keystrokes: when Enter is pressed we wait
// for the shell to echo the line break and read the line that just ended, minus the prompt.
// That way Tab completion, ↑ recall, Ctrl+R and line editing are all captured as the shell
// actually ran them. Skipped on purpose:
// - nothing shown (password prompts and other no-echo input),
// - full-screen programs (vim, htop, less: the alternate screen),
// - lines starting with a space (the bash/zsh "ignorespace" convention for private commands).
//
// Typing ahead (the next command before the shell has answered the last Enter or Ctrl+C) is
// handled with a queue: each Enter / Ctrl+C waits for its own line break, in order. A command
// typed ahead of its prompt is only taken from a line that starts with a known prompt, so lines
// of program output are never recorded.
import type { Terminal } from '@xterm/xterm'
import { PROMPT_END, stripPrompt, toCommand } from '../../../shared/commandLine'

type Listener = (sessionId: string, command: string) => void

const listeners = new Set<Listener>()
/** Replies the terminal sends by itself (cursor position, focus); they are not typing. */
const TERMINAL_REPLY = /^\x1b\[(?:\d+;\d+R|[IO])$/
/** A line break that does not come within this time is not coming (e.g. Enter in a program that does not echo). */
const WAIT_MS = 3000

/** What is typed after the prompt right now, the prompt itself, and whether the cursor is at its end; null when not at a prompt. */
export type InputState = { text: string; prompt: string; atEnd: boolean } | null

const inputListeners = new Map<string, Set<(s: InputState) => void>>()
/** Per session: whether an Enter or Ctrl+C was sent and the shell has not answered it yet. */
const lineEnding = new Map<string, () => boolean>()

/**
 * True between sending Enter (or Ctrl+C) and the shell's line break. The line on screen is then
 * the one just run, so suggestions for it must not act: → would put an old command on the new line.
 */
export function lineEndPending(sessionId: string): boolean {
  return lineEnding.get(sessionId)?.() ?? false
}

/** Per session: where the command being typed begins. */
const inputStarts = new Map<string, () => InputStart>()
/** First buffer row of the line being typed, and the cell (counted from that row's start) right after the prompt. */
export type InputStart = { row: number; cell: number } | null

export function inputStart(sessionId: string): InputStart {
  return inputStarts.get(sessionId)?.() ?? null
}

export function stopWatching(sessionId: string): void {
  inputStarts.delete(sessionId)
  lineEnding.delete(sessionId)
  inputListeners.delete(sessionId)
}

export function onInput(sessionId: string, listener: (s: InputState) => void): () => void {
  let set = inputListeners.get(sessionId)
  if (!set) inputListeners.set(sessionId, (set = new Set()))
  set.add(listener)
  return () => set.delete(listener)
}

export function onCommand(listener: Listener): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

type Waiting =
  | { kind: 'cancel'; at: number }
  /** prompt: the text before the cursor when typing began; null when typed ahead of the prompt. */
  | { kind: 'enter'; at: number; prompt: string | null }

/** The logical line (wrapped rows joined) that ends on `lastRow`. */
function lineEndingAt(term: Terminal, lastRow: number): string | null {
  const buf = term.buffer.active
  let first = lastRow
  while (first > 0 && buf.getLine(first)?.isWrapped) first--
  let text = ''
  for (let r = first; r <= lastRow; r++) {
    const line = buf.getLine(r)
    if (!line) return null
    text += line.translateToString(r === lastRow)
  }
  return text
}

export function watchCommands(sessionId: string, term: Terminal): void {
  const queue: Waiting[] = []
  /** Prompt seen when typing began on the current line; undefined = nothing typed yet. */
  let typedAfter: string | null | undefined
  let lastPrompt: string | null = null

  const promptBeforeCursor = (): string => {
    const b = term.buffer.active
    return b.getLine(b.baseY + b.cursorY)?.translateToString(false, 0, b.cursorX) ?? ''
  }
  const expire = (): void => {
    const now = Date.now()
    while (queue.length && now - (queue[0] as Waiting).at > WAIT_MS) queue.shift()
  }

  // ---- current input, for suggestions ----
  let inputFrame = 0
  const currentInput = (): InputState => {
    const b = term.buffer.active
    if (b.type === 'alternate' || queue.length || typedAfter === undefined) return null
    const row = b.baseY + b.cursorY
    let first = row
    while (first > 0 && b.getLine(first)?.isWrapped) first--
    let before = ''
    for (let r = first; r <= row; r++) {
      const line = b.getLine(r)
      if (!line) return null
      before += r === row ? line.translateToString(false, 0, b.cursorX) : line.translateToString(false)
    }
    const split = stripPrompt(before, typedAfter ?? '', lastPrompt)
    if (!split) return null
    const after = b.getLine(row)?.translateToString(true, b.cursorX) ?? ''
    return { text: split.rest, prompt: split.prompt, atEnd: after === '' && !b.getLine(row + 1)?.isWrapped }
  }
  inputStarts.set(sessionId, () => {
    expire()
    const input = currentInput()
    if (!input) return null
    const b = term.buffer.active
    let row = b.baseY + b.cursorY
    while (row > 0 && b.getLine(row)?.isWrapped) row--
    // The prompt is text; count the cells it takes (wide characters take two).
    let cell = 0
    for (let length = 0; length < input.prompt.length; cell++) {
      const c = b.getLine(row + Math.floor(cell / term.cols))?.getCell(cell % term.cols)
      if (!c) return null
      if (c.getWidth() > 0) length += c.getChars().length || 1
    }
    const next = b.getLine(row + Math.floor(cell / term.cols))?.getCell(cell % term.cols)
    if (next?.getWidth() === 0) cell++
    return { row, cell }
  })
  lineEnding.set(sessionId, () => {
    expire()
    return queue.length > 0
  })
  /** Right away, not at the next frame: the line was sent, so what is on screen is no longer being typed. */
  const clearInput = (): void => {
    if (inputFrame) cancelAnimationFrame(inputFrame)
    inputFrame = 0
    for (const l of inputListeners.get(sessionId) ?? []) l(null)
  }
  const emitInput = (): void => {
    const set = inputListeners.get(sessionId)
    if (!set?.size || inputFrame) return
    inputFrame = requestAnimationFrame(() => {
      inputFrame = 0
      const state = currentInput()
      for (const l of set) l(state)
    })
  }
  // After every chunk of output, not only cursor moves: a redraw of the same length (e.g. a
  // suggestion replacing what was typed) leaves the cursor where it was.
  term.onWriteParsed(emitInput)

  term.onData((data) => {
    emitInput()
    if (term.buffer.active.type === 'alternate') {
      typedAfter = undefined
      queue.length = 0
      return
    }
    if (TERMINAL_REPLY.test(data)) return
    expire()
    if (data === '\x03') {
      // The shell answers Ctrl+C with "^C" and a line break: that break is not a command.
      queue.push({ kind: 'cancel', at: Date.now() })
      typedAfter = undefined
      clearInput()
      return
    }
    if (data === '\x04') {
      typedAfter = undefined
      return
    }
    // First key on this line: note the prompt, unless an earlier line break is still due
    // (then the cursor is not on this command's line yet).
    if (typedAfter === undefined) typedAfter = queue.length ? null : promptBeforeCursor()
    if (!data.includes('\r')) return
    queue.push({ kind: 'enter', at: Date.now(), prompt: typedAfter })
    typedAfter = undefined
    clearInput()
  })

  term.onLineFeed(() => {
    emitInput()
    const waiting = queue[0]
    if (!waiting) return
    const b = term.buffer.active
    if (b.type === 'alternate') {
      queue.length = 0
      return
    }
    if (waiting.kind === 'cancel') {
      queue.shift()
      return
    }
    const line = lineEndingAt(term, b.baseY + b.cursorY - 1)
    if (line === null) return
    if (waiting.prompt !== null) {
      // The cursor was on this line when typing began: this break is the echo of its Enter.
      queue.shift()
      record(stripPrompt(line, waiting.prompt, lastPrompt))
      return
    }
    // Typed ahead: wait for the line that starts with a prompt (skipping the previous command's output).
    const split = stripPrompt(line, '', lastPrompt)
    if (!split || (lastPrompt && split.prompt !== lastPrompt)) {
      expire()
      return
    }
    queue.shift()
    record(split)
  })

  function record(split: { prompt: string; rest: string } | null): void {
    if (!split) return
    if (PROMPT_END.test(split.prompt)) lastPrompt = split.prompt
    const command = toCommand(split.rest)
    if (command) for (const l of listeners) l(sessionId, command)
  }
}
