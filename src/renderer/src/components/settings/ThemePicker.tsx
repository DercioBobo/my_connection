// Terminal colour schemes with a small preview of each. The choice is a setting: every session uses it.
import type { ReactNode } from 'react'
import { TERMINAL_SCHEMES } from '../../../../shared/types'
import { useT, type TranslationKey } from '../../i18n'
import { terminalTheme } from '../../lib/termThemes'
import { useApp } from '../../store/app'
import { isDarkMode } from '../../store/termOptions'
import { cx } from '../ui/primitives'

export function ThemePicker({ compact = false }: { compact?: boolean }): ReactNode {
  const t = useT()
  const current = useApp((s) => s.settings.terminalScheme)
  const updateSettings = useApp((s) => s.updateSettings)
  // 'Neutral' follows the app's light/dark mode.
  useApp((s) => s.settings.theme)
  const dark = isDarkMode()
  return (
    <div
      role="radiogroup"
      aria-label={t('settings.scheme')}
      className={cx('grid gap-2', compact ? 'grid-cols-1' : 'grid-cols-2 sm:grid-cols-3 lg:grid-cols-4')}
    >
      {TERMINAL_SCHEMES.map((scheme) => {
        const theme = terminalTheme(scheme, dark)
        const selected = current === scheme
        const name = t(`settings.scheme.${scheme}` as TranslationKey)
        return (
          <button
            key={scheme}
            type="button"
            role="radio"
            aria-checked={selected}
            aria-label={name}
            onClick={() => void updateSettings({ terminalScheme: scheme })}
            className={cx(
              'overflow-hidden rounded-xl border text-left transition-shadow',
              selected ? 'border-accent ring-2 ring-accent/30' : 'border-border hover:border-border-strong'
            )}
          >
            <div
              className={cx('font-mono leading-relaxed', compact ? 'px-2.5 py-2 text-[10.5px]' : 'p-2.5 text-[11px]')}
              style={{ background: theme.background, color: theme.foreground }}
            >
              <span style={{ color: theme.green }}>user@host</span>:<span style={{ color: theme.blue }}>~</span>$ ls
              <br />
              <span style={{ color: theme.blue }}>docs</span> <span style={{ color: theme.red }}>error.log</span>{' '}
              <span style={{ color: theme.yellow }}>run.sh</span> <span style={{ color: theme.magenta }}>app</span>{' '}
              <span style={{ color: theme.cyan }}>link</span>
            </div>
            <div className="flex items-center justify-between px-2.5 py-1.5 text-xs font-medium">
              {name}
              {selected && <span className="h-1.5 w-1.5 rounded-full bg-accent" aria-hidden />}
            </div>
          </button>
        )
      })}
    </div>
  )
}
