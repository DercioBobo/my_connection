// Guesses what the server will echo for the keys just typed, so they can be shown right away
// instead of a round trip later (the idea behind mosh). Pure: works on the text left of the cursor.
//
// A guess is only ever drawn over the terminal, never written to it, and only when the program is
// known to echo: a key typed on this line was echoed, or the line is a shell prompt where that
// happened before. So passwords (no echo) are never shown.

/** The cells of the cursor's row, up to the cursor. A wide character's second cell is WIDE_TAIL. */
export type Cells = readonly string[]
export const WIDE_TAIL = '\0'

type Key =
  | { kind: 'char'; ch: string; at: number }
  | { kind: 'erase'; at: number }
  /** Anything whose effect is not guessed (Enter, Tab, arrows, a paste): nothing after it is shown until it is answered. */
  | { kind: 'other'; at: number }

/** Characters that take one cell: printable ASCII and accented Latin letters. */
const NARROW = /^[\x20-\x7e¡-¬®-ɏ]$/
/** Shown in place of a password by some programs: seeing one is not proof of an echo. */
const MASK = /^[*•]$/
const PROMPT = /[$#%>❯➜] ?$/
/** On a faster connection than this the real echo is already as good as immediate. */
const MIN_RTT_MS = 25
const MAX_TRUSTED = 100

const same = (a: Cells, b: Cells): boolean => a.length === b.length && a.every((c, i) => c === b[i])

export class EchoPredictor {
  private queue: Key[] = []
  private base: Cells = []
  private confirmed = false
  private rtt: number | null = null
  private readonly trusted = new Set<string>()

  /** A key was sent. `floor`: the cell where the input begins (Backspace stops there); null if unknown. */
  input(data: string, line: Cells, floor: number | null, now: number): void {
    if (!this.queue.length) this.output(line, false, now)
    if (NARROW.test(data)) {
      this.queue.push({ kind: 'char', ch: data, at: now })
      return
    }
    if (data === '\x7f' && floor !== null && !this.queue.some((k) => k.kind === 'other')) {
      const cells = this.apply(this.queue)
      if (cells.length > floor && cells.at(-1) !== WIDE_TAIL) {
        this.queue.push({ kind: 'erase', at: now })
        return
      }
    }
    this.queue.push({ kind: 'other', at: now })
  }

  /** Output was shown: `line` is what is left of the cursor now. */
  output(line: Cells, lineBreak: boolean, now: number): void {
    if (!lineBreak) {
      if (same(line, this.base)) return
      const n = this.echoed(line)
      if (n) {
        const last = this.queue[n - 1] as Key
        const sample = now - last.at
        this.rtt = this.rtt === null ? sample : this.rtt * 0.7 + sample * 0.3
        if (this.queue.slice(0, n).some((k) => k.kind === 'char' && !MASK.test(k.ch))) {
          this.confirmed = true
          this.trust(this.base.join(''))
        }
        this.queue.splice(0, n)
        this.base = line
        return
      }
    }
    // Something else happened: the answer to a key we do not guess, or other output.
    const other = this.queue.findIndex((k) => k.kind === 'other')
    if (other >= 0) this.queue.splice(0, other + 1)
    this.confirmed = false
    this.base = line
    this.realign()
  }

  /** Forgets keys that were never answered. Returns when to look again (ms from now), or null. */
  expire(now: number): number | null {
    for (;;) {
      const first = this.queue[0]
      if (!first) return null
      const left = first.at + this.patience(first) - now
      if (left > 0) return left
      this.confirmed = false
      if (first.kind === 'other') this.queue.shift()
      else {
        this.trusted.delete(this.base.join(''))
        this.queue = []
      }
    }
  }

  reset(): void {
    this.queue = []
    this.base = []
    this.confirmed = false
  }

  /** What the line will look like up to the cursor, or null when there is nothing (safe) to show. */
  predicted(): Cells | null {
    if (this.rtt === null || this.rtt < MIN_RTT_MS) return null
    if (!this.confirmed && !this.trusted.has(this.base.join(''))) return null
    const keys = this.guessable()
    return keys.length ? this.apply(keys) : null
  }

  private guessable(): Key[] {
    const other = this.queue.findIndex((k) => k.kind === 'other')
    return other < 0 ? this.queue : this.queue.slice(0, other)
  }

  private apply(keys: Key[]): string[] {
    const cells = [...this.base]
    for (const k of keys) {
      if (k.kind === 'char') cells.push(k.ch)
      else if (k.kind === 'erase') cells.pop()
    }
    return cells
  }

  /** How many of the waiting keys `line` shows the effect of; 0 if it is not explained by them. */
  private echoed(line: Cells): number {
    const keys = this.guessable()
    for (let n = 1; n <= keys.length; n++) if (same(this.apply(keys.slice(0, n)), line)) return n
    return 0
  }

  /** Keys typed ahead are shown again after the prompt: drop those already on the line. */
  private realign(): void {
    let n = this.queue.findIndex((k) => k.kind !== 'char')
    if (n < 0) n = this.queue.length
    for (; n > 0; n--) {
      const typed = this.queue.slice(0, n).map((k) => (k.kind === 'char' ? k.ch : ''))
      if (same(this.base.slice(-n), typed)) break
    }
    this.queue.splice(0, n)
  }

  private patience(key: Key): number {
    const rtt = this.rtt ?? 500
    return key.kind === 'other' ? 100 + 2 * rtt : Math.max(1000, 4 * rtt)
  }

  private trust(line: string): void {
    if (!PROMPT.test(line)) return
    if (this.trusted.size >= MAX_TRUSTED) this.trusted.clear()
    this.trusted.add(line)
  }
}
