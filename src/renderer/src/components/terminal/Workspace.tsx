import { useRef, type ReactNode } from 'react'
import { findLeaf, leaves, type PaneNode } from '../../lib/layout'
import { useSessions, type Tab } from '../../store/sessions'
import { cx } from '../ui/primitives'
import { TerminalPane } from './TerminalPane'

function Divider({ tabId, splitId, dir }: { tabId: string; splitId: string; dir: 'row' | 'column' }): ReactNode {
  const ref = useRef<HTMLDivElement>(null)
  const setRatio = useSessions((s) => s.setSplitRatio)

  const onPointerDown = (e: React.PointerEvent): void => {
    const parent = ref.current?.parentElement
    if (!parent) return
    e.preventDefault()
    const target = e.currentTarget as HTMLElement
    target.setPointerCapture(e.pointerId)
    const rect = parent.getBoundingClientRect()
    const move = (ev: PointerEvent): void => {
      const ratio = dir === 'row' ? (ev.clientX - rect.left) / rect.width : (ev.clientY - rect.top) / rect.height
      setRatio(tabId, splitId, ratio)
    }
    const up = (): void => {
      target.removeEventListener('pointermove', move)
      target.removeEventListener('pointerup', up)
      target.removeEventListener('pointercancel', up)
    }
    target.addEventListener('pointermove', move)
    target.addEventListener('pointerup', up)
    target.addEventListener('pointercancel', up)
  }

  const onKeyDown = (e: React.KeyboardEvent): void => {
    const tab = useSessions.getState().tabs.find((x) => x.id === tabId)
    const find = (n: PaneNode): PaneNode | null =>
      n.type === 'leaf' ? null : n.id === splitId ? n : (find(n.a) ?? find(n.b))
    const node = tab && find(tab.root)
    if (!node || node.type !== 'split') return
    const back = dir === 'row' ? 'ArrowLeft' : 'ArrowUp'
    const fwd = dir === 'row' ? 'ArrowRight' : 'ArrowDown'
    if (e.key === back) setRatio(tabId, splitId, node.ratio - 0.05)
    if (e.key === fwd) setRatio(tabId, splitId, node.ratio + 0.05)
  }

  return (
    <div
      ref={ref}
      role="separator"
      aria-orientation={dir === 'row' ? 'vertical' : 'horizontal'}
      tabIndex={0}
      onPointerDown={onPointerDown}
      onKeyDown={onKeyDown}
      className={cx(
        'group relative z-10 shrink-0 bg-border transition-colors hover:bg-accent focus-visible:bg-accent',
        dir === 'row' ? 'w-px cursor-col-resize' : 'h-px cursor-row-resize'
      )}
    >
      {/* wider invisible hit area */}
      <div className={cx('absolute', dir === 'row' ? 'inset-y-0 -right-1.5 -left-1.5' : 'inset-x-0 -top-1.5 -bottom-1.5')} />
    </div>
  )
}

function PaneTree({ tab, node, multi }: { tab: Tab; node: PaneNode; multi: boolean }): ReactNode {
  if (node.type === 'leaf') {
    return (
      <TerminalPane
        tabId={tab.id}
        paneId={node.id}
        sessionId={node.sessionId}
        active={tab.activePaneId === node.id}
        multi={multi}
        maximized={tab.maximizedPaneId === node.id}
      />
    )
  }
  // Maximised: the side without that pane is hidden, not unmounted, so its terminals keep their state.
  const max = tab.maximizedPaneId
  const hideA = max !== null && !findLeaf(node.a, max)
  const hideB = max !== null && !findLeaf(node.b, max)
  return (
    <div className={cx('flex h-full w-full min-h-0 min-w-0', node.dir === 'row' ? 'flex-row' : 'flex-col')}>
      <div className={cx('min-h-0 min-w-0', hideA && 'hidden')} style={{ flex: `${hideB ? 1 : node.ratio} 1 0%` }}>
        <PaneTree tab={tab} node={node.a} multi={multi} />
      </div>
      {!hideA && !hideB && <Divider tabId={tab.id} splitId={node.id} dir={node.dir} />}
      <div className={cx('min-h-0 min-w-0', hideB && 'hidden')} style={{ flex: `${hideA ? 1 : 1 - node.ratio} 1 0%` }}>
        <PaneTree tab={tab} node={node.b} multi={multi} />
      </div>
    </div>
  )
}

/** All tabs stay mounted so terminals keep their state; only the active one is shown. */
export function Workspace({ visible }: { visible: boolean }): ReactNode {
  const tabs = useSessions((s) => s.tabs)
  const activeTabId = useSessions((s) => s.activeTabId)
  return (
    <div className={cx('absolute inset-0', !visible && 'hidden')} style={{ background: 'var(--term-bg)' }}>
      {tabs.map((tab) => (
        <div key={tab.id} className={cx('absolute inset-0', tab.id !== activeTabId && 'hidden')}>
          <PaneTree tab={tab} node={tab.root} multi={leaves(tab.root).length > 1} />
        </div>
      ))}
    </div>
  )
}
