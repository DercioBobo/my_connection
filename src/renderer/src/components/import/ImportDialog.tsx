import { FileDown, Loader2 } from 'lucide-react'
import { useEffect, useState, type ReactNode } from 'react'
import type { ImportPreview } from '../../../../shared/types'
import { useT, type TranslationKey } from '../../i18n'
import { api } from '../../lib/api'
import { useApp } from '../../store/app'
import { Dialog } from '../ui/Dialog'
import { Button } from '../ui/primitives'

export function ImportDialog(): ReactNode {
  const t = useT()
  const { setImport, setHosts, toast } = useApp.getState()
  const [preview, setPreview] = useState<ImportPreview | null>(null)
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [busy, setBusy] = useState(false)
  const close = (): void => setImport(false)

  useEffect(() => {
    void api.importSsh.preview().then((p) => {
      setPreview(p)
      setSelected(new Set(p.candidates.filter((c) => !c.duplicate).map((c) => c.alias)))
    })
  }, [])

  const toggle = (alias: string): void =>
    setSelected((prev) => {
      const next = new Set(prev)
      if (next.has(alias)) next.delete(alias)
      else next.add(alias)
      return next
    })

  const commit = async (): Promise<void> => {
    if (!preview) return
    setBusy(true)
    try {
      const chosen = preview.candidates.filter((c) => selected.has(c.alias)).map(({ duplicate: _d, ...rest }) => rest)
      const added = await api.importSsh.commit(chosen)
      setHosts([...useApp.getState().hosts, ...added])
      toast('info', t('import.done', { count: added.length }))
      close()
    } catch {
      toast('error', t('error.generic'))
    } finally {
      setBusy(false)
    }
  }

  const all = preview?.candidates ?? []
  const allSelected = all.length > 0 && all.every((c) => selected.has(c.alias))

  return (
    <Dialog
      title={t('import.title')}
      icon={<FileDown size={18} />}
      onClose={close}
      width="max-w-2xl"
      footer={
        <>
          <Button onClick={close}>{t('common.cancel')}</Button>
          <Button variant="primary" disabled={busy || selected.size === 0} onClick={() => void commit()}>
            {t('import.confirm', { count: selected.size })}
          </Button>
        </>
      }
    >
      {!preview ? (
        <p className="flex items-center gap-2 text-[13px] text-muted">
          <Loader2 size={14} className="animate-spin" />
          {t('import.loading', { path: '~/.ssh/config' })}
        </p>
      ) : !preview.found ? (
        <p className="text-[13px] text-muted">{t('import.notFound', { path: preview.path })}</p>
      ) : all.length === 0 ? (
        <p className="text-[13px] text-muted">{t('import.none')}</p>
      ) : (
        <div className="flex flex-col gap-3">
          <p className="text-[13px] text-muted">{t('import.intro')}</p>
          <div className="overflow-hidden rounded-xl border border-border bg-surface">
            <table className="w-full text-left text-[13px]">
              <thead className="bg-surface-2 text-xs text-muted">
                <tr>
                  <th className="w-10 px-3 py-2">
                    <input
                      type="checkbox"
                      aria-label={t('import.selectAll')}
                      checked={allSelected}
                      onChange={() => setSelected(allSelected ? new Set() : new Set(all.map((c) => c.alias)))}
                      className="h-4 w-4 accent-[var(--accent)]"
                    />
                  </th>
                  <th className="px-2 py-2 font-medium">{t('host.name')}</th>
                  <th className="px-2 py-2 font-medium">{t('host.address')}</th>
                  <th className="px-2 py-2 font-medium">{t('host.auth')}</th>
                </tr>
              </thead>
              <tbody>
                {all.map((c) => (
                  <tr key={c.alias} className="border-t border-border/70">
                    <td className="px-3 py-2">
                      <input
                        type="checkbox"
                        aria-label={c.alias}
                        checked={selected.has(c.alias)}
                        onChange={() => toggle(c.alias)}
                        className="h-4 w-4 accent-[var(--accent)]"
                      />
                    </td>
                    <td className="px-2 py-2 font-medium">
                      {c.alias}
                      {c.duplicate && <span className="ml-2 rounded bg-hover px-1.5 py-0.5 text-[11px] font-normal text-muted">{t('import.duplicate')}</span>}
                    </td>
                    <td className="px-2 py-2 font-mono text-xs">
                      {c.username}@{c.address}
                      {c.port !== 22 && `:${c.port}`}
                    </td>
                    <td className="max-w-48 truncate px-2 py-2 text-xs text-muted" title={c.keyPath}>
                      {t(`host.auth.${c.authMethod}` as TranslationKey)}
                      {c.keyPath && <span className="block truncate font-mono text-[11px] text-subtle">{c.keyPath}</span>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {preview.skipped.length > 0 && <p className="text-xs text-subtle">{t('import.skipped', { items: preview.skipped.join('; ') })}</p>}
        </div>
      )}
    </Dialog>
  )
}
