import { Fingerprint, KeyRound, LockKeyhole, ShieldAlert, ShieldQuestion } from 'lucide-react'
import { useState, type ReactNode } from 'react'
import type { PromptRequest } from '../../../../shared/types'
import { useT } from '../../i18n'
import { usePrompts } from '../../store/prompts'
import { Dialog } from '../ui/Dialog'
import { Button, Input } from '../ui/primitives'

function FingerprintBox({ label, keyType, value, tone }: { label: string; keyType?: string; value: string; tone?: 'old' | 'new' }): ReactNode {
  return (
    <div className="flex flex-col gap-1">
      <span className="text-xs font-medium text-muted">{label}</span>
      <code
        className={
          'selectable rounded-lg border px-3 py-2 font-mono text-[12.5px] break-all ' +
          (tone === 'new' ? 'border-danger/50 bg-danger-soft text-fg' : 'border-border bg-surface text-fg')
        }
      >
        {keyType && <span className="mr-2 text-subtle">{keyType}</span>}
        {value}
      </code>
    </div>
  )
}

function SecretPrompt({ req }: { req: Extract<PromptRequest, { kind: 'password' | 'passphrase' }> }): ReactNode {
  const t = useT()
  const respond = usePrompts((s) => s.respond)
  const [value, setValue] = useState('')
  const [remember, setRemember] = useState(false)
  const cancel = (): void => respond(req.id, { kind: 'secret', value: null, remember: false })
  const submit = (): void => respond(req.id, { kind: 'secret', value, remember: req.canRemember && remember })
  const title = req.kind === 'password' ? t('prompt.password.title', { target: req.target }) : t('prompt.passphrase.title')

  return (
    <Dialog
      title={title}
      icon={req.kind === 'password' ? <LockKeyhole size={18} /> : <KeyRound size={18} />}
      onClose={cancel}
      closeOnBackdrop={false}
      footer={
        <>
          <Button onClick={cancel}>{t('common.cancel')}</Button>
          <Button variant="primary" onClick={submit}>
            {t('common.continue')}
          </Button>
        </>
      }
    >
      <form
        className="flex flex-col gap-3"
        onSubmit={(e) => {
          e.preventDefault()
          submit()
        }}
      >
        {req.kind === 'passphrase' && <p className="text-[13px] break-all text-muted">{t('prompt.passphrase.body', { target: req.target })}</p>}
        {req.retry && (
          <p role="alert" className="text-[13px] text-danger">
            {t('prompt.wrong')}
          </p>
        )}
        <Input type="password" data-autofocus value={value} onChange={(e) => setValue(e.target.value)} aria-label={title} autoComplete="off" />
        {req.canRemember && (
          <label className="flex items-center gap-2 text-[13px] text-muted">
            <input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} className="h-4 w-4 accent-[var(--accent)]" />
            {t('prompt.remember')}
          </label>
        )}
      </form>
    </Dialog>
  )
}

function KbdPrompt({ req }: { req: Extract<PromptRequest, { kind: 'keyboard-interactive' }> }): ReactNode {
  const t = useT()
  const respond = usePrompts((s) => s.respond)
  const [answers, setAnswers] = useState<string[]>(() => req.prompts.map(() => ''))
  const cancel = (): void => respond(req.id, { kind: 'answers', answers: null })
  const submit = (): void => respond(req.id, { kind: 'answers', answers })

  return (
    <Dialog
      title={req.name || t('prompt.kbd.title')}
      icon={<ShieldQuestion size={18} />}
      onClose={cancel}
      closeOnBackdrop={false}
      footer={
        <>
          <Button onClick={cancel}>{t('common.cancel')}</Button>
          <Button variant="primary" onClick={submit}>
            {t('common.continue')}
          </Button>
        </>
      }
    >
      <form
        className="flex flex-col gap-3"
        onSubmit={(e) => {
          e.preventDefault()
          submit()
        }}
      >
        <p className="text-xs text-subtle">{t('prompt.kbd.subtitle', { target: req.target })}</p>
        {req.instructions && <p className="text-[13px] whitespace-pre-wrap text-muted">{req.instructions}</p>}
        {req.prompts.map((p, i) => (
          <label key={i} className="flex flex-col gap-1.5">
            <span className="text-[13px] font-medium text-muted">{p.prompt.trim() || '…'}</span>
            <Input
              type={p.echo ? 'text' : 'password'}
              data-autofocus={i === 0 ? true : undefined}
              value={answers[i]}
              autoComplete={/code|token|otp|verification/i.test(p.prompt) ? 'one-time-code' : 'off'}
              onChange={(e) => setAnswers((prev) => prev.map((a, j) => (j === i ? e.target.value : a)))}
            />
          </label>
        ))}
        <button type="submit" hidden />
      </form>
    </Dialog>
  )
}

function HostKeyNew({ req }: { req: Extract<PromptRequest, { kind: 'hostkey-new' }> }): ReactNode {
  const t = useT()
  const respond = usePrompts((s) => s.respond)
  const reject = (): void => respond(req.id, { kind: 'hostkey', accept: false })
  return (
    <Dialog
      title={t('prompt.hostNew.title')}
      icon={<Fingerprint size={18} />}
      onClose={reject}
      closeOnBackdrop={false}
      width="max-w-lg"
      footer={
        <>
          <Button onClick={reject} data-autofocus>
            {t('common.cancel')}
          </Button>
          <Button variant="primary" onClick={() => respond(req.id, { kind: 'hostkey', accept: true })}>
            {t('prompt.hostNew.trust')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        <p className="text-[13px] leading-relaxed text-muted">{t('prompt.hostNew.body', { host: req.hostPort })}</p>
        {req.otherKnownTypes.length > 0 && (
          <p className="rounded-lg bg-danger-soft p-3 text-[13px] text-fg">{t('prompt.hostNew.otherTypes', { types: req.otherKnownTypes.join(', ') })}</p>
        )}
        <FingerprintBox label={t('prompt.fingerprint')} keyType={req.keyType} value={req.fingerprint} />
      </div>
    </Dialog>
  )
}

function HostKeyChanged({ req }: { req: Extract<PromptRequest, { kind: 'hostkey-changed' }> }): ReactNode {
  const t = useT()
  const respond = usePrompts((s) => s.respond)
  const close = (): void => respond(req.id, { kind: 'hostkey', accept: false })
  return (
    <Dialog
      title={t('prompt.hostChanged.title')}
      tone="danger"
      icon={<ShieldAlert size={18} />}
      onClose={close}
      closeOnBackdrop={false}
      width="max-w-lg"
      footer={
        <Button variant="primary" onClick={close} data-autofocus>
          {t('common.close')}
        </Button>
      }
    >
      <div className="flex flex-col gap-3" role="alert">
        <p className="text-[13px] leading-relaxed text-fg">{t('prompt.hostChanged.body', { host: req.hostPort })}</p>
        <FingerprintBox label={t('prompt.hostChanged.old')} keyType={req.keyType} value={req.oldFingerprint} />
        <FingerprintBox label={t('prompt.hostChanged.new')} keyType={req.keyType} value={req.newFingerprint} tone="new" />
        <p className="text-xs leading-relaxed text-muted">{t('prompt.hostChanged.next')}</p>
      </div>
    </Dialog>
  )
}

export function PromptDialog(): ReactNode {
  const req = usePrompts((s) => s.queue[0])
  if (!req) return null
  switch (req.kind) {
    case 'hostkey-new':
      return <HostKeyNew key={req.id} req={req} />
    case 'hostkey-changed':
      return <HostKeyChanged key={req.id} req={req} />
    case 'password':
    case 'passphrase':
      return <SecretPrompt key={req.id} req={req} />
    case 'keyboard-interactive':
      return <KbdPrompt key={req.id} req={req} />
  }
}
