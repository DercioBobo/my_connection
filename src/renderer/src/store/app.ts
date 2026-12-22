// App-wide data (hosts, snippets, settings) and UI state (views, dialogs, toasts).
import { create } from 'zustand'
import { initForwards } from './forwards'
import {
  DEFAULT_SETTINGS,
  type AppError,
  type HistoryEntry,
  type Host,
  type HostInput,
  type KeyEntry,
  type KeyInput,
  type KnownHost,
  type Settings,
  type Snippet
} from '../../../shared/types'
import { api } from '../lib/api'
import { newId } from '../lib/ids'

/** The right-hand panel (snippets, history or files) is remembered between runs: a display preference, kept in localStorage. */
const PANEL_KEY = 'myconn.panel'
export type Panel = 'snippets' | 'history' | 'sftp' | 'theme' | null
const PANELS = ['snippets', 'history', 'sftp', 'theme']
/** The tab shown last, so the panel button reopens it. */
const LAST_PANEL_KEY = 'myconn.lastPanel'
function loadLastPanel(): Exclude<Panel, null> {
  try {
    const v = localStorage.getItem(LAST_PANEL_KEY)
    return v && PANELS.includes(v) ? (v as Exclude<Panel, null>) : 'history'
  } catch {
    return 'history'
  }
}
function loadPanel(): Panel {
  try {
    const v = localStorage.getItem(PANEL_KEY)
    return v && PANELS.includes(v) ? (v as Panel) : null
  } catch {
    return null
  }
}
function savePanel(p: Panel): void {
  try {
    if (p) {
      localStorage.setItem(PANEL_KEY, p)
      localStorage.setItem(LAST_PANEL_KEY, p)
    } else localStorage.removeItem(PANEL_KEY)
  } catch {
    // storage unavailable: just not remembered
  }
}
const initialPanel = loadPanel()

/** The left menu folded to icons only, on windows wide enough to show its names. */
const SIDEBAR_KEY = 'myconn.sidebarCollapsed'
function loadSidebarCollapsed(): boolean {
  try {
    return localStorage.getItem(SIDEBAR_KEY) === '1'
  } catch {
    return false
  }
}

export type View = 'home' | 'files' | 'forwards' | 'snippets' | 'keys' | 'knownHosts' | 'settings' | 'terminal'

export interface Toast {
  id: string
  kind: 'info' | 'error'
  text: string
}

export interface ConfirmRequest {
  title: string
  body: string
  confirmLabel: string
  danger?: boolean
  /** Optional monospace preview (e.g. multi-line paste). */
  preview?: string
  resolve: (ok: boolean) => void
}

/** quick: opened from quick connect; the dialog connects (and saves only if asked). */
export type HostEditorState = { initial: Partial<HostInput> & { id?: string }; quick?: boolean } | null

interface AppState {
  ready: boolean
  hosts: Host[]
  snippets: Snippet[]
  settings: Settings
  knownHosts: KnownHost[]
  history: HistoryEntry[]
  keys: KeyEntry[]
  /** Key vault dialog: new (no id) or edit. */
  keyEditor: { initial: Partial<KeyInput> & { id?: string } } | null
  encryptionAvailable: boolean
  version: string
  dataDir: string

  view: View
  sidebarCollapsed: boolean
  sftpOpen: boolean
  historyOpen: boolean
  snippetsPanelOpen: boolean
  themePanelOpen: boolean
  paletteOpen: boolean
  /** 'split': the palette only lists hosts, and choosing one opens it in a split. */
  paletteMode: 'all' | 'split'
  importOpen: boolean
  hostEditor: HostEditorState
  snippetEditor: { initial: Partial<Snippet> } | null
  confirmReq: ConfirmRequest | null
  toasts: Toast[]
  quickFocusTick: number
  searchTick: number

  setView(view: View): void
  toggleSftp(force?: boolean): void
  toggleHistory(force?: boolean): void
  toggleSnippetsPanel(force?: boolean): void
  /** The panel button: closes the open panel, or reopens the tab shown last. */
  toggleSidePanel(): void
  /** Folds the left menu to icons, or shows its names again; remembered. */
  toggleSidebar(): void
  /** Shows one right-hand panel (or none). */
  setPanel(panel: Panel): void
  setPalette(open: boolean, mode?: 'all' | 'split'): void
  setImport(open: boolean): void
  openHostEditor(initial?: Partial<HostInput> & { id?: string }, opts?: { quick?: boolean }): void
  closeHostEditor(): void
  openSnippetEditor(initial?: Partial<Snippet>): void
  closeSnippetEditor(): void
  focusQuickConnect(): void
  requestSearch(): void

  upsertHost(host: Host): void
  removeHost(id: string): void
  setHosts(hosts: Host[]): void
  upsertSnippet(s: Snippet): void
  removeSnippet(id: string): void
  updateSettings(patch: Partial<Settings>): Promise<void>
  setKnownHosts(list: KnownHost[]): void

  confirm(req: Omit<ConfirmRequest, 'resolve'>): Promise<boolean>
  resolveConfirm(ok: boolean): void
  toast(kind: Toast['kind'], text: string): void
  dismissToast(id: string): void
}

/** Opens or closes one panel; closing it leaves another open panel alone. */
function togglePanel(get: () => AppState, panel: Exclude<Panel, null>, force?: boolean): void {
  const st = get()
  const isOpen = panel === 'sftp' ? st.sftpOpen : panel === 'history' ? st.historyOpen : st.snippetsPanelOpen
  const open = force ?? !isOpen
  if (open) st.setPanel(panel)
  else if (isOpen) st.setPanel(null)
}

export const useApp = create<AppState>((set, get) => ({
  ready: false,
  hosts: [],
  snippets: [],
  settings: { ...DEFAULT_SETTINGS },
  knownHosts: [],
  history: [],
  keys: [],
  keyEditor: null,
  encryptionAvailable: false,
  version: '',
  dataDir: '',

  view: 'home',
  sidebarCollapsed: loadSidebarCollapsed(),
  sftpOpen: initialPanel === 'sftp',
  historyOpen: initialPanel === 'history',
  snippetsPanelOpen: initialPanel === 'snippets',
  themePanelOpen: initialPanel === 'theme',
  paletteOpen: false,
  paletteMode: 'all',
  importOpen: false,
  hostEditor: null,
  snippetEditor: null,
  confirmReq: null,
  toasts: [],
  quickFocusTick: 0,
  searchTick: 0,

  setView: (view) => set({ view }),
  // One right-hand panel at a time: opening one closes the other. Both belong to the terminal
  // view (they show the active session), so they do nothing on the other pages.
  setPanel: (panel) =>
    set((s) => {
      if (s.view !== 'terminal') return {}
      savePanel(panel)
      return {
        sftpOpen: panel === 'sftp',
        historyOpen: panel === 'history',
        snippetsPanelOpen: panel === 'snippets',
        themePanelOpen: panel === 'theme'
      }
    }),
  toggleSftp: (force) => togglePanel(get, 'sftp', force),
  toggleHistory: (force) => togglePanel(get, 'history', force),
  toggleSnippetsPanel: (force) => togglePanel(get, 'snippets', force),
  toggleSidePanel: () => {
    const s = get()
    s.setPanel(s.sftpOpen || s.historyOpen || s.snippetsPanelOpen || s.themePanelOpen ? null : loadLastPanel())
  },
  toggleSidebar: () => {
    const collapsed = !get().sidebarCollapsed
    set({ sidebarCollapsed: collapsed })
    try {
      localStorage.setItem(SIDEBAR_KEY, collapsed ? '1' : '0')
    } catch {
      // storage unavailable: just not remembered
    }
  },
  setPalette: (open, mode = 'all') => set(open ? { paletteOpen: true, paletteMode: mode } : { paletteOpen: false }),
  setImport: (open) => set({ importOpen: open }),
  openHostEditor: (initial = {}, opts = {}) => set({ hostEditor: { initial, quick: opts.quick } }),
  closeHostEditor: () => set({ hostEditor: null }),
  openSnippetEditor: (initial = {}) => set({ snippetEditor: { initial } }),
  closeSnippetEditor: () => set({ snippetEditor: null }),
  focusQuickConnect: () => set((s) => ({ view: 'home', quickFocusTick: s.quickFocusTick + 1 })),
  requestSearch: () => set((s) => ({ searchTick: s.searchTick + 1 })),

  upsertHost: (host) =>
    set((s) => ({
      hosts: s.hosts.some((h) => h.id === host.id) ? s.hosts.map((h) => (h.id === host.id ? host : h)) : [...s.hosts, host]
    })),
  removeHost: (id) => set((s) => ({ hosts: s.hosts.filter((h) => h.id !== id) })),
  setHosts: (hosts) => set({ hosts }),
  upsertSnippet: (snip) =>
    set((s) => ({
      snippets: s.snippets.some((x) => x.id === snip.id) ? s.snippets.map((x) => (x.id === snip.id ? snip : x)) : [...s.snippets, snip]
    })),
  removeSnippet: (id) => set((s) => ({ snippets: s.snippets.filter((x) => x.id !== id) })),
  updateSettings: async (patch) => {
    const prev = get().settings
    set({ settings: { ...prev, ...patch } })
    try {
      const saved = await api.settings.set(patch)
      set({ settings: saved })
    } catch {
      set({ settings: prev })
    }
  },
  setKnownHosts: (list) => set({ knownHosts: list }),

  confirm: (req) =>
    new Promise<boolean>((resolve) => {
      get().confirmReq?.resolve(false)
      set({ confirmReq: { ...req, resolve } })
    }),
  resolveConfirm: (ok) => {
    const req = get().confirmReq
    set({ confirmReq: null })
    req?.resolve(ok)
  },
  toast: (kind, text) => {
    const id = newId('t')
    set((s) => ({ toasts: [...s.toasts.slice(-3), { id, kind, text }] }))
    window.setTimeout(() => get().dismissToast(id), kind === 'error' ? 7000 : 3500)
  },
  dismissToast: (id) => set((s) => ({ toasts: s.toasts.filter((x) => x.id !== id) }))
}))

export async function bootstrapApp(): Promise<void> {
  const data = await api.app.bootstrap()
  useApp.setState({
    ready: true,
    hosts: data.hosts,
    snippets: data.snippets,
    settings: data.settings,
    knownHosts: data.knownHosts,
    history: data.history,
    keys: data.keys,
    encryptionAvailable: data.encryptionAvailable,
    version: data.version,
    dataDir: data.dataDir
  })
  api.hosts.onChanged((h) => useApp.getState().upsertHost(h))
  api.knownHosts.onChanged((list) => useApp.getState().setKnownHosts(list))
  api.history.onChanged((list) => useApp.setState({ history: list }))
  api.keys.onChanged((list) => useApp.setState({ keys: list }))
  initForwards(data.forwards, data.forwardStatus)
}

export type { AppError }
