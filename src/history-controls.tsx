import { atom, Box, Button, read, Select, set, Stack, Tab, Tabs, Text } from 'orca'
import { FILTERS, group, history, MAX_MARKS, PAGE, signature, stamp, unknownOf, type Filter } from './core/history'
import { PROVIDERS, type ProviderId } from './core/types'
import type { TaskRow } from './core/view'
import { SERVICE_NAMES, ui, type Lang } from './i18n'

const managing = atom(false)
const status = atom<Filter>('all')
const service = atom<ProviderId | null>(null)
const filed = atom(false)
const limit = atom(PAGE)
const page = atom(0)
const pending = atom<string | null>(null)
const archived = atom<string[]>('history-archive-v1', [], { persist: 'plugin' })
const labels = { all: 'allStatuses', active: 'historyActive', attention: 'historyAttention',
  ended: 'historyEnded', failures: 'historyFailed' } as const

export function historyChanged() {
  set(pending, null)
}

function storedMarks() {
  return Array.isArray(read(archived)) ? read(archived).filter(x => typeof x === 'string').slice(-MAX_MARKS) : []
}

export function refreshHistory(tasks: TaskRow[]) {
  const marks = storedMarks()
  const current = history(tasks.map(task => ({ task })), marks, read(filed), read(status), read(service), PAGE)
  if (read(filed) && !current.archivedCount) {
    set(filed, false)
    set(status, 'all')
    set(service, null)
  }
  if (read(pending) && read(pending) !== signature('ended', current.eligible) && read(pending) !== signature('unknown', current.unknown)) historyChanged()
}

export function taskHistory<T extends { task: TaskRow }>(ordered: T[], lang: Lang, disabled: boolean, collapse: () => void) {
  const t = (key: Parameters<typeof ui>[1]) => ui(lang, key)
  const marks = storedMarks()
  const kind = read(status)
  const provider = read(service)
  const snapshot = history(ordered, marks, read(filed), kind, provider, read(limit))
  const inArchive = read(filed) && snapshot.archivedCount > 0
  const view = read(filed) && !inArchive ? history(ordered, marks, false, kind, provider, read(limit)) : snapshot
  const filtered = kind !== 'all' || provider !== null
  // What the current tab holds without a filter. The tabs show totals: a filter never changes them.
  const total = inArchive ? view.archivedCount : ordered.length - view.archivedCount
  const organizing = read(managing)
  const count = (label: string, n: number) => label + ' · ' + n
  const found = (status: Filter, service: ProviderId | null) => history(ordered, marks, inArchive, status, service, PAGE).count
  function resetView() {
    collapse()
    set(page, 0)
    set(limit, PAGE)
    historyChanged()
  }
  function resetFilters() {
    set(status, 'all')
    set(service, null)
    resetView()
  }
  function showTab(tab: string) {
    set(filed, tab === 'archived')
    resetFilters()
  }
  function move(keys: string[]) {
    if (disabled || !keys.length) return
    const next = new Set(marks)
    for (const key of keys) {
      if (inArchive) next.delete(key)
      else next.add(key)
    }
    set(archived, [...next].slice(-MAX_MARKS))
    set(filed, inArchive && keys.length < view.archivedCount)
    if (inArchive && keys.length === view.archivedCount) resetFilters()
    else resetView()
  }
  // One confirmation for one batch: a change of its set, or of the other batch, cancels it.
  const batch = (kind: 'ended' | 'unknown', keys: string[], label: 'archiveBatch' | 'archiveUnknown') => {
    const key = signature(kind, keys)
    return read(pending) === key ? (
      <Box direction="row" wrap gap="xs">
        <Button size="xs" variant="outline" onPress={() => {
          if (read(pending) === key) move(keys)
        }}>{count(t('confirmArchive'), keys.length)}</Button>
        <Button size="xs" variant="ghost" onPress={historyChanged}>{t('archiveCancel')}</Button>
      </Box>
    ) : (
      <Button size="xs" variant="outline" disabled={!keys.length} onPress={() => set(pending, key)}>{count(t(label), keys.length)}</Button>
    )
  }
  // A choice that would show nothing cannot be made. The one in force stays, whatever it shows now.
  const option = (value: string, label: string, n: number, chosen: boolean) =>
    ({ value, label: count(label, n), disabled: !n && !chosen })
  const bar = (
    <Stack gap="xs">
      {/* Organize goes to the next line rather than out of a narrow panel. */}
      <Box direction="row" align="center" gap="xs" wrap>
        <Box grow>
          <Tabs label={t('listTabs')} value={inArchive ? 'archived' : 'tasks'} onChange={showTab}>
            <Tab value="tasks" label={count(t('historyTasks'), ordered.length - view.archivedCount)} />
            <Tab value="archived" label={count(t('archivedList'), view.archivedCount)} disabled={!view.archivedCount} />
          </Tabs>
        </Box>
        <Box shrink={false}>
          <Button size="xs" variant={organizing ? 'outline' : 'ghost'} disabled={disabled}
            onPress={() => { historyChanged(); set(managing, !organizing) }}>{t('manageList')}</Button>
        </Box>
      </Box>
      <Box direction="row" align="center" gap="xs" wrap>
        <Select label={t('statusFilter')} labelHidden value={kind}
          options={FILTERS.filter(k => !inArchive || k === 'all' || k === 'failures').map(k =>
            k === 'all' ? { value: k, label: t(labels[k]) } : option(k, t(labels[k]), found(k, provider), kind === k))}
          onChange={value => { set(status, value as Filter); resetView() }} />
        <Select label={t('serviceFilter')} labelHidden value={provider ?? 'all'}
          options={[{ value: 'all', label: t('anyService') },
            ...PROVIDERS.map(p => option(p, SERVICE_NAMES[p], found(kind, p), provider === p))]}
          onChange={value => { set(service, value === 'all' ? null : value as ProviderId); resetView() }} />
        {filtered ? <Button size="xs" variant="ghost" onPress={resetFilters}>{t('resetList')}</Button> : null}
        {filtered ? <Text muted size="xs">{t('filteredCount').replace('{n}', String(view.count)).replace('{total}', String(total))}</Text> : null}
      </Box>
      {view.hiddenAttention ? <Text size="xs" tone="warning">{count(t('hiddenAttention'), view.hiddenAttention)}</Text> : null}
      {organizing && !disabled ? (
        <Stack gap="xs">
          <Text size="xs" muted>{t('archiveNote')}</Text>
          {filtered ? <Text size="xs" muted>{t('batchFiltered')}</Text> : null}
          <Box direction="row" align="center" wrap gap="xs">
            {inArchive ? (
              <Button size="xs" variant="outline" disabled={!view.eligible.length}
                onPress={() => move(view.eligible)}>{count(t('restoreBatch'), view.eligible.length)}</Button>
            ) : batch('ended', view.eligible, 'archiveBatch')}
            {!inArchive && view.unknown.length ? batch('unknown', view.unknown, 'archiveUnknown') : null}
          </Box>
        </Stack>
      ) : null}
      {!view.count ? <Text size="sm" muted>{t(filtered ? 'noMatches' : 'listEmpty')}</Text> : null}
    </Stack>
  )
  const single = (row: TaskRow) => group(row) === 'ended' || unknownOf(row)
    ? <Button size="xs" variant="ghost" disabled={disabled} onPress={() => move([stamp(row)])}>{t(inArchive ? 'restoreOne' : 'archiveOne')}</Button>
    : null
  const more = view.more > 0 ? <Button size="sm" variant="ghost" onPress={() => set(limit, read(limit) + PAGE)}>
    {count(t('earlier'), view.more)}
  </Button> : null
  // Pending deliveries can outlive the normal history window.
  const size = PAGE * 3
  const pages = Math.ceil(view.visible.length / size)
  if (pages <= 1) return { bar, single, more, visible: view.visible }
  const current = Math.min(read(page), pages - 1)
  const go = (n: number) => { collapse(); set(page, n) }
  const navigation = <Box direction="row" gap="xs" align="center">
    <Button size="xs" variant="ghost" disabled={current === 0} onPress={() => go(current - 1)}>{t('previousPage')}</Button>
    <Text muted size="xs">{String(current + 1) + ' / ' + pages}</Text>
    <Button size="xs" variant="ghost" disabled={current + 1 >= pages} onPress={() => go(current + 1)}>{t('nextPage')}</Button>
  </Box>
  return { bar: <Stack gap="xs">{bar}{navigation}</Stack>, single, more: current + 1 === pages ? more : null,
    visible: view.visible.slice(current * size, (current + 1) * size) }
}
