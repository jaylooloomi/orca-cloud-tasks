import { atom, Box, Button, read, set, Stack, Text } from 'orca'
import { FILTERS, group, history, MAX_MARKS, PAGE, signature, stamp, unknownOf, type Filter } from './core/history'
import { PROVIDERS, type ProviderId } from './core/types'
import type { TaskRow } from './core/view'
import { SERVICE_NAMES, ui, type Lang } from './i18n'

const mode = atom<'filter' | 'manage' | null>(null)
const status = atom<Filter>('all')
const service = atom<ProviderId | null>(null)
const filed = atom(false)
const limit = atom(PAGE)
const page = atom(0)
const pending = atom<string | null>(null)
const archived = atom<string[]>('history-archive-v1', [], { persist: 'plugin' })
const labels = { all: 'historyAll', active: 'historyActive', attention: 'historyAttention',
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
  if (!current.archivedCount) set(filed, false)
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
  const summary = [provider ? SERVICE_NAMES[provider] : '', kind === 'all' ? '' : t(labels[kind])].filter(Boolean).join(' · ')
  const tools = read(mode)
  const count = (label: string, n: number) => label + ' · ' + n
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
  function switchList() {
    set(filed, !inArchive)
    resetFilters()
    set(mode, 'manage')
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
    resetView()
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
  const toggle = (next: 'filter' | 'manage') => {
    historyChanged()
    set(mode, tools === next ? null : next)
  }
  const bar = (
    <Stack gap="xs">
      <Box direction="row" align="center" gap="xs" wrap>
        <Box grow minWidth={0}><Text muted size="xs">{count(t(inArchive ? 'archivedList' : 'historyTasks'), view.count)}</Text></Box>
        <Button size="xs" variant={tools === 'filter' || filtered ? 'outline' : 'ghost'} onPress={() => toggle('filter')}>{t('filterList')}</Button>
        <Button size="xs" variant={tools === 'manage' ? 'outline' : 'ghost'} disabled={disabled} onPress={() => toggle('manage')}>{t('manageList')}</Button>
      </Box>
      {filtered || inArchive ? (
        <Box direction="row" align="center" wrap gap="xs">
          {filtered ? <Text muted size="xs">{summary}</Text> : null}
          {filtered ? <Button size="xs" variant="ghost" onPress={resetFilters}>{t('resetList')}</Button> : null}
          {inArchive ? <Button size="xs" variant="ghost" onPress={switchList}>{t('backList')}</Button> : null}
        </Box>
      ) : null}
      {view.hiddenAttention ? <Text size="xs" tone="warning">{count(t('hiddenAttention'), view.hiddenAttention)}</Text> : null}
      {tools === 'filter' ? (
        <Box background="muted" radius="md" padding="xs">
          <Stack gap="xs">
            <Box direction="row" align="center" wrap gap="xs">
              {FILTERS.filter(k => !inArchive || k === 'all' || k === 'failures').map(k =>
                <Button key={k} size="xs" variant={kind === k ? 'outline' : 'ghost'}
                  onPress={() => { set(status, k); resetView() }}>{t(labels[k])}</Button>)}
            </Box>
            <Box direction="row" align="center" wrap gap="xs">
              <Button size="xs" variant={provider ? 'ghost' : 'outline'} onPress={() => { set(service, null); resetView() }}>{t('anyService')}</Button>
              {PROVIDERS.map(p => {
                const n = history(ordered, marks, inArchive, kind, p, PAGE).count
                return <Button key={p} size="xs" variant={provider === p ? 'outline' : 'ghost'}
                  onPress={() => { set(service, p); resetView() }}>{count(SERVICE_NAMES[p], n)}</Button>
              })}
            </Box>
          </Stack>
        </Box>
      ) : null}
      {tools === 'manage' && !disabled ? (
        <Stack gap="xs">
          <Text size="xs" muted>{t('archiveNote')}</Text>
          <Box direction="row" align="center" wrap gap="xs">
            {inArchive ? (
              <Button size="xs" variant="outline" disabled={!view.eligible.length}
                onPress={() => move(view.eligible)}>{count(t('restoreBatch'), view.eligible.length)}</Button>
            ) : batch('ended', view.eligible, 'archiveBatch')}
            {!inArchive && view.unknown.length ? batch('unknown', view.unknown, 'archiveUnknown') : null}
            {!inArchive && view.archivedCount > 0 ? (
              <Button size="xs" variant="ghost" onPress={switchList}>{count(t('archivedList'), view.archivedCount)}</Button>
            ) : null}
          </Box>
        </Stack>
      ) : null}
      {!view.count ? <Text size="sm" muted>{t('noMatches')}</Text> : null}
      {!tools && !filtered && !inArchive && view.archivedCount > 0 ?
        <Button size="xs" variant="ghost" onPress={switchList}>{count(t('archivedList'), view.archivedCount)}</Button> : null}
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
