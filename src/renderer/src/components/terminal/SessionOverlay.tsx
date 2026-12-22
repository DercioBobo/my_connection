import { CircleAlert, Loader2, Pencil, RotateCw, Save, WifiOff, X } from 'lucide-react'
import { useEffect, useState, type ReactNode } from 'react'
import { errorText, useT } from '../../i18n'
import { useApp } from '../../store/app'
import { MAX_RETRIES, sessionLabel, useSessions, type SessionInfo } from '../../store/sessions'
import { Button } from '../ui/primitives'

function useNow(active: boolean): number {
  const [now, setNow] = useState(Date.now())
  useEffect(() => {
    if (!active) return
    setNow(Date.now())
    const id = window.setInterval(() => setNow(Date.now()), 250)
    return () => window.clearInterval(id)
  }, [active])
  return now
}

function Bar({ tone, icon, children, actions }: { tone: 'info' | 'warn'; icon: ReactNode; children: ReactNode; actions: ReactNode }): ReactNode {
  return (
    <div
      role="status"
      className="animate-in absolute right-3 bottom-3 left-3 z-20 flex flex-wrap items-center gap-3 rounded-xl border border-border bg-elevated px-4 py-2.5 shadow-[var(--shadow)]"
    >
      <span className={tone === 'warn' ? 'text-warning' : 'text-accent'}>{icon}</span>
      <div className="min-w-48 flex-1 text-[13px] text-fg">{children}</div>
      <div className="flex shrink-0 gap-2">{actions}</div>
    </div>
  )
}

export function SessionOverlay({ session, onClose }: { session: SessionInfo; onClose: () => void }): ReactNode {
  const t = useT()
  const { reconnectNow, cancelRetry, dismissSaveOffer } = useSessions.getState()
  const openHostEditor = useApp((s) => s.openHostEditor)
  const hosts = useApp((s) => s.hosts)
  const now = useNow(!!session.retry && session.status === 'disconnected')
  const target = sessionLabel(session.target)
  const host = session.target.hostId ? hosts.find((h) => h.id === session.target.hostId) : undefined

  const q = session.target.quick
  const alreadySaved =
    !!q && hosts.some((h) => h.address.toLowerCase() === q.address.toLowerCase() && h.port === q.port && h.username === q.username)
  if (session.status === 'connected' && session.offerSave && q && !alreadySaved) {
    return (
      <div className="animate-in absolute top-3 right-3 z-20 flex items-center gap-3 rounded-xl border border-border bg-elevated py-2 pr-2 pl-4 shadow-[var(--shadow)]">
        <span className="text-[13px]">{t('quick.saveOffer', { target })}</span>
        <Button
          size="sm"
          variant="primary"
          onClick={() => {
            dismissSaveOffer(session.id)
            openHostEditor({
              name: q.address,
              address: q.address,
              port: q.port,
              username: q.username,
              authMethod: q.authMethod ?? 'password',
              keyPath: q.keyPath ?? ''
            })
          }}
        >
          <Save size={14} />
          {t('quick.saveHost')}
        </Button>
        <Button size="sm" variant="ghost" onClick={() => dismissSaveOffer(session.id)}>
          {t('quick.dismiss')}
        </Button>
      </div>
    )
  }

  if (session.status === 'connecting') {
    if (session.reconnecting) {
      return (
        <Bar
          tone="info"
          icon={<Loader2 size={16} className="animate-spin" />}
          actions={
            <Button size="sm" onClick={() => cancelRetry(session.id)}>
              {t('common.cancel')}
            </Button>
          }
        >
          {t('term.reconnecting', { target })}
          {session.retry && (
            <span className="ml-1 text-muted">
              ({session.retry.attempt}/{MAX_RETRIES})
            </span>
          )}
        </Bar>
      )
    }
    return (
      <div className="pointer-events-none absolute inset-0 z-20 flex items-center justify-center">
        <div className="animate-in flex items-center gap-3 rounded-xl border border-border bg-elevated px-4 py-3 text-[13px] shadow-[var(--shadow)]">
          <Loader2 size={16} className="animate-spin text-accent" />
          {t('term.connecting', { target })}
        </div>
      </div>
    )
  }

  if (session.status !== 'disconnected') return null

  if (session.retry) {
    const seconds = Math.max(0, Math.ceil((session.retry.at - now) / 1000))
    return (
      <Bar
        tone="warn"
        icon={<WifiOff size={16} />}
        actions={
          <>
            <Button size="sm" variant="primary" onClick={() => reconnectNow(session.id)}>
              <RotateCw size={14} />
              {t('term.reconnectNow')}
            </Button>
            <Button size="sm" onClick={() => cancelRetry(session.id)}>
              {t('common.cancel')}
            </Button>
          </>
        }
      >
        <strong className="font-medium">{t('term.lost')}</strong>{' '}
        {t('term.retryIn', { seconds, attempt: session.retry.attempt, max: MAX_RETRIES })}
        <div className="text-xs text-muted">{t('term.newShellNote')}</div>
      </Bar>
    )
  }

  if (!session.everConnected) {
    return (
      <div className="absolute inset-0 z-20 flex items-center justify-center p-6">
        <div role="alert" className="animate-in flex max-w-lg flex-col gap-3 rounded-2xl border border-border bg-elevated p-5 shadow-[var(--shadow)]">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-danger-soft text-danger">
              <CircleAlert size={17} />
            </div>
            <h3 className="text-sm font-semibold">{t('term.failed')}</h3>
            <span className="truncate font-mono text-xs text-muted">{target}</span>
          </div>
          <p className="selectable text-[13px] leading-relaxed text-fg">{errorText(t, session.error)}</p>
          <div className="flex flex-wrap justify-end gap-2">
            {host && (
              <Button size="sm" onClick={() => openHostEditor({ ...host })}>
                <Pencil size={14} />
                {t('term.editHost')}
              </Button>
            )}
            <Button size="sm" onClick={onClose}>
              <X size={14} />
              {t('term.closePane')}
            </Button>
            <Button size="sm" variant="primary" onClick={() => reconnectNow(session.id)}>
              <RotateCw size={14} />
              {t('term.reconnect')}
            </Button>
          </div>
        </div>
      </div>
    )
  }

  const lost = session.unexpected || session.error
  return (
    <Bar
      tone={lost ? 'warn' : 'info'}
      icon={lost ? <WifiOff size={16} /> : <CircleAlert size={16} />}
      actions={
        <>
          <Button size="sm" variant="primary" onClick={() => reconnectNow(session.id)}>
            <RotateCw size={14} />
            {t('term.reconnect')}
          </Button>
          <Button size="sm" onClick={onClose}>
            {t('term.closePane')}
          </Button>
        </>
      }
    >
      {lost ? (
        <>
          <strong className="font-medium">{t('term.lost')}</strong> {session.error && errorText(t, session.error)}{' '}
          {session.gaveUp && t('term.retryGaveUp', { max: MAX_RETRIES })}
        </>
      ) : (
        <strong className="font-medium">{t('term.ended')}</strong>
      )}
      <div className="text-xs text-muted">{t('term.newShellNote')}</div>
    </Bar>
  )
}
