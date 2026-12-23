// A plain click moves the cursor there, by sending the arrow keys that lead to it.
//
// - At a shell prompt: only within the command being typed, and never into the prompt. Up and
//   down would recall old commands, so a click on any other line does nothing.
// - In a full-screen editor (vim, nano): anywhere in the text. Tabs, short lines and wrapped lines
//   make the number of keys a guess, so we look at where the cursor landed and correct.
//
// Programs that asked for the mouse (htop, mc, vim with mouse=a) get the click from xterm itself.
import type { IBufferLine, Terminal } from '@xterm/xterm'
import { inputStart } from './commandCapture'

/** Further than this between press and release is a drag (a selection), not a click. */
const CLICK_SLOP_PX = 4
/** The editor has finished redrawing when nothing came for this long. */
const QUIET_MS = 40
/** No answer at all within this time: the cursor cannot go further. */
const ANSWER_MS = 1000
const MAX_CORRECTIONS = 6
/** `user@host:~$ ` or `[user@host dir]# `: a shell inside tmux or screen, not an editor. */
const SHELL_PROMPT = /^\[?[\w.-]+@[\w.-]+[^$#%>]*[$#%>] /

type Direction = 'up' | 'down' | 'left' | 'right'
const FINAL: Record<Direction, string> = { up: 'A', down: 'B', right: 'C', left: 'D' }

/** Cells up to the last visible character. */
function usedCells(line: IBufferLine | undefined, cols: number): number {
  if (!line) return 0
  for (let x = Math.min(cols, line.length) - 1; x >= 0; x--) {
    const cell = line.getCell(x)
    if (cell && cell.getChars().trim()) return x + Math.max(1, cell.getWidth())
  }
  return 0
}

/** Characters between two cells of a logical line that starts at row `first` (a wide character is one key press). */
export function charsBetween(term: Terminal, first: number, from: number, to: number): number {
  const b = term.buffer.active
  let n = 0
  for (let i = Math.min(from, to); i < Math.max(from, to); i++) {
    const cell = b.getLine(first + Math.floor(i / term.cols))?.getCell(i % term.cols)
    if (!cell || cell.getWidth() > 0) n++
  }
  return n
}

export function enableClickToMove(sessionId: string, term: Terminal, el: HTMLElement, send: (data: string) => void): void {
  let down: { x: number; y: number } | null = null
  let cancelMove: (() => void) | null = null
  let cursorHidden = false

  // Menus and pagers that hide the cursor have nothing to move.
  const watchCursor = (final: 'h' | 'l'): void => {
    term.parser.registerCsiHandler({ prefix: '?', final }, (params) => {
      if (params.includes(25)) cursorHidden = final === 'l'
      return false
    })
  }
  watchCursor('h')
  watchCursor('l')

  const press = (direction: Direction, times: number): void => {
    const intro = term.modes.applicationCursorKeysMode ? '\x1bO' : '\x1b['
    if (times > 0) send((intro + FINAL[direction]).repeat(times))
  }

  const moveInCommand = (row: number, col: number): void => {
    const b = term.buffer.active
    const { cols } = term
    const start = inputStart(sessionId)
    if (!start) return
    const cursorRow = b.baseY + b.cursorY
    let last = cursorRow
    while (b.getLine(last + 1)?.isWrapped) last++
    if (row < start.row || row > last) return
    const cursor = (cursorRow - start.row) * cols + b.cursorX
    // Spaces typed at the end look like nothing: the text goes at least up to the cursor.
    const end = Math.max(cursor, (last - start.row) * cols + usedCells(b.getLine(last), cols))
    if (end <= start.cell) return // nothing shown after the prompt (also a password being typed)
    const target = Math.min(end, Math.max(start.cell, (row - start.row) * cols + col))
    press(target < cursor ? 'left' : 'right', charsBetween(term, start.row, cursor, target))
  }

  /** Resolves when the program has redrawn after our keys; false if it did not answer or the move was cancelled. */
  const redrawn = (): Promise<boolean> =>
    new Promise((resolve) => {
      const done = (ok: boolean): void => {
        window.clearTimeout(timer)
        for (const s of subs) s.dispose()
        cancelMove = null
        resolve(ok)
      }
      let timer = window.setTimeout(() => done(false), ANSWER_MS)
      const subs = [
        term.onWriteParsed(() => {
          window.clearTimeout(timer)
          timer = window.setTimeout(() => done(true), QUIET_MS)
        }),
        term.onData(() => done(false)), // the user went on typing
        term.onResize(() => done(false))
      ]
      cancelMove = () => done(false)
    })

  const moveInEditor = async (row: number, col: number): Promise<void> => {
    const b = term.buffer.active
    const textAt = (r: number): string => b.getLine(r)?.translateToString(true) ?? ''
    const lastRow = term.rows - 1
    // The last row is a status or command line (and where the cursor of less and man sits).
    if (cursorHidden || row >= lastRow || b.cursorY >= lastRow) return
    if (SHELL_PROMPT.test(textAt(b.cursorY)) && row !== b.cursorY) return
    const targetText = textAt(row)
    let targetRow = row
    const seen = new Set<string>()
    for (let i = 0; i < MAX_CORRECTIONS; i++) {
      if (b.type !== 'alternate') return
      // The text scrolled (e.g. vim's scrolloff): the keys sent did lead to the line, it is just elsewhere now.
      if (i > 0 && textAt(targetRow) !== targetText) targetRow = b.cursorY
      const at = `${b.cursorY}:${b.cursorX}`
      if (seen.has(at)) return
      seen.add(at)
      if (b.cursorY !== targetRow) {
        press(targetRow < b.cursorY ? 'up' : 'down', Math.abs(targetRow - b.cursorY))
      } else {
        const target = Math.min(col, usedCells(b.getLine(targetRow), term.cols))
        const n = charsBetween(term, targetRow, b.cursorX, target)
        if (!n) return
        press(target < b.cursorX ? 'left' : 'right', n)
      }
      if (!(await redrawn())) return
    }
  }

  el.addEventListener(
    'mousedown',
    (e) => {
      const plain = e.button === 0 && e.detail === 1 && !e.shiftKey && !e.altKey && !e.ctrlKey && !e.metaKey
      down = plain ? { x: e.clientX, y: e.clientY } : null
    },
    true
  )
  el.addEventListener('mouseup', (e) => {
    const from = down
    down = null
    if (!from || e.button !== 0 || Math.hypot(e.clientX - from.x, e.clientY - from.y) > CLICK_SLOP_PX) return
    if (term.hasSelection() || term.modes.mouseTrackingMode !== 'none') return
    if (term.element?.classList.contains('xterm-cursor-pointer')) return // a link: the click opens it
    const b = term.buffer.active
    const rect = el.querySelector('.xterm-screen')?.getBoundingClientRect()
    if (!rect || b.viewportY !== b.baseY) return
    // Outside the text area (e.g. the scrollbar) is not a place for the cursor.
    if (e.clientX >= rect.right || e.clientY < rect.top || e.clientY >= rect.bottom) return
    const col = Math.max(0, Math.floor(((e.clientX - rect.left) / rect.width) * term.cols))
    const row = Math.floor(((e.clientY - rect.top) / rect.height) * term.rows)
    cancelMove?.()
    if (b.type === 'alternate') void moveInEditor(row, col)
    else moveInCommand(b.baseY + row, col)
  })
}
