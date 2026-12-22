import { ArrowRight, Check, ChevronDown, FolderOpen, KeyRound, LockKeyhole, Server, ShieldAlert, Zap } from 'lucide-react'
import { useId, useState, type ReactNode } from 'react'
import {
  AUTO_HOST_COLORS,
  pickHostColor,
  STRONG_HOST_COLORS,
  type AuthMethod,
  type HostColor,
  type HostInput
} from '../../../../shared/types'
import { errorText, useT, type TranslationKey } from '../../i18n'
import { api } from '../../lib/api'
import { HOST_COLOR_HEX } from '../../lib/hostColors'
import { useApp } from '../../store/app'
import { useSessions, type OneTimeSecrets } from '../../store/sessions'
import { fileName } from '../keys/KeyEditor'
import { Dialog } from '../ui/Dialog'
import { Button, cx, Field, Input, Segmented } from '../ui/primitives'

/** Key choice meaning 'a file that is not in the vault'. */
const FILE = '__file'

const METHODS: AuthMethod[] = ['password', 'key', 'agent', 'keyboard-interactive']

type Errors = Partial<Record<'name' | 'address' | 'port' | 'username' | 'keyPath', string>>

export function HostEditor(): ReactNode {
  const t = useT()
  const editor = useApp((s) => s.hostEditor)
  const hosts = useApp((s) => s.hosts)
  const encryptionAvailable = useApp((s) => s.encryptionAvailable)
  const vaultKeys = useApp((s) => s.keys)
  const { closeHostEditor, upsertHost, toast, confirm } = useApp.getState()
  const uid = useId()

  const quick = !!editor?.quick
  const initial = editor?.initial ?? {}
  const existing = initial.id ? hosts.find((h) => h.id === initial.id) : undefined
  const [name, setName] = useState(initial.name ?? '')
  const [address, setAddress] = useState(initial.address ?? '')
  const [port, setPort] = useState(String(initial.port ?? 22))
  const [username, setUsername] = useState(initial.username ?? '')
  const [authMethod, setAuthMethod] = useState<AuthMethod>(initial.authMethod ?? 'password')
  const [keyPath, setKeyPath] = useState(initial.keyPath ?? '')
  // Vault key if the host uses one (or its file is in the vault); else the first vault key for a new host.
  const [keyChoice, setKeyChoice] = useState<string>(() => {
    if (initial.keyId && vaultKeys.some((k) => k.id === initial.keyId)) return initial.keyId
    const byPath = initial.keyPath ? vaultKeys.find((k) => k.path.toLowerCase() === initial.keyPath?.toLowerCase()) : undefined
    if (byPath) return byPath.id
    if (initial.keyPath) return FILE
    return vaultKeys[0]?.id ?? FILE
  })
  const [addToVault, setAddToVault] = useState(true)
  const chosenKey = authMethod === 'key' ? vaultKeys.find((k) => k.id === keyChoice) : undefined
  const [group, setGroup] = useState(initial.group ?? '')
  // A new host gets the soft colour used least so far; it can be changed under "Show more".
  const [color, setColor] = useState<HostColor>(() => initial.color ?? pickHostColor(hosts.map((h) => h.color)))
  const [password, setPassword] = useState('')
  const [savePassword, setSavePassword] = useState(true)
  const [forgetPassword, setForgetPassword] = useState(false)
  const [passphrase, setPassphrase] = useState('')
  const [forgetPassphrase, setForgetPassphrase] = useState(false)
  const [errors, setErrors] = useState<Errors>({})
  const [saving, setSaving] = useState(false)
  const [saveAsHost, setSaveAsHost] = useState(false)
  /** Whatever is typed here is written to disk (the normal editor, or quick connect with 'Save as host'). */
  const persisting = !quick || saveAsHost
  /** The saved-host editor is a side panel; quick connect stays a small centred dialog. */
  const sheet = !quick
  // Rarely changed fields wait behind 'Show more', unless this host already changed them.
  const [showMore, setShowMore] = useState((initial.port ?? 22) !== 22)
  const advancedOpen = !sheet || showMore

  // Unsaved changes are confirmed before Esc, the close button or a click outside throw them away.
  const snapshot = JSON.stringify([
    name,
    address,
    port,
    username,
    authMethod,
    keyPath,
    keyChoice,
    addToVault,
    group,
    color,
    password,
    savePassword,
    forgetPassword,
    passphrase,
    forgetPassphrase
  ])
  const [initialSnapshot] = useState(snapshot)
  const requestClose = async (): Promise<void> => {
    if (snapshot !== initialSnapshot) {
      const ok = await confirm({
        title: t('host.discardTitle'),
        body: t('host.discardBody'),
        confirmLabel: t('host.discard'),
        danger: true
      })
      if (!ok) return
    }
    closeHostEditor()
  }

  const groups = [...new Set(hosts.map((h) => h.group).filter(Boolean))]

  const validate = (): Errors => {
    const e: Errors = {}
    if (!name.trim() && !quick) e.name = t('host.err.name')
    if (!/^[A-Za-z0-9._:%[\]-]+$/.test(address.trim())) e.address = t('host.err.address')
    const p = Number(port)
    if (!Number.isInteger(p) || p < 1 || p > 65535) {
      e.port = t('host.err.port')
      setShowMore(true)
    }
    if (!/^[^\s@:]+$/.test(username.trim())) e.username = t('host.err.username')
    if (authMethod === 'key' && !chosenKey && !keyPath.trim()) e.keyPath = t('host.err.keyPath')
    return e
  }

  /**
   * Which key the host uses. A file not yet in the vault is added to it first when asked, so the
   * next host can simply pick it. Returns null (with the error shown) if the file cannot be used.
   */
  const resolveKey = async (): Promise<{ keyId: string; keyPath: string } | null> => {
    if (authMethod !== 'key') return { keyId: '', keyPath: '' }
    if (chosenKey) return { keyId: chosenKey.id, keyPath: '' }
    const path = keyPath.trim()
    if (!addToVault) return { keyId: '', keyPath: path }
    const same = vaultKeys.find((k) => k.path.toLowerCase() === path.toLowerCase())
    if (same) return { keyId: same.id, keyPath: '' }
    const res = await api.keys.save({
      name: fileName(path),
      path,
      passphrase: passphrase && encryptionAvailable ? passphrase : undefined
    })
    if (!res.ok) {
      setErrors((e) => ({ ...e, keyPath: errorText(t, res.error) }))
      return null
    }
    useApp.setState((st) => ({ keys: [...st.keys, res.value] }))
    setKeyChoice(res.value.id)
    return { keyId: res.value.id, keyPath: '' }
  }

  const buildInput = (key: { keyId: string; keyPath: string }): HostInput => {
    const input: HostInput = {
      id: existing?.id,
      name: name.trim() || address.trim(),
      address: address.trim(),
      port: Number(port),
      username: username.trim(),
      authMethod,
      keyPath: key.keyPath,
      keyId: key.keyId,
      group: group.trim(),
      color
    }
    // Secrets: '' forgets, a value saves (encrypted in main), undefined keeps.
    if (authMethod === 'password' || authMethod === 'keyboard-interactive') {
      if (forgetPassword) input.password = ''
      else if (password && savePassword && encryptionAvailable) input.password = password
    } else if (existing?.hasPassword) input.password = ''
    // With a vault key, its passphrase lives in the vault; the host keeps nothing of its own.
    if (authMethod === 'key' && !key.keyId) {
      if (forgetPassphrase) input.passphrase = ''
      else if (passphrase && encryptionAvailable) input.passphrase = passphrase
    } else if (existing?.hasPassphrase) input.passphrase = ''
    return input
  }

  const save = async (): Promise<void> => {
    const e = validate()
    setErrors(e)
    if (Object.keys(e).length) return
    setSaving(true)
    try {
      const key = await resolveKey()
      if (!key) return
      const host = await api.hosts.save(buildInput(key))
      upsertHost(host)
      toast('info', t('host.saved'))
      closeHostEditor()
    } catch {
      toast('error', t('error.generic'))
    } finally {
      setSaving(false)
    }
  }

  /** Quick connect: connect now; save the host first only if asked. */
  const connect = async (): Promise<void> => {
    const e = validate()
    setErrors(e)
    if (Object.keys(e).length) return
    const secrets: OneTimeSecrets = {}
    if (password && (authMethod === 'password' || authMethod === 'keyboard-interactive')) secrets.password = password
    if (passphrase && authMethod === 'key' && !chosenKey) secrets.passphrase = passphrase
    setSaving(true)
    const key = await resolveKey().finally(() => setSaving(false))
    if (!key) return
    if (saveAsHost) {
      setSaving(true)
      try {
        const host = await api.hosts.save(buildInput(key))
        upsertHost(host)
        closeHostEditor()
        useSessions.getState().openTarget({ hostId: host.id }, secrets)
      } catch {
        toast('error', t('error.generic'))
      } finally {
        setSaving(false)
      }
      return
    }
    closeHostEditor()
    useSessions.getState().openTarget(
      {
        quick: {
          address: address.trim(),
          port: Number(port),
          username: username.trim(),
          authMethod,
          keyPath: key.keyPath || undefined,
          keyId: key.keyId || undefined
        },
        noSaveOffer: true
      },
      secrets
    )
  }

  const submit = (): void => void (quick ? connect() : save())

  const browse = async (): Promise<void> => {
    const path = await api.app.pickKeyFile()
    if (path) setKeyPath(path)
  }

  const target = address.trim()
    ? `${username.trim() ? `${username.trim()}@` : ''}${address.trim()}${port && port !== '22' ? `:${port}` : ''}`
    : ''

  const groupField = (): ReactNode => (
    <Field label={t('host.group')} htmlFor={`${uid}-group`} className={sheet ? 'col-span-6' : 'col-span-3'}>
      <Input
        id={`${uid}-group`}
        value={group}
        list={`${uid}-groups`}
        onChange={(e) => setGroup(e.target.value)}
        placeholder={t('host.groupPlaceholder')}
        maxLength={60}
      />
      <datalist id={`${uid}-groups`}>
        {groups.map((g) => (
          <option key={g} value={g} />
        ))}
      </datalist>
    </Field>
  )

  const portField = (
    <Field label={t('host.port')} htmlFor={`${uid}-port`} error={errors.port} className="col-span-2">
      <Input
        id={`${uid}-port`}
        value={port}
        inputMode="numeric"
        onChange={(e) => setPort(e.target.value.replace(/\D/g, '').slice(0, 5))}
        invalid={!!errors.port}
        className="font-mono"
      />
    </Field>
  )

  return (
    <Dialog
      variant={sheet ? 'sheet' : 'center'}
      subtitle={sheet && target ? <span className="font-mono">{target}</span> : undefined}
      title={
        quick
          ? username.trim()
            ? t('quick.title', {
                target: `${username.trim()}@${address.trim()}`
              })
            : t('quick.titleNoUser', { host: address.trim() })
          : existing
            ? t('host.edit')
            : t('host.new')
      }
      icon={quick ? <Zap size={18} /> : <Server size={18} />}
      onClose={sheet ? () => void requestClose() : closeHostEditor}
      width={sheet ? 'max-w-[520px]' : 'max-w-xl'}
      closeOnBackdrop={sheet}
      footer={
        <>
          <Button onClick={closeHostEditor}>{t('common.cancel')}</Button>
          <Button variant="primary" onClick={submit} disabled={saving}>
            {quick ? t('common.connect') : t('common.save')}
            {quick && <ArrowRight size={15} />}
          </Button>
        </>
      }
    >
      <form
        className="grid grid-cols-6 gap-x-3 gap-y-4"
        onSubmit={(e) => {
          e.preventDefault()
          submit()
        }}
      >
        {!quick && (
          <Field label={t('host.name')} htmlFor={`${uid}-name`} error={errors.name} className="col-span-6">
            <Input
              id={`${uid}-name`}
              data-autofocus
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder={t('host.namePlaceholder')}
              invalid={!!errors.name}
              maxLength={100}
            />
          </Field>
        )}
        <Field label={t('host.address')} htmlFor={`${uid}-addr`} error={errors.address} className={sheet ? 'col-span-6' : 'col-span-4'}>
          <Input
            id={`${uid}-addr`}
            value={address}
            onChange={(e) => setAddress(e.target.value)}
            placeholder={t('host.addressPlaceholder')}
            invalid={!!errors.address}
            spellCheck={false}
            className="font-mono"
          />
        </Field>
        {!sheet && portField}
        {sheet && groupField()}
        <Field label={t('host.username')} htmlFor={`${uid}-user`} error={errors.username} className="col-span-6">
          <Input
            id={`${uid}-user`}
            data-autofocus={quick && !username.trim() ? true : undefined}
            value={username}
            onChange={(e) => setUsername(e.target.value)}
            invalid={!!errors.username}
            spellCheck={false}
            className="font-mono"
          />
        </Field>

        <div className="col-span-6 flex flex-col gap-2">
          <span className="text-[13px] font-medium text-muted">{t('host.auth')}</span>
          <Segmented
            label={t('host.auth')}
            fill={sheet}
            value={authMethod}
            onChange={setAuthMethod}
            options={METHODS.map((m) => ({
              value: m,
              label: t(`host.auth.${m}` as TranslationKey)
            }))}
          />
        </div>

        {!encryptionAvailable && persisting && (authMethod === 'password' || authMethod === 'key') && (
          <p className="col-span-6 flex gap-2 rounded-lg bg-danger-soft p-3 text-xs text-fg">
            <ShieldAlert size={15} className="shrink-0 text-danger" />
            {t('host.noEncryption')}
          </p>
        )}

        {(authMethod === 'password' || authMethod === 'keyboard-interactive') && (
          <Field
            label={t('host.password')}
            htmlFor={`${uid}-pw`}
            hint={existing?.hasPassword ? t('host.passwordSaved') : quick && !saveAsHost ? undefined : t('host.passwordAsk')}
            className="col-span-6"
          >
            <Input
              id={`${uid}-pw`}
              type="password"
              autoComplete="new-password"
              data-autofocus={quick && username.trim() ? true : undefined}
              value={password}
              disabled={persisting && (!encryptionAvailable || forgetPassword)}
              placeholder={existing?.hasPassword ? '••••••••' : ''}
              onChange={(e) => setPassword(e.target.value)}
            />
            <div className="flex flex-wrap gap-4 pt-1">
              {!existing?.hasPassword && encryptionAvailable && persisting && (
                <Check2 checked={savePassword} onChange={setSavePassword} label={t('host.savePassword')} />
              )}
              {existing?.hasPassword && <Check2 checked={forgetPassword} onChange={setForgetPassword} label={t('host.forgetPassword')} />}
            </div>
          </Field>
        )}

        {authMethod === 'key' && (
          <Field label={t('host.key')} htmlFor={`${uid}-keychoice`} className="col-span-6">
            <select
              id={`${uid}-keychoice`}
              value={chosenKey ? keyChoice : FILE}
              onChange={(e) => {
                setKeyChoice(e.target.value)
                setErrors((er) => ({ ...er, keyPath: undefined }))
              }}
              className="h-9 w-full rounded-lg border border-border bg-surface px-3 text-sm text-fg focus:border-accent"
            >
              {vaultKeys.map((k) => (
                <option key={k.id} value={k.id}>
                  {k.name}
                  {k.keyType ? ` · ${k.keyType}` : ''}
                </option>
              ))}
              <option value={FILE}>{vaultKeys.length ? t('host.keyOtherFile') : t('host.keyChooseFile')}</option>
            </select>
            {chosenKey && (
              <div className="mt-1 flex gap-2 rounded-lg bg-surface-2 p-3 text-xs text-muted">
                <KeyRound size={14} className="mt-px shrink-0 text-accent" />
                <div className="min-w-0">
                  <div className="truncate font-mono" title={chosenKey.path}>
                    {chosenKey.path}
                  </div>
                  {chosenKey.fingerprint && <div className="truncate font-mono text-[11px] text-subtle">{chosenKey.fingerprint}</div>}
                  <div className="mt-1 flex items-center gap-1">
                    {chosenKey.hasPassphrase && <LockKeyhole size={12} />}
                    {chosenKey.hasPassphrase ? t('host.keyVaultPassphrase') : t('host.keyVaultNoPassphrase')}
                  </div>
                </div>
              </div>
            )}
          </Field>
        )}

        {authMethod === 'key' && !chosenKey && (
          <>
            <Field label={t('host.keyPath')} htmlFor={`${uid}-key`} error={errors.keyPath} className="col-span-6">
              <div className="flex gap-2">
                <Input
                  id={`${uid}-key`}
                  value={keyPath}
                  onChange={(e) => setKeyPath(e.target.value)}
                  placeholder={t('host.keyPathPlaceholder')}
                  invalid={!!errors.keyPath}
                  spellCheck={false}
                  className="font-mono text-[13px]"
                />
                <Button onClick={() => void browse()}>
                  <FolderOpen size={15} />
                  {t('common.browse')}
                </Button>
              </div>
            </Field>
            <Field
              label={`${t('host.passphrase')} (${t('common.optional')})`}
              htmlFor={`${uid}-pp`}
              hint={existing?.hasPassphrase ? t('host.passphraseSaved') : t('host.passphraseAsk')}
              className="col-span-6"
            >
              <Input
                id={`${uid}-pp`}
                type="password"
                autoComplete="new-password"
                value={passphrase}
                disabled={persisting && (!encryptionAvailable || forgetPassphrase)}
                placeholder={existing?.hasPassphrase ? '••••••••' : ''}
                onChange={(e) => setPassphrase(e.target.value)}
              />
              {existing?.hasPassphrase && (
                <div className="pt-1">
                  <Check2 checked={forgetPassphrase} onChange={setForgetPassphrase} label={t('host.forgetPassphrase')} />
                </div>
              )}
            </Field>
            <div className="col-span-6 -mt-1 flex flex-col gap-1">
              <Check2 checked={addToVault} onChange={setAddToVault} label={t('host.keyAddToVault')} />
              <p className="pl-6 text-xs text-subtle">{t('host.keyAddToVaultHint')}</p>
            </div>
          </>
        )}

        {authMethod === 'agent' && <p className="col-span-6 text-xs text-muted">{t('host.agentInfo')}</p>}
        {authMethod === 'keyboard-interactive' && <p className="col-span-6 -mt-2 text-xs text-muted">{t('host.kbdInfo')}</p>}

        {quick && (
          <div className="col-span-6 flex flex-col gap-1 border-t border-border pt-4">
            <Check2 checked={saveAsHost} onChange={setSaveAsHost} label={t('quick.saveAsHost')} />
            <p className="pl-6 text-xs text-subtle">{t('quick.saveAsHostHint')}</p>
          </div>
        )}
        {quick && saveAsHost && (
          <Field label={t('host.name')} htmlFor={`${uid}-name`} className="col-span-6">
            <Input
              id={`${uid}-name`}
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder={address.trim() || t('quick.namePlaceholder')}
              maxLength={100}
            />
          </Field>
        )}
        {sheet && (
          <button
            type="button"
            aria-expanded={showMore}
            onClick={() => setShowMore((v) => !v)}
            className="col-span-6 -mb-1 flex items-center gap-2 border-t border-border pt-4 text-left text-[13px] font-medium text-muted hover:text-fg"
          >
            <ChevronDown size={15} className={cx('transition-transform', !showMore && '-rotate-90')} />
            {showMore ? t('host.showLess') : t('host.showMore')}
            {!showMore && <span className="font-normal text-subtle">· {t('host.showMoreHint')}</span>}
          </button>
        )}
        {sheet && advancedOpen && portField}
        {persisting && advancedOpen && (
          <>
            {!sheet && groupField()}
            <div className={cx('flex flex-col gap-1.5', sheet ? 'col-span-4' : 'col-span-3')}>
              <span className="text-[13px] font-medium text-muted">{t('host.color')}</span>
              <div role="radiogroup" aria-label={t('host.color')} className="flex min-h-9 flex-wrap items-center gap-1.5">
                {(['slate', ...AUTO_HOST_COLORS, null, ...STRONG_HOST_COLORS] as const).map((c) =>
                  c === null ? (
                    <span key="sep" aria-hidden className="mx-1 h-5 w-px bg-border" />
                  ) : (
                    <button
                      key={c}
                      type="button"
                      role="radio"
                      aria-checked={color === c}
                      aria-label={t(`color.${c}` as TranslationKey)}
                      title={t(`color.${c}` as TranslationKey)}
                      onClick={() => setColor(c)}
                      className={cx(
                        'flex h-6 w-6 items-center justify-center rounded-full ring-offset-2 ring-offset-[var(--surface)] transition-shadow',
                        color === c && 'ring-2 ring-fg/60'
                      )}
                      style={{ background: HOST_COLOR_HEX[c] }}
                    >
                      {color === c && <Check size={13} className="text-white" />}
                    </button>
                  )
                )}
              </div>
              <p className="text-xs text-subtle">{t('host.colorHint')}</p>
            </div>
          </>
        )}
        <button type="submit" hidden />
      </form>
    </Dialog>
  )
}

function Check2({ checked, onChange, label }: { checked: boolean; onChange: (v: boolean) => void; label: string }): ReactNode {
  return (
    <label className="flex cursor-pointer items-center gap-2 text-[13px] text-muted">
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} className="h-4 w-4 accent-[var(--accent)]" />
      {label}
    </label>
  )
}
