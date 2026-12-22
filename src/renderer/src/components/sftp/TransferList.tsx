import { ArrowDown, ArrowLeftRight, ArrowUp, Check, CircleAlert, X } from 'lucide-react'
import type { ReactNode } from 'react'
import { errorText, useT } from '../../i18n'
import { api } from '../../lib/api'
import { formatBytes } from '../../lib/format'
import { useTransfers } from '../../store/transfers'
import { IconButton } from '../ui/primitives'

export function TransferList(): ReactNode {
  const t = useT()
  const list = useTransfers((s) => s.list)
  const clearFinished = useTransfers((s) => s.clearFinished)
  if (list.length === 0) return null
  const hasFinished = list.some((x) => x.state !== 'running')

  return (
    <section aria-label={t('sftp.transfers')} className="mt-2 max-h-56 overflow-y-auto border-t border-border px-3 py-2">
      <div className="mb-1.5 flex items-center justify-between">
        <h3 className="text-xs font-semibold text-muted">{t('sftp.transfers')}</h3>
        {hasFinished && (
          <button type="button" onClick={clearFinished} className="rounded px-1 text-xs text-accent hover:underline">
            {t('sftp.clearDone')}
          </button>
        )}
      </div>
      <ul className="flex flex-col gap-2">
        {list.map((x) => {
          const pct = x.total > 0 ? Math.min(100, Math.round((x.transferred / x.total) * 100)) : x.state === 'done' ? 100 : 0
          return (
            <li key={x.id} className="flex flex-col gap-1">
              <div className="flex items-center gap-1.5 text-xs">
                {x.direction === 'upload' ? (
                  <ArrowUp size={12} className="text-subtle" />
                ) : x.direction === 'copy' ? (
                  <ArrowLeftRight size={12} className="text-subtle" />
                ) : (
                  <ArrowDown size={12} className="text-subtle" />
                )}
                <span className="min-w-0 flex-1 truncate" title={x.name}>
                  {x.name}
                </span>
                {x.state === 'running' && (
                  <>
                    <span className="text-subtle tabular-nums">{pct}%</span>
                    <IconButton size="sm" className="h-5 w-5" label={t('sftp.cancelTransfer')} onClick={() => void api.sftp.cancel(x.id)}>
                      <X size={12} />
                    </IconButton>
                  </>
                )}
                {x.state === 'done' && (
                  <span className="flex items-center gap-1 text-success">
                    <Check size={12} />
                    {t('sftp.state.done')}
                  </span>
                )}
                {x.state === 'cancelled' && <span className="text-subtle">{t('sftp.state.cancelled')}</span>}
                {x.state === 'error' && (
                  <span className="flex items-center gap-1 text-danger" title={errorText(t, x.error)}>
                    <CircleAlert size={12} />
                    {t('sftp.state.error')}
                  </span>
                )}
              </div>
              {x.state === 'running' && (
                <div
                  className="h-1 overflow-hidden rounded-full bg-hover"
                  role="progressbar"
                  aria-valuenow={pct}
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-label={`${x.direction === 'upload' ? t('sftp.uploading') : x.direction === 'copy' ? t('sftp.copying') : t('sftp.downloading')} ${x.name}`}
                >
                  <div className="h-full rounded-full bg-accent transition-[width]" style={{ width: `${pct}%` }} />
                </div>
              )}
              {x.state === 'running' && (
                <span className="text-[11px] text-subtle tabular-nums">
                  {formatBytes(x.transferred)} / {formatBytes(x.total)}
                </span>
              )}
              {x.state === 'error' && <span className="text-[11px] text-danger">{errorText(t, x.error)}</span>}
            </li>
          )
        })}
      </ul>
    </section>
  )
}
