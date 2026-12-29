// Cross-cutting actions used by shortcuts, the palette and components.
import type { Host, ThemeMode } from '../../../shared/types'
import { t } from '../i18n'
import { api } from '../lib/api'
import { countLines } from '../lib/format'
import { findLeaf } from '../lib/layout'
import { clearSelection, getSelection, pasteToTerminal, sendInput } from '../lib/terminalRegistry'
import { useApp } from './app'
import { sessionTitle, useSessions, type SessionInfo } from './sessions'

/** The session of the active pane in the active tab (even when another view is shown). */
export function activeSession(): SessionInfo | null {
  const { tabs, activeTabId, sessions } = useSessions.getState()
  const tab = tabs.find((x) => x.id === activeTabId)
  const leaf = tab && findLeaf(tab.root, tab.activePaneId)
  return (leaf && sessions[leaf.sessionId]) || null
}

export function connectHost(host: Host): void {
  useSessions.getState().openTarget({ hostId: host.id })
}

/** Asks which host to open next to the active pane. */
export function openSplitPicker(): void {
  if (useApp.getState().view === 'terminal' && activeSession()) useApp.getState().setPalette(true, 'split')
}

export async function copySelection(sessionId?: string): Promise<void> {
  const id = sessionId ?? activeSession()?.id
  if (!id) return
  const text = getSelection(id)
  if (text) await api.app.writeClipboard(text)
}

/** Pastes clipboard text into a terminal, confirming first when it has several lines. */
export async function pasteClipboard(sessionId?: string): Promise<void> {
  const session = sessionId ? useSessions.getState().sessions[sessionId] : activeSession()
  if (!session || session.status !== 'connected') return
  const text = await api.app.readClipboard()
  if (!text) return
  const lines = countLines(text)
  if (lines > 1) {
    const ok = await useApp.getState().confirm({
      title: t('term.pasteTitle'),
      body: t('term.pasteBody', { lines }),
      confirmLabel: t('term.paste'),
      preview: text.length > 2000 ? `${text.slice(0, 2000)}…` : text
    })
    if (!ok) return
  }
  pasteToTerminal(session.id, text)
}

/** Right-click in a terminal: copy if text is selected, otherwise paste. */
export async function contextClick(sessionId: string): Promise<void> {
  if (getSelection(sessionId)) {
    await copySelection(sessionId)
    clearSelection(sessionId)
  } else {
    await pasteClipboard(sessionId)
  }
}

export function cycleTheme(): void {
  const order: ThemeMode[] = ['system', 'light', 'dark']
  const current = useApp.getState().settings.theme
  void useApp.getState().updateSettings({ theme: order[(order.indexOf(current) + 1) % order.length] })
}

export function insertSnippet(command: string): void {
  const s = activeSession()
  if (!s || s.status !== 'connected') return
  pasteToTerminal(s.id, command)
}

export function runSnippet(command: string): void {
  const s = activeSession()
  if (!s || s.status !== 'connected') return
  sendInput(s.id, command.replace(/\r?\n/g, '\r') + '\r')
}

export function activeTargetName(): string | null {
  const s = activeSession()
  return s && s.status === 'connected' ? sessionTitle(s.target) : null
}

export async function deleteHost(host: Host): Promise<void> {
  const app = useApp.getState()
  const ok = await app.confirm({
    title: t('host.deleteTitle', { name: host.name }),
    body: t('host.deleteBody'),
    confirmLabel: t('common.delete'),
    danger: true
  })
  if (!ok) return
  await api.hosts.remove(host.id)
  app.removeHost(host.id)
  app.toast('info', t('host.deleted'))
}

export async function duplicateHost(host: Host): Promise<void> {
  const copy = await api.hosts.duplicate(host.id, t('common.copySuffix'))
  if (copy) useApp.getState().upsertHost(copy)
}
