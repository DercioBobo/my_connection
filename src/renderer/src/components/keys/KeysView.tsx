// The key vault: private keys kept by name, reused by any number of hosts.
import { CircleAlert, KeyRound, LockKeyhole, Pencil, Plus, Trash2 } from 'lucide-react'
import { useEffect, useState, type ReactNode } from 'react'
import type { KeyEntry, KeyStatus, KeySuggestion } from '../../../../shared/types'
import { useT } from '../../i18n'
import { api } from '../../lib/api'
import { useApp } from '../../store/app'
import { Button, EmptyState, IconButton } from '../ui/primitives'

function KeyCard({ entry, usedBy, status }: { entry: KeyEntry; usedBy: number; status: KeyStatus | undefined }): ReactNode {
  const t = useT()
  const broken = status === 'missing' || status === 'unsupported' || status === 'ppkV3'

  const remove = async (): Promise<void> => {
    const ok = await useApp.getState().confirm({
      title: t('keys.deleteTitle', { name: entry.name }),
      body: usedBy > 0 ? t('keys.deleteBodyUsed', { n: usedBy }) : t('keys.deleteBody'),
      confirmLabel: t('common.delete'),
      danger: true
    })
    if (!ok) return
    const res = await api.keys.remove(entry.id)
    useApp.setState({ keys: res.keys })
    for (const h of res.hosts) useApp.getState().upsertHost(h)
  }

  return (
    <li className="flex items-start gap-3 rounded-xl border border-border bg-surface p-4">
      <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-accent-soft text-accent" aria-hidden>
        <KeyRound size={17} />
      </div>
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2">
          <span className="truncate text-sm font-medium">{entry.name}</span>
          {entry.keyType && <span className="rounded-md bg-hover px-1.5 py-0.5 font-mono text-[11px] text-muted">{entry.keyType}</span>}
          {entry.hasPassphrase && (
            <span className="flex items-center gap-1 text-[11px] text-muted" title={t('keys.passphraseSaved')}>
              <LockKeyhole size={12} />
              {t('keys.passphraseBadge')}
            </span>
          )}
        </div>
        <div className="mt-1 truncate font-mono text-xs text-muted" title={entry.path}>
          {entry.path}
        </div>
        {entry.fingerprint && <div className="mt-0.5 truncate font-mono text-[11px] text-subtle">{entry.fingerprint}</div>}
        <div className="mt-1.5 text-xs text-subtle">{usedBy === 0 ? t('keys.unused') : t('keys.usedBy', { n: usedBy })}</div>
        {broken && (
          <p className="mt-2 flex items-center gap-1.5 text-xs text-danger" role="alert">
            <CircleAlert size={13} />
            {status === 'missing' ? t('keys.missing') : t('keys.unusable')}
          </p>
        )}
      </div>
      <div className="flex shrink-0 gap-0.5">
        <IconButton label={t('common.edit')} size="sm" onClick={() => useApp.setState({ keyEditor: { initial: { id: entry.id } } })}>
          <Pencil size={14} />
        </IconButton>
        <IconButton label={t('common.delete')} size="sm" onClick={() => void remove()} className="hover:text-danger">
          <Trash2 size={14} />
        </IconButton>
      </div>
    </li>
  )
}

export function KeysView(): ReactNode {
  const t = useT()
  const keys = useApp((s) => s.keys)
  const hosts = useApp((s) => s.hosts)
  const [suggestions, setSuggestions] = useState<KeySuggestion[]>([])
  const [status, setStatus] = useState<Record<string, KeyStatus>>({})
  const add = (initial: { name?: string; path?: string } = {}): void => useApp.setState({ keyEditor: { initial } })

  // Re-check files and ~/.ssh whenever the vault changes (a key moved, was added, ...).
  useEffect(() => {
    let live = true
    void api.keys.discover().then((list) => live && setSuggestions(list))
    void Promise.all(keys.map(async (k) => [k.id, (await api.keys.inspect(k.path)).status] as const)).then(
      (pairs) => live && setStatus(Object.fromEntries(pairs))
    )
    return () => {
      live = false
    }
  }, [keys])

  const usedBy = (id: string): number => hosts.filter((h) => h.authMethod === 'key' && h.keyId === id).length

  return (
    <div className="absolute inset-0 overflow-y-auto">
      <div className="mx-auto flex max-w-3xl flex-col gap-6 px-8 py-8">
        <header className="flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0 flex-1">
            <h1 className="text-xl font-semibold">{t('keys.title')}</h1>
            <p className="mt-1 max-w-xl text-[13px] leading-relaxed text-muted">{t('keys.intro')}</p>
          </div>
          <Button variant="primary" onClick={() => add()}>
            <Plus size={15} />
            {t('keys.add')}
          </Button>
        </header>

        {keys.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-border-strong">
            <EmptyState icon={<KeyRound size={22} />} title={t('keys.empty.title')} body={t('keys.empty.body')}>
              <Button variant="primary" onClick={() => add()}>
                <Plus size={15} />
                {t('keys.add')}
              </Button>
            </EmptyState>
          </div>
        ) : (
          <ul className="flex flex-col gap-2.5" aria-label={t('keys.title')}>
            {keys.map((k) => (
              <KeyCard key={k.id} entry={k} usedBy={usedBy(k.id)} status={status[k.id]} />
            ))}
          </ul>
        )}

        {suggestions.length > 0 && (
          <section className="flex flex-col gap-2.5">
            <h2 className="text-[13px] font-semibold text-muted">{t('keys.found')}</h2>
            <ul className="flex flex-col gap-1.5">
              {suggestions.map((s) => (
                <li key={s.path} className="flex items-center gap-3 rounded-xl border border-dashed border-border-strong px-4 py-2.5">
                  <KeyRound size={15} className="shrink-0 text-subtle" aria-hidden />
                  <span className="min-w-0 flex-1 truncate font-mono text-xs text-muted" title={s.path}>
                    {s.path}
                  </span>
                  <Button size="sm" onClick={() => add({ name: s.name, path: s.path })}>
                    <Plus size={14} />
                    {t('keys.addThis')}
                  </Button>
                </li>
              ))}
            </ul>
          </section>
        )}
      </div>
    </div>
  )
}
