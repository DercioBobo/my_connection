import { create } from 'zustand'
import type { TransferEvent } from '../../../shared/types'
import { errorText, t as translate } from '../i18n'
import { api } from '../lib/api'
import { useApp } from './app'

interface TransfersState {
  list: TransferEvent[]
  /** Bumped when a transfer finishes, so open folders can refresh. */
  doneTick: number
  clearFinished(): void
}

export const useTransfers = create<TransfersState>((set) => ({
  list: [],
  doneTick: 0,
  clearFinished: () => set((s) => ({ list: s.list.filter((x) => x.state === 'running') }))
}))

export function initTransferEvents(): void {
  api.sftp.onProgress((ev) =>
    useTransfers.setState((s) => {
      const exists = s.list.some((x) => x.id === ev.id)
      const list = exists ? s.list.map((x) => (x.id === ev.id ? ev : x)) : [...s.list, ev]
      return { list, doneTick: ev.state === 'running' ? s.doneTick : s.doneTick + 1 }
    })
  )
}

/** Remote files open in a local app: say when one opens and when a save reaches the server; ask on conflicts. */
export function initEditEvents(): void {
  const announced = new Set<string>()
  api.sftp.onEdit((ev) => {
    const app = useApp.getState()
    const t = translate
    if (ev.state === 'opened' && !announced.has(ev.id)) {
      announced.add(ev.id)
      app.toast('info', t('edit.opened', { name: ev.name }))
    } else if (ev.state === 'saved') {
      app.toast('info', t('edit.saved', { name: ev.name }))
      useTransfers.setState((s) => ({ doneTick: s.doneTick + 1 }))
    } else if (ev.state === 'error') {
      app.toast('error', `${ev.name}: ${errorText(t, ev.error)}`)
    } else if (ev.state === 'conflict') {
      void app
        .confirm({
          title: t('edit.conflictTitle', { name: ev.name }),
          body: t('edit.conflictBody'),
          confirmLabel: t('edit.overwrite'),
          danger: true
        })
        .then((overwrite) => {
          void api.sftp.editResolve(ev.id, overwrite)
          if (!overwrite) app.toast('info', t('edit.kept'))
        })
    } else if (ev.state === 'closed') announced.delete(ev.id)
  })
}
