// The server keys the user accepted (their own known_hosts), with the saved hosts each one
// belongs to. Removing one means the next connection asks to confirm the fingerprint again.
import { Copy, Search, ShieldCheck, Trash2 } from 'lucide-react'
import { useMemo, useState, type ReactNode } from 'react'
import type { KnownHost } from '../../../../shared/types'
import { useT } from '../../i18n'
import { api } from '../../lib/api'
import { formatDate } from '../../lib/format'
import { fuzzyScore } from '../../lib/fuzzy'
import { OsLogo } from '../../lib/osLogos'
import { useApp } from '../../store/app'
import { Button, EmptyState, IconButton, Input } from '../ui/primitives'

export function KnownHostsView(): ReactNode {
  const t = useT()
  const lang = useApp((s) => s.settings.language)
  const knownHosts = useApp((s) => s.knownHosts)
  const hosts = useApp((s) => s.hosts)
  const { confirm, setKnownHosts, toast } = useApp.getState()
  const [query, setQuery] = useState('')

  /** Saved hosts at each address:port. */
  const owners = useMemo(() => {
    const map = new Map<string, typeof hosts>()
    for (const h of hosts) {
      const key = `${h.address}:${h.port}`
      map.set(key, [...(map.get(key) ?? []), h])
    }
    return map
  }, [hosts])

  const list = useMemo(() => {
    const sorted = [...knownHosts].sort((a, b) => a.hostPort.localeCompare(b.hostPort))
    if (!query.trim()) return sorted
    const text = (k: KnownHost): string =>
      `${k.hostPort} ${(owners.get(k.hostPort) ?? []).map((h) => h.name).join(' ')} ${k.keyType} ${k.fingerprint}`
    return sorted.filter((k) => fuzzyScore(query, text(k)) >= 0)
  }, [knownHosts, owners, query])

  const remove = async (k: KnownHost): Promise<void> => {
    const ok = await confirm({
      title: t('settings.removeKnownTitle', { host: k.hostPort }),
      body: t('settings.removeKnownBody'),
      confirmLabel: t('settings.removeKnown'),
      danger: true
    })
    if (ok) setKnownHosts(await api.knownHosts.remove(k.hostPort, k.keyType))
  }

  const copy = (k: KnownHost): void => {
    void navigator.clipboard.writeText(k.fingerprint).then(() => toast('info', t('known.copied')))
  }

  return (
    <div className="absolute inset-0 overflow-y-auto">
      <div className="mx-auto flex max-w-3xl flex-col gap-6 px-8 py-8">
        <header>
          <h1 className="text-xl font-semibold">{t('settings.knownHosts')}</h1>
          <p className="mt-1 max-w-xl text-[13px] leading-relaxed text-muted">{t('known.intro')}</p>
        </header>

        {knownHosts.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-border-strong">
            <EmptyState icon={<ShieldCheck size={22} />} title={t('settings.knownHostsEmpty')} body={t('known.emptyBody')} />
          </div>
        ) : (
          <>
            <div className="relative">
              <Search size={15} className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-subtle" aria-hidden />
              <Input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder={t('known.search')}
                aria-label={t('known.search')}
                className="pl-9"
              />
            </div>
            {list.length === 0 ? (
              <p className="py-6 text-center text-sm text-muted">{t('home.noResults', { query })}</p>
            ) : (
              <ul aria-label={t('settings.knownHosts')} className="flex flex-col gap-2">
                {list.map((k) => {
                  const used = owners.get(k.hostPort) ?? []
                  const os = used.find((h) => h.os)?.os
                  return (
                    <li
                      key={`${k.hostPort}|${k.keyType}`}
                      className="flex items-start gap-3 rounded-xl border border-border bg-surface p-4"
                    >
                      <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-accent-soft text-accent">
                        {os ? <OsLogo os={os} size={18} /> : <ShieldCheck size={17} aria-hidden />}
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="truncate font-mono text-sm font-medium">{k.hostPort}</span>
                          <span className="rounded-md bg-hover px-1.5 py-0.5 font-mono text-[11px] text-muted">{k.keyType}</span>
                        </div>
                        <div className="selectable mt-1 truncate font-mono text-[11px] text-subtle" title={k.fingerprint}>
                          {k.fingerprint}
                        </div>
                        <div className="mt-1.5 truncate text-xs text-subtle">
                          {used.length ? t('known.usedBy', { names: used.map((h) => h.name).join(', ') }) : t('known.notSaved')}
                          {' · '}
                          {t('known.added', { when: formatDate(k.addedAt, lang) })}
                        </div>
                      </div>
                      <IconButton size="sm" label={t('known.copy')} onClick={() => copy(k)}>
                        <Copy size={14} />
                      </IconButton>
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => void remove(k)}
                        aria-label={`${t('settings.removeKnown')} ${k.hostPort}`}
                      >
                        <Trash2 size={13} />
                        {t('settings.removeKnown')}
                      </Button>
                    </li>
                  )
                })}
              </ul>
            )}
            <p className="text-xs text-subtle">{t('settings.knownHostsHint')}</p>
          </>
        )}
      </div>
    </div>
  )
}
