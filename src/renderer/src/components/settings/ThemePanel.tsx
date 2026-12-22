// The side panel's theme tab: app light/dark, letter size and the terminal colour scheme. These are
// settings, so they change every session at once, not only the one beside the panel.
import { Minus, Plus } from 'lucide-react'
import type { ReactNode } from 'react'
import type { ThemeMode } from '../../../../shared/types'
import { useT } from '../../i18n'
import { useApp } from '../../store/app'
import { SidePanel } from '../layout/SidePanel'
import { IconButton, Segmented } from '../ui/primitives'
import { ThemePicker } from './ThemePicker'

const MIN_FONT = 8
const MAX_FONT = 32

export function ThemePanel(): ReactNode {
  const t = useT()
  const settings = useApp((s) => s.settings)
  const updateSettings = useApp((s) => s.updateSettings)
  const font = settings.fontSize
  return (
    <SidePanel panel="theme" label={t('panel.theme')}>
      <div className="min-h-0 flex-1 overflow-y-auto px-3 pb-3">
        <p className="pb-3 text-xs leading-relaxed text-muted">{t('panel.themeHint')}</p>
        <div className="flex flex-col gap-3 pb-4">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[13px] text-muted">{t('settings.theme')}</span>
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
          </div>
          <div className="flex items-center justify-between gap-2">
            <span className="text-[13px] text-muted">{t('settings.fontSize')}</span>
            <div className="flex items-center gap-1">
              <IconButton
                size="sm"
                label={t('panel.fontSmaller')}
                disabled={font <= MIN_FONT}
                onClick={() => void updateSettings({ fontSize: font - 1 })}
              >
                <Minus size={14} />
              </IconButton>
              <span className="w-8 text-center font-mono text-[13px]" aria-live="polite">
                {font}
              </span>
              <IconButton
                size="sm"
                label={t('panel.fontLarger')}
                disabled={font >= MAX_FONT}
                onClick={() => void updateSettings({ fontSize: font + 1 })}
              >
                <Plus size={14} />
              </IconButton>
            </div>
          </div>
        </div>
        <ThemePicker compact />
      </div>
    </SidePanel>
  )
}
