// Suggestions while typing at a prompt: the server's folders and files for a path being typed (cd,
// ls, vim…), then snippets and history. While the list is shown: ↑/↓ choose,
// Enter puts the chosen command on the line (without running it), → at the end of the line
// takes the first (or chosen) one, Esc hides, click accepts. Nothing is chosen until an arrow is
// pressed, so Enter with nothing chosen still runs exactly what was typed. Tab stays the shell's.
// Choosing a folder puts "folder/" on the line and lists what is inside it next.
import { File, Folder, History, SquareCode } from 'lucide-react'
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import {
  completeLine,
  cwdFromPrompt,
  cwdFromTitle,
  matchEntries,
  pathWord,
  resolveDir,
  type DirEntry
} from '../../../../shared/pathComplete'
import { acceptKeys, suggest, suggestSnippets } from '../../../../shared/suggest'
import { useT } from '../../i18n'
import { api } from '../../lib/api'
import { onInput, type InputState, lineEndPending } from '../../lib/commandCapture'
import { homeDir, listDir } from '../../lib/remoteDirs'
import { cursorRect, focusTerminal, setKeyInterceptor, shellCwd } from '../../lib/terminalRegistry'
import { useApp } from '../../store/app'
import { historyKey, useCommandHistory } from '../../store/commandHistory'
import type { SessionInfo } from '../../store/sessions'
import { cx } from '../ui/primitives'

const MAX = 6
/** Folder/file rows shown at most; with them, fewer history rows. */
const MAX_PATHS = 8
const MAX_WITH_PATHS = 4

/** A suggestion: the whole line it puts on the prompt, plus where it comes from. */
interface Item {
  command: string
  snippet?: string
  /** A folder or file on the server. */
  entry?: DirEntry
}

const itemKey = (x: Item): string => (x.entry ? 'p:' : x.snippet ? 's:' : 'h:') + x.command

export function TerminalSuggestions({ session, active }: { session: SessionInfo; active: boolean }): ReactNode {
  const t = useT()
  const enabled = useApp((s) => s.settings.suggestions)
  const key = historyKey(session.target)
  const appList = useCommandHistory((s) => (key ? s.lists[key] : undefined))
  const snippets = useApp((s) => s.snippets)
  const [input, setInput] = useState<InputState>(null)
  const [dismissed, setDismissed] = useState<string | null>(null)
  /** Esc: no suggestions until this line is run or cleared (not just for the text seen at that moment, which may lag the typing). */
  const [hiddenLine, setHiddenLine] = useState(false)
  /** The chosen row, by what it is: the history list refreshing (a command just ran) must not move or drop it. */
  const [selectedKey, setSelectedKey] = useState<string | null>(null)
  const [pos, setPos] = useState<{ x: number; y: number; cellHeight: number } | null>(null)
  const boxRef = useRef<HTMLDivElement>(null)
  const connected = session.status === 'connected'
  const listening = enabled && active && connected

  useEffect(() => {
    if (!listening) return setInput(null)
    return onInput(session.id, (s) => {
      setInput(s)
      if (!s?.text.trim()) setHiddenLine(false)
      setPos(cursorRect(session.id))
    })
  }, [listening, session.id])

  // The host's list loads the first time something is typed in this session.
  const typing = !!input?.text.trim()
  useEffect(() => {
    if (typing && key && !useCommandHistory.getState().lists[key]) void useCommandHistory.getState().load(key)
  }, [typing, key])

  const app = useMemo(() => (appList ?? []).map((e) => e.command), [appList])
  const text = input ? input.text : null

  // ---- folders and files on the server ----
  const word = useMemo(() => (text !== null && !hiddenLine ? pathWord(text) : null), [text, hiddenLine])
  const [home, setHome] = useState<string | null | undefined>(undefined)
  const wantsHome = listening && !!word
  useEffect(() => {
    if (!wantsHome) return
    let live = true
    const read = (): void => {
      const h = homeDir(session.id, () => live && read())
      if (h !== undefined && live) setHome(h)
    }
    read()
    return () => {
      live = false
    }
  }, [wantsHome, session.id])
  // The folder the shell is in: from the prompt, else what the shell reported, else the window title.
  const cwd = input ? (cwdFromPrompt(input.prompt) ?? shellCwd(session.id) ?? cwdFromTitle(session.remoteTitle)) : null
  const dirPath = listening && word ? resolveDir(word.dir, cwd, home ?? null) : null
  const [listing, setListing] = useState<{ path: string; entries: DirEntry[] | null } | null>(null)
  useEffect(() => {
    if (!dirPath) return
    let live = true
    const read = (): void => {
      const entries = listDir(session.id, dirPath, () => live && read())
      if (entries !== undefined && live) setListing({ path: dirPath, entries })
    }
    read()
    return () => {
      live = false
    }
  }, [session.id, dirPath])
  const pathItems = useMemo((): Item[] => {
    if (!word || !dirPath || listing?.path !== dirPath || !listing.entries || text === dismissed) return []
    return matchEntries(listing.entries, word.base, word.dirsOnly, MAX_PATHS).map((entry) => ({
      command: completeLine(word, entry),
      entry
    }))
  }, [word, dirPath, listing, text, dismissed])

  // Snippets first (they were saved on purpose), then this host's history (which includes the server's).
  const items = useMemo((): Item[] => {
    if (text === null || hiddenLine || text === dismissed) return []
    const fromSnippets = suggestSnippets(text, snippets).map((x) => ({ command: x.command.trim(), snippet: x.name }))
    const taken = new Set([...pathItems, ...fromSnippets].map((x) => x.command))
    const fromHistory = suggest(text, [app], MAX)
      .filter((c) => !taken.has(c))
      .map((command) => ({ command }))
    return [...pathItems, ...[...fromSnippets, ...fromHistory].slice(0, pathItems.length ? MAX_WITH_PATHS : MAX)]
  }, [text, hiddenLine, dismissed, snippets, app, pathItems])
  const visible = listening && !!pos && items.length > 0

  const selected = selectedKey === null ? -1 : items.findIndex((x) => itemKey(x) === selectedKey)

  const accept = (index: number): void => {
    const s = items[index]
    if (!s || !input) return
    api.ssh.write(session.id, acceptKeys(s.command))
    setSelectedKey(null)
    // A folder keeps the list open for what is inside it; anything else is done.
    if (!s.entry?.isDir) setDismissed(s.command)
    focusTerminal(session.id)
  }

  // Keys while the list is shown. Everything else goes to the shell as usual.
  const state = useRef({ visible, items, selected, input, accept })
  state.current = { visible, items, selected, input, accept }
  useEffect(() => {
    if (!listening) return
    setKeyInterceptor(session.id, (e) => {
      const s = state.current
      // Enter or Ctrl+C sent, answer not back yet: the list is for the line just run.
      const modifier = ['Shift', 'Control', 'Alt', 'Meta', 'CapsLock'].includes(e.key)
      if (!s.visible || lineEndPending(session.id)) {
        if (!modifier) setSelectedKey(null)
        return false
      }
      const plain = !e.altKey && !e.ctrlKey && !e.shiftKey && !e.metaKey
      if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && (plain || e.altKey)) {
        const down = e.key === 'ArrowDown'
        // From nothing chosen: ↓ takes the first, ↑ the last; then wrap around. From the latest
        // choice, so two presses before the list redraws still move two rows.
        setSelectedKey((prev) => {
          const list = state.current.items
          const n = list.length
          const i = prev === null ? -1 : list.findIndex((x) => itemKey(x) === prev)
          const next = list[down ? (i + 1) % n : i <= 0 ? n - 1 : i - 1]
          return next ? itemKey(next) : prev
        })
        return true
      }
      if (e.key === 'Enter' && plain && s.selected >= 0) {
        s.accept(s.selected)
        return true
      }
      if (e.key === 'ArrowRight' && plain && s.input?.atEnd) {
        s.accept(Math.max(0, s.selected))
        return true
      }
      if (e.key === 'Escape') {
        setHiddenLine(true)
        setSelectedKey(null)
        return true
      }
      // Any other key edits the line: start over with nothing chosen, so Enter runs exactly what
      // was typed. (Only keys clear it, not the echo arriving: ↓ pressed ahead of the echo stays.)
      if (!modifier) setSelectedKey(null)
      return false
    })
    return () => setKeyInterceptor(session.id, null)
  }, [listening, session.id])

  if (!visible || !pos) return null

  // Below the cursor line; above it when there is no room.
  const height = boxRef.current?.offsetHeight ?? items.length * 28 + 34
  const below = pos.y + pos.cellHeight + 4
  const top = below + height > window.innerHeight - 8 ? Math.max(8, pos.y - height - 4) : below
  const left = Math.min(pos.x, window.innerWidth - 440)

  return (
    <div
      ref={boxRef}
      role="listbox"
      aria-label={t('suggest.title')}
      className="fixed z-40 w-[min(26rem,calc(100vw-2rem))] overflow-hidden rounded-xl border border-border bg-elevated shadow-[var(--shadow-lg)]"
      style={{ left, top }}
      onMouseDown={(e) => e.preventDefault()}
    >
      <ul className="max-h-60 overflow-y-auto py-1">
        {items.map((item, i) => (
          <li
            key={itemKey(item)}
            role="option"
            aria-selected={i === selected}
            aria-label={item.snippet ? `${item.command} (${t('suggest.snippet')}: ${item.snippet})` : item.command}
          >
            <button
              type="button"
              tabIndex={-1}
              onClick={() => accept(i)}
              className={cx(
                'flex w-full items-center gap-2 px-3 py-1 text-left font-mono text-xs',
                i === selected ? 'bg-accent-soft text-fg' : 'text-muted hover:bg-hover hover:text-fg'
              )}
            >
              {item.entry ? (
                item.entry.isDir ? (
                  <Folder size={12} className="shrink-0 text-accent" aria-hidden />
                ) : (
                  <File size={12} className="shrink-0 text-subtle" aria-hidden />
                )
              ) : item.snippet ? (
                <SquareCode size={12} className="shrink-0 text-accent" aria-hidden />
              ) : (
                <History size={12} className="shrink-0 text-subtle" aria-hidden />
              )}
              <span className="min-w-0 flex-1 truncate">{item.entry ? item.entry.name + (item.entry.isDir ? '/' : '') : item.command}</span>
              {item.snippet && (
                <span className="max-w-[40%] shrink-0 truncate rounded bg-accent-soft px-1.5 py-px font-sans text-[10.5px] text-accent">
                  {item.snippet}
                </span>
              )}
            </button>
          </li>
        ))}
      </ul>
      <div className="border-t border-border px-3 py-1.5 text-[11px] text-subtle">{t('suggest.hint')}</div>
    </div>
  )
}
