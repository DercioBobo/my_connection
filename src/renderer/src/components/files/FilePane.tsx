// One side of the two-pane file page: this PC or a server, a folder in it, and a selection.
// Copying is done by the page (it knows both sides); a pane only reports what to copy.
import { ArrowUp, File, Folder, FolderPlus, HardDrive, House, Link2, Loader2, RefreshCw, SquarePen, Trash2 } from 'lucide-react'
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import type { AppError, RemoteEntry } from '../../../../shared/types'
import { errorText, useT } from '../../i18n'
import { api } from '../../lib/api'
import { formatBytes, formatDate } from '../../lib/format'
import { useApp } from '../../store/app'
import { sessionTitle, useSessions } from '../../store/sessions'
import { useTransfers } from '../../store/transfers'
import { Menu } from '../ui/Menu'
import { cx, IconButton, Input } from '../ui/primitives'

export type Side = 'left' | 'right'
export type Source = { kind: 'local' } | { kind: 'remote'; sessionId: string }
export interface PaneState {
  source: Source | null
  /** null until the starting folder is known; '' is the list of drives on this PC. */
  cwd: string | null
}

/** What is being dragged between the panes (the browser only carries strings). */
let dragged: { side: Side; entries: RemoteEntry[] } | null = null

function remoteParent(path: string): string {
  const trimmed = path.replace(/\/+$/, '')
  const i = trimmed.lastIndexOf('/')
  return i <= 0 ? '/' : trimmed.slice(0, i)
}

/** A Windows path's parent; a drive root goes up to the list of drives (''). */
function localParent(path: string): string {
  if (/^[A-Za-z]:[\\/]?$/.test(path)) return ''
  const trimmed = path.replace(/[\\/]+$/, '')
  const i = Math.max(trimmed.lastIndexOf('\\'), trimmed.lastIndexOf('/'))
  if (i < 0) return ''
  const parent = trimmed.slice(0, i)
  return /^[A-Za-z]:$/.test(parent) ? parent + '\\' : parent
}

function joinRemote(dir: string, name: string): string {
  return dir.endsWith('/') ? dir + name : `${dir}/${name}`
}

export function FilePane({
  side,
  label,
  state,
  onChange,
  selected,
  onSelect,
  onCopy,
  onDropFrom,
  onDropFiles
}: {
  side: Side
  label: string
  state: PaneState
  onChange(patch: Partial<PaneState>): void
  selected: RemoteEntry[]
  onSelect(entries: RemoteEntry[]): void
  /** Copy these to the other side. */
  onCopy(entries: RemoteEntry[]): void
  /** Entries dragged here from the other side. */
  onDropFrom(entries: RemoteEntry[]): void
  /** Files dropped from Windows Explorer. */
  onDropFiles(paths: string[]): void
}): ReactNode {
  const t = useT()
  const lang = useApp((s) => s.settings.language)
  const hosts = useApp((s) => s.hosts)
  const { confirm, toast } = useApp.getState()
  const sessions = useSessions((s) => s.sessions)
  const doneTick = useTransfers((s) => s.doneTick)
  const [entries, setEntries] = useState<RemoteEntry[]>([])
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<AppError | null>(null)
  const [pathInput, setPathInput] = useState('')
  const [creating, setCreating] = useState(false)
  const [dragOver, setDragOver] = useState(false)
  const [menu, setMenu] = useState<{ x: number; y: number; entry: RemoteEntry } | null>(null)
  const anchor = useRef<number>(-1)
  const depth = useRef(0)

  const { source, cwd } = state
  const session = source?.kind === 'remote' ? sessions[source.sessionId] : undefined
  const remoteId = source?.kind === 'remote' ? source.sessionId : null
  const ready = source?.kind === 'local' || session?.status === 'connected'
  const isLocal = source?.kind === 'local'

  const list = useCallback(
    (path: string) => (isLocal ? api.local.list(path) : remoteId ? api.sftp.list(remoteId, path) : Promise.resolve(null)),
    [isLocal, remoteId]
  )

  // The starting folder: home on this PC or on the server.
  useEffect(() => {
    if (!ready || cwd !== null) return
    let live = true
    if (isLocal) void api.local.home().then((home) => live && onChange({ cwd: home }))
    else if (remoteId)
      void api.sftp.home(remoteId).then((res) => {
        if (!live) return
        if (res.ok) onChange({ cwd: res.value })
        else setError(res.error)
      })
    return () => {
      live = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, cwd, isLocal, remoteId])

  const load = useCallback(async () => {
    if (!ready || cwd === null) return
    setLoading(true)
    const res = await list(cwd)
    setLoading(false)
    if (!res) return
    if (res.ok) {
      setEntries(res.value)
      setError(null)
    } else setError(res.error)
  }, [ready, cwd, list])

  useEffect(() => {
    setPathInput(cwd ?? '')
    onSelect([])
    anchor.current = -1
    void load()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cwd, source?.kind, remoteId, ready])

  useEffect(() => {
    if (doneTick > 0) void load()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [doneTick])

  const go = (path: string): void => onChange({ cwd: path })
  const up = (): void => {
    if (cwd === null || cwd === '' || cwd === '/') return
    go(isLocal ? localParent(cwd) : remoteParent(cwd))
  }

  const open = (e: RemoteEntry): void => {
    if (e.isDir) go(e.path)
    else if (remoteId) void api.sftp.edit(remoteId, e.path).then((res) => !res.ok && toast('error', errorText(t, res.error)))
  }

  const remove = async (e: RemoteEntry): Promise<void> => {
    if (!remoteId) return
    const ok = await confirm({
      title: t('sftp.deleteTitle', { name: e.name }),
      body: e.isDir && !e.isLink ? t('sftp.deleteBodyDir') : t('sftp.deleteBodyFile'),
      confirmLabel: t('common.delete'),
      danger: true
    })
    if (!ok) return
    const res = await api.sftp.remove(remoteId, e.path, e.isDir && !e.isLink)
    if (!res.ok) toast('error', errorText(t, res.error))
    void load()
  }

  const mkdir = async (name: string): Promise<void> => {
    setCreating(false)
    const clean = name.trim()
    if (!clean || clean.includes('/') || !remoteId || !cwd) return
    const res = await api.sftp.mkdir(remoteId, joinRemote(cwd, clean))
    if (!res.ok) toast('error', errorText(t, res.error))
    void load()
  }

  // Click selects one; Ctrl+click adds or removes; Shift+click selects a range.
  const click = (ev: React.MouseEvent, e: RemoteEntry, index: number): void => {
    if (ev.shiftKey && anchor.current >= 0) {
      const [a, b] = [Math.min(anchor.current, index), Math.max(anchor.current, index)]
      onSelect(entries.slice(a, b + 1))
      return
    }
    anchor.current = index
    if (ev.ctrlKey || ev.metaKey) {
      onSelect(selected.some((x) => x.path === e.path) ? selected.filter((x) => x.path !== e.path) : [...selected, e])
    } else onSelect([e])
  }

  const pick = (value: string): void => {
    if (value === 'local') onChange({ source: { kind: 'local' }, cwd: null })
    else if (value.startsWith('s:')) onChange({ source: { kind: 'remote', sessionId: value.slice(2) }, cwd: null })
    else if (value.startsWith('h:')) {
      // Connects in a new tab, without leaving this page; prompts (host key, password) still appear.
      const sessionId = useSessions.getState().openTarget({ hostId: value.slice(2) }, undefined, { background: true })
      onChange({ source: { kind: 'remote', sessionId }, cwd: null })
    }
  }

  const live = Object.values(sessions).filter((s) => s.status !== 'disconnected' || s.id === remoteId)
  const value = !source ? '' : source.kind === 'local' ? 'local' : `s:${source.sessionId}`
  const canDrop = ready && cwd !== null && cwd !== ''

  let body: ReactNode
  if (!source) body = <p className="p-6 text-center text-[13px] text-muted">{t('files.pick')}</p>
  else if (source.kind === 'remote' && !session) body = <p className="p-6 text-center text-[13px] text-muted">{t('files.closed')}</p>
  else if (session && session.status === 'connecting')
    body = (
      <p className="flex items-center justify-center gap-2 p-6 text-[13px] text-muted">
        <Loader2 size={14} className="animate-spin" />
        {t('files.connecting')}
      </p>
    )
  else if (session && session.status === 'disconnected')
    body = (
      <p role="alert" className="p-6 text-center text-[13px] text-danger">
        {session.error ? errorText(t, session.error) : t('files.closed')}
      </p>
    )
  else if (error)
    body = (
      <p role="alert" className="p-4 text-[13px] text-danger">
        {errorText(t, error)}
      </p>
    )
  else if (loading && entries.length === 0)
    body = (
      <p className="flex items-center gap-2 p-4 text-[13px] text-muted">
        <Loader2 size={14} className="animate-spin" />
        {t('sftp.loading')}
      </p>
    )
  else if (entries.length === 0 && !creating) body = <p className="p-4 text-center text-[13px] text-muted">{t('sftp.empty')}</p>
  else
    body = (
      <ul role="listbox" aria-multiselectable aria-label={`${label}: ${cwd === '' ? t('files.drives') : cwd}`} className="py-1">
        {entries.map((e, i) => {
          const isSel = selected.some((x) => x.path === e.path)
          return (
            <li
              key={e.path}
              role="option"
              aria-selected={isSel}
              tabIndex={0}
              draggable={cwd !== ''}
              onDragStart={(ev) => {
                const items = isSel ? selected : [e]
                if (!isSel) onSelect([e])
                dragged = { side, entries: items }
                ev.dataTransfer.setData('text/plain', items.map((x) => x.name).join('\n'))
                ev.dataTransfer.effectAllowed = 'copy'
              }}
              onDragEnd={() => {
                dragged = null
              }}
              onClick={(ev) => click(ev, e, i)}
              onDoubleClick={() => open(e)}
              onKeyDown={(ev) => {
                if (ev.key === 'Enter') open(e)
                if (ev.key === 'Delete' && !isLocal) void remove(e)
                if (ev.key === 'Backspace') up()
                if (ev.key === ' ') {
                  ev.preventDefault()
                  click(ev as unknown as React.MouseEvent, e, i)
                }
              }}
              onContextMenu={(ev) => {
                ev.preventDefault()
                if (!isSel) onSelect([e])
                setMenu({ x: ev.clientX, y: ev.clientY, entry: e })
              }}
              className={cx(
                'flex cursor-default items-center gap-2 rounded-md px-2 py-1 text-[13px] transition-colors select-none',
                isSel ? 'bg-accent-soft' : 'hover:bg-hover'
              )}
            >
              {cwd === '' ? (
                <HardDrive size={15} className="shrink-0 text-accent" />
              ) : e.isDir ? (
                <Folder size={15} className="shrink-0 text-accent" />
              ) : (
                <File size={15} className="shrink-0 text-subtle" />
              )}
              <span className="min-w-0 flex-1 truncate">
                {e.name}
                {e.isLink && <Link2 size={11} className="ml-1 inline text-subtle" aria-label="link" />}
              </span>
              {!e.isDir && <span className="shrink-0 text-[11px] text-subtle tabular-nums">{formatBytes(e.size)}</span>}
              {e.mtime > 0 && (
                <span className="hidden w-32 shrink-0 text-right text-[11px] text-subtle xl:block">{formatDate(e.mtime, lang)}</span>
              )}
            </li>
          )
        })}
      </ul>
    )

  return (
    <section aria-label={label} className="flex min-w-0 flex-1 flex-col overflow-hidden rounded-xl border border-border bg-surface">
      <div className="flex items-center gap-2 border-b border-border px-2 py-2">
        <select
          value={value}
          onChange={(e) => pick(e.target.value)}
          aria-label={`${label}: ${t('files.source')}`}
          className="h-8 max-w-[45%] min-w-0 rounded-lg border border-border bg-surface px-2 text-[13px] text-fg focus:border-accent"
        >
          {!source && <option value="">{t('files.pick')}</option>}
          <option value="local">{t('files.local')}</option>
          {live.length > 0 && (
            <optgroup label={t('files.sessions')}>
              {live.map((s) => (
                <option key={s.id} value={`s:${s.id}`}>
                  {sessionTitle(s.target)}
                </option>
              ))}
            </optgroup>
          )}
          {hosts.length > 0 && (
            <optgroup label={t('files.hosts')}>
              {hosts.map((h) => (
                <option key={h.id} value={`h:${h.id}`}>
                  {h.name}
                </option>
              ))}
            </optgroup>
          )}
        </select>
        <div className="flex-1" />
        <IconButton size="sm" label={t('sftp.up')} onClick={up} disabled={!ready || !cwd || cwd === '/'}>
          <ArrowUp size={15} />
        </IconButton>
        <IconButton size="sm" label={t('sftp.home')} onClick={() => onChange({ cwd: null })} disabled={!ready}>
          <House size={15} />
        </IconButton>
        <IconButton size="sm" label={t('common.refresh')} onClick={() => void load()} disabled={!ready || cwd === null}>
          <RefreshCw size={14} className={cx(loading && 'animate-spin')} />
        </IconButton>
        {!isLocal && (
          <IconButton size="sm" label={t('sftp.newFolder')} onClick={() => setCreating(true)} disabled={!ready || cwd === null}>
            <FolderPlus size={15} />
          </IconButton>
        )}
      </div>
      {ready && (
        <form
          className="px-2 pt-2"
          onSubmit={(e) => {
            e.preventDefault()
            if (pathInput.trim() || isLocal) go(pathInput.trim())
          }}
        >
          <Input
            value={pathInput}
            onChange={(e) => setPathInput(e.target.value)}
            aria-label={`${label}: ${t('sftp.path')}`}
            placeholder={cwd === '' ? t('files.drives') : undefined}
            spellCheck={false}
            className="h-8 font-mono text-xs"
          />
        </form>
      )}
      <div
        className={cx(
          'relative m-2 min-h-0 flex-1 overflow-y-auto rounded-lg border transition-colors',
          dragOver ? 'border-accent bg-accent-soft/40' : 'border-transparent'
        )}
        onDragEnter={(ev) => {
          const ok = canDrop && ((dragged && dragged.side !== side) || (!isLocal && ev.dataTransfer.types.includes('Files')))
          if (!ok) return
          depth.current++
          setDragOver(true)
        }}
        onDragLeave={() => {
          depth.current = Math.max(0, depth.current - 1)
          if (depth.current === 0) setDragOver(false)
        }}
        onDragOver={(ev) => {
          if (canDrop && ((dragged && dragged.side !== side) || (!isLocal && ev.dataTransfer.types.includes('Files')))) {
            ev.preventDefault()
            ev.dataTransfer.dropEffect = 'copy'
          }
        }}
        onDrop={(ev) => {
          ev.preventDefault()
          depth.current = 0
          setDragOver(false)
          if (dragged && dragged.side !== side) {
            onDropFrom(dragged.entries)
            dragged = null
            return
          }
          const paths = Array.from(ev.dataTransfer.files)
            .map((f) => api.app.pathForFile(f))
            .filter(Boolean)
          if (paths.length) onDropFiles(paths)
        }}
      >
        {creating && (
          <div className="flex items-center gap-2 px-2 py-1.5">
            <Folder size={15} className="shrink-0 text-accent" />
            <input
              autoFocus
              aria-label={t('sftp.newFolderName')}
              placeholder={t('sftp.newFolderName')}
              onBlur={(e) => void mkdir(e.currentTarget.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') e.currentTarget.blur()
                if (e.key === 'Escape') setCreating(false)
              }}
              className="h-7 min-w-0 flex-1 rounded border border-accent bg-surface px-2 text-[13px] outline-none"
            />
          </div>
        )}
        {body}
        {dragOver && (
          <div className="pointer-events-none absolute inset-0 flex items-center justify-center p-4 text-center text-[13px] font-medium text-accent">
            {t('files.dropHere', { path: cwd ?? '' })}
          </div>
        )}
      </div>
      <div className="flex h-7 items-center px-3 pb-2 text-[11px] text-subtle">
        {selected.length > 0 && t('files.selected', { n: selected.length })}
      </div>
      {menu && (
        <Menu
          x={menu.x}
          y={menu.y}
          onClose={() => setMenu(null)}
          items={[
            ...(menu.entry.isDir ? [{ label: t('sftp.open'), icon: <Folder size={14} />, onSelect: () => open(menu.entry) }] : []),
            ...(!menu.entry.isDir && !isLocal
              ? [{ label: t('sftp.edit'), icon: <SquarePen size={14} />, onSelect: () => open(menu.entry) }]
              : []),
            ...(cwd !== ''
              ? [
                  {
                    label: side === 'left' ? t('files.copyRight') : t('files.copyLeft'),
                    icon: <File size={14} />,
                    onSelect: () => onCopy(selected.some((x) => x.path === menu.entry.path) ? selected : [menu.entry])
                  }
                ]
              : []),
            ...(!isLocal
              ? [{ label: t('common.delete'), icon: <Trash2 size={14} />, danger: true, onSelect: () => void remove(menu.entry) }]
              : [])
          ]}
        />
      )}
    </section>
  )
}
