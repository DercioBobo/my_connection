// The Snippets page: saved commands, inserted into or run on the active session.
import { Pencil, Play, Plus, Search, SquareCode, Trash2 } from 'lucide-react'
import { useMemo, useState, type ReactNode } from 'react'
import type { Snippet } from '../../../../shared/types'
import { useT } from '../../i18n'
import { api } from '../../lib/api'
import { fuzzyScore } from '../../lib/fuzzy'
import { focusTerminal } from '../../lib/terminalRegistry'
import { activeSession, insertSnippet, runSnippet } from '../../store/actions'
import { useApp } from '../../store/app'
import { sessionTitle, useSessions } from '../../store/sessions'
import { Button, EmptyState, IconButton, Input } from '../ui/primitives'

/** Back to the terminal the snippet went to, so its result is visible. */
function toTerminal(): void {
  useApp.getState().setView('terminal')
  const s = activeSession()
  if (s) requestAnimationFrame(() => focusTerminal(s.id))
}

export function SnippetsView(): ReactNode {
  const t = useT()
  const snippets = useApp((s) => s.snippets)
  const { openSnippetEditor, confirm, removeSnippet } = useApp.getState()
  useSessions((s) => s.sessions)
  useSessions((s) => s.activeTabId)
  useSessions((s) => s.tabs)
  const [query, setQuery] = useState('')

  const session = activeSession()
  const target = session && session.status === 'connected' ? sessionTitle(session.target) : null

  const list = useMemo(() => {
    if (!query.trim()) return snippets
    return snippets
      .map((s) => ({ s, score: fuzzyScore(query, `${s.name} ${s.command}`) }))
      .filter((x) => x.score >= 0)
      .sort((a, b) => b.score - a.score)
      .map((x) => x.s)
  }, [snippets, query])

  const remove = async (s: Snippet): Promise<void> => {
    const ok = await confirm({
      title: t('snip.deleteTitle', { name: s.name }),
      body: s.command.slice(0, 200),
      confirmLabel: t('common.delete'),
      danger: true
    })
    if (!ok) return
    await api.snippets.remove(s.id)
    removeSnippet(s.id)
  }

  return (
    <div className="absolute inset-0 overflow-y-auto">
      <div className="mx-auto flex max-w-3xl flex-col gap-6 px-8 py-8">
        <header className="flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0 flex-1">
            <h1 className="text-xl font-semibold">{t('snip.title')}</h1>
            <p className="mt-1 max-w-xl text-[13px] leading-relaxed text-muted">
              {target ? t('snip.intro', { host: target }) : t('snip.introNoSession')}
            </p>
          </div>
          <Button variant="primary" onClick={() => openSnippetEditor()}>
            <Plus size={15} />
            {t('snip.new')}
          </Button>
        </header>

        {snippets.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-border-strong">
            <EmptyState icon={<SquareCode size={22} />} title={t('snip.empty.title')} body={t('snip.empty.body')}>
              <Button variant="primary" onClick={() => openSnippetEditor()}>
                <Plus size={15} />
                {t('snip.new')}
              </Button>
            </EmptyState>
          </div>
        ) : (
          <>
            <div className="relative">
              <Search size={15} className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-subtle" aria-hidden />
              <Input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder={t('snip.search')}
                aria-label={t('snip.search')}
                className="pl-9"
              />
            </div>
            <ul className="flex flex-col gap-2.5" aria-label={t('snip.title')}>
              {list.map((s) => (
                <li key={s.id} className="flex items-start gap-3 rounded-xl border border-border bg-surface p-4">
                  <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-accent-soft text-accent" aria-hidden>
                    <SquareCode size={17} />
                  </div>
                  <button
                    type="button"
                    disabled={!target}
                    onClick={() => {
                      insertSnippet(s.command)
                      toTerminal()
                    }}
                    title={target ? t('snip.insertOn', { host: target }) : t('snip.noTarget')}
                    className="min-w-0 flex-1 text-left disabled:cursor-not-allowed"
                  >
                    <span className="block truncate text-sm font-medium">{s.name}</span>
                    <code className="mt-1 line-clamp-3 block font-mono text-xs break-all whitespace-pre-wrap text-muted">{s.command}</code>
                  </button>
                  <div className="flex shrink-0 items-center gap-0.5">
                    <Button
                      size="sm"
                      variant="primary"
                      disabled={!target}
                      onClick={() => {
                        runSnippet(s.command)
                        toTerminal()
                      }}
                      aria-label={target ? `${t('snip.run')} ${t('snip.runOn', { host: target })}` : t('snip.run')}
                      title={target ? t('snip.runOn', { host: target }) : t('snip.noTarget')}
                    >
                      <Play size={12} />
                      {t('snip.run')}
                    </Button>
                    <IconButton size="sm" label={t('common.edit')} onClick={() => openSnippetEditor(s)}>
                      <Pencil size={14} />
                    </IconButton>
                    <IconButton size="sm" label={t('common.delete')} onClick={() => void remove(s)} className="hover:text-danger">
                      <Trash2 size={14} />
                    </IconButton>
                  </div>
                </li>
              ))}
              {list.length === 0 && <p className="py-6 text-center text-[13px] text-muted">{t('cmdHistory.noMatch')}</p>}
            </ul>
          </>
        )}
      </div>
    </div>
  )
}
