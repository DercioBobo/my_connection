// Port forwarding rules and their live status (the tunnels run in the main process).
import { create } from 'zustand'
import type { ForwardRule, ForwardRuleInput, ForwardStatus } from '../../../shared/types'
import { errorText, t } from '../i18n'
import { api } from '../lib/api'
import { useApp } from './app'
import { useSessions } from './sessions'

interface ForwardsState {
  rules: ForwardRule[]
  status: Record<string, ForwardStatus>
  /** The rule editor: what it starts from (an id edits). null = closed. */
  editor: Partial<ForwardRuleInput> | null
  openEditor(initial?: Partial<ForwardRuleInput>): void
  closeEditor(): void
}

export const useForwards = create<ForwardsState>((set) => ({
  rules: [],
  status: {},
  editor: null,
  openEditor: (initial = {}) => set({ editor: initial }),
  closeEditor: () => set({ editor: null })
}))

export function initForwards(rules: ForwardRule[], statuses: ForwardStatus[]): void {
  useForwards.setState({ rules, status: Object.fromEntries(statuses.map((s) => [s.id, s])) })
  api.forwards.onStatus((st) => useForwards.setState((s) => ({ status: { ...s.status, [st.id]: st } })))
  api.forwards.onChanged((rules) => useForwards.setState({ rules }))
}

export function forwardStatus(id: string): ForwardStatus {
  return useForwards.getState().status[id] ?? { id, state: 'stopped', connections: 0 }
}

export async function saveForward(input: ForwardRuleInput): Promise<boolean> {
  const res = await api.forwards.save(input)
  if (!res.ok) {
    useApp.getState().toast('error', errorText(t, res.error))
    return false
  }
  const rule = res.value
  useForwards.setState((s) => ({
    rules: s.rules.some((r) => r.id === rule.id) ? s.rules.map((r) => (r.id === rule.id ? rule : r)) : [...s.rules, rule]
  }))
  return true
}

export async function deleteForward(rule: ForwardRule): Promise<void> {
  const ok = await useApp.getState().confirm({
    title: t('fwd.deleteTitle', { name: forwardName(rule) }),
    body: t('fwd.deleteBody'),
    confirmLabel: t('common.delete'),
    danger: true
  })
  if (!ok) return
  await api.forwards.remove(rule.id)
  useForwards.setState((s) => {
    const status = { ...s.status }
    delete status[rule.id]
    return { rules: s.rules.filter((r) => r.id !== rule.id), status }
  })
}

/**
 * Starts a rule. When its host is not connected, the connection opens in a new tab in the
 * background (prompts still appear) and the rule starts as soon as it is up.
 */
export async function startForward(rule: ForwardRule): Promise<void> {
  const state = await api.forwards.start(rule.id)
  if (state !== 'waiting') return
  const sessions = Object.values(useSessions.getState().sessions)
  const opening = sessions.some((s) => s.target.hostId === rule.hostId && s.status !== 'disconnected')
  if (!opening) useSessions.getState().openTarget({ hostId: rule.hostId }, undefined, { background: true })
}

export function stopForward(rule: ForwardRule): Promise<void> {
  return api.forwards.stop(rule.id)
}

/** The rule's own label, or what it does in a few words. */
export function forwardName(rule: ForwardRule): string {
  if (rule.label) return rule.label
  if (rule.type === 'dynamic') return t('fwd.socksOn', { port: rule.bindPort })
  return `${rule.bindPort} → ${rule.destHost}:${rule.destPort}`
}
