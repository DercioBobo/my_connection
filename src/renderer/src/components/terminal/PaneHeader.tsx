// The bar above each terminal of a split tab: which server it is, in which folder, maximise and close.
import { Maximize2, Minimize2, X } from 'lucide-react'
import type { ReactNode } from 'react'
import { useT } from '../../i18n'
import { HOST_COLOR_HEX } from '../../lib/hostColors'
import { focusTerminal } from '../../lib/terminalRegistry'
import { useApp } from '../../store/app'
import { sessionColor, sessionLabel, sessionTitle, useSessions, type SessionInfo } from '../../store/sessions'
import { cx, IconButton, StatusDot } from '../ui/primitives'

export function PaneHeader({
  tabId,
  paneId,
  session,
  active,
  maximized
}: {
  tabId: string
  paneId: string
  session: SessionInfo
  active: boolean
  maximized: boolean
}): ReactNode {
  const t = useT()
  useApp((s) => s.hosts) // re-render on host rename/colour change
  const { toggleMaximize, closePane } = useSessions.getState()
  const name = sessionTitle(session.target)
  const label = sessionLabel(session.target)
  const color = sessionColor(session.target)
  const hex = color ? HOST_COLOR_HEX[color] : null

  return (
    <div
      role="group"
      aria-label={t('panes.header', { name })}
      onClick={() => focusTerminal(session.id)}
      onDoubleClick={() => toggleMaximize(tabId, paneId)}
      className={cx(
        'relative flex h-8 shrink-0 cursor-default items-center gap-2 border-b border-border bg-surface pr-1 pl-3 text-xs select-none',
        active ? 'text-fg' : 'text-muted'
      )}
      // The host colour tints the active pane's bar, so a red (production) server stands out.
      style={hex && active ? { backgroundImage: `linear-gradient(${hex}26, ${hex}26)` } : undefined}
    >
      {hex && <span aria-hidden className="absolute top-0 bottom-0 left-0 w-[3px]" style={{ background: hex }} />}
      <StatusDot status={session.status} label={t(`tabs.status.${session.status}`)} />
      <span className={cx('min-w-0 shrink-0 truncate max-w-[45%]', active && 'font-semibold')} title={label}>
        {name}
      </span>
      {session.remoteTitle && (
        <span className="min-w-0 truncate font-mono text-[11px] text-muted" title={session.remoteTitle}>
          {session.remoteTitle}
        </span>
      )}
      {/* Buttons act on their own: no focus change, no double-click maximise. */}
      <div className="ml-auto flex shrink-0 items-center" onClick={(e) => e.stopPropagation()} onDoubleClick={(e) => e.stopPropagation()}>
        <IconButton
          size="sm"
          label={`${t(maximized ? 'panes.restore' : 'panes.maximize')} (Ctrl+Shift+M)`}
          aria-pressed={maximized}
          className={cx('h-6 w-6', maximized && 'bg-accent-soft text-accent')}
          onClick={() => toggleMaximize(tabId, paneId)}
        >
          {maximized ? <Minimize2 size={13} /> : <Maximize2 size={13} />}
        </IconButton>
        <IconButton size="sm" label={t('tabs.closePane')} className="h-6 w-6" onClick={() => void closePane(tabId, paneId)}>
          <X size={14} />
        </IconButton>
      </div>
    </div>
  )
}
