import { Cable, Copy, KeyRound, Lock, MoreHorizontal, Pencil, Plug, ShieldCheck, Trash2, UserRoundKey } from 'lucide-react'
import { useState, type ReactNode } from 'react'
import type { AuthMethod, Host } from '../../../../shared/types'
import { useT } from '../../i18n'
import { timeAgo } from '../../lib/format'
import { HOST_COLOR_HEX } from '../../lib/hostColors'
import { OS_LOGOS, OsLogo } from '../../lib/osLogos'
import { connectHost, deleteHost, duplicateHost } from '../../store/actions'
import { useApp } from '../../store/app'
import { useForwards } from '../../store/forwards'
import { Menu } from '../ui/Menu'

const AUTH_ICON: Record<AuthMethod, ReactNode> = {
  password: <Lock size={13} />,
  key: <KeyRound size={13} />,
  agent: <UserRoundKey size={13} />,
  'keyboard-interactive': <ShieldCheck size={13} />
}

export function HostCard({ host }: { host: Host }): ReactNode {
  const t = useT()
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null)
  const openHostEditor = useApp((s) => s.openHostEditor)
  const color = HOST_COLOR_HEX[host.color]
  const target = `${host.username}@${host.address}${host.port !== 22 ? `:${host.port}` : ''}`

  const openMenu = (x: number, y: number): void => setMenu({ x, y })

  return (
    <div
      role="button"
      tabIndex={0}
      aria-label={`${host.name}, ${target}${host.os ? `, ${OS_LOGOS[host.os].name}` : ''}. ${t('home.connectHint')}`}
      onDoubleClick={() => connectHost(host)}
      onKeyDown={(e) => {
        if (e.key === 'Enter') connectHost(host)
        if (e.key === 'F2' || (e.key === 'e' && !e.ctrlKey)) openHostEditor({ ...host })
        if (e.key === 'Delete') void deleteHost(host)
        if (e.key === 'ContextMenu' || (e.shiftKey && e.key === 'F10')) {
          e.preventDefault()
          const r = e.currentTarget.getBoundingClientRect()
          openMenu(r.right - 180, r.bottom)
        }
      }}
      onContextMenu={(e) => {
        e.preventDefault()
        openMenu(e.clientX, e.clientY)
      }}
      title={t('home.connectHint')}
      className="group relative flex cursor-default items-center gap-3 overflow-hidden rounded-xl border border-border bg-surface py-3 pr-2 pl-4 transition-colors hover:border-border-strong hover:bg-surface-2"
    >
      <span aria-hidden className="absolute top-0 bottom-0 left-0 w-1" style={{ background: color }} />
      {host.os ? (
        // The system found on the last connection; the host colour stays on the left edge.
        <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-surface-2 text-fg" title={OS_LOGOS[host.os].name}>
          <OsLogo os={host.os} size={19} />
        </div>
      ) : (
        <div
          aria-hidden
          className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-[13px] font-semibold"
          style={{ background: `${color}1f`, color }}
        >
          {host.name.slice(0, 2).toUpperCase()}
        </div>
      )}
      <div className="min-w-0 flex-1">
        <div className="truncate text-sm font-medium">{host.name}</div>
        <div className="flex items-center gap-1.5 truncate text-xs text-muted">
          <span className="text-subtle">{AUTH_ICON[host.authMethod]}</span>
          <span className="truncate font-mono">{target}</span>
        </div>
        <div className="mt-0.5 truncate text-[11px] text-subtle">
          {host.lastConnectedAt ? t('home.lastConnected', { when: timeAgo(host.lastConnectedAt, t) }) : t('home.never')}
        </div>
      </div>
      <button
        type="button"
        aria-label={`${t('common.connect')} ${host.name}`}
        title={t('common.connect')}
        onClick={() => connectHost(host)}
        className="flex h-8 w-8 items-center justify-center rounded-lg text-muted opacity-0 transition-opacity group-hover:opacity-100 hover:bg-accent-soft hover:text-accent focus-visible:opacity-100"
      >
        <Plug size={15} />
      </button>
      <button
        type="button"
        aria-label={t('common.more')}
        title={t('common.more')}
        onClick={(e) => {
          const r = e.currentTarget.getBoundingClientRect()
          openMenu(r.left - 140, r.bottom + 4)
        }}
        className="flex h-8 w-8 items-center justify-center rounded-lg text-muted hover:bg-hover hover:text-fg"
      >
        <MoreHorizontal size={16} />
      </button>
      {menu && (
        <Menu
          x={menu.x}
          y={menu.y}
          onClose={() => setMenu(null)}
          items={[
            { label: t('common.connect'), icon: <Plug size={14} />, onSelect: () => connectHost(host) },
            { label: t('common.edit'), icon: <Pencil size={14} />, onSelect: () => openHostEditor({ ...host }) },
            { label: t('common.duplicate'), icon: <Copy size={14} />, onSelect: () => void duplicateHost(host) },
            {
              label: t('fwd.newForHost'),
              icon: <Cable size={14} />,
              onSelect: () => useForwards.getState().openEditor({ hostId: host.id })
            },
            { label: t('common.delete'), icon: <Trash2 size={14} />, danger: true, onSelect: () => void deleteHost(host) }
          ]}
        />
      )}
    </div>
  )
}
