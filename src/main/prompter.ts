// Routes questions from SSH sessions (host keys, passwords, 2FA) to the renderer.
import { randomUUID } from 'node:crypto'
import type { PromptRequest, PromptResponse } from '../shared/types'
import type { Prompter, PromptInput } from './ssh/session'

interface Pending {
  sessionId: string
  kind: PromptRequest['kind']
  resolve: (r: PromptResponse | null) => void
}

const RESPONSE_KIND: Record<PromptRequest['kind'], PromptResponse['kind']> = {
  'hostkey-new': 'hostkey',
  'hostkey-changed': 'hostkey',
  password: 'secret',
  passphrase: 'secret',
  'keyboard-interactive': 'answers'
}

export class IpcPrompter implements Prompter {
  private pending = new Map<string, Pending>()

  constructor(
    private readonly send: (req: PromptRequest) => void,
    private readonly sendCancel: (id: string) => void
  ) {}

  ask(sessionId: string, req: PromptInput): Promise<PromptResponse | null> {
    const id = randomUUID()
    return new Promise((resolve) => {
      this.pending.set(id, { sessionId, kind: req.kind, resolve })
      this.send({ ...req, id, sessionId } as PromptRequest)
    })
  }

  notify(sessionId: string, req: PromptInput): void {
    // Not tracked as pending: closing the session must not take this warning away.
    this.send({ ...req, id: randomUUID(), sessionId } as PromptRequest)
  }

  /** Returns false if the id is unknown or the response does not fit the question. */
  respond(id: string, response: PromptResponse): boolean {
    const p = this.pending.get(id)
    if (!p) return false
    if (RESPONSE_KIND[p.kind] !== response.kind) return false
    this.pending.delete(id)
    p.resolve(response)
    return true
  }

  cancelAll(sessionId: string): void {
    for (const [id, p] of this.pending) {
      if (p.sessionId !== sessionId) continue
      this.pending.delete(id)
      p.resolve(null)
      this.sendCancel(id)
    }
  }
}
