import { X } from 'lucide-react'
import { useEffect, useRef, type ReactNode } from 'react'
import { useT } from '../../i18n'
import { cx, IconButton } from './primitives'

const FOCUSABLE =
  'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'

/**
 * Modal dialog on a solid surface, focus trap, Esc to close and
 * focus restored to the previously focused element.
 * variant 'sheet': a panel docked to the right edge, full height, with a close button.
 */
export function Dialog({
  title,
  onClose,
  children,
  footer,
  width = 'max-w-md',
  tone = 'default',
  icon,
  closeOnBackdrop = true,
  variant = 'center',
  subtitle
}: {
  title: string
  onClose: () => void
  children: ReactNode
  footer?: ReactNode
  width?: string
  tone?: 'default' | 'danger'
  icon?: ReactNode
  closeOnBackdrop?: boolean
  variant?: 'center' | 'sheet'
  subtitle?: ReactNode
}): ReactNode {
  const t = useT()
  const sheet = variant === 'sheet'
  const ref = useRef<HTMLDivElement>(null)
  const onCloseRef = useRef(onClose)
  onCloseRef.current = onClose

  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null
    const node = ref.current
    const first = node?.querySelector<HTMLElement>('[data-autofocus]') ?? node?.querySelector<HTMLElement>(FOCUSABLE)
    first?.focus()
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') {
        e.preventDefault()
        e.stopPropagation()
        onCloseRef.current()
      } else if (e.key === 'Tab' && node) {
        const items = Array.from(node.querySelectorAll<HTMLElement>(FOCUSABLE)).filter((el) => el.offsetParent !== null)
        if (items.length === 0) return
        const firstEl = items[0]
        const lastEl = items[items.length - 1]
        if (e.shiftKey && document.activeElement === firstEl) {
          e.preventDefault()
          lastEl.focus()
        } else if (!e.shiftKey && document.activeElement === lastEl) {
          e.preventDefault()
          firstEl.focus()
        }
      }
    }
    node?.addEventListener('keydown', onKey)
    return () => {
      node?.removeEventListener('keydown', onKey)
      if (previous?.isConnected) previous.focus()
    }
  }, [])

  return (
    <div
      className={cx('fixed inset-0 z-50 flex bg-black/25 dark:bg-black/45', sheet ? 'justify-end' : 'items-center justify-center p-6')}
      onMouseDown={(e) => {
        if (closeOnBackdrop && e.target === e.currentTarget) onClose()
      }}
    >
      <div
        ref={ref}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className={cx(
          'flex w-full flex-col overflow-hidden border-border bg-surface shadow-[var(--shadow-lg)]',
          sheet ? 'slide-in h-full border-l' : 'animate-in max-h-full rounded-2xl border',
          width
        )}
      >
        <div className={cx('flex items-start gap-3 px-5 pt-5 pb-3', sheet && 'border-b border-border/60 pb-4')}>
          {icon && (
            <div
              className={cx(
                'flex h-9 w-9 shrink-0 items-center justify-center rounded-xl',
                tone === 'danger' ? 'bg-danger-soft text-danger' : 'bg-accent-soft text-accent'
              )}
            >
              {icon}
            </div>
          )}
          <div className="min-w-0 flex-1">
            <h2 className={cx('text-[15px] leading-snug font-semibold', !subtitle && 'pt-1.5')}>{title}</h2>
            {subtitle && <div className="truncate text-xs text-muted">{subtitle}</div>}
          </div>
          {sheet && (
            <IconButton label={t('common.close')} size="sm" onClick={onClose}>
              <X size={16} />
            </IconButton>
          )}
        </div>
        <div className={cx('min-h-0 flex-1 overflow-y-auto px-5 pb-4', sheet && 'pt-4')}>{children}</div>
        {footer && <div className="flex justify-end gap-2 border-t border-border/60 px-5 py-3">{footer}</div>}
      </div>
    </div>
  )
}
