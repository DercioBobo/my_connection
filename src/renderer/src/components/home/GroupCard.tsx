import { ChevronRight, Folder } from 'lucide-react'
import type { ReactNode } from 'react'
import type { Host } from '../../../../shared/types'
import { useT } from '../../i18n'
import { HOST_COLOR_HEX } from '../../lib/hostColors'
import { OsLogo } from '../../lib/osLogos'
import { useSessions } from '../../store/sessions'

/** A group on the home screen: its name, how many hosts, how many are connected now. Opens the group. */
export function GroupCard({ name, hosts, onOpen }: { name: string; hosts: Host[]; onOpen(): void }): ReactNode {
  const t = useT()
  const connected = useSessions(
    (s) =>
      new Set(
        Object.values(s.sessions)
          .filter((x) => x.status === 'connected' && hosts.some((h) => h.id === x.target.hostId))
          .map((x) => x.target.hostId)
      ).size
  )
  const shown = hosts.slice(0, 6)
  return (
    <button
      type="button"
      onClick={onOpen}
      aria-label={t('home.openGroup', { name, n: hosts.length })}
      className="group flex items-center gap-3 rounded-xl border border-border bg-surface py-3 pr-3 pl-4 text-left transition-colors hover:border-border-strong hover:bg-surface-2"
    >
      <div aria-hidden className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-accent-soft text-accent">
        <Folder size={17} />
      </div>
      <div className="min-w-0 flex-1">
        <div className="truncate text-sm font-medium">{name}</div>
        <div className="mt-0.5 flex items-center gap-2 text-xs text-muted">
          <span>{hosts.length === 1 ? t('home.hostCountOne') : t('home.hostCount', { n: hosts.length })}</span>
          {connected > 0 && (
            <span className="flex items-center gap-1 text-success">
              <span aria-hidden className="h-1.5 w-1.5 rounded-full bg-success" />
              {t('home.connectedCount', { n: connected })}
            </span>
          )}
        </div>
        <div aria-hidden className="mt-1.5 flex items-center gap-1 text-muted">
          {shown.map((h) =>
            h.os ? (
              <span key={h.id} className="flex h-4 w-4 items-center justify-center">
                <OsLogo os={h.os} size={13} />
              </span>
            ) : (
              <span key={h.id} className="mx-[3px] h-2.5 w-2.5 rounded-full" style={{ background: HOST_COLOR_HEX[h.color] }} />
            )
          )}
          {hosts.length > shown.length && <span className="text-[11px] text-subtle">+{hosts.length - shown.length}</span>}
        </div>
      </div>
      <ChevronRight size={16} className="shrink-0 text-subtle transition-transform group-hover:translate-x-0.5" />
    </button>
  )
}
