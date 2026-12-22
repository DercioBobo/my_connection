import { Columns2, Copy, SquareSplitHorizontal, House, PanelRight, Pencil, Plus, Rows2, X } from 'lucide-react'
import { useState, type ReactNode } from 'react'
import { useT } from '../../i18n'
import { HOST_COLOR_HEX } from '../../lib/hostColors'
import { findLeaf } from '../../lib/layout'
import { openSplitPicker } from '../../store/actions'
import { useApp } from '../../store/app'
import { sessionColor, sessionTitle, useSessions, type Tab } from '../../store/sessions'
import { Menu, type MenuItem } from '../ui/Menu'
import { cx, IconButton, StatusDot } from '../ui/primitives'

function TabItem({ tab, active }: { tab: Tab; active: boolean }): ReactNode {
  const t = useT()
  const session = useSessions((s) => {
    const leaf = findLeaf(tab.root, tab.activePaneId)
    return leaf ? s.sessions[leaf.sessionId] : undefined
  })
  useApp((s) => s.hosts) // re-render on host rename/colour change
  const { activateTab, closeTab, renameTab, duplicateTab, moveTab } = useSessions.getState()
  const [editing, setEditing] = useState(false)
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null)
  const [dropTarget, setDropTarget] = useState(false)

  const title = tab.customTitle ?? (session ? sessionTitle(session.target) : '—')
  const color = session ? sessionColor(session.target) : null
  const hex = color ? HOST_COLOR_HEX[color] : null
  const status = session?.status ?? 'disconnected'

  const items: MenuItem[] = [
    { label: t('tabs.rename'), icon: <Pencil size={14} />, onSelect: () => setEditing(true) },
    { label: t('tabs.duplicate'), icon: <Copy size={14} />, onSelect: () => duplicateTab(tab.id) },
    {
      label: t('tabs.splitRight'),
      icon: <Columns2 size={14} />,
      onSelect: () => {
        activateTab(tab.id)
        useSessions.getState().split('row')
      }
    },
    {
      label: t('tabs.splitDown'),
      icon: <Rows2 size={14} />,
      onSelect: () => {
        activateTab(tab.id)
        useSessions.getState().split('column')
      }
    },
    {
      label: t('tabs.splitHost'),
      icon: <SquareSplitHorizontal size={14} />,
      onSelect: () => {
        activateTab(tab.id)
        openSplitPicker()
      }
    },
    { label: t('tabs.close'), icon: <X size={14} />, danger: true, onSelect: () => void closeTab(tab.id) }
  ]

  return (
    <div
      role="tab"
      aria-selected={active}
      tabIndex={0}
      draggable={!editing}
      onDragStart={(e) => {
        e.dataTransfer.setData('application/x-myconn-tab', tab.id)
        e.dataTransfer.effectAllowed = 'move'
      }}
      onDragOver={(e) => {
        if (e.dataTransfer.types.includes('application/x-myconn-tab')) {
          e.preventDefault()
          setDropTarget(true)
        }
      }}
      onDragLeave={() => setDropTarget(false)}
      onDrop={(e) => {
        setDropTarget(false)
        const from = e.dataTransfer.getData('application/x-myconn-tab')
        if (from) moveTab(from, tab.id)
      }}
      onClick={() => activateTab(tab.id)}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') activateTab(tab.id)
        if (e.key === 'F2') setEditing(true)
      }}
      onDoubleClick={() => setEditing(true)}
      onContextMenu={(e) => {
        e.preventDefault()
        setMenu({ x: e.clientX, y: e.clientY })
      }}
      onAuxClick={(e) => {
        if (e.button === 1) void closeTab(tab.id)
      }}
      className={cx(
        'no-drag group relative flex h-8 max-w-56 min-w-28 shrink-0 cursor-default items-center gap-2 overflow-hidden rounded-lg pr-1 pl-3 text-[13px] transition-colors',
        active ? 'bg-surface text-fg shadow-sm ring-1 ring-border' : 'text-muted hover:bg-hover hover:text-fg',
        dropTarget && 'ring-2 ring-accent'
      )}
      style={hex && active ? { boxShadow: `inset 0 -2px 0 ${hex}` } : undefined}
    >
      {hex && <span aria-hidden className="absolute top-1.5 bottom-1.5 left-0 w-[3px] rounded-r" style={{ background: hex }} />}
      <StatusDot status={status} label={t(`tabs.status.${status}`)} />
      {editing ? (
        <input
          autoFocus
          defaultValue={title}
          aria-label={t('tabs.rename')}
          onClick={(e) => e.stopPropagation()}
          onBlur={(e) => {
            renameTab(tab.id, e.currentTarget.value)
            setEditing(false)
          }}
          onKeyDown={(e) => {
            e.stopPropagation()
            if (e.key === 'Enter') e.currentTarget.blur()
            if (e.key === 'Escape') setEditing(false)
          }}
          className="h-6 min-w-0 flex-1 rounded border border-accent bg-surface px-1 text-[13px] text-fg outline-none"
        />
      ) : (
        <span className="min-w-0 flex-1 truncate">{title}</span>
      )}
      <button
        type="button"
        aria-label={t('tabs.close')}
        title={`${t('tabs.close')} (Ctrl+Shift+W)`}
        onClick={(e) => {
          e.stopPropagation()
          void closeTab(tab.id)
        }}
        className={cx(
          'flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-subtle hover:bg-active hover:text-fg',
          active ? 'opacity-100' : 'opacity-0 group-hover:opacity-100 focus-visible:opacity-100'
        )}
      >
        <X size={14} />
      </button>
      {menu && <Menu x={menu.x} y={menu.y} items={items} onClose={() => setMenu(null)} />}
    </div>
  )
}

export function TabBar(): ReactNode {
  const t = useT()
  const tabs = useSessions((s) => s.tabs)
  const activeTabId = useSessions((s) => s.activeTabId)
  const view = useApp((s) => s.view)
  const panelOpen = useApp((s) => s.sftpOpen || s.historyOpen || s.snippetsPanelOpen || s.themePanelOpen)
  const { setView, focusQuickConnect, toggleSidePanel } = useApp.getState()

  return (
    <header className="drag flex h-10 shrink-0 items-center gap-1 border-b border-border bg-bg pr-[140px] pl-2">
      <IconButton
        label={t('nav.home')}
        size="sm"
        className={cx('no-drag', view === 'home' && 'bg-surface text-fg ring-1 ring-border')}
        onClick={() => setView('home')}
      >
        <House size={15} />
      </IconButton>
      <div role="tablist" aria-label="Sessões" className="flex min-w-0 items-center gap-1 overflow-x-auto px-1 [scrollbar-width:none]">
        {tabs.map((tab) => (
          <TabItem key={tab.id} tab={tab} active={view === 'terminal' && tab.id === activeTabId} />
        ))}
      </div>
      <IconButton label={`${t('tabs.new')} (Ctrl+Shift+T)`} size="sm" className="no-drag" onClick={() => focusQuickConnect()}>
        <Plus size={16} />
      </IconButton>
      <div className="flex-1" />
      {/* Per-session panels: only on the terminal view, where there is a session to show. */}
      {view === 'terminal' && tabs.length > 0 && (
        <>
          <IconButton label={`${t('tabs.splitHost')} (Ctrl+Shift+S)`} size="sm" className="no-drag" onClick={() => openSplitPicker()}>
            <SquareSplitHorizontal size={15} />
          </IconButton>
          {/* One button for the side panel; its tabs (snippets, history, files, theme) are inside it. */}
          <IconButton
            label={t('panel.toggle')}
            size="sm"
            aria-pressed={panelOpen}
            className={cx('no-drag', panelOpen && 'bg-accent-soft text-accent')}
            onClick={() => toggleSidePanel()}
          >
            <PanelRight size={15} />
          </IconButton>
        </>
      )}
    </header>
  )
}
