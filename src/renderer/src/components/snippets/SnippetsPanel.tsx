// Snippets beside the terminal: double-click (or Enter on a focused row) inserts without running;
// ▶ runs it on the active session.
import { Pencil, Play, Plus, Search } from 'lucide-react'
import { useMemo, useState, type ReactNode } from 'react'
import { useT } from '../../i18n'
import { focusTerminal } from '../../lib/terminalRegistry'
import { activeSession, insertSnippet, runSnippet } from '../../store/actions'
import { useApp } from '../../store/app'
import { useSessions } from '../../store/sessions'
import { SidePanel } from '../layout/SidePanel'
import { IconButton, Input } from '../ui/primitives'

export function SnippetsPanel(): ReactNode {
  const t = useT()
  useSessions((s) => s.activeTabId)
  useSessions((s) => s.tabs)
  useSessions((s) => s.sessions)
  const snippets = useApp((s) => s.snippets)
  const openSnippetEditor = useApp((s) => s.openSnippetEditor)
  const [query, setQuery] = useState('')
  const session = activeSession()
  const connected = session?.status === 'connected'

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase()
    return snippets.filter((s) => !q || s.name.toLowerCase().includes(q) || s.command.toLowerCase().includes(q))
  }, [snippets, query])

  const back = (): void => {
    if (session) focusTerminal(session.id)
  }

  return (
    <SidePanel panel="snippets" label={t('snip.title')}>
      <div className="relative px-3 pb-2">
        <Search size={14} className="pointer-events-none absolute top-1/2 left-6 -translate-y-[calc(50%+4px)] text-subtle" aria-hidden />
        <Input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={t('snip.search')}
          aria-label={t('snip.search')}
          className="h-8 pl-8 text-[13px]"
        />
      </div>
      {shown.length === 0 ? (
        <p className="px-4 py-6 text-center text-[13px] leading-relaxed text-muted">
          {query.trim() ? t('cmdHistory.noMatch') : t('snip.empty.body')}
        </p>
      ) : (
        <ul className="min-h-0 flex-1 overflow-y-auto px-2 pb-2" aria-label={t('snip.title')}>
          {shown.map((s) => (
            <li key={s.id} className="group relative">
              <button
                type="button"
                disabled={!connected}
                onDoubleClick={() => {
                  insertSnippet(s.command)
                  back()
                }}
                onClick={(ev) => {
                  if (ev.detail !== 0) return
                  insertSnippet(s.command)
                  back()
                }}
                title={t('cmdHistory.insert')}
                className="flex w-full flex-col gap-0.5 rounded-lg px-2 py-1.5 text-left transition-colors select-none hover:bg-hover focus:bg-hover disabled:cursor-not-allowed"
              >
                <span className="truncate text-[13px] text-fg">{s.name}</span>
                <span className="line-clamp-2 font-mono text-[11px] break-all text-subtle">{s.command}</span>
              </button>
              <div
                className="pointer-events-none invisible absolute inset-y-0 right-0 flex items-center rounded-r-lg pr-1 pl-6 group-focus-within:visible group-hover:visible [&>button]:pointer-events-auto"
                style={{ background: 'linear-gradient(to right, transparent, var(--hover) 20px)' }}
              >
                <IconButton
                  size="sm"
                  label={t('snip.run')}
                  disabled={!connected}
                  onClick={() => {
                    runSnippet(s.command)
                    back()
                  }}
                >
                  <Play size={13} />
                </IconButton>
                <IconButton size="sm" label={t('common.edit')} onClick={() => openSnippetEditor(s)}>
                  <Pencil size={13} />
                </IconButton>
              </div>
            </li>
          ))}
        </ul>
      )}
      <div className="mt-auto flex shrink-0 justify-end border-t border-border px-3 py-2">
        <button
          type="button"
          onClick={() => openSnippetEditor()}
          className="flex h-7 items-center gap-1.5 rounded-lg px-2 text-xs font-medium text-muted hover:bg-hover hover:text-fg"
        >
          <Plus size={13} />
          {t('snip.new')}
        </button>
      </div>
    </SidePanel>
  )
}
