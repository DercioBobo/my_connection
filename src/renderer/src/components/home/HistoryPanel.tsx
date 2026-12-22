// Right-hand panel on Home: every successful connection, newest first. Click to connect again.
import { History, X, Zap } from 'lucide-react'
import type { ReactNode } from 'react'
import type { HistoryEntry } from '../../../../shared/types'
import { useT } from '../../i18n'
import { api } from '../../lib/api'
import { timeAgo } from '../../lib/format'
import { HOST_COLOR_HEX } from '../../lib/hostColors'
import { connectHost } from '../../store/actions'
import { useApp } from '../../store/app'
import { IconButton } from '../ui/primitives'

function targetOf(e: HistoryEntry): string {
  return `${e.username}@${e.address}${e.port !== 22 ? `:${e.port}` : ''}`
}

export function HistoryPanel(): ReactNode {
  const t = useT()
  const history = useApp((s) => s.history)
  const hosts = useApp((s) => s.hosts)

  const open = (e: HistoryEntry): void => {
    const host = e.hostId ? hosts.find((h) => h.id === e.hostId) : undefined
    if (host) return connectHost(host)
    // Not a saved host: secrets were never kept, so ask again in the quick-connect dialog.
    useApp.getState().openHostEditor(
      {
        address: e.address,
        port: e.port,
        username: e.username,
        authMethod: e.authMethod ?? 'password',
        keyPath: e.keyPath
      },
      { quick: true }
    )
  }

  const clear = async (): Promise<void> => {
    const ok = await useApp.getState().confirm({
      title: t('history.clearTitle'),
      body: t('history.clearBody'),
      confirmLabel: t('history.clear'),
      danger: true
    })
    if (ok) useApp.setState({ history: await api.history.clear() })
  }

  return (
    <aside aria-label={t('history.title')} className="hidden w-72 shrink-0 flex-col border-l border-border bg-surface lg:flex">
      <div className="flex h-12 shrink-0 items-center justify-between px-4">
        <h2 className="flex items-center gap-2 text-[13px] font-semibold text-muted">
          <History size={15} aria-hidden />
          {t('history.title')}
        </h2>
        {history.length > 0 && (
          <button
            type="button"
            onClick={() => void clear()}
            className="rounded-md px-2 py-1 text-xs text-accent transition-colors hover:bg-hover"
          >
            {t('history.clear')}
          </button>
        )}
      </div>

      {history.length === 0 ? (
        <p className="px-4 pt-2 text-[13px] leading-relaxed text-subtle">{t('history.empty')}</p>
      ) : (
        <ul className="min-h-0 flex-1 overflow-y-auto px-2 pb-3">
          {history.map((e) => {
            const host = e.hostId ? hosts.find((h) => h.id === e.hostId) : undefined
            const target = targetOf(e)
            return (
              <li key={e.id} className="group relative">
                <button
                  type="button"
                  onClick={() => open(e)}
                  title={t('history.connect', { target })}
                  className="flex w-full items-center gap-3 rounded-lg py-2 pr-8 pl-2 text-left transition-colors hover:bg-hover"
                >
                  {host ? (
                    <span aria-hidden className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: HOST_COLOR_HEX[host.color] }} />
                  ) : (
                    <Zap size={12} aria-hidden className="shrink-0 text-subtle" />
                  )}
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[13px] font-medium">{host ? host.name : target}</span>
                    <span className="block truncate text-xs text-subtle">
                      {host ? target : t('history.quick')} · {timeAgo(e.at, t)}
                    </span>
                  </span>
                </button>
                <IconButton
                  label={t('history.remove')}
                  size="sm"
                  onClick={() => void api.history.remove(e.id).then((list) => useApp.setState({ history: list }))}
                  className="absolute top-1/2 right-1 -translate-y-1/2 opacity-0 group-focus-within:opacity-100 group-hover:opacity-100"
                >
                  <X size={13} />
                </IconButton>
              </li>
            )
          })}
        </ul>
      )}
    </aside>
  )
}
