import { Cable, Command, FolderSync, KeyRound, PanelLeftClose, PanelLeftOpen, Server, Settings, ShieldCheck, SquareCode } from 'lucide-react'
import type { ReactNode } from 'react'
import { useT } from '../../i18n'
import { useApp } from '../../store/app'
import { cx } from '../ui/primitives'

// Icons only; from 1280px wide (xl) the names show beside them, unless the menu is collapsed.
function NavButton({
  label,
  hint,
  active,
  wide,
  onClick,
  children
}: {
  label: string
  wide: boolean
  /** Extra text for the tooltip and screen readers, such as a shortcut. */
  hint?: string
  active: boolean
  onClick: () => void
  children: ReactNode
}): ReactNode {
  const full = hint ? `${label} (${hint})` : label
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={full}
      aria-pressed={active}
      title={full}
      className={cx(
        'relative flex h-10 w-10 shrink-0 items-center justify-center gap-3 rounded-xl transition-colors',
        wide && 'xl:w-full xl:justify-start xl:px-3',
        active ? 'bg-accent-soft text-accent' : 'text-muted hover:bg-hover hover:text-fg'
      )}
    >
      {children}
      {wide && (
        <span aria-hidden className="hidden truncate text-[13px] font-medium xl:inline">
          {label}
        </span>
      )}
    </button>
  )
}

export function Sidebar(): ReactNode {
  const t = useT()
  const view = useApp((s) => s.view)
  const setView = useApp((s) => s.setView)
  const setPalette = useApp((s) => s.setPalette)
  const collapsed = useApp((s) => s.sidebarCollapsed)
  const toggleSidebar = useApp((s) => s.toggleSidebar)
  const wide = !collapsed

  return (
    <nav
      aria-label="Principal"
      className={cx(
        'drag flex w-14 shrink-0 flex-col items-center gap-1 border-r border-border bg-surface py-2 transition-[width] duration-150',
        wide && 'xl:w-52 xl:items-stretch xl:px-2'
      )}
    >
      <div className={cx('mb-2 flex h-10 shrink-0 items-center justify-center gap-2.5', wide && 'xl:justify-start xl:pl-1.5')}>
        {/* Collapsed on a wide window, the logo is the button that brings the names back. */}
        <div
          aria-hidden
          className={cx(
            'flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-accent text-[13px] font-bold text-accent-fg',
            collapsed && 'xl:hidden'
          )}
        >
          ›_
        </div>
        {collapsed && (
          <button
            type="button"
            onClick={toggleSidebar}
            aria-label={t('nav.expand')}
            title={t('nav.expand')}
            className="no-drag group hidden h-8 w-8 items-center justify-center rounded-lg bg-accent text-accent-fg xl:flex"
          >
            <span aria-hidden className="text-[13px] font-bold group-hover:hidden group-focus-visible:hidden">
              ›_
            </span>
            <PanelLeftOpen size={16} className="hidden group-hover:block group-focus-visible:block" />
          </button>
        )}
        {wide && (
          <>
            <span aria-hidden className="hidden min-w-0 flex-1 truncate text-sm font-semibold xl:inline">
              My Connection
            </span>
            <button
              type="button"
              onClick={toggleSidebar}
              aria-label={t('nav.collapse')}
              title={t('nav.collapse')}
              className="no-drag hidden h-8 w-8 shrink-0 items-center justify-center rounded-lg text-muted hover:bg-hover hover:text-fg xl:flex"
            >
              <PanelLeftClose size={16} />
            </button>
          </>
        )}
      </div>
      <div className={cx('no-drag flex flex-col items-center gap-1', wide && 'xl:items-stretch')}>
        <NavButton wide={wide} label={t('nav.hosts')} active={view === 'home'} onClick={() => setView('home')}>
          <Server size={19} strokeWidth={1.8} className="shrink-0" />
        </NavButton>
        <NavButton wide={wide} label={t('nav.files')} active={view === 'files'} onClick={() => setView('files')}>
          <FolderSync size={19} strokeWidth={1.8} className="shrink-0" />
        </NavButton>
        <NavButton wide={wide} label={t('nav.forwards')} active={view === 'forwards'} onClick={() => setView('forwards')}>
          <Cable size={19} strokeWidth={1.8} className="shrink-0" />
        </NavButton>
        <NavButton wide={wide} label={t('nav.snippets')} active={view === 'snippets'} onClick={() => setView('snippets')}>
          <SquareCode size={19} strokeWidth={1.8} className="shrink-0" />
        </NavButton>
        <NavButton wide={wide} label={t('nav.keys')} active={view === 'keys'} onClick={() => setView('keys')}>
          <KeyRound size={19} strokeWidth={1.8} className="shrink-0" />
        </NavButton>
        <NavButton wide={wide} label={t('nav.knownHosts')} active={view === 'knownHosts'} onClick={() => setView('knownHosts')}>
          <ShieldCheck size={19} strokeWidth={1.8} className="shrink-0" />
        </NavButton>
      </div>
      <div className="flex-1" />
      <div className={cx('no-drag flex flex-col items-center gap-1', wide && 'xl:items-stretch')}>
        <NavButton wide={wide} label={t('nav.palette')} hint="Ctrl+Shift+P" active={false} onClick={() => setPalette(true)}>
          <Command size={18} strokeWidth={1.8} className="shrink-0" />
        </NavButton>
        <NavButton wide={wide} label={t('nav.settings')} active={view === 'settings'} onClick={() => setView('settings')}>
          <Settings size={19} strokeWidth={1.8} className="shrink-0" />
        </NavButton>
      </div>
    </nav>
  )
}
