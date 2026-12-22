// The right-hand panel of the terminal view: one frame with icon tabs (snippets, history, files, theme),
// drawn in the terminal's own colours so it reads as part of the session beside it.
import { FolderOpen, History, Palette, SquareCode, X } from 'lucide-react'
import { useEffect, useState, type CSSProperties, type ReactNode } from 'react'
import { useT, type TranslationKey } from '../../i18n'
import { terminalTheme } from '../../lib/termThemes'
import { useApp, type Panel } from '../../store/app'
import { isDarkMode } from '../../store/termOptions'
import { cx, IconButton } from '../ui/primitives'

type PanelId = Exclude<Panel, null>

const TABS: { id: PanelId; label: TranslationKey; shortcut?: string; icon: ReactNode }[] = [
  { id: 'snippets', label: 'snip.title', icon: <SquareCode size={15} /> },
  { id: 'history', label: 'cmdHistory.title', shortcut: 'Ctrl+Shift+H', icon: <History size={15} /> },
  { id: 'sftp', label: 'sftp.title', shortcut: 'Ctrl+Shift+B', icon: <FolderOpen size={15} /> },
  { id: 'theme', label: 'panel.theme', icon: <Palette size={15} /> }
]

/** Follows the light/dark class on <html>, which the app switches after settings change. */
function useDark(): boolean {
  const [dark, setDark] = useState(isDarkMode)
  useEffect(() => {
    const obs = new MutationObserver(() => setDark(isDarkMode()))
    obs.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] })
    return () => obs.disconnect()
  }, [])
  return dark
}

/** The app's colour tokens, remapped to the terminal's background and text colours. */
function useTerminalColours(): CSSProperties {
  const scheme = useApp((s) => s.settings.terminalScheme)
  const theme = terminalTheme(scheme, useDark())
  const bg = theme.background ?? 'var(--term-bg)'
  const fg = theme.foreground ?? 'var(--fg)'
  const mix = (p: number): string => `color-mix(in srgb, ${fg} ${p}%, ${bg})`
  return {
    '--surface': bg,
    '--surface-2': mix(5),
    '--elevated': mix(7),
    '--hover': mix(8),
    '--active': mix(12),
    '--border': mix(11),
    '--border-strong': mix(18),
    '--fg': fg,
    '--fg-muted': mix(68),
    '--fg-subtle': mix(48),
    background: bg,
    color: fg
  } as CSSProperties
}

export function SidePanel({ panel, label, children }: { panel: PanelId; label: string; children: ReactNode }): ReactNode {
  const t = useT()
  const setPanel = useApp((s) => s.setPanel)
  const style = useTerminalColours()
  return (
    <aside aria-label={label} style={style} className="flex w-80 shrink-0 flex-col border-l border-border">
      <div className="flex h-11 shrink-0 items-center gap-1 px-2">
        <div role="tablist" aria-label={t('panel.tabs')} className="flex items-center gap-0.5">
          {TABS.map((tab) => {
            const name = t(tab.label)
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={tab.id === panel}
                aria-label={name}
                title={tab.shortcut ? `${name} (${tab.shortcut})` : name}
                onClick={() => setPanel(tab.id)}
                className={cx(
                  'flex h-8 w-9 items-center justify-center rounded-lg transition-colors',
                  tab.id === panel ? 'bg-active text-fg' : 'text-subtle hover:bg-hover hover:text-fg'
                )}
              >
                {tab.icon}
              </button>
            )
          })}
        </div>
        <span className="ml-1 truncate text-[13px] font-medium text-muted">{label}</span>
        <div className="flex-1" />
        <IconButton size="sm" label={t('common.close')} onClick={() => setPanel(null)}>
          <X size={15} />
        </IconButton>
      </div>
      {children}
    </aside>
  )
}
