import {
  ArrowUp,
  Download,
  File,
  Folder,
  FolderPlus,
  House,
  Link2,
  Loader2,
  Pencil,
  RefreshCw,
  SquarePen,
  Trash2,
  Upload
} from 'lucide-react'
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import type { AppError, RemoteEntry } from '../../../../shared/types'
import { errorText, useT } from '../../i18n'
import { api } from '../../lib/api'
import { formatBytes, formatDate } from '../../lib/format'
import { activeSession } from '../../store/actions'
import { useApp } from '../../store/app'
import { useSessions } from '../../store/sessions'
import { useTransfers } from '../../store/transfers'
import { Menu } from '../ui/Menu'
import { SidePanel } from '../layout/SidePanel'
import { cx, IconButton, Input } from '../ui/primitives'
import { TransferList } from './TransferList'

function parentOf(path: string): string {
  if (path === '/' || !path) return '/'
  const trimmed = path.replace(/\/+$/, '')
  const idx = trimmed.lastIndexOf('/')
  return idx <= 0 ? '/' : trimmed.slice(0, idx)
}

function joinPath(dir: string, name: string): string {
  return dir.endsWith('/') ? dir + name : `${dir}/${name}`
}

/** Per-session last folder, so switching tabs keeps your place. */
const lastPath = new Map<string, string>()

function Browser({ sessionId }: { sessionId: string }): ReactNode {
  const t = useT()
  const lang = useApp((s) => s.settings.language)
  const { confirm, toast } = useApp.getState()
  const doneTick = useTransfers((s) => s.doneTick)
  const [cwd, setCwd] = useState<string | null>(lastPath.get(sessionId) ?? null)
  const [pathInput, setPathInput] = useState('')
  const [entries, setEntries] = useState<RemoteEntry[]>([])
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<AppError | null>(null)
  const [selected, setSelected] = useState<string | null>(null)
  const [renaming, setRenaming] = useState<string | null>(null)
  const [creating, setCreating] = useState(false)
  const [dragOver, setDragOver] = useState(false)
  const [menu, setMenu] = useState<{ x: number; y: number; entry: RemoteEntry } | null>(null)
  const dragDepth = useRef(0)

  const load = useCallback(
    async (path: string) => {
      setLoading(true)
      const res = await api.sftp.list(sessionId, path)
      setLoading(false)
      if (res.ok) {
        setEntries(res.value)
        setCwd(path)
        setPathInput(path)
        setError(null)
        lastPath.set(sessionId, path)
      } else {
        setError(res.error)
      }
    },
    [sessionId]
  )

  useEffect(() => {
    let cancelled = false
    const start = lastPath.get(sessionId)
    if (start) void load(start)
    else
      void api.sftp.home(sessionId).then((res) => {
        if (cancelled) return
        if (res.ok) void load(res.value)
        else setError(res.error)
      })
    return () => {
      cancelled = true
    }
  }, [sessionId, load])

  useEffect(() => {
    if (cwd && doneTick > 0) void load(cwd)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [doneTick])

  const report = (res: { ok: boolean; error?: AppError }): boolean => {
    if (!res.ok) toast('error', errorText(t, res.error))
    return res.ok
  }

  // Folders open here; files open in their app on this PC, and each save goes back to the server.
  const open = (e: RemoteEntry): void => {
    if (e.isDir) void load(e.path)
    else void edit(e)
  }

  const edit = async (e: RemoteEntry): Promise<void> => {
    report(await api.sftp.edit(sessionId, e.path))
  }

  const download = async (e: RemoteEntry): Promise<void> => {
    const res = await api.sftp.download(sessionId, [{ path: e.path, isDir: e.isDir }])
    if (res) report(res)
  }

  const remove = async (e: RemoteEntry): Promise<void> => {
    const ok = await confirm({
      title: t('sftp.deleteTitle', { name: e.name }),
      body: e.isDir && !e.isLink ? t('sftp.deleteBodyDir') : t('sftp.deleteBodyFile'),
      confirmLabel: t('common.delete'),
      danger: true
    })
    if (!ok) return
    if (report(await api.sftp.remove(sessionId, e.path, e.isDir && !e.isLink)) && cwd) void load(cwd)
  }

  const rename = async (e: RemoteEntry, name: string): Promise<void> => {
    setRenaming(null)
    const clean = name.trim()
    if (!clean || clean === e.name || clean.includes('/') || !cwd) return
    if (report(await api.sftp.rename(sessionId, e.path, joinPath(cwd, clean)))) void load(cwd)
  }

  const mkdir = async (name: string): Promise<void> => {
    setCreating(false)
    const clean = name.trim()
    if (!clean || clean.includes('/') || !cwd) return
    if (report(await api.sftp.mkdir(sessionId, joinPath(cwd, clean)))) void load(cwd)
  }

  const uploadPaths = async (paths: string[]): Promise<void> => {
    if (!cwd || paths.length === 0) return
    report(await api.sftp.upload(sessionId, paths, cwd))
  }

  const onDrop = (e: React.DragEvent): void => {
    e.preventDefault()
    dragDepth.current = 0
    setDragOver(false)
    const paths = Array.from(e.dataTransfer.files)
      .map((f) => api.app.pathForFile(f))
      .filter(Boolean)
    if (paths.length === 0) {
      toast('error', t('sftp.notLocal'))
      return
    }
    void uploadPaths(paths)
  }

  const isFileDrag = (e: React.DragEvent): boolean => e.dataTransfer.types.includes('Files')

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex items-center gap-0.5 px-2 pb-2">
        <IconButton size="sm" label={t('sftp.up')} onClick={() => cwd && void load(parentOf(cwd))} disabled={!cwd || cwd === '/'}>
          <ArrowUp size={15} />
        </IconButton>
        <IconButton
          size="sm"
          label={t('sftp.home')}
          onClick={() => void api.sftp.home(sessionId).then((r) => (r.ok ? load(r.value) : setError(r.error)))}
        >
          <House size={15} />
        </IconButton>
        <IconButton size="sm" label={t('common.refresh')} onClick={() => cwd && void load(cwd)} disabled={!cwd}>
          <RefreshCw size={14} className={cx(loading && 'animate-spin')} />
        </IconButton>
        <div className="flex-1" />
        <IconButton size="sm" label={t('sftp.newFolder')} onClick={() => setCreating(true)} disabled={!cwd}>
          <FolderPlus size={15} />
        </IconButton>
        <IconButton
          size="sm"
          label={t('sftp.upload')}
          disabled={!cwd}
          onClick={() => void api.app.pickFiles().then((paths) => uploadPaths(paths))}
        >
          <Upload size={15} />
        </IconButton>
      </div>
      <form
        className="px-3 pb-2"
        onSubmit={(e) => {
          e.preventDefault()
          if (pathInput.trim()) void load(pathInput.trim())
        }}
      >
        <Input
          value={pathInput}
          onChange={(e) => setPathInput(e.target.value)}
          aria-label={t('sftp.path')}
          spellCheck={false}
          className="h-8 font-mono text-xs"
        />
      </form>

      <div
        className={cx(
          'relative mx-2 min-h-0 flex-1 overflow-y-auto rounded-lg border transition-colors',
          dragOver ? 'border-accent bg-accent-soft/40' : 'border-transparent'
        )}
        onDragEnter={(e) => {
          if (!isFileDrag(e)) return
          dragDepth.current++
          setDragOver(true)
        }}
        onDragLeave={() => {
          dragDepth.current = Math.max(0, dragDepth.current - 1)
          if (dragDepth.current === 0) setDragOver(false)
        }}
        onDragOver={(e) => {
          if (isFileDrag(e)) {
            e.preventDefault()
            e.dataTransfer.dropEffect = 'copy'
          }
        }}
        onDrop={onDrop}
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
        {error ? (
          <p role="alert" className="p-4 text-[13px] text-danger">
            {errorText(t, error)}
          </p>
        ) : loading && entries.length === 0 ? (
          <p className="flex items-center gap-2 p-4 text-[13px] text-muted">
            <Loader2 size={14} className="animate-spin" />
            {t('sftp.loading')}
          </p>
        ) : entries.length === 0 && !creating ? (
          <p className="p-4 text-center text-[13px] text-muted">{t('sftp.empty')}</p>
        ) : (
          <ul role="listbox" aria-label={cwd ?? ''} className="py-1">
            {entries.map((e) => (
              <li
                key={e.path}
                role="option"
                aria-selected={selected === e.path}
                tabIndex={0}
                onClick={() => setSelected(e.path)}
                onDoubleClick={() => open(e)}
                onKeyDown={(ev) => {
                  if (renaming) return
                  if (ev.key === 'Enter') open(e)
                  if (ev.key === 'F2') setRenaming(e.path)
                  if (ev.key === 'Delete') void remove(e)
                  if (ev.key === 'Backspace' && cwd) void load(parentOf(cwd))
                }}
                onContextMenu={(ev) => {
                  ev.preventDefault()
                  ev.stopPropagation()
                  setSelected(e.path)
                  setMenu({ x: ev.clientX, y: ev.clientY, entry: e })
                }}
                className={cx(
                  'group flex cursor-default items-center gap-2 rounded-md px-2 py-1 text-[13px] transition-colors',
                  selected === e.path ? 'bg-accent-soft' : 'hover:bg-hover'
                )}
              >
                {e.isDir ? <Folder size={15} className="shrink-0 text-accent" /> : <File size={15} className="shrink-0 text-subtle" />}
                {renaming === e.path ? (
                  <input
                    autoFocus
                    defaultValue={e.name}
                    aria-label={t('common.rename')}
                    onClick={(ev) => ev.stopPropagation()}
                    onBlur={(ev) => void rename(e, ev.currentTarget.value)}
                    onKeyDown={(ev) => {
                      ev.stopPropagation()
                      if (ev.key === 'Enter') ev.currentTarget.blur()
                      if (ev.key === 'Escape') setRenaming(null)
                    }}
                    className="h-6 min-w-0 flex-1 rounded border border-accent bg-surface px-1.5 text-[13px] outline-none"
                  />
                ) : (
                  <span className="min-w-0 flex-1 truncate" title={`${e.name}\n${formatDate(e.mtime, lang)}`}>
                    {e.name}
                    {e.isLink && <Link2 size={11} className="ml-1 inline text-subtle" aria-label="link" />}
                  </span>
                )}
                {!e.isDir && <span className="shrink-0 text-[11px] text-subtle tabular-nums">{formatBytes(e.size)}</span>}
                <span className="hidden shrink-0 gap-0.5 group-hover:flex group-focus-within:flex">
                  <IconButton size="sm" className="h-6 w-6" label={t('sftp.download')} onClick={() => void download(e)}>
                    <Download size={13} />
                  </IconButton>
                  <IconButton size="sm" className="h-6 w-6" label={t('common.delete')} onClick={() => void remove(e)}>
                    <Trash2 size={13} />
                  </IconButton>
                </span>
              </li>
            ))}
          </ul>
        )}
        {dragOver && (
          <div className="pointer-events-none absolute inset-0 flex items-center justify-center p-4 text-center text-[13px] font-medium text-accent">
            {t('sftp.dropNow', { path: cwd ?? '' })}
          </div>
        )}
      </div>
      <p className="px-3 pt-2 text-[11px] text-subtle">{t('sftp.dropHint')}</p>
      {menu && (
        <Menu
          x={menu.x}
          y={menu.y}
          onClose={() => setMenu(null)}
          items={[
            ...(menu.entry.isDir
              ? [{ label: t('sftp.open'), icon: <Folder size={14} />, onSelect: () => open(menu.entry) }]
              : [{ label: t('sftp.edit'), icon: <SquarePen size={14} />, onSelect: () => void edit(menu.entry) }]),
            { label: t('sftp.download'), icon: <Download size={14} />, onSelect: () => void download(menu.entry) },
            { label: t('common.rename'), icon: <Pencil size={14} />, onSelect: () => setRenaming(menu.entry.path) },
            { label: t('common.delete'), icon: <Trash2 size={14} />, danger: true, onSelect: () => void remove(menu.entry) }
          ]}
        />
      )}
    </div>
  )
}

export function SftpPanel(): ReactNode {
  const t = useT()
  // Re-render when the active tab/pane or its status changes.
  useSessions((s) => s.activeTabId)
  useSessions((s) => s.tabs)
  useSessions((s) => s.sessions)
  const session = activeSession()
  const connected = session && session.status === 'connected'

  return (
    <SidePanel panel="sftp" label={t('sftp.title')}>
      {connected ? (
        <Browser key={session.id} sessionId={session.id} />
      ) : (
        <p className="px-4 py-6 text-center text-[13px] text-muted">{t('sftp.noSession')}</p>
      )}
      <TransferList />
    </SidePanel>
  )
}
