// Two folders side by side, each on this PC or on any connected server. Copies go in any
// direction: upload, download, or server to server (streamed through the app). Each side's
// choice and folder are kept while the app runs, so leaving the page loses nothing.
import { ArrowLeft, ArrowRight } from 'lucide-react'
import { useState, type ReactNode } from 'react'
import type { RemoteEntry } from '../../../../shared/types'
import { errorText, useT } from '../../i18n'
import { api } from '../../lib/api'
import { activeSession } from '../../store/actions'
import { useApp } from '../../store/app'
import { TransferList } from '../sftp/TransferList'
import { IconButton } from '../ui/primitives'
import { FilePane, type PaneState, type Side } from './FilePane'

let remembered: Record<Side, PaneState> | null = null

function initial(): Record<Side, PaneState> {
  if (remembered) return remembered
  const s = activeSession()
  return {
    left: { source: { kind: 'local' }, cwd: null },
    right: { source: s && s.status === 'connected' ? { kind: 'remote', sessionId: s.id } : null, cwd: null }
  }
}

export function FilesView(): ReactNode {
  const t = useT()
  const toast = useApp((s) => s.toast)
  const [panes, setPanes] = useState(initial)
  const [selection, setSelection] = useState<Record<Side, RemoteEntry[]>>({ left: [], right: [] })

  const update = (side: Side, patch: Partial<PaneState>): void =>
    setPanes((p) => {
      const next = { ...p, [side]: { ...p[side], ...patch } }
      remembered = next
      return next
    })

  const copy = async (from: Side, items: RemoteEntry[]): Promise<void> => {
    const to: Side = from === 'left' ? 'right' : 'left'
    const src = panes[from].source
    const dst = panes[to].source
    const dir = panes[to].cwd
    if (items.length === 0) return toast('info', t('files.nothingSelected'))
    if (!src || !dst || dir === null || dir === '') return toast('info', t('files.noTarget'))
    if (src.kind === 'local' && dst.kind === 'local') return toast('info', t('files.localToLocal'))
    const list = items.map((e) => ({ path: e.path, isDir: e.isDir }))
    const res =
      src.kind === 'local' && dst.kind === 'remote'
        ? await api.sftp.upload(
            dst.sessionId,
            items.map((e) => e.path),
            dir
          )
        : src.kind === 'remote' && dst.kind === 'local'
          ? await api.sftp.download(src.sessionId, list, dir)
          : src.kind === 'remote' && dst.kind === 'remote'
            ? await api.sftp.copy(src.sessionId, list, dst.sessionId, dir)
            : null
    if (res && !res.ok) toast('error', errorText(t, res.error))
  }

  const pane = (side: Side): ReactNode => (
    <FilePane
      side={side}
      label={side === 'left' ? t('files.left') : t('files.right')}
      state={panes[side]}
      onChange={(patch) => update(side, patch)}
      selected={selection[side]}
      onSelect={(entries) => setSelection((s) => ({ ...s, [side]: entries }))}
      onCopy={(entries) => void copy(side, entries)}
      onDropFrom={(entries) => void copy(side === 'left' ? 'right' : 'left', entries)}
      onDropFiles={(paths) => {
        const dst = panes[side].source
        const dir = panes[side].cwd
        if (dst?.kind === 'remote' && dir)
          void api.sftp.upload(dst.sessionId, paths, dir).then((res) => !res.ok && toast('error', errorText(t, res.error)))
      }}
    />
  )

  return (
    <div className="absolute inset-0 flex flex-col overflow-hidden">
      <header className="px-6 pt-5 pb-3">
        <h1 className="text-lg font-semibold">{t('files.title')}</h1>
        <p className="mt-0.5 text-[13px] text-muted">{t('files.intro')}</p>
      </header>
      <div className="flex min-h-0 flex-1 gap-2 px-4">
        {pane('left')}
        <div className="flex flex-col items-center justify-center gap-2">
          <IconButton label={t('files.copyRight')} onClick={() => void copy('left', selection.left)} disabled={!selection.left.length}>
            <ArrowRight size={16} />
          </IconButton>
          <IconButton label={t('files.copyLeft')} onClick={() => void copy('right', selection.right)} disabled={!selection.right.length}>
            <ArrowLeft size={16} />
          </IconButton>
        </div>
        {pane('right')}
      </div>
      <div className="px-4 pb-3">
        <TransferList />
      </div>
    </div>
  )
}
