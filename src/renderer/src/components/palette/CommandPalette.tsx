import {
  Cable,
  Columns2,
  FileDown,
  FolderOpen,
  History,
  Maximize2,
  Palette,
  PanelLeft,
  Plus,
  Rows2,
  Search,
  Server,
  Settings,
  SquareSplitHorizontal,
  SquareCode,
  SquareTerminal,
  X
} from 'lucide-react'
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { useT, type TranslationKey } from '../../i18n'
import { HOST_COLOR_HEX } from '../../lib/hostColors'
import { fuzzyScore } from '../../lib/fuzzy'
import { findLeaf, leaves } from '../../lib/layout'
import { connectHost, cycleTheme, insertSnippet, openSplitPicker, runSnippet } from '../../store/actions'
import { useApp } from '../../store/app'
import { sessionTitle, useSessions } from '../../store/sessions'
import { cx, Kbd } from '../ui/primitives'

interface Item {
  id: string
  group: 'actions' | 'hosts' | 'tabs' | 'snippets'
  label: string
  detail?: string
  icon: ReactNode
  run: (shift: boolean) => void
}

export function CommandPalette(): ReactNode {
  const t = useT()
  const hosts = useApp((s) => s.hosts)
  const snippets = useApp((s) => s.snippets)
  const tabs = useSessions((s) => s.tabs)
  const sessions = useSessions((s) => s.sessions)
  const view = useApp((s) => s.view)
  const splitting = useApp((s) => s.paletteMode) === 'split'
  const app = useApp.getState()
  const [query, setQuery] = useState('')
  const [index, setIndex] = useState(0)
  const inputRef = useRef<HTMLInputElement>(null)
  const listRef = useRef<HTMLUListElement>(null)
  const close = (): void => app.setPalette(false)

  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null
    inputRef.current?.focus()
    return () => previous?.focus?.()
  }, [])

  const items = useMemo<Item[]>(() => {
    const inTerminal = view === 'terminal' && tabs.length > 0
    const action = (id: string, key: TranslationKey, icon: ReactNode, run: () => void, detail?: string): Item => ({
      id: `a:${id}`,
      group: 'actions',
      label: t(key),
      detail,
      icon,
      run
    })
    const actions: Item[] = [
      action('newTab', 'palette.action.newTab', <Plus size={15} />, () => app.focusQuickConnect(), 'Ctrl+Shift+T'),
      action('newHost', 'palette.action.newHost', <Server size={15} />, () => app.openHostEditor()),
      action('newSnippet', 'palette.action.newSnippet', <SquareCode size={15} />, () => app.openSnippetEditor()),
      action('import', 'palette.action.import', <FileDown size={15} />, () => app.setImport(true)),
      action('sftp', 'palette.action.toggleSftp', <FolderOpen size={15} />, () => app.toggleSftp(), 'Ctrl+Shift+B'),
      action('history', 'palette.action.toggleHistory', <History size={15} />, () => app.toggleHistory(), 'Ctrl+Shift+H'),
      action('snippets', 'palette.action.toggleSnippets', <SquareCode size={15} />, () => app.setView('snippets')),
      action('sidebar', 'palette.action.toggleSidebar', <PanelLeft size={15} />, () => app.toggleSidebar()),
      action('theme', 'palette.action.theme', <Palette size={15} />, () => cycleTheme()),
      action('forwards', 'palette.action.forwards', <Cable size={15} />, () => app.setView('forwards')),
      action('settings', 'palette.action.settings', <Settings size={15} />, () => app.setView('settings'))
    ]
    if (inTerminal) {
      actions.splice(
        1,
        0,
        action(
          'splitRight',
          'palette.action.splitRight',
          <Columns2 size={15} />,
          () => useSessions.getState().split('row'),
          'Ctrl+Shift+D'
        ),
        action('splitDown', 'palette.action.splitDown', <Rows2 size={15} />, () => useSessions.getState().split('column'), 'Ctrl+Shift+E'),
        action('splitHost', 'palette.action.splitHost', <SquareSplitHorizontal size={15} />, () => openSplitPicker(), 'Ctrl+Shift+S'),
        ...(leaves((tabs.find((x) => x.id === useSessions.getState().activeTabId) ?? tabs[0]).root).length > 1
          ? [
              action(
                'maximizePane',
                'palette.action.maximizePane',
                <Maximize2 size={15} />,
                () => useSessions.getState().toggleMaximize(),
                'Ctrl+Shift+M'
              )
            ]
          : []),
        action('search', 'palette.action.search', <Search size={15} />, () => app.requestSearch(), 'Ctrl+Shift+F'),
        action(
          'closeTab',
          'palette.action.closeTab',
          <X size={15} />,
          () => {
            const id = useSessions.getState().activeTabId
            if (id) void useSessions.getState().closeTab(id)
          },
          'Ctrl+Shift+W'
        )
      )
    }
    const hostItems: Item[] = hosts.map((h) => ({
      id: `h:${h.id}`,
      group: 'hosts',
      label: h.name,
      detail: `${h.username}@${h.address}${h.port !== 22 ? `:${h.port}` : ''}`,
      icon: <span className="block h-2.5 w-2.5 rounded-full" style={{ background: HOST_COLOR_HEX[h.color] }} />,
      run: (shift) => (splitting ? useSessions.getState().split(shift ? 'column' : 'row', { hostId: h.id }) : connectHost(h))
    }))
    const tabItems: Item[] = tabs.map((tab) => {
      const leaf = findLeaf(tab.root, tab.activePaneId)
      const s = leaf ? sessions[leaf.sessionId] : undefined
      return {
        id: `t:${tab.id}`,
        group: 'tabs',
        label: tab.customTitle ?? (s ? sessionTitle(s.target) : '—'),
        detail: s ? t(`tabs.status.${s.status}`) : undefined,
        icon: <SquareTerminal size={15} />,
        run: () => useSessions.getState().activateTab(tab.id)
      }
    })
    const snippetItems: Item[] = snippets.map((s) => ({
      id: `s:${s.id}`,
      group: 'snippets',
      label: s.name,
      detail: s.command.split('\n')[0],
      icon: <SquareCode size={15} />,
      run: (shift) => (shift ? runSnippet(s.command) : insertSnippet(s.command))
    }))
    const all = splitting ? hostItems : [...actions, ...tabItems, ...hostItems, ...snippetItems]
    if (!query.trim()) return all
    return all
      .map((it) => ({ it, score: fuzzyScore(query, `${it.label} ${it.detail ?? ''}`) }))
      .filter((x) => x.score >= 0)
      .sort((a, b) => b.score - a.score)
      .map((x) => x.it)
  }, [query, hosts, snippets, tabs, sessions, view, t, app, splitting])

  useEffect(() => setIndex(0), [query])
  useEffect(() => {
    listRef.current?.querySelector(`[data-index="${index}"]`)?.scrollIntoView({ block: 'nearest' })
  }, [index])

  const choose = (item: Item | undefined, shift: boolean): void => {
    if (!item) return
    close()
    // Let the palette unmount and focus return before acting.
    window.setTimeout(() => item.run(shift), 0)
  }

  const groupLabel: Record<Item['group'], string> = {
    actions: t('palette.group.actions'),
    hosts: t('palette.group.hosts'),
    tabs: t('palette.group.tabs'),
    snippets: t('palette.group.snippets')
  }

  return (
    <div
      className="fixed inset-0 z-50 flex justify-center bg-black/20 px-4 pt-[12vh] dark:bg-black/40"
      onMouseDown={(e) => e.target === e.currentTarget && close()}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={t(splitting ? 'tabs.splitHost' : 'nav.palette')}
        className="glass animate-in flex h-fit max-h-[64vh] w-full max-w-xl flex-col overflow-hidden rounded-2xl"
      >
        <div className="flex items-center gap-3 border-b border-border/60 px-4">
          <Search size={16} className="text-subtle" aria-hidden />
          <input
            ref={inputRef}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t(splitting ? 'palette.splitPlaceholder' : 'palette.placeholder')}
            aria-label={t(splitting ? 'palette.splitPlaceholder' : 'palette.placeholder')}
            role="combobox"
            aria-expanded="true"
            aria-controls="palette-list"
            aria-activedescendant={items[index] ? `palette-${index}` : undefined}
            onKeyDown={(e) => {
              if (e.key === 'ArrowDown') {
                e.preventDefault()
                setIndex((i) => Math.min(items.length - 1, i + 1))
              } else if (e.key === 'ArrowUp') {
                e.preventDefault()
                setIndex((i) => Math.max(0, i - 1))
              } else if (e.key === 'Enter') {
                e.preventDefault()
                choose(items[index], e.shiftKey)
              } else if (e.key === 'Escape') {
                e.preventDefault()
                close()
              }
            }}
            className="h-12 flex-1 bg-transparent text-[15px] text-fg outline-none placeholder:text-subtle"
          />
        </div>
        <ul ref={listRef} id="palette-list" role="listbox" className="min-h-0 flex-1 overflow-y-auto p-1.5">
          {items.length === 0 && (
            <li className="px-3 py-6 text-center text-sm text-muted">
              {t(splitting && hosts.length === 0 ? 'palette.splitNoHosts' : 'palette.empty')}
            </li>
          )}
          {items.map((item, i) => (
            <li key={item.id} role="presentation">
              {(i === 0 || items[i - 1].group !== item.group) && !query.trim() && (
                <div className="px-3 pt-2 pb-1 text-[11px] font-semibold tracking-wide text-subtle uppercase">{groupLabel[item.group]}</div>
              )}
              <div
                id={`palette-${i}`}
                data-index={i}
                role="option"
                aria-selected={i === index}
                onMouseMove={() => setIndex(i)}
                onClick={(e) => choose(item, e.shiftKey)}
                className={cx(
                  'flex cursor-default items-center gap-3 rounded-lg px-3 py-2 text-sm',
                  i === index ? 'bg-accent text-accent-fg' : 'text-fg'
                )}
              >
                <span className={cx('flex w-4 justify-center', i === index ? 'text-accent-fg' : 'text-muted')}>{item.icon}</span>
                <span className="truncate">{item.label}</span>
                {item.detail && (
                  <span className={cx('ml-auto truncate pl-3 font-mono text-xs', i === index ? 'text-accent-fg/80' : 'text-subtle')}>
                    {item.detail}
                  </span>
                )}
              </div>
            </li>
          ))}
        </ul>
        <div className="flex items-center gap-2 border-t border-border/60 px-4 py-2 text-[11px] text-subtle">
          <Kbd>↑↓</Kbd>
          <Kbd>Enter</Kbd>
          <span className="truncate">{t(splitting ? 'palette.splitHint' : 'palette.hint')}</span>
        </div>
      </div>
    </div>
  )
}
