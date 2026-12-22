// Create or edit a port forwarding rule, in a centred dialog.
import { Cable } from 'lucide-react'
import { useId, useState, type ReactNode } from 'react'
import type { ForwardType } from '../../../../shared/types'
import { useT } from '../../i18n'
import { useApp } from '../../store/app'
import { saveForward, useForwards } from '../../store/forwards'
import { Dialog } from '../ui/Dialog'
import { Button, Field, Input, Segmented } from '../ui/primitives'

const LOOPBACK = /^(127\.\d+\.\d+\.\d+|localhost|::1)$/i
const DEFAULT_PORT: Record<ForwardType, string> = { local: '8080', remote: '8080', dynamic: '1080' }

function portOk(v: string): boolean {
  const n = Number(v)
  return /^\d+$/.test(v) && n >= 1 && n <= 65535
}

export function ForwardEditor(): ReactNode {
  const t = useT()
  const uid = useId()
  const initial = useForwards((s) => s.editor) ?? {}
  const closeEditor = useForwards((s) => s.closeEditor)
  const hosts = useApp((s) => s.hosts)
  const sortedHosts = [...hosts].sort((a, b) => a.name.localeCompare(b.name))
  const [hostId, setHostId] = useState(initial.hostId ?? sortedHosts[0]?.id ?? '')
  const [type, setType] = useState<ForwardType>(initial.type ?? 'local')
  const [label, setLabel] = useState(initial.label ?? '')
  const [bindHost, setBindHost] = useState(initial.bindHost ?? '127.0.0.1')
  const [bindPort, setBindPort] = useState(initial.bindPort ? String(initial.bindPort) : DEFAULT_PORT[initial.type ?? 'local'])
  const [destHost, setDestHost] = useState(initial.destHost ?? (initial.type === 'remote' ? '127.0.0.1' : 'localhost'))
  const [destPort, setDestPort] = useState(initial.destPort ? String(initial.destPort) : '')
  const [autoStart, setAutoStart] = useState(initial.autoStart ?? false)
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [saving, setSaving] = useState(false)

  const changeType = (next: ForwardType): void => {
    // Untouched defaults follow the type.
    if (bindPort === DEFAULT_PORT[type]) setBindPort(DEFAULT_PORT[next])
    if (next === 'remote' && destHost === 'localhost') setDestHost('127.0.0.1')
    if (next === 'local' && destHost === '127.0.0.1') setDestHost('localhost')
    setType(next)
  }

  const save = async (): Promise<void> => {
    const e: Record<string, string> = {}
    if (!hostId) e.host = t('fwd.err.host')
    if (!portOk(bindPort)) e.bindPort = t('fwd.err.port')
    if (!bindHost.trim()) e.bindHost = t('fwd.err.address')
    if (type !== 'dynamic') {
      if (!destHost.trim()) e.destHost = t('fwd.err.address')
      if (!portOk(destPort)) e.destPort = t('fwd.err.port')
    }
    setErrors(e)
    if (Object.keys(e).length) return
    setSaving(true)
    const ok = await saveForward({
      id: initial.id,
      hostId,
      type,
      label: label.trim(),
      bindHost: bindHost.trim(),
      bindPort: Number(bindPort),
      destHost: type === 'dynamic' ? '' : destHost.trim(),
      destPort: type === 'dynamic' ? 0 : Number(destPort),
      autoStart
    })
    setSaving(false)
    if (ok) closeEditor()
  }

  const where = type === 'remote' ? t('fwd.onServer') : t('fwd.onThisPc')
  const exposed = !LOOPBACK.test(bindHost.trim()) && bindHost.trim() !== ''

  return (
    <Dialog
      title={initial.id ? t('fwd.edit') : t('fwd.new')}
      icon={<Cable size={18} />}
      onClose={closeEditor}
      width="max-w-xl"
      closeOnBackdrop={false}
      footer={
        <>
          <Button onClick={closeEditor}>{t('common.cancel')}</Button>
          <Button variant="primary" onClick={() => void save()} disabled={saving}>
            {t('common.save')}
          </Button>
        </>
      }
    >
      <form
        className="flex flex-col gap-4"
        onSubmit={(ev) => {
          ev.preventDefault()
          void save()
        }}
      >
        <Field label={t('fwd.host')} htmlFor={`${uid}-host`} error={errors.host} hint={t('fwd.hostHint')}>
          <select
            id={`${uid}-host`}
            value={hostId}
            onChange={(ev) => setHostId(ev.target.value)}
            className="h-9 rounded-lg border border-border bg-surface px-3 text-sm text-fg focus:border-accent"
          >
            {sortedHosts.length === 0 && <option value="">{t('fwd.noHosts')}</option>}
            {sortedHosts.map((h) => (
              <option key={h.id} value={h.id}>
                {h.name} ({h.username}@{h.address})
              </option>
            ))}
          </select>
        </Field>

        <div className="flex flex-col gap-1.5">
          <span className="text-[13px] font-medium text-muted">{t('fwd.type')}</span>
          <Segmented
            fill
            label={t('fwd.type')}
            value={type}
            onChange={changeType}
            options={[
              { value: 'local', label: t('fwd.type.local') },
              { value: 'remote', label: t('fwd.type.remote') },
              { value: 'dynamic', label: t('fwd.type.dynamic') }
            ]}
          />
          <p className="text-xs leading-relaxed text-subtle">{t(`fwd.type.${type}Hint`)}</p>
        </div>

        <div className="grid grid-cols-[1fr_8rem] gap-3">
          <Field label={t('fwd.bindHost', { where })} htmlFor={`${uid}-bh`} error={errors.bindHost}>
            <Input
              id={`${uid}-bh`}
              value={bindHost}
              onChange={(ev) => setBindHost(ev.target.value)}
              spellCheck={false}
              className="font-mono"
            />
          </Field>
          <Field label={type === 'dynamic' ? t('fwd.socksPort') : t('fwd.bindPort')} htmlFor={`${uid}-bp`} error={errors.bindPort}>
            <Input
              id={`${uid}-bp`}
              value={bindPort}
              onChange={(ev) => setBindPort(ev.target.value.replace(/\D/g, ''))}
              inputMode="numeric"
              className="font-mono"
            />
          </Field>
        </div>
        {exposed && (
          <p role="note" className="-mt-2 text-xs text-warning">
            {type === 'remote' ? t('fwd.exposedServer') : t('fwd.exposedPc')}
          </p>
        )}

        {type !== 'dynamic' && (
          <div className="grid grid-cols-[1fr_8rem] gap-3">
            <Field
              label={type === 'local' ? t('fwd.destFromServer') : t('fwd.destFromPc')}
              htmlFor={`${uid}-dh`}
              error={errors.destHost}
              hint={type === 'local' ? t('fwd.destFromServerHint') : t('fwd.destFromPcHint')}
            >
              <Input
                id={`${uid}-dh`}
                value={destHost}
                onChange={(ev) => setDestHost(ev.target.value)}
                spellCheck={false}
                className="font-mono"
              />
            </Field>
            <Field label={t('fwd.destPort')} htmlFor={`${uid}-dp`} error={errors.destPort}>
              <Input
                id={`${uid}-dp`}
                value={destPort}
                onChange={(ev) => setDestPort(ev.target.value.replace(/\D/g, ''))}
                inputMode="numeric"
                placeholder="5432"
                className="font-mono"
              />
            </Field>
          </div>
        )}

        <Field label={t('fwd.label')} htmlFor={`${uid}-label`}>
          <Input
            id={`${uid}-label`}
            value={label}
            onChange={(ev) => setLabel(ev.target.value)}
            placeholder={t('fwd.labelPlaceholder')}
            maxLength={100}
          />
        </Field>

        <label className="flex items-start gap-2.5 text-[13px]">
          <input
            type="checkbox"
            checked={autoStart}
            onChange={(ev) => setAutoStart(ev.target.checked)}
            className="mt-0.5 h-4 w-4 accent-[var(--accent)]"
          />
          <span>
            {t('fwd.autoStart')}
            <span className="block text-xs text-subtle">{t('fwd.autoStartHint')}</span>
          </span>
        </label>
        <button type="submit" hidden />
      </form>
    </Dialog>
  )
}
