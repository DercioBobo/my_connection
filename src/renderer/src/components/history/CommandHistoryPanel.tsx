// Right-hand panel: the commands of the active session's host, newest first. One list: what was
// run here, plus the server shell's own history (merged in after connecting, marked "server").
// Double-click (or Enter on a focused row) inserts a command without running it; ▶ runs it; it can also become a snippet.
import { BookmarkPlus, Play, Search, Server, Trash2, X } from 'lucide-react'
import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { useT } from '../../i18n'
import { api } from '../../lib/api'
import { timeAgo } from '../../lib/format'
import { focusTerminal, pasteToTerminal } from '../../lib/terminalRegistry'
import { activeSession } from '../../store/actions'
import { useApp } from '../../store/app'
import { historyKey, useCommandHistory } from '../../store/commandHistory'
import { sessionTitle, useSessions } from '../../store/sessions'
import { SidePanel } from '../layout/SidePanel'
import { IconButton, Input } from '../ui/primitives'

/** Rows drawn at first, and added each time the end of the list is near. */
const PAGE = 100

export function CommandHistoryPanel(): ReactNode {
  const t = useT()
  // Re-render when the active tab/pane or its status changes.
  useSessions((s) => s.activeTabId)
  useSessions((s) => s.tabs)
  useSessions((s) => s.sessions)
  const enabled = useApp((s) => s.settings.commandHistory)
  const session = activeSession()
  const key = session ? historyKey(session.target) : null
  const list = useCommandHistory((s) => (key ? s.lists[key] : undefined))
  const [query, setQuery] = useState('')
  const [limit, setLimit] = useState(PAGE)
  const connected = session?.status === 'connected'

  useEffect(() => {
    if (key) void useCommandHistory.getState().load(key)
  }, [key])

  // Another host or search starts at the top again.
  useEffect(() => setLimit(PAGE), [key, query])

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase()
    return (list ?? []).filter((e) => !q || e.command.toLowerCase().includes(q))
  }, [list, query])

  const insert = (command: string): void => {
    if (!session) return
    pasteToTerminal(session.id, command)
    focusTerminal(session.id)
  }

  const run = (command: string): void => {
    if (!session || !connected) return
    api.ssh.write(session.id, command + '\r')
    focusTerminal(session.id)
  }

  const clearAll = async (): Promise<void> => {
    if (!key || !session) return
    const ok = await useApp.getState().confirm({
      title: t('cmdHistory.clearTitle', { host: sessionTitle(session.target) }),
      body: t('cmdHistory.clearBody'),
      confirmLabel: t('history.clear'),
      danger: true
    })
    if (ok) await useCommandHistory.getState().clear(key)
  }

  return (
    <SidePanel panel="history" label={t('cmdHistory.title')}>
      {!session ? (
        <p className="px-4 py-6 text-center text-[13px] text-muted">{t('cmdHistory.noSession')}</p>
      ) : (
        <>
          <div className="relative px-3 pb-2">
            <Search
              size={14}
              className="pointer-events-none absolute top-1/2 left-6 -translate-y-[calc(50%+4px)] text-subtle"
              aria-hidden
            />
            <Input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={t('cmdHistory.search')}
              aria-label={t('cmdHistory.search')}
              className="h-8 pl-8 text-[13px]"
            />
          </div>
          {!enabled && <p className="mx-3 mb-2 rounded-lg bg-surface-2 p-2.5 text-xs text-muted">{t('cmdHistory.disabled')}</p>}
          {!list ? null : shown.length === 0 ? (
            <p className="px-4 py-6 text-center text-[13px] leading-relaxed text-muted">
              {query.trim() ? t('cmdHistory.noMatch') : t('cmdHistory.empty')}
            </p>
          ) : (
            <ul
              key={key}
              className="min-h-0 flex-1 overflow-y-auto px-2 pb-2"
              aria-label={t('cmdHistory.title')}
              onScroll={(e) => {
                const el = e.currentTarget
                if (limit < shown.length && el.scrollHeight - el.scrollTop - el.clientHeight < 600) setLimit(limit + PAGE)
              }}
            >
              {shown.slice(0, limit).map((e) => (
                <li key={e.id} className="group relative">
                  <button
                    type="button"
                    onDoubleClick={() => insert(e.command)}
                    // Keyboard and screen-reader activation has no click count: it inserts straight away.
                    onClick={(ev) => ev.detail === 0 && insert(e.command)}
                    title={t('cmdHistory.insert')}
                    className="flex w-full flex-col gap-0.5 rounded-lg px-2 py-1.5 text-left transition-colors select-none hover:bg-hover focus:bg-hover"
                  >
                    <span className="line-clamp-2 font-mono text-xs break-all text-fg">{e.command}</span>
                    {e.fromServer ? (
                      <span className="flex items-center gap-1 text-[11px] text-subtle" title={t('cmdHistory.fromServerHint')}>
                        <Server size={10} aria-hidden />
                        {t('cmdHistory.fromServer')}
                      </span>
                    ) : (
                      <span className="text-[11px] text-subtle">{timeAgo(e.at, t)}</span>
                    )}
                  </button>
                  <div
                    className="pointer-events-none invisible absolute inset-y-0 right-0 flex items-center rounded-r-lg pr-1 pl-6 group-focus-within:visible group-hover:visible [&>button]:pointer-events-auto"
                    style={{ background: 'linear-gradient(to right, transparent, var(--hover) 20px)' }}
                  >
                    <IconButton size="sm" label={t('cmdHistory.run')} disabled={!connected} onClick={() => run(e.command)}>
                      <Play size={13} />
                    </IconButton>
                    <IconButton
                      size="sm"
                      label={t('cmdHistory.toSnippet')}
                      onClick={() => useApp.getState().openSnippetEditor({ name: e.command.slice(0, 60), command: e.command })}
                    >
                      <BookmarkPlus size={13} />
                    </IconButton>
                    <IconButton
                      size="sm"
                      label={t('cmdHistory.remove')}
                      onClick={() => key && void useCommandHistory.getState().remove(key, e.id)}
                      className="hover:text-danger"
                    >
                      <X size={13} />
                    </IconButton>
                  </div>
                </li>
              ))}
            </ul>
          )}
          <div className="mt-auto flex shrink-0 items-center justify-between gap-2 border-t border-border px-3 py-2">
            <p className="text-[11px] leading-snug text-subtle">{t('cmdHistory.privacy')}</p>
            {(list?.length ?? 0) > 0 && (
              <IconButton size="sm" label={t('cmdHistory.clear')} onClick={() => void clearAll()} className="hover:text-danger">
                <Trash2 size={14} />
              </IconButton>
            )}
          </div>
        </>
      )}
    </SidePanel>
  )
}
