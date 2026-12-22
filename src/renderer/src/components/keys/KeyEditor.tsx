// Add or edit a key in the vault: a name, the file, and optionally its passphrase (saved encrypted).
import { CircleAlert, CircleCheck, FolderOpen, KeyRound, LockKeyhole } from 'lucide-react'
import { useEffect, useId, useState, type ReactNode } from 'react'
import type { KeyCheck } from '../../../../shared/types'
import { errorText, useT } from '../../i18n'
import { api } from '../../lib/api'
import { useApp } from '../../store/app'
import { Dialog } from '../ui/Dialog'
import { Button, Field, Input } from '../ui/primitives'

export function fileName(path: string): string {
  return path.split(/[\\/]/).pop() ?? path
}

/** One line saying what the file is, or what is wrong with it. */
export function KeyCheckLine({ check, path }: { check: KeyCheck | null; path: string }): ReactNode {
  const t = useT()
  if (!check) return null
  const ok = check.status === 'ok' || check.status === 'needsPassphrase'
  const text =
    check.status === 'ok'
      ? t('keys.check.ok')
      : check.status === 'needsPassphrase'
        ? t('keys.check.needsPassphrase')
        : check.status === 'badPassphrase'
          ? t('error.keyBadPassphrase')
          : check.status === 'missing'
            ? errorText(t, { code: 'keyNotFound', params: { path } })
            : check.status === 'ppkV3'
              ? errorText(t, { code: 'keyPpkUnsupported', params: { path } })
              : errorText(t, { code: 'keyUnsupported', params: { path } })
  return (
    <div className={ok ? 'flex gap-2 text-xs text-muted' : 'flex gap-2 text-xs text-danger'} role={ok ? undefined : 'alert'}>
      {check.status === 'ok' ? (
        <CircleCheck size={14} className="mt-px shrink-0 text-success" />
      ) : check.status === 'needsPassphrase' ? (
        <LockKeyhole size={14} className="mt-px shrink-0" />
      ) : (
        <CircleAlert size={14} className="mt-px shrink-0" />
      )}
      <span className="min-w-0">
        {text}
        {check.fingerprint && (
          <span className="mt-0.5 block font-mono text-[11px] break-all text-subtle">
            {check.keyType} {check.fingerprint}
          </span>
        )}
      </span>
    </div>
  )
}

export function KeyEditor(): ReactNode {
  const t = useT()
  const uid = useId()
  const editor = useApp((s) => s.keyEditor)
  const keys = useApp((s) => s.keys)
  const encryptionAvailable = useApp((s) => s.encryptionAvailable)
  const { toast } = useApp.getState()
  const initial = editor?.initial ?? {}
  const existing = initial.id ? keys.find((k) => k.id === initial.id) : undefined

  const [name, setName] = useState(initial.name ?? existing?.name ?? '')
  const [path, setPath] = useState(initial.path ?? existing?.path ?? '')
  const [passphrase, setPassphrase] = useState('')
  const [forget, setForget] = useState(false)
  const [check, setCheck] = useState<KeyCheck | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)

  const close = (): void => useApp.setState({ keyEditor: null })

  // Check the file as the user picks it (and the passphrase as they type it).
  useEffect(() => {
    const p = path.trim()
    if (!p) return setCheck(null)
    let live = true
    const timer = window.setTimeout(() => {
      void api.keys.inspect(p, passphrase || undefined).then((c) => live && setCheck(c))
    }, 250)
    return () => {
      live = false
      window.clearTimeout(timer)
    }
  }, [path, passphrase])

  const browse = async (): Promise<void> => {
    const picked = await api.app.pickKeyFile()
    if (!picked) return
    setPath(picked)
    if (!name.trim()) setName(fileName(picked))
    setError(null)
  }

  const save = async (): Promise<void> => {
    if (!path.trim()) return setError(t('host.err.keyPath'))
    setSaving(true)
    try {
      const res = await api.keys.save({
        id: existing?.id,
        name: name.trim() || fileName(path.trim()),
        path: path.trim(),
        passphrase: forget ? '' : passphrase && encryptionAvailable ? passphrase : undefined
      })
      if (!res.ok) return setError(errorText(t, res.error))
      useApp.setState((s) => ({
        keys: s.keys.some((k) => k.id === res.value.id) ? s.keys.map((k) => (k.id === res.value.id ? res.value : k)) : [...s.keys, res.value]
      }))
      toast('info', t('keys.saved'))
      close()
    } finally {
      setSaving(false)
    }
  }

  return (
    <Dialog
      title={existing ? t('keys.edit') : t('keys.add')}
      icon={<KeyRound size={18} />}
      onClose={close}
      width="max-w-lg"
      closeOnBackdrop={false}
      footer={
        <>
          <Button onClick={close}>{t('common.cancel')}</Button>
          <Button variant="primary" onClick={() => void save()} disabled={saving}>
            {t('common.save')}
          </Button>
        </>
      }
    >
      <form
        className="flex flex-col gap-4"
        onSubmit={(e) => {
          e.preventDefault()
          void save()
        }}
      >
        <Field label={t('keys.file')} htmlFor={`${uid}-path`} error={error ?? undefined}>
          <div className="flex gap-2">
            <Input
              id={`${uid}-path`}
              data-autofocus={!path ? true : undefined}
              value={path}
              onChange={(e) => {
                setPath(e.target.value)
                setError(null)
              }}
              placeholder={t('host.keyPathPlaceholder')}
              invalid={!!error}
              spellCheck={false}
              className="font-mono text-[13px]"
            />
            <Button onClick={() => void browse()}>
              <FolderOpen size={15} />
              {t('common.browse')}
            </Button>
          </div>
        </Field>
        <KeyCheckLine check={check} path={path.trim()} />
        <Field label={t('keys.name')} htmlFor={`${uid}-name`}>
          <Input
            id={`${uid}-name`}
            data-autofocus={path ? true : undefined}
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder={path ? fileName(path) : t('keys.namePlaceholder')}
            maxLength={100}
          />
        </Field>
        <Field
          label={`${t('host.passphrase')} (${t('common.optional')})`}
          htmlFor={`${uid}-pp`}
          hint={
            !encryptionAvailable
              ? t('keys.noEncryption')
              : existing?.hasPassphrase
                ? t('keys.passphraseSaved')
                : t('keys.passphraseHint')
          }
        >
          <Input
            id={`${uid}-pp`}
            type="password"
            autoComplete="new-password"
            value={passphrase}
            disabled={forget}
            placeholder={existing?.hasPassphrase ? '••••••••' : ''}
            onChange={(e) => setPassphrase(e.target.value)}
          />
          {existing?.hasPassphrase && (
            <label className="flex cursor-pointer items-center gap-2 pt-1 text-[13px] text-muted">
              <input type="checkbox" checked={forget} onChange={(e) => setForget(e.target.checked)} className="h-4 w-4 accent-[var(--accent)]" />
              {t('host.forgetPassphrase')}
            </label>
          )}
        </Field>
        <p className="text-xs text-subtle">{t('keys.pathOnly')}</p>
        <button type="submit" hidden />
      </form>
    </Dialog>
  )
}
