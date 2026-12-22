import { CircleHelp, TriangleAlert } from 'lucide-react'
import type { ReactNode } from 'react'
import { useT } from '../../i18n'
import { useApp } from '../../store/app'
import { Dialog } from '../ui/Dialog'
import { Button } from '../ui/primitives'

export function ConfirmDialog(): ReactNode {
  const t = useT()
  const req = useApp((s) => s.confirmReq)
  const resolve = useApp((s) => s.resolveConfirm)
  if (!req) return null
  return (
    <Dialog
      title={req.title}
      tone={req.danger ? 'danger' : 'default'}
      icon={req.danger ? <TriangleAlert size={18} /> : <CircleHelp size={18} />}
      onClose={() => resolve(false)}
      footer={
        <>
          <Button onClick={() => resolve(false)}>{t('common.cancel')}</Button>
          <Button variant={req.danger ? 'danger' : 'primary'} onClick={() => resolve(true)} data-autofocus>
            {req.confirmLabel}
          </Button>
        </>
      }
    >
      <p className="text-[13px] leading-relaxed text-muted">{req.body}</p>
      {req.preview && (
        <pre className="selectable mt-3 max-h-48 overflow-auto rounded-lg border border-border bg-surface p-3 font-mono text-xs whitespace-pre-wrap text-fg">
          {req.preview}
        </pre>
      )}
    </Dialog>
  )
}
