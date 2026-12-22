import { CircleAlert, Info, X } from 'lucide-react'
import type { ReactNode } from 'react'
import { useT } from '../../i18n'
import { useApp } from '../../store/app'

export function Toasts(): ReactNode {
  const t = useT()
  const toasts = useApp((s) => s.toasts)
  const dismiss = useApp((s) => s.dismissToast)
  // Kept clear of the host editor panel on the right, so its Save button stays visible.
  const panelOpen = useApp((s) => !!s.hostEditor && !s.hostEditor.quick)
  return (
    <div
      aria-live="polite"
      className="pointer-events-none fixed bottom-4 z-[70] flex w-80 flex-col gap-2"
      style={{ right: panelOpen ? 'min(536px, calc(100vw - 336px))' : '1rem' }}
    >
      {toasts.map((x) => (
        <div
          key={x.id}
          role={x.kind === 'error' ? 'alert' : 'status'}
          className="animate-in pointer-events-auto flex items-start gap-2.5 rounded-xl border border-border bg-elevated px-3.5 py-3 text-[13px] shadow-[var(--shadow)]"
        >
          {x.kind === 'error' ? (
            <CircleAlert size={16} className="mt-px shrink-0 text-danger" />
          ) : (
            <Info size={16} className="mt-px shrink-0 text-accent" />
          )}
          <span className="flex-1 leading-snug">{x.text}</span>
          <button type="button" aria-label={t('common.close')} onClick={() => dismiss(x.id)} className="rounded text-subtle hover:text-fg">
            <X size={14} />
          </button>
        </div>
      ))}
    </div>
  )
}
