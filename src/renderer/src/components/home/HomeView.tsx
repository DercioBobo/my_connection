import { ChevronLeft, Clock, FileDown, Plus, Search, Server } from 'lucide-react'
import { useMemo, useState, type ReactNode } from 'react'
import type { Host } from '../../../../shared/types'
import { useT } from '../../i18n'
import { fuzzyScore } from '../../lib/fuzzy'
import { HOST_COLOR_HEX } from '../../lib/hostColors'
import { connectHost } from '../../store/actions'
import { useApp } from '../../store/app'
import { Button, EmptyState, Input } from '../ui/primitives'
import { GroupCard } from './GroupCard'
import { HistoryPanel } from './HistoryPanel'
import { HostCard } from './HostCard'
import { QuickConnect } from './QuickConnect'

type HostSort = 'name' | 'recent'
/** A display preference, so it stays in localStorage like the side panel choice. */
const SORT_KEY = 'myconn.hostSort'
const loadSort = (): HostSort => {
  try {
    return localStorage.getItem(SORT_KEY) === 'recent' ? 'recent' : 'name'
  } catch {
    return 'name'
  }
}

/** Below this many hosts every host is already on screen, so a recent strip would only repeat them. */
const RECENT_STRIP_MIN_HOSTS = 9

function Section({ title, count, children }: { title: string; count?: number; children: ReactNode }): ReactNode {
  return (
    <section className="flex flex-col gap-2.5">
      <h2 className="flex items-center gap-2 text-[13px] font-semibold text-muted">
        {title}
        {count !== undefined && <span className="rounded-full bg-hover px-1.5 text-[11px] font-medium text-subtle">{count}</span>}
      </h2>
      <div className="grid grid-cols-[repeat(auto-fill,minmax(260px,1fr))] gap-2.5">{children}</div>
    </section>
  )
}

export function HomeView(): ReactNode {
  const t = useT()
  const hosts = useApp((s) => s.hosts)
  const { openHostEditor, setImport } = useApp.getState()
  const [query, setQuery] = useState('')
  const [group, setGroup] = useState<string>('')
  const [sort, setSortState] = useState<HostSort>(loadSort)
  const setSort = (v: HostSort): void => {
    setSortState(v)
    try {
      localStorage.setItem(SORT_KEY, v)
    } catch {
      /* not saved: only a preference */
    }
  }

  const groups = useMemo(() => [...new Set(hosts.map((h) => h.group).filter(Boolean))].sort((a, b) => a.localeCompare(b)), [hosts])
  // An open group that no longer exists (renamed, emptied) closes.
  const openGroup = group && groups.includes(group) ? group : ''

  const filtered = useMemo(() => {
    let list =
      sort === 'recent'
        ? [...hosts].sort((a, b) => (b.lastConnectedAt ?? 0) - (a.lastConnectedAt ?? 0) || a.name.localeCompare(b.name))
        : [...hosts].sort((a, b) => a.name.localeCompare(b.name))
    if (openGroup) list = list.filter((h) => h.group === openGroup)
    if (query.trim()) {
      list = list
        .map((h) => ({
          h,
          score: fuzzyScore(query, `${h.name} ${h.username}@${h.address} ${h.group}`)
        }))
        .filter((x) => x.score >= 0)
        .sort((a, b) => b.score - a.score)
        .map((x) => x.h)
    }
    return list
  }, [hosts, query, openGroup, sort])

  const recent = useMemo(
    () =>
      hosts
        .filter((h) => h.lastConnectedAt)
        .sort((a, b) => (b.lastConnectedAt ?? 0) - (a.lastConnectedAt ?? 0))
        .slice(0, 5),
    [hosts]
  )

  const grouped = useMemo(() => {
    const map = new Map<string, Host[]>()
    for (const h of filtered) {
      const key = h.group || ''
      map.set(key, [...(map.get(key) ?? []), h])
    }
    return [...map.entries()].sort(([a], [b]) => (a === '' ? 1 : b === '' ? -1 : a.localeCompare(b)))
  }, [filtered])

  const searching = query.trim() !== ''
  // Top level, not searching: groups as cards, then the hosts without a group.
  const topLevel = !openGroup && !searching && groups.length > 0
  const sections = topLevel ? grouped.filter(([name]) => name === '') : grouped
  const groupHosts = useMemo(() => groups.map((g) => [g, hosts.filter((h) => h.group === g)] as const), [groups, hosts])

  return (
    <div className="absolute inset-0 flex">
      <div className="min-w-0 flex-1 overflow-y-auto">
        <div className="mx-auto flex max-w-5xl flex-col gap-8 px-8 py-8">
          <QuickConnect />

          {hosts.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-border-strong">
              <EmptyState icon={<Server size={22} />} title={t('home.empty.title')} body={t('home.empty.body')}>
                <Button variant="primary" onClick={() => openHostEditor()}>
                  <Plus size={15} />
                  {t('home.newHost')}
                </Button>
                <Button onClick={() => setImport(true)}>
                  <FileDown size={15} />
                  {t('home.import')}
                </Button>
              </EmptyState>
            </div>
          ) : (
            <>
              <div className="flex flex-wrap items-center gap-2">
                <div className="relative min-w-56 flex-1">
                  <Search size={15} className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-subtle" aria-hidden />
                  <Input
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    placeholder={t('home.searchPlaceholder')}
                    aria-label={t('home.searchPlaceholder')}
                    className="pl-9"
                  />
                </div>
                <select
                  value={sort}
                  onChange={(e) => setSort(e.target.value as HostSort)}
                  aria-label={t('home.sort')}
                  title={t('home.sort')}
                  className="h-9 rounded-lg border border-border bg-surface px-3 text-sm text-fg focus:border-accent"
                >
                  <option value="name">{t('home.sort.name')}</option>
                  <option value="recent">{t('home.sort.recent')}</option>
                </select>
                <Button onClick={() => setImport(true)} title={t('home.import')}>
                  <FileDown size={15} />
                  <span className="hidden lg:inline">{t('home.import')}</span>
                </Button>
                <Button variant="primary" onClick={() => openHostEditor(openGroup ? { group: openGroup } : undefined)}>
                  <Plus size={15} />
                  {t('home.newHost')}
                </Button>
              </div>

              {/* Recent connections live in the History panel; when the window is too narrow for it,
                  a slim strip stands in, only when there are enough hosts for it to save scrolling. */}
              {!searching && !openGroup && recent.length > 0 && hosts.length >= RECENT_STRIP_MIN_HOSTS && (
                <nav aria-label={t('home.recent')} className="-mt-4 flex flex-wrap items-center gap-1.5 lg:hidden">
                  <Clock size={14} className="mr-0.5 text-subtle" aria-hidden />
                  {recent.map((h) => (
                    <button
                      key={h.id}
                      type="button"
                      onClick={() => connectHost(h)}
                      title={`${h.username}@${h.address}`}
                      className="flex h-7 max-w-48 items-center gap-1.5 rounded-full border border-border bg-surface px-2.5 text-xs font-medium text-muted hover:border-border-strong hover:text-fg"
                    >
                      <span aria-hidden className="h-2 w-2 shrink-0 rounded-full" style={{ background: HOST_COLOR_HEX[h.color] }} />
                      <span className="truncate">{h.name}</span>
                    </button>
                  ))}
                </nav>
              )}

              {openGroup && (
                <nav aria-label={t('home.groupNav')} className="-mb-4 flex items-center gap-1 text-sm">
                  <button
                    type="button"
                    onClick={() => setGroup('')}
                    className="flex h-8 items-center gap-1 rounded-lg pr-2 pl-1 font-medium text-muted hover:bg-hover hover:text-fg"
                  >
                    <ChevronLeft size={16} />
                    {t('home.allHosts')}
                  </button>
                  <span className="text-subtle">/</span>
                  <span aria-current="page" className="truncate px-1 font-semibold">
                    {openGroup}
                  </span>
                </nav>
              )}

              {topLevel && (
                <section className="flex flex-col gap-2.5">
                  <h2 className="flex items-center gap-2 text-[13px] font-semibold text-muted">
                    {t('home.groups')}
                    <span className="rounded-full bg-hover px-1.5 text-[11px] font-medium text-subtle">{groups.length}</span>
                  </h2>
                  <div className="grid grid-cols-[repeat(auto-fill,minmax(220px,1fr))] gap-2.5">
                    {groupHosts.map(([g, list]) => (
                      <GroupCard
                        key={g}
                        name={g}
                        hosts={list}
                        onOpen={() => {
                          setGroup(g)
                          setQuery('')
                        }}
                      />
                    ))}
                  </div>
                </section>
              )}

              {filtered.length === 0 ? (
                <p className="py-8 text-center text-sm text-muted">{t('home.noResults', { query })}</p>
              ) : (
                sections.map(([name, list]) => (
                  <Section
                    key={name || '__none'}
                    title={openGroup ? t('home.hostsTitle') : name || (groups.length ? t('home.noGroup') : t('home.allHosts'))}
                    count={list.length}
                  >
                    {list.map((h) => (
                      <HostCard key={h.id} host={h} />
                    ))}
                  </Section>
                ))
              )}
            </>
          )}
        </div>
      </div>
      <HistoryPanel />
    </div>
  )
}
