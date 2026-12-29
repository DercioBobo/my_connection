// Draws the keys being typed over the terminal until the server's echo arrives (see echoPredictor.ts).
// The terminal's own buffer is left alone, so command capture, search and selection see only real output.
import type { Terminal } from '@xterm/xterm'
import { inputStart } from './commandCapture'
import { type Cells, EchoPredictor, WIDE_TAIL } from '../../../shared/echoPredictor'

/** Sent by the terminal itself (cursor position, focus, mouse, device attributes): not typing. */
const TERMINAL_REPLY = /^\x1b(?:\[(?:\d+;\d+R|[IO]|<[\d;]+[Mm]|[?>][\d;]*c|M[^]{3})|[\]P][^]*)$/

const interrupts = new Map<string, () => void>()

/** Input was sent without going through the terminal (a suggestion, a snippet): its effect is not guessed. */
export function noteDirectInput(sessionId: string): void {
  interrupts.get(sessionId)?.()
}

export function stopLocalEcho(sessionId: string): void {
  interrupts.delete(sessionId)
}

/** Call after watchCommands(): it uses where the command being typed begins. */
export function enableLocalEcho(sessionId: string, term: Terminal): void {
  const predictor = new EchoPredictor()
  let overlay: HTMLDivElement | null = null
  let timer = 0
  let lineBreak = false
  let disposed = false

  const cellsOf = (from: number, to: number): string[] => {
    const b = term.buffer.active
    const line = b.getLine(b.baseY + b.cursorY)
    const cells: string[] = []
    for (let x = from; x < to; x++) {
      const cell = line?.getCell(x)
      cells.push(cell?.getWidth() === 0 ? WIDE_TAIL : cell?.getChars() || ' ')
    }
    return cells
  }
  const line = (): Cells => cellsOf(0, term.buffer.active.cursorX)

  const eraseFloor = (): number | null => {
    const b = term.buffer.active
    const start = inputStart(sessionId)
    if (!start) return null
    return Math.max(0, start.cell - (b.baseY + b.cursorY - start.row) * term.cols)
  }

  const draw = (): void => {
    const b = term.buffer.active
    const guess = b.viewportY === b.baseY ? predictor.predicted() : null
    const screen = term.element?.querySelector<HTMLElement>('.xterm-screen')
    // Only at the end of the line: in the middle of it the rest would have to move too.
    const atEnd =
      !!guess && !b.getLine(b.baseY + b.cursorY + 1)?.isWrapped && cellsOf(b.cursorX, term.cols).every((c) => c === ' ')
    if (!guess || !screen || !atEnd) {
      if (overlay) overlay.style.display = 'none'
      return
    }
    const real = line()
    let from = 0
    while (from < real.length && from < guess.length && real[from] === guess[from]) from++
    // Up to the end of the row; what wraps waits for the echo.
    const cursor = Math.min(guess.length, term.cols - 1)
    const end = Math.max(cursor, real.length)

    if (!overlay) {
      overlay = document.createElement('div')
      overlay.setAttribute('aria-hidden', 'true')
      overlay.className = 'local-echo'
      screen.appendChild(overlay)
    }
    const { theme, fontFamily, fontSize } = term.options
    const width = screen.clientWidth / term.cols
    const height = screen.clientHeight / term.rows
    const s = overlay.style
    s.display = 'flex'
    s.left = `${from * width}px`
    s.top = `${b.cursorY * height}px`
    s.height = s.lineHeight = `${height}px`
    s.fontFamily = fontFamily ?? 'monospace'
    s.fontSize = `${fontSize}px`
    s.background = theme?.background ?? '#000'
    s.color = theme?.foreground ?? '#fff'
    overlay.replaceChildren(
      ...Array.from({ length: end - from + 1 }, (_, i) => {
        const x = from + i
        const cell = document.createElement('span')
        cell.style.width = `${width}px`
        cell.textContent = x < cursor ? (guess[x] ?? ' ') : ' '
        if (x === cursor) cell.style.background = theme?.cursor ?? theme?.foreground ?? '#fff'
        return cell
      })
    )
  }

  const update = (): void => {
    if (disposed) return
    window.clearTimeout(timer)
    const next = predictor.expire(performance.now())
    if (next !== null) timer = window.setTimeout(update, next + 1)
    draw()
  }

  const typed = (data: string): void => {
    predictor.input(data, line(), data === '\x7f' ? eraseFloor() : null, performance.now())
    update()
  }
  interrupts.set(sessionId, () => typed(''))

  term.onData((data) => {
    if (!TERMINAL_REPLY.test(data)) typed(data)
  })
  term.onLineFeed(() => {
    lineBreak = true
  })
  term.onWriteParsed(() => {
    predictor.output(line(), lineBreak, performance.now())
    lineBreak = false
    update()
  })
  term.onScroll(draw)
  term.onResize(() => {
    predictor.reset()
    update()
  })
  term.loadAddon({
    activate: () => undefined,
    dispose: () => {
      disposed = true
      window.clearTimeout(timer)
      overlay?.remove()
    }
  })
}
