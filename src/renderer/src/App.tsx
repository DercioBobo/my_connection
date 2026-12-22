import { useEffect, type ReactNode } from 'react'
import { ConfirmDialog } from './components/dialogs/ConfirmDialog'
import { PromptDialog } from './components/dialogs/PromptDialog'
import { Toasts } from './components/dialogs/Toasts'
import { HomeView } from './components/home/HomeView'
import { HostEditor } from './components/hosts/HostEditor'
import { ImportDialog } from './components/import/ImportDialog'
import { Sidebar } from './components/layout/Sidebar'
import { TabBar } from './components/layout/TabBar'
import { CommandPalette } from './components/palette/CommandPalette'
import { SettingsView } from './components/settings/SettingsView'
import { SftpPanel } from './components/sftp/SftpPanel'
import { CommandHistoryPanel } from './components/history/CommandHistoryPanel'
import { FilesView } from './components/files/FilesView'
import { KnownHostsView } from './components/knownhosts/KnownHostsView'
import { ThemePanel } from './components/settings/ThemePanel'
import { SnippetsPanel } from './components/snippets/SnippetsPanel'
import { KeyEditor } from './components/keys/KeyEditor'
import { KeysView } from './components/keys/KeysView'
import { SnippetEditor } from './components/snippets/SnippetEditor'
import { ForwardEditor } from './components/forwards/ForwardEditor'
import { ForwardsView } from './components/forwards/ForwardsView'
import { useForwards } from './store/forwards'
import { SnippetsView } from './components/snippets/SnippetsView'
import { Workspace } from './components/terminal/Workspace'
import { t } from './i18n'
import { api } from './lib/api'
import { matchShortcut } from './lib/shortcuts'
import { applyTerminalOptions } from './lib/terminalRegistry'
import { copySelection, openSplitPicker, pasteClipboard } from './store/actions'
import { useApp } from './store/app'
import { useSessions } from './store/sessions'
import { currentTermOptions } from './store/termOptions'

function useThemeClass(): void {
  const theme = useApp((s) => s.settings.theme)
  const scheme = useApp((s) => s.settings.terminalScheme)
  const fontSize = useApp((s) => s.settings.fontSize)
  const scrollback = useApp((s) => s.settings.scrollback)
  const language = useApp((s) => s.settings.language)

  useEffect(() => {
    const mq = window.matchMedia('(prefers-color-scheme: dark)')
    const apply = (): void => {
      const dark = theme === 'dark' || (theme === 'system' && mq.matches)
      document.documentElement.classList.toggle('dark', dark)
      applyTerminalOptions(currentTermOptions())
    }
    apply()
    mq.addEventListener('change', apply)
    return () => mq.removeEventListener('change', apply)
  }, [theme, scheme, fontSize, scrollback])

  useEffect(() => {
    document.documentElement.lang = language
  }, [language])
}

function useGlobalShortcuts(): void {
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      const action = matchShortcut(e)
      if (!action) return
      const app = useApp.getState()
      const sessions = useSessions.getState()
      // While a modal dialog is open only copy/paste in text fields stay native.
      const modalOpen = !!document.querySelector('[aria-modal="true"]')
      if (modalOpen && action !== 'palette') return
      e.preventDefault()
      e.stopPropagation()
      switch (action) {
        case 'palette':
          app.setPalette(!app.paletteOpen)
          break
        case 'newTab':
          app.focusQuickConnect()
          break
        case 'closeTab':
          if (sessions.activeTabId && app.view === 'terminal') void sessions.closeTab(sessions.activeTabId)
          break
        case 'nextTab':
          sessions.cycleTab(1)
          break
        case 'prevTab':
          sessions.cycleTab(-1)
          break
        case 'splitRight':
          sessions.split('row')
          break
        case 'splitDown':
          sessions.split('column')
          break
        case 'splitHost':
          openSplitPicker()
          break
        case 'maximizePane':
          if (app.view === 'terminal') sessions.toggleMaximize()
          break
        case 'search':
          if (app.view === 'terminal') app.requestSearch()
          break
        case 'sftp':
          app.toggleSftp()
          break
        case 'history':
          app.toggleHistory()
          break
        case 'copy': {
          const el = document.activeElement
          if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) {
            const sel = el.value.slice(el.selectionStart ?? 0, el.selectionEnd ?? 0)
            if (sel) void api.app.writeClipboard(sel)
          } else void copySelection()
          break
        }
        case 'paste': {
          const el = document.activeElement
          if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) {
            void api.app.readClipboard().then((text) => el.setRangeText(text, el.selectionStart ?? 0, el.selectionEnd ?? 0, 'end'))
          } else if (app.view === 'terminal') void pasteClipboard()
          break
        }
      }
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [])
}

function useCloseGuard(): void {
  useEffect(
    () =>
      api.app.onCloseRequested(() => {
        const live = Object.values(useSessions.getState().sessions).filter((s) => s.status !== 'disconnected').length
        if (live === 0) {
          void api.app.confirmClose()
          return
        }
        void useApp
          .getState()
          .confirm({
            title: t('app.closeTitle'),
            body: t('app.closeBody', { count: live }),
            confirmLabel: t('app.quit'),
            danger: true
          })
          .then((ok) => {
            if (ok) void api.app.confirmClose()
          })
      }),
    []
  )
}

export function App(): ReactNode {
  useThemeClass()
  useGlobalShortcuts()
  useCloseGuard()
  const view = useApp((s) => s.view)
  const snippetEditor = useApp((s) => s.snippetEditor)
  const forwardEditor = useForwards((s) => s.editor)
  const sftpOpen = useApp((s) => s.sftpOpen)
  const historyOpen = useApp((s) => s.historyOpen)
  const snippetsPanelOpen = useApp((s) => s.snippetsPanelOpen)
  const themePanelOpen = useApp((s) => s.themePanelOpen)
  const hostEditor = useApp((s) => s.hostEditor)
  const keyEditor = useApp((s) => s.keyEditor)
  const importOpen = useApp((s) => s.importOpen)
  const paletteOpen = useApp((s) => s.paletteOpen)

  return (
    <div className="flex h-full bg-bg text-fg">
      <Sidebar />
      <div className="flex min-w-0 flex-1 flex-col">
        <TabBar />
        <div className="flex min-h-0 flex-1">
          <main className="relative min-w-0 flex-1">
            <Workspace visible={view === 'terminal'} />
            {view === 'home' && <HomeView />}
            {view === 'files' && <FilesView />}
            {view === 'knownHosts' && <KnownHostsView />}
            {view === 'forwards' && <ForwardsView />}
            {view === 'snippets' && <SnippetsView />}
            {view === 'keys' && <KeysView />}
            {view === 'settings' && <SettingsView />}
          </main>
          {view === 'terminal' && sftpOpen && <SftpPanel />}
          {view === 'terminal' && historyOpen && <CommandHistoryPanel />}
          {view === 'terminal' && snippetsPanelOpen && <SnippetsPanel />}
          {view === 'terminal' && themePanelOpen && <ThemePanel />}
        </div>
      </div>
      {hostEditor && <HostEditor />}
      {keyEditor && <KeyEditor />}
      {snippetEditor && <SnippetEditor />}
      {forwardEditor && <ForwardEditor />}
      {importOpen && <ImportDialog />}
      {paletteOpen && <CommandPalette />}
      <PromptDialog />
      <ConfirmDialog />
      <Toasts />
    </div>
  )
}
