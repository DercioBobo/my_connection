// Tabs, split panes and SSH sessions, plus reconnect logic.
import { create } from 'zustand'
import type { AppError, HostColor, QuickTarget, SessionStatus, StatusEvent } from '../../../shared/types'
import { t } from '../i18n'
import { api } from '../lib/api'
import { newId } from '../lib/ids'
import { findLeaf, leaves, removeLeaf, setRatio, splitLeaf, type PaneNode, type SplitDir } from '../lib/layout'
import { paneTitle } from '../../../shared/paneTitle'
import {
  createTerminal,
  disposeTerminal,
  focusTerminal,
  markSizeSent,
  onRemoteTitle,
  resendSize,
  terminalSize,
  writeNotice,
  writeToTerminal
} from '../lib/terminalRegistry'
import { useApp } from './app'
import { currentTermOptions } from './termOptions'

export const MAX_RETRIES = 5
const BACKOFF_S = [1, 2, 4, 8, 16]

export interface SessionTarget {
  hostId?: string
  quick?: QuickTarget
  /** The user already chose not to save this quick target. */
  noSaveOffer?: boolean
}

/** Typed just now; sent once with the first connection and never kept in the renderer. */
export interface OneTimeSecrets {
  password?: string
  passphrase?: string
}

export interface SessionInfo {
  id: string
  target: SessionTarget
  status: SessionStatus
  error?: AppError
  authFailure: boolean
  /** Disconnect was not requested by the user. */
  unexpected: boolean
  everConnected: boolean
  /** Auto-reconnect state: attempt number (1-based) and when the next try starts. */
  retry: { attempt: number; at: number } | null
  /** Retries ran out. */
  gaveUp: boolean
  /** Reconnecting (as opposed to the first connection). */
  reconnecting: boolean
  offerSave: boolean
  /** From the window title the remote shell sets, usually the current folder ('' if none). */
  remoteTitle: string
}

export interface Tab {
  id: string
  customTitle: string | null
  root: PaneNode
  activePaneId: string
  /** The only pane shown while maximised; the others keep running hidden. */
  maximizedPaneId: string | null
}

interface SessionsState {
  tabs: Tab[]
  activeTabId: string | null
  sessions: Record<string, SessionInfo>

  /** Opens a new tab; returns its session id. background: stay on the current page. */
  openTarget(target: SessionTarget, secrets?: OneTimeSecrets, opts?: { background?: boolean }): string
  activateTab(id: string): void
  cycleTab(delta: 1 | -1): void
  moveTab(fromId: string, toId: string): void
  renameTab(id: string, title: string): void
  duplicateTab(id: string): void
  closeTab(id: string): Promise<void>
  /** Splits the active pane; the new one connects to `target`, or to the same host. */
  split(dir: SplitDir, target?: SessionTarget): void
  closePane(tabId: string, paneId: string): Promise<void>
  setActivePane(tabId: string, paneId: string): void
  /** Shows only this pane, or all of them again. Without arguments: the active pane. */
  toggleMaximize(tabId?: string, paneId?: string): void
  setSplitRatio(tabId: string, splitId: string, ratio: number): void
  reconnectNow(sessionId: string): void
  cancelRetry(sessionId: string): void
  dismissSaveOffer(sessionId: string): void
}

const retryTimers = new Map<string, number>()

function clearRetryTimer(id: string): void {
  const timer = retryTimers.get(id)
  if (timer !== undefined) window.clearTimeout(timer)
  retryTimers.delete(id)
}

export function sessionTitle(target: SessionTarget): string {
  if (target.hostId) {
    const host = useApp.getState().hosts.find((h) => h.id === target.hostId)
    if (host) return host.name
  }
  if (target.quick) return `${target.quick.username}@${target.quick.address}`
  return '—'
}

export function sessionLabel(target: SessionTarget): string {
  if (target.hostId) {
    const host = useApp.getState().hosts.find((h) => h.id === target.hostId)
    if (host) return `${host.username}@${host.address}`
  }
  if (target.quick) return `${target.quick.username}@${target.quick.address}`
  return '—'
}

export function sessionColor(target: SessionTarget): HostColor | null {
  if (!target.hostId) return null
  return useApp.getState().hosts.find((h) => h.id === target.hostId)?.color ?? null
}

function newSessionInfo(id: string, target: SessionTarget): SessionInfo {
  return {
    id,
    target,
    status: 'connecting',
    authFailure: false,
    unexpected: false,
    everConnected: false,
    retry: null,
    gaveUp: false,
    reconnecting: false,
    offerSave: false,
    remoteTitle: ''
  }
}

export const useSessions = create<SessionsState>((set, get) => {
  const patchSession = (id: string, patch: Partial<SessionInfo>): void =>
    set((s) => (s.sessions[id] ? { sessions: { ...s.sessions, [id]: { ...s.sessions[id], ...patch } } } : s))

  /** Creates the terminal and asks main to connect. */
  const startSession = (target: SessionTarget, secrets?: OneTimeSecrets): string => {
    const id = newId('s')
    createTerminal(id, currentTermOptions())
    set((s) => ({ sessions: { ...s.sessions, [id]: newSessionInfo(id, target) } }))
    const { cols, rows } = terminalSize(id)
    markSizeSent(id, cols, rows)
    void api.ssh
      .connect({ sessionId: id, hostId: target.hostId, quick: target.quick, ...secrets, cols, rows })
      .then((res) => {
        if (!res.ok) patchSession(id, { status: 'disconnected', error: res.error, authFailure: true })
      })
    return id
  }

  const endSession = (id: string): void => {
    clearRetryTimer(id)
    void api.ssh.close(id)
    disposeTerminal(id)
    set((s) => {
      const sessions = { ...s.sessions }
      delete sessions[id]
      return { sessions }
    })
  }

  const confirmClose = async (ids: string[]): Promise<boolean> => {
    const live = ids.filter((id) => get().sessions[id]?.status !== 'disconnected')
    if (live.length === 0) return true
    const name = sessionTitle(get().sessions[live[0]].target)
    return useApp.getState().confirm({
      title: t('tabs.confirmCloseTitle'),
      body: live.length === 1 ? t('tabs.confirmCloseBody', { name }) : t('tabs.confirmCloseMany', { count: live.length }),
      confirmLabel: t('tabs.closeAnyway'),
      danger: true
    })
  }

  const focusActive = (): void => {
    const tab = get().tabs.find((x) => x.id === get().activeTabId)
    const leaf = tab && findLeaf(tab.root, tab.activePaneId)
    if (leaf) window.setTimeout(() => focusTerminal(leaf.sessionId), 0)
  }

  return {
    tabs: [],
    activeTabId: null,
    sessions: {},

    openTarget: (target, secrets, opts) => {
      const sessionId = startSession(target, secrets)
      const paneId = newId('p')
      const tab: Tab = { id: newId('tab'), customTitle: null, root: { type: 'leaf', id: paneId, sessionId }, activePaneId: paneId, maximizedPaneId: null }
      set((s) => ({ tabs: [...s.tabs, tab], activeTabId: tab.id }))
      if (!opts?.background) {
        useApp.getState().setView('terminal')
        focusActive()
      }
      return sessionId
    },

    activateTab: (id) => {
      set({ activeTabId: id })
      useApp.getState().setView('terminal')
      focusActive()
    },

    cycleTab: (delta) => {
      const { tabs, activeTabId } = get()
      if (tabs.length === 0) return
      const view = useApp.getState().view
      const idx = tabs.findIndex((x) => x.id === activeTabId)
      const nextIdx = view !== 'terminal' && idx >= 0 ? idx : (idx + delta + tabs.length) % tabs.length
      get().activateTab(tabs[nextIdx].id)
    },

    moveTab: (fromId, toId) =>
      set((s) => {
        const from = s.tabs.findIndex((x) => x.id === fromId)
        const to = s.tabs.findIndex((x) => x.id === toId)
        if (from < 0 || to < 0 || from === to) return s
        const tabs = [...s.tabs]
        const [moved] = tabs.splice(from, 1)
        tabs.splice(to, 0, moved)
        return { tabs }
      }),

    renameTab: (id, title) =>
      set((s) => ({ tabs: s.tabs.map((x) => (x.id === id ? { ...x, customTitle: title.trim() || null } : x)) })),

    duplicateTab: (id) => {
      const tab = get().tabs.find((x) => x.id === id)
      const leaf = tab && findLeaf(tab.root, tab.activePaneId)
      const info = leaf && get().sessions[leaf.sessionId]
      if (info) get().openTarget(info.target)
    },

    closeTab: async (id) => {
      const tab = get().tabs.find((x) => x.id === id)
      if (!tab) return
      const ids = leaves(tab.root).map((l) => l.sessionId)
      if (!(await confirmClose(ids))) return
      ids.forEach(endSession)
      set((s) => {
        const idx = s.tabs.findIndex((x) => x.id === id)
        const tabs = s.tabs.filter((x) => x.id !== id)
        let activeTabId = s.activeTabId
        if (activeTabId === id) activeTabId = tabs[Math.min(idx, tabs.length - 1)]?.id ?? null
        return { tabs, activeTabId }
      })
      if (get().tabs.length === 0) useApp.getState().setView('home')
      else focusActive()
    },

    split: (dir, target) => {
      const { tabs, activeTabId, sessions } = get()
      const tab = tabs.find((x) => x.id === activeTabId)
      if (!tab || useApp.getState().view !== 'terminal') return
      const leaf = findLeaf(tab.root, tab.activePaneId)
      const info = leaf && sessions[leaf.sessionId]
      if (!leaf || !info) return
      const sessionId = startSession(target ?? info.target)
      const newLeaf = { type: 'leaf' as const, id: newId('p'), sessionId }
      set((s) => ({
        tabs: s.tabs.map((x) =>
          x.id === tab.id ? { ...x, root: splitLeaf(x.root, leaf.id, dir, newLeaf, newId('sp')), activePaneId: newLeaf.id, maximizedPaneId: null } : x
        )
      }))
      focusActive()
    },

    closePane: async (tabId, paneId) => {
      const tab = get().tabs.find((x) => x.id === tabId)
      const leaf = tab && findLeaf(tab.root, paneId)
      if (!tab || !leaf) return
      if (leaves(tab.root).length === 1) return get().closeTab(tabId)
      if (!(await confirmClose([leaf.sessionId]))) return
      endSession(leaf.sessionId)
      set((s) => ({
        tabs: s.tabs.map((x) => {
          if (x.id !== tabId) return x
          const root = removeLeaf(x.root, paneId) as PaneNode
          const activePaneId = x.activePaneId === paneId ? leaves(root)[0].id : x.activePaneId
          return { ...x, root, activePaneId, maximizedPaneId: null }
        })
      }))
      focusActive()
    },

    setActivePane: (tabId, paneId) =>
      set((s) => ({ tabs: s.tabs.map((x) => (x.id === tabId && x.activePaneId !== paneId ? { ...x, activePaneId: paneId } : x)) })),

    toggleMaximize: (tabId, paneId) => {
      const tab = get().tabs.find((x) => x.id === (tabId ?? get().activeTabId))
      if (!tab || leaves(tab.root).length === 1) return
      const id = paneId ?? tab.activePaneId
      set((s) => ({
        tabs: s.tabs.map((x) => (x.id === tab.id ? { ...x, activePaneId: id, maximizedPaneId: x.maximizedPaneId ? null : id } : x))
      }))
      focusActive()
    },

    setSplitRatio: (tabId, splitId, ratio) =>
      set((s) => ({ tabs: s.tabs.map((x) => (x.id === tabId ? { ...x, root: setRatio(x.root, splitId, ratio) } : x)) })),

    reconnectNow: (sessionId) => {
      const info = get().sessions[sessionId]
      if (!info || info.status !== 'disconnected') return
      clearRetryTimer(sessionId)
      patchSession(sessionId, {
        status: 'connecting',
        error: undefined,
        retry: info.retry,
        gaveUp: false,
        reconnecting: info.everConnected
      })
      void api.ssh.reconnect(sessionId).then((res) => {
        if (!res.ok) patchSession(sessionId, { status: 'disconnected', error: res.error, authFailure: true, retry: null })
      })
    },

    cancelRetry: (sessionId) => {
      clearRetryTimer(sessionId)
      const info = get().sessions[sessionId]
      if (info?.status === 'connecting') void api.ssh.disconnect(sessionId)
      patchSession(sessionId, { retry: null, gaveUp: false })
    },

    dismissSaveOffer: (sessionId) => patchSession(sessionId, { offerSave: false })
  }
})

function scheduleRetry(info: SessionInfo): void {
  const attempt = (info.retry?.attempt ?? 0) + 1
  if (attempt > MAX_RETRIES) {
    useSessions.setState((s) => ({
      sessions: { ...s.sessions, [info.id]: { ...s.sessions[info.id], retry: null, gaveUp: true } }
    }))
    return
  }
  const delay = BACKOFF_S[attempt - 1] * 1000
  useSessions.setState((s) => ({
    sessions: { ...s.sessions, [info.id]: { ...s.sessions[info.id], retry: { attempt, at: Date.now() + delay } } }
  }))
  clearRetryTimer(info.id)
  retryTimers.set(
    info.id,
    window.setTimeout(() => {
      retryTimers.delete(info.id)
      useSessions.getState().reconnectNow(info.id)
    }, delay)
  )
}

function onStatus(ev: StatusEvent): void {
  const info = useSessions.getState().sessions[ev.sessionId]
  if (!info) return
  if (ev.status === 'connected') {
    clearRetryTimer(ev.sessionId)
    if (info.reconnecting) {
      writeNotice(ev.sessionId, `\r\n\x1b[2m──── ${t('term.separator')} ────\x1b[0m\r\n`)
      resendSize(ev.sessionId)
    }
    useSessions.setState((s) => ({
      sessions: {
        ...s.sessions,
        [ev.sessionId]: {
          ...info,
          status: 'connected',
          error: undefined,
          authFailure: false,
          unexpected: false,
          everConnected: true,
          retry: null,
          gaveUp: false,
          reconnecting: false,
          offerSave: !!info.target.quick && !info.target.noSaveOffer && !info.everConnected
        }
      }
    }))
    return
  }
  if (ev.status === 'connecting') {
    useSessions.setState((s) => ({ sessions: { ...s.sessions, [ev.sessionId]: { ...info, status: 'connecting' } } }))
    return
  }
  const next: SessionInfo = {
    ...info,
    status: 'disconnected',
    error: ev.error,
    authFailure: !!ev.authFailure,
    unexpected: !!ev.unexpected,
    offerSave: false
  }
  useSessions.setState((s) => ({ sessions: { ...s.sessions, [ev.sessionId]: next } }))
  // Auto-retry only after an unexpected drop of a session that had connected, never after auth failures.
  const inRetry = info.retry !== null
  if (ev.unexpected && !ev.authFailure && (info.everConnected || inRetry)) scheduleRetry(next)
  else if (inRetry) {
    useSessions.setState((s) => ({ sessions: { ...s.sessions, [ev.sessionId]: { ...next, retry: null } } }))
  }
}

export function initSessionEvents(): void {
  api.ssh.onData((ev) => writeToTerminal(ev.sessionId, ev.data))
  api.ssh.onStatus(onStatus)
  onRemoteTitle((id, raw) => {
    const remoteTitle = paneTitle(raw)
    useSessions.setState((s) => {
      const info = s.sessions[id]
      return info && info.remoteTitle !== remoteTitle ? { sessions: { ...s.sessions, [id]: { ...info, remoteTitle } } } : s
    })
  })
}
