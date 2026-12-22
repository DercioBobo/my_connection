// Port forwarding rules: what each one does, whether it runs now, and start/stop.
import { Cable, Copy, Loader2, MoreHorizontal, Pencil, Play, Plus, Square, Trash2 } from 'lucide-react'
import { useState, type ReactNode } from 'react'
import type { ForwardRule, ForwardStatus } from '../../../../shared/types'
import { errorText, useT } from '../../i18n'
import { useApp } from '../../store/app'
import { deleteForward, forwardName, startForward, stopForward, useForwards } from '../../store/forwards'
import { Menu } from '../ui/Menu'
import { Button, cx, EmptyState, IconButton } from '../ui/primitives'

const DOT: Record<ForwardStatus['state'], string> = {
  stopped: 'bg-subtle',
  waiting: 'bg-warning pulse',
  starting: 'bg-warning pulse',
  active: 'bg-success',
  error: 'bg-danger'
}

function Route({ rule, port }: { rule: ForwardRule; port?: number }): ReactNode {
  const t = useT()
  const listen = `${rule.bindHost}:${port ?? rule.bindPort}`
  if (rule.type === 'dynamic')
    return (
      <span>
        {t('fwd.route.socks')} <code className="font-mono text-fg">{listen}</code>
      </span>
    )
  const dest = `${rule.destHost}:${rule.destPort}`
  return rule.type === 'local' ? (
    <span>
      <code className="font-mono text-fg">{listen}</code> {t('fwd.route.thisPc')} → <code className="font-mono text-fg">{dest}</code>{' '}
      {t('fwd.route.fromServer')}
    </span>
  ) : (
    <span>
      <code className="font-mono text-fg">{listen}</code> {t('fwd.route.onServer')} → <code className="font-mono text-fg">{dest}</code>{' '}
      {t('fwd.route.fromPc')}
    </span>
  )
}

function RuleRow({ rule }: { rule: ForwardRule }): ReactNode {
  const t = useT()
  const status = useForwards((s) => s.status[rule.id]) ?? { id: rule.id, state: 'stopped' as const, connections: 0 }
  const host = useApp((s) => s.hosts.find((h) => h.id === rule.hostId))
  const toast = useApp((s) => s.toast)
  const openEditor = useForwards((s) => s.openEditor)
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null)
  const running = status.state !== 'stopped' && status.state !== 'error'
  const name = forwardName(rule)
  const address = `${rule.bindHost}:${status.port ?? rule.bindPort}`

  const stateText =
    status.state === 'active'
      ? status.connections > 0
        ? t('fwd.state.activeConns', { n: status.connections })
        : t('fwd.state.active')
      : t(`fwd.state.${status.state}`)

  return (
    <li
      aria-label={name}
      className="flex items-start gap-3 rounded-xl border border-border bg-surface p-4"
      onContextMenu={(e) => {
        e.preventDefault()
        setMenu({ x: e.clientX, y: e.clientY })
      }}
    >
      <div aria-hidden className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-accent-soft text-accent">
        <Cable size={17} />
      </div>
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2">
          <span className="truncate text-sm font-medium">{name}</span>
          <span className="rounded-md bg-hover px-1.5 py-0.5 text-[11px] font-medium text-muted">{t(`fwd.type.${rule.type}`)}</span>
          {rule.autoStart && <span className="text-[11px] text-subtle">{t('fwd.autoBadge')}</span>}
        </div>
        <div className="mt-1 truncate text-xs text-muted">
          <Route rule={rule} port={status.port} />
        </div>
        <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
          <span className="flex items-center gap-1.5" role="status" aria-label={`${name}: ${stateText}`}>
            <span aria-hidden className={cx('h-2 w-2 rounded-full', DOT[status.state])} />
            <span className={cx(status.state === 'error' ? 'text-danger' : status.state === 'active' ? 'text-success' : 'text-muted')}>
              {stateText}
            </span>
          </span>
          <span className="text-subtle">· {t('fwd.via', { host: host?.name ?? '?' })}</span>
        </div>
        {status.error && (
          <p role="alert" className={cx('mt-1 text-xs', status.state === 'error' ? 'text-danger' : 'text-warning')}>
            {status.state === 'active' ? t('fwd.lastFailed', { why: errorText(t, status.error) }) : errorText(t, status.error)}
          </p>
        )}
      </div>
      {status.state === 'active' && rule.type !== 'remote' && (
        <IconButton
          size="sm"
          label={t('fwd.copyAddress', { address })}
          onClick={() => void navigator.clipboard.writeText(address).then(() => toast('info', t('fwd.copied', { address })))}
        >
          <Copy size={14} />
        </IconButton>
      )}
      {running ? (
        <Button size="sm" onClick={() => void stopForward(rule)} aria-label={`${t('fwd.stop')} ${name}`}>
          {status.state === 'starting' ? <Loader2 size={13} className="animate-spin" /> : <Square size={12} />}
          {t('fwd.stop')}
        </Button>
      ) : (
        <Button size="sm" variant="primary" onClick={() => void startForward(rule)} aria-label={`${t('fwd.start')} ${name}`}>
          <Play size={12} />
          {t('fwd.start')}
        </Button>
      )}
      <IconButton
        size="sm"
        label={t('common.more')}
        onClick={(e) => {
          const r = e.currentTarget.getBoundingClientRect()
          setMenu({ x: r.left - 140, y: r.bottom + 4 })
        }}
      >
        <MoreHorizontal size={15} />
      </IconButton>
      {menu && (
        <Menu
          x={menu.x}
          y={menu.y}
          onClose={() => setMenu(null)}
          items={[
            { label: t('common.edit'), icon: <Pencil size={14} />, onSelect: () => openEditor({ ...rule }) },
            { label: t('common.delete'), icon: <Trash2 size={14} />, danger: true, onSelect: () => void deleteForward(rule) }
          ]}
        />
      )}
    </li>
  )
}

export function ForwardsView(): ReactNode {
  const t = useT()
  const rules = useForwards((s) => s.rules)
  const openEditor = useForwards((s) => s.openEditor)
  const hosts = useApp((s) => s.hosts)
  const hostName = (id: string): string => hosts.find((h) => h.id === id)?.name ?? ''
  const sorted = [...rules].sort(
    (a, b) => hostName(a.hostId).localeCompare(hostName(b.hostId)) || forwardName(a).localeCompare(forwardName(b))
  )

  return (
    <div className="absolute inset-0 overflow-y-auto">
      <div className="mx-auto flex max-w-3xl flex-col gap-6 px-8 py-8">
        <header className="flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0 flex-1">
            <h1 className="text-xl font-semibold">{t('fwd.title')}</h1>
            <p className="mt-1 max-w-xl text-[13px] leading-relaxed text-muted">{t('fwd.intro')}</p>
          </div>
          <Button variant="primary" onClick={() => openEditor()} disabled={hosts.length === 0}>
            <Plus size={15} />
            {t('fwd.new')}
          </Button>
        </header>
        {rules.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-border-strong">
            <EmptyState icon={<Cable size={22} />} title={t('fwd.empty')} body={hosts.length ? t('fwd.emptyBody') : t('fwd.emptyNoHosts')}>
              {hosts.length > 0 && (
                <Button variant="primary" onClick={() => openEditor()}>
                  <Plus size={15} />
                  {t('fwd.new')}
                </Button>
              )}
            </EmptyState>
          </div>
        ) : (
          <ul aria-label={t('fwd.title')} className="flex flex-col gap-2">
            {sorted.map((r) => (
              <RuleRow key={r.id} rule={r} />
            ))}
          </ul>
        )}
      </div>
    </div>
  )
}
