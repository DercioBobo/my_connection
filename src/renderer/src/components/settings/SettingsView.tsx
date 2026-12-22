import { ChevronRight, ShieldAlert, ShieldCheck } from 'lucide-react'
import { useEffect, useState, type ReactNode } from 'react'
import type { Language, ThemeMode } from '../../../../shared/types'
import { useT, type TranslationKey } from '../../i18n'
import { SHORTCUT_LIST } from '../../lib/shortcuts'
import { useApp } from '../../store/app'
import { Button, Kbd, Segmented } from '../ui/primitives'
import { ThemePicker } from './ThemePicker'

function Section({ title, children }: { title: string; children: ReactNode }): ReactNode {
  return (
    <section className="flex flex-col gap-1 rounded-2xl border border-border bg-surface p-5">
      <h2 className="mb-2 text-sm font-semibold">{title}</h2>
      {children}
    </section>
  )
}

function Row({ label, hint, children, htmlFor }: { label: string; hint?: string; children: ReactNode; htmlFor?: string }): ReactNode {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border/70 py-3 last:border-0">
      <div className="min-w-48 flex-1">
        <label htmlFor={htmlFor} className="text-[13px] font-medium">
          {label}
        </label>
        {hint && <p className="mt-0.5 text-xs text-subtle">{hint}</p>}
      </div>
      {children}
    </div>
  )
}

/** Number input that commits on blur/Enter and clamps to its range. */
function NumberSetting({
  id,
  value,
  min,
  max,
  step = 1,
  onCommit
}: {
  id: string
  value: number
  min: number
  max: number
  step?: number
  onCommit: (v: number) => void
}): ReactNode {
  const [draft, setDraft] = useState(String(value))
  useEffect(() => setDraft(String(value)), [value])
  const commit = (): void => {
    const n = Math.round(Number(draft))
    if (!Number.isFinite(n)) return setDraft(String(value))
    const clamped = Math.min(max, Math.max(min, n))
    setDraft(String(clamped))
    if (clamped !== value) onCommit(clamped)
  }
  return (
    <input
      id={id}
      type="number"
      min={min}
      max={max}
      step={step}
      value={draft}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => e.key === 'Enter' && commit()}
      className="h-9 w-28 rounded-lg border border-border bg-surface px-3 text-sm tabular-nums focus:border-accent focus:ring-2 focus:ring-accent/25 focus-visible:outline-none"
    />
  )
}

export function SettingsView(): ReactNode {
  const t = useT()
  const settings = useApp((s) => s.settings)
  const knownHosts = useApp((s) => s.knownHosts)
  const encryptionAvailable = useApp((s) => s.encryptionAvailable)
  const version = useApp((s) => s.version)
  const dataDir = useApp((s) => s.dataDir)
  const { updateSettings } = useApp.getState()

  return (
    <div className="absolute inset-0 overflow-y-auto">
      <div className="mx-auto flex max-w-3xl flex-col gap-5 px-8 py-8">
        <h1 className="text-xl font-semibold">{t('settings.title')}</h1>

        <Section title={t('settings.appearance')}>
          <Row label={t('settings.theme')}>
            <Segmented<ThemeMode>
              label={t('settings.theme')}
              value={settings.theme}
              onChange={(v) => void updateSettings({ theme: v })}
              options={[
                { value: 'system', label: t('settings.theme.system') },
                { value: 'light', label: t('settings.theme.light') },
                { value: 'dark', label: t('settings.theme.dark') }
              ]}
            />
          </Row>
          <Row label={t('settings.language')}>
            <Segmented<Language>
              label={t('settings.language')}
              value={settings.language}
              onChange={(v) => void updateSettings({ language: v })}
              options={[
                { value: 'pt-PT', label: 'Português' },
                { value: 'en', label: 'English' }
              ]}
            />
          </Row>
        </Section>

        <Section title={t('settings.terminal')}>
          <Row label={t('settings.fontSize')} htmlFor="set-font">
            <NumberSetting
              id="set-font"
              value={settings.fontSize}
              min={8}
              max={32}
              onCommit={(v) => void updateSettings({ fontSize: v })}
            />
          </Row>
          <div className="border-b border-border/70 py-3">
            <span className="text-[13px] font-medium">{t('settings.scheme')}</span>
            <div className="mt-3">
              <ThemePicker />
            </div>
          </div>
          <Row label={t('settings.scrollback')} hint={t('settings.scrollbackHint')} htmlFor="set-scroll">
            <NumberSetting
              id="set-scroll"
              value={settings.scrollback}
              min={100}
              max={100000}
              step={500}
              onCommit={(v) => void updateSettings({ scrollback: v })}
            />
          </Row>
        </Section>

        <Section title={t('settings.connection')}>
          <Row label={t('settings.keepalive')} hint={t('settings.keepaliveHint')} htmlFor="set-ka">
            <NumberSetting
              id="set-ka"
              value={settings.keepaliveInterval}
              min={5}
              max={300}
              onCommit={(v) => void updateSettings({ keepaliveInterval: v })}
            />
          </Row>
          <Row label={t('settings.commandHistory')} hint={t('settings.commandHistoryHint')} htmlFor="set-cmdhist">
            <input
              id="set-cmdhist"
              type="checkbox"
              role="switch"
              checked={settings.commandHistory}
              onChange={(e) => void updateSettings({ commandHistory: e.target.checked })}
              className="h-4 w-4 accent-[var(--accent)]"
            />
          </Row>
          <Row label={t('settings.suggestions')} hint={t('settings.suggestionsHint')} htmlFor="set-suggest">
            <input
              id="set-suggest"
              type="checkbox"
              role="switch"
              checked={settings.suggestions}
              onChange={(e) => void updateSettings({ suggestions: e.target.checked })}
              className="h-4 w-4 accent-[var(--accent)]"
            />
          </Row>
        </Section>

        <Section title={t('settings.security')}>
          <p className="flex items-start gap-2 py-2 text-[13px]">
            {encryptionAvailable ? (
              <ShieldCheck size={16} className="mt-0.5 shrink-0 text-success" />
            ) : (
              <ShieldAlert size={16} className="mt-0.5 shrink-0 text-danger" />
            )}
            {encryptionAvailable ? t('settings.encryptionOn') : t('settings.encryptionOff')}
          </p>
          <Row label={t('settings.knownHosts')} hint={t('settings.knownHostsMoved', { n: knownHosts.length })}>
            <Button size="sm" onClick={() => useApp.getState().setView('knownHosts')}>
              {t('settings.openKnownHosts')}
              <ChevronRight size={14} />
            </Button>
          </Row>
        </Section>

        <Section title={t('settings.shortcuts')}>
          <ul className="grid grid-cols-1 gap-x-6 sm:grid-cols-2">
            {SHORTCUT_LIST.map((s) => (
              <li key={s.action} className="flex items-center justify-between border-b border-border/70 py-2 text-[13px]">
                {t(`shortcut.${s.action}` as TranslationKey)}
                <Kbd>{s.keys}</Kbd>
              </li>
            ))}
          </ul>
        </Section>

        <Section title={t('settings.about')}>
          <p className="text-[13px]">
            {t('app.name')} · {t('settings.version', { version })}
          </p>
          <p className="selectable text-xs break-all text-subtle">{t('settings.dataDir', { path: dataDir })}</p>
        </Section>
      </div>
    </div>
  )
}
