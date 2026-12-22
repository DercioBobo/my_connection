// Queue of questions from main (host keys, passwords, 2FA). One dialog at a time.
import { create } from 'zustand'
import type { PromptRequest, PromptResponse } from '../../../shared/types'
import { api } from '../lib/api'
import { focusTerminal } from '../lib/terminalRegistry'

interface PromptsState {
  queue: PromptRequest[]
  respond(id: string, response: PromptResponse): void
}

export const usePrompts = create<PromptsState>((set, get) => ({
  queue: [],
  respond: (id, response) => {
    const req = get().queue.find((p) => p.id === id)
    set((s) => ({ queue: s.queue.filter((p) => p.id !== id) }))
    void api.prompts.respond(id, response)
    // Give the keyboard back to the terminal that asked, once no other question is pending.
    if (req && get().queue.length === 0) window.setTimeout(() => focusTerminal(req.sessionId), 0)
  }
}))

export function initPromptEvents(): void {
  api.prompts.onRequest((req) => usePrompts.setState((s) => ({ queue: [...s.queue, req] })))
  api.prompts.onCancel((id) => usePrompts.setState((s) => ({ queue: s.queue.filter((p) => p.id !== id) })))
}
