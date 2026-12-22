import { ChevronDown, ChevronUp, Search, X } from 'lucide-react'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { useT } from '../../i18n'
import { attachTerminal, clearSearch, findInTerminal, focusTerminal } from '../../lib/terminalRegistry'
import { terminalTheme } from '../../lib/termThemes'
import { contextClick } from '../../store/actions'
import { useApp } from '../../store/app'
import { useSessions } from '../../store/sessions'
import { isDarkMode } from '../../store/termOptions'
import { cx, IconButton } from '../ui/primitives'
import { PaneHeader } from './PaneHeader'
import { SessionOverlay } from './SessionOverlay'
import { TerminalSuggestions } from './TerminalSuggestions'

function SearchBar({ sessionId, onClose }: { sessionId: string; onClose: () => void }): ReactNode {
  const t = useT()
  const [query, setQuery] = useState('')
  const [found, setFound] = useState(true)
  const ref = useRef<HTMLInputElement>(null)
  useEffect(() => ref.current?.focus(), [])

  const go = (dir: 'next' | 'prev', incremental = false): void => setFound(findInTerminal(sessionId, query, dir, incremental) || !query)

  return (
    <div className="animate-in absolute top-2 right-3 z-30 flex items-center gap-1 rounded-xl border border-border bg-elevated p-1 pl-2.5 shadow-[var(--shadow)]">
      <Search size={14} className="text-subtle" aria-hidden />
      <input
        ref={ref}
        value={query}
        aria-label={t('term.search')}
        placeholder={t('term.search')}
        onChange={(e) => {
          setQuery(e.target.value)
          setFound(findInTerminal(sessionId, e.target.value, 'next', true) || !e.target.value)
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter') go(e.shiftKey ? 'prev' : 'next')
          if (e.key === 'Escape') onClose()
        }}
        className="h-7 w-48 bg-transparent text-[13px] text-fg outline-none placeholder:text-subtle"
      />
      {!found && <span className="px-1 text-xs text-danger">{t('term.noMatches')}</span>}
      <IconButton size="sm" label={t('term.searchPrev')} onClick={() => go('prev')}>
        <ChevronUp size={15} />
      </IconButton>
      <IconButton size="sm" label={t('term.searchNext')} onClick={() => go('next')}>
        <ChevronDown size={15} />
      </IconButton>
      <IconButton size="sm" label={t('common.close')} onClick={onClose}>
        <X size={15} />
      </IconButton>
    </div>
  )
}

export function TerminalPane({
  tabId,
  paneId,
  sessionId,
  active,
  multi,
  maximized
}: {
  tabId: string
  paneId: string
  sessionId: string
  active: boolean
  multi: boolean
  maximized: boolean
}): ReactNode {
  const hostRef = useRef<HTMLDivElement>(null)
  const session = useSessions((s) => s.sessions[sessionId])
  const isActiveTab = useSessions((s) => s.activeTabId === tabId)
  const { setActivePane, closePane } = useSessions.getState()
  const searchTick = useApp((s) => s.searchTick)
  const scheme = useApp((s) => s.settings.terminalScheme)
  useApp((s) => s.settings.theme)
  const [searchOpen, setSearchOpen] = useState(false)
  const lastTick = useRef(searchTick)

  useEffect(() => {
    const el = hostRef.current
    if (!el) return
    return attachTerminal(sessionId, el)
  }, [sessionId])

  useEffect(() => {
    if (searchTick !== lastTick.current) {
      lastTick.current = searchTick
      if (active && isActiveTab) setSearchOpen(true)
    }
  }, [searchTick, active, isActiveTab])

  if (!session) return null
  const background = terminalTheme(scheme, isDarkMode()).background

  const closeSearch = (): void => {
    setSearchOpen(false)
    clearSearch(sessionId)
    focusTerminal(sessionId)
  }

  return (
    <div
      className="relative flex h-full w-full flex-col overflow-hidden"
      style={{ background }}
      onMouseDownCapture={() => setActivePane(tabId, paneId)}
      onFocusCapture={() => setActivePane(tabId, paneId)}
    >
      {multi && <PaneHeader tabId={tabId} paneId={paneId} session={session} active={active} maximized={maximized} />}
      <div
        className="relative min-h-0 flex-1 overflow-hidden"
        onContextMenu={(e) => {
          e.preventDefault()
          void contextClick(sessionId)
        }}
      >
        <div ref={hostRef} className="absolute inset-0 pt-1.5 pl-2.5" />
        {searchOpen && <SearchBar sessionId={sessionId} onClose={closeSearch} />}
        <TerminalSuggestions session={session} active={active && isActiveTab} />
        <SessionOverlay session={session} onClose={() => void closePane(tabId, paneId)} />
      </div>
      {multi && (
        <div
          aria-hidden
          className={cx('pointer-events-none absolute inset-0 z-10 transition-shadow', active && 'shadow-[inset_0_0_0_1px_var(--accent)]')}
        />
      )}
    </div>
  )
}
