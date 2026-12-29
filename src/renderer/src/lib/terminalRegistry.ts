// Keeps one xterm.js instance per session alive across React re-renders, tab
// switches and split changes. Components only attach/detach its DOM element.
import { FitAddon } from '@xterm/addon-fit'
import { SearchAddon } from '@xterm/addon-search'
import { WebLinksAddon } from '@xterm/addon-web-links'
import { WebglAddon } from '@xterm/addon-webgl'
import { Terminal, type ITheme } from '@xterm/xterm'
import { api } from './api'
import { enableClickToMove } from './clickToMove'
import { stopWatching, watchCommands } from './commandCapture'
import { enableLocalEcho, noteDirectInput, stopLocalEcho } from './localEcho'
import { forgetSession } from './remoteDirs'
import { matchShortcut } from './shortcuts'

const FONT_FAMILY = "'Cascadia Mono', 'Cascadia Code', Consolas, 'Courier New', monospace"
const RESIZE_DEBOUNCE_MS = 120

export interface TermOptions {
  fontSize: number
  scrollback: number
  theme: ITheme
}

interface Entry {
  sessionId: string
  term: Terminal
  fit: FitAddon
  search: SearchAddon
  el: HTMLDivElement
  webgl: WebglAddon | null
  opened: boolean
  observer: ResizeObserver | null
  fitFrame: number
  resizeTimer: number
  sentCols: number
  sentRows: number
}

const entries = new Map<string, Entry>()

let titleListener: (sessionId: string, title: string) => void = () => undefined

/** The folder the shell last reported with OSC 7 (file://host/path), when it does. */
const reportedCwd = new Map<string, string>()
export function shellCwd(sessionId: string): string | null {
  return reportedCwd.get(sessionId) ?? null
}
/** Called when the remote shell or program sets the window title. */
export function onRemoteTitle(fn: typeof titleListener): void {
  titleListener = fn
}

/** Per-session key hook (e.g. the suggestion list); returning true keeps the key from the shell. */
const interceptors = new Map<string, (e: KeyboardEvent) => boolean>()

export function setKeyInterceptor(sessionId: string, fn: ((e: KeyboardEvent) => boolean) | null): void {
  if (fn) interceptors.set(sessionId, fn)
  else interceptors.delete(sessionId)
}

/** Where the cursor is on screen (window coordinates), or null if it is scrolled out of view. */
export function cursorRect(sessionId: string): { x: number; y: number; cellHeight: number } | null {
  const entry = entries.get(sessionId)
  if (!entry?.opened) return null
  const { term } = entry
  const b = term.buffer.active
  if (b.viewportY !== b.baseY) return null
  const screen = entry.el.querySelector('.xterm-screen')
  if (!screen) return null
  const rect = screen.getBoundingClientRect()
  const cellW = rect.width / term.cols
  const cellH = rect.height / term.rows
  return { x: rect.left + b.cursorX * cellW, y: rect.top + b.cursorY * cellH, cellHeight: cellH }
}

function tryWebgl(entry: Entry): void {
  try {
    const webgl = new WebglAddon()
    webgl.onContextLoss(() => {
      // Fall back to the default DOM renderer.
      webgl.dispose()
      entry.webgl = null
    })
    entry.term.loadAddon(webgl)
    entry.webgl = webgl
  } catch {
    entry.webgl = null
  }
}

function fitNow(entry: Entry): void {
  entry.fitFrame = 0
  const { el } = entry
  if (!entry.opened || el.clientWidth < 20 || el.clientHeight < 20) return
  try {
    entry.fit.fit()
  } catch {
    // element not measurable yet
  }
}

function scheduleFit(entry: Entry): void {
  if (entry.fitFrame) return
  entry.fitFrame = requestAnimationFrame(() => fitNow(entry))
}

export function createTerminal(sessionId: string, opts: TermOptions): void {
  if (entries.has(sessionId)) return
  const term = new Terminal({
    fontFamily: FONT_FAMILY,
    fontSize: opts.fontSize,
    scrollback: opts.scrollback,
    theme: opts.theme,
    cursorBlink: true,
    allowProposedApi: true,
    drawBoldTextInBrightColors: false,
    rightClickSelectsWord: false,
    macOptionIsMeta: true
  })
  const fit = new FitAddon()
  const search = new SearchAddon()
  term.loadAddon(fit)
  term.loadAddon(search)
  term.loadAddon(
    new WebLinksAddon((event, uri) => {
      event.preventDefault()
      void api.app.openExternal(uri)
    })
  )
  const el = document.createElement('div')
  el.className = 'term-host'
  const entry: Entry = {
    sessionId,
    term,
    fit,
    search,
    el,
    webgl: null,
    opened: false,
    observer: null,
    fitFrame: 0,
    resizeTimer: 0,
    sentCols: 0,
    sentRows: 0
  }
  let copyHeld = false
  // App shortcuts are handled by the window listener; xterm must ignore them.
  term.attachCustomKeyEventHandler((e) => {
    // Ctrl+C copies when text is selected; otherwise it interrupts, as in any shell. Keeping the
    // keys down after a copy must not interrupt either.
    if (e.type === 'keydown' && e.ctrlKey && !e.shiftKey && !e.altKey && !e.metaKey && e.key.toLowerCase() === 'c') {
      if (!e.repeat) copyHeld = term.hasSelection()
      if (copyHeld) {
        e.preventDefault()
        if (!e.repeat) {
          void api.app.writeClipboard(term.getSelection())
          term.clearSelection()
        }
        return false
      }
    }
    if (e.type === 'keydown' && interceptors.get(sessionId)?.(e)) {
      e.preventDefault()
      return false
    }
    return !(e.type === 'keydown' && matchShortcut(e))
  })
  term.onData((data) => api.ssh.write(sessionId, data))
  watchCommands(sessionId, term)
  enableLocalEcho(sessionId, term)
  enableClickToMove(sessionId, term, el, (data) => sendInput(sessionId, data))
  term.onTitleChange((title) => titleListener(sessionId, title))
  term.parser.registerOscHandler(7, (data) => {
    try {
      const url = new URL(data)
      if (url.protocol === 'file:') reportedCwd.set(sessionId, decodeURIComponent(url.pathname))
    } catch {
      // not a file URL: ignored
    }
    return true
  })
  term.onResize(({ cols, rows }) => {
    window.clearTimeout(entry.resizeTimer)
    entry.resizeTimer = window.setTimeout(() => {
      if (cols === entry.sentCols && rows === entry.sentRows) return
      entry.sentCols = cols
      entry.sentRows = rows
      api.ssh.resize(sessionId, cols, rows)
    }, RESIZE_DEBOUNCE_MS)
  })
  entries.set(sessionId, entry)
}

/** Moves the terminal element into a container. Returns a detach function. */
export function attachTerminal(sessionId: string, container: HTMLElement): () => void {
  const entry = entries.get(sessionId)
  if (!entry) return () => undefined
  container.appendChild(entry.el)
  if (!entry.opened) {
    entry.term.open(entry.el)
    entry.opened = true
    tryWebgl(entry)
  }
  entry.observer?.disconnect()
  const observer = new ResizeObserver(() => scheduleFit(entry))
  observer.observe(container)
  entry.observer = observer
  scheduleFit(entry)
  return () => {
    observer.disconnect()
    if (entry.observer === observer) entry.observer = null
    if (entry.el.parentElement === container) container.removeChild(entry.el)
  }
}

export function writeToTerminal(sessionId: string, data: string): void {
  const entry = entries.get(sessionId)
  if (!entry) {
    api.ssh.ack(sessionId, data.length)
    return
  }
  // Acknowledge only after xterm has parsed the data: this is the flow-control signal.
  entry.term.write(data, () => api.ssh.ack(sessionId, data.length))
}

/** Writes a local notice (not from the server, not acknowledged). */
export function writeNotice(sessionId: string, text: string): void {
  entries.get(sessionId)?.term.write(text)
}

export function terminalSize(sessionId: string): { cols: number; rows: number } {
  const entry = entries.get(sessionId)
  return entry ? { cols: entry.term.cols, rows: entry.term.rows } : { cols: 80, rows: 24 }
}

/** Remembers the size already given to the server at connect time. */
export function markSizeSent(sessionId: string, cols: number, rows: number): void {
  const entry = entries.get(sessionId)
  if (entry) {
    entry.sentCols = cols
    entry.sentRows = rows
  }
}

/** Re-sends the current size (after a reconnect the new shell needs it). */
export function resendSize(sessionId: string): void {
  const entry = entries.get(sessionId)
  if (!entry) return
  entry.sentCols = entry.term.cols
  entry.sentRows = entry.term.rows
  api.ssh.resize(sessionId, entry.term.cols, entry.term.rows)
}

export function focusTerminal(sessionId: string): void {
  entries.get(sessionId)?.term.focus()
}

export function getSelection(sessionId: string): string {
  return entries.get(sessionId)?.term.getSelection() ?? ''
}

export function clearSelection(sessionId: string): void {
  entries.get(sessionId)?.term.clearSelection()
}

/** Sends keys to the shell without going through the terminal. */
export function sendInput(sessionId: string, data: string): void {
  noteDirectInput(sessionId)
  api.ssh.write(sessionId, data)
}

/** Pastes like a user would (bracketed paste aware). */
export function pasteToTerminal(sessionId: string, text: string): void {
  entries.get(sessionId)?.term.paste(text)
}

const SEARCH_DECORATIONS = {
  matchBackground: '#facc1555',
  matchBorder: '#facc15',
  matchOverviewRuler: '#facc15',
  activeMatchBackground: '#f59e0b',
  activeMatchBorder: '#f59e0b',
  activeMatchColorOverviewRuler: '#f59e0b'
}

export function findInTerminal(sessionId: string, query: string, direction: 'next' | 'prev', incremental = false): boolean {
  const entry = entries.get(sessionId)
  if (!entry || !query) return false
  const opts = { caseSensitive: false, incremental, decorations: SEARCH_DECORATIONS }
  return direction === 'next' ? entry.search.findNext(query, opts) : entry.search.findPrevious(query, opts)
}

export function clearSearch(sessionId: string): void {
  entries.get(sessionId)?.search.clearDecorations()
}

export function applyTerminalOptions(opts: TermOptions): void {
  for (const entry of entries.values()) {
    entry.term.options.fontSize = opts.fontSize
    entry.term.options.scrollback = opts.scrollback
    entry.term.options.theme = opts.theme
    scheduleFit(entry)
  }
}

export function disposeTerminal(sessionId: string): void {
  const entry = entries.get(sessionId)
  if (!entry) return
  entries.delete(sessionId)
  interceptors.delete(sessionId)
  stopWatching(sessionId)
  stopLocalEcho(sessionId)
  reportedCwd.delete(sessionId)
  forgetSession(sessionId)
  entry.observer?.disconnect()
  if (entry.fitFrame) cancelAnimationFrame(entry.fitFrame)
  window.clearTimeout(entry.resizeTimer)
  entry.el.remove()
  entry.term.dispose()
}
