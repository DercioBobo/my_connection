// Command history per host (saved hosts by id, quick connections by user@address:port). One list:
// commands run here, plus the server shell's own history, merged in by main after connecting.
import { create } from 'zustand'
import type { CommandEntry } from '../../../shared/types'
import { api } from '../lib/api'
import { onCommand } from '../lib/commandCapture'
import { useApp } from './app'
import { useSessions, type SessionTarget } from './sessions'

/** Must match the key main uses (sessionManager.commandKey). */
export function historyKey(target: SessionTarget): string | null {
  if (target.hostId) return `host:${target.hostId}`
  const q = target.quick
  if (q) return `quick:${q.username}@${q.address}:${q.port}`
  return null
}

interface CommandHistoryState {
  lists: Record<string, CommandEntry[]>
  load(key: string): Promise<void>
  remove(key: string, id: string): Promise<void>
  clear(key: string): Promise<void>
}

export const useCommandHistory = create<CommandHistoryState>((set) => {
  const put = (key: string, list: CommandEntry[]): void => set((s) => ({ lists: { ...s.lists, [key]: list } }))
  return {
    lists: {},
    load: async (key) => put(key, await api.commands.list(key)),
    remove: async (key, id) => put(key, await api.commands.remove(key, id)),
    clear: async (key) => put(key, await api.commands.clear(key))
  }
})

export function initCommandHistory(): void {
  const put = (key: string, list: CommandEntry[]): void => useCommandHistory.setState((s) => ({ lists: { ...s.lists, [key]: list } }))
  // Server history merged in the background after connecting.
  api.commands.onChanged(({ key, list }) => put(key, list))
  onCommand((sessionId, command) => {
    if (!useApp.getState().settings.commandHistory) return
    const session = useSessions.getState().sessions[sessionId]
    if (!session || session.status !== 'connected') return
    const key = historyKey(session.target)
    if (!key) return
    void api.commands.add(key, command).then((list) => put(key, list))
  })
}
