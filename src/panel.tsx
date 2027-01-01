import { atom, Badge, Box, Button, Code, env, Heading, Image, List, ListItem, plugin, read, Separator, set, shell, Skeleton, Stack, Switch, Text, Textarea, Toolbar, type PanelContext } from 'orca'
import { explainFollowUp, explainState } from './core/explain'
import { MAX_PROMPT_CHARS, PROVIDERS, type ProviderId } from './core/types'
import { displayName, type TaskDetail, type TaskRow } from './core/view'
import { langOf, reasonText, SERVICE_NAMES, statusText, ui, unknownNext, type Lang } from './i18n'
import type { Answer, PanelState } from './protocol'
import { historyChanged, refreshHistory, taskHistory } from './history-controls'
import { closeProject, CONNECT_PAGE, pickedProject, pickProject, projectOpen, projectPicker, projectProblem } from './panel-project'

const tasks = atom<TaskRow[] | null>(null)
const enabled = atom<PanelState['enabled'] | null>(null)
const failed = atom(false)
const busy = atom(false)
const notice = atom('')
/** The stop that the person has been asked to confirm, for the expanded task. Nothing is sent before the second press. */
const asking = atom<'stop' | 'withdraw' | null>(null)
const expanded = atom<string | null>(null)
const detail = atom<TaskDetail | null | undefined>(undefined)
const service = atom<ProviderId | null>(null)
// Private drafts live only in this panel, never in named (persisted) atoms.
const draft = atom('')
const suggestion = atom<string | null>(null)
const sharing = atom<string | null>(null)
const edited = atom(false)
const available = atom<string | null>(null)
// Persist only an opaque receipt. A reload or edit after a lost response is not a fresh dispatch.
const requestKey = atom('pending-dispatch-key', '', { persist: 'plugin' })
const follow = atom<{ id: string; after: number; provider: ProviderId } | null>(null)
const replies = atom<Record<string, string>>({})
let revision = 0
let opened = 0

function same(row: TaskRow, d: TaskDetail) {
  return row.panel && d.panel && row.id === d.id && row.provider === d.provider &&
    row.turns === d.turns && row.updatedAt === d.updatedAt && row.status === d.status
}

async function showDetail(row?: TaskRow) {
  const token = ++opened
  set(detail, undefined)
  if (!row?.panel || read(failed)) return
  try {
    const { task } = await plugin.request('tasks.get', { id: row.id })
    if (opened === token) set(detail, task && same(row, task) ? task : null)
  } catch {
    if (opened === token) set(detail, null)
  }
}

function canAsk(row: TaskRow) {
  // The core decides (core/followup.ts offersFollowUp): a finished Codex turn, or a stopped Antigravity turn that
  // has its answer or an unsent continuation. Antigravity never has status done, so this does not test for it.
  return row.panel && row.followUp === true && row.turns > 0
}

function emptyComposer(selected: ProviderId | null = null) {
  return !read(busy) && !read(follow) && !read(requestKey) && !read(suggestion) &&
    !read(draft) && !projectOpen() && read(service) === selected && !read(failed)
}

async function loadSuggestion(id: string, request: number, selected: ProviderId | null = null) {
  if (!emptyComposer(selected) || read(available) !== id) return
  try {
    const result = await plugin.request('tasks.agentDraft', { id })
    // Typing, choosing a service, or a newer list wins over an in-flight read.
    if (request !== revision || !emptyComposer(selected) || read(available) !== id) return
    if (!result.draft || result.draft.id !== id) { set(notice, ui(langOf(env.locale), 'noDraft')); return }
    set(suggestion, id)
    set(sharing, result.draft.shareWith ?? null)
    set(edited, false)
    set(service, result.draft.provider)
    set(draft, result.draft.prompt)
  } catch {
    if (request === revision) set(notice, ui(langOf(env.locale), 'unavailable'))
  }
}

function clearSuggestion() {
  set(suggestion, null)
  set(sharing, null)
  set(edited, false)
  set(draft, '')
  set(service, null)
  closeProject()
}

async function refresh() {
  const request = ++revision
  try {
    const next = await plugin.request('tasks.list', { locale: env.locale })
    if (request !== revision) return
    if (next.unreadable || !next.settingsRead) historyChanged()
    else refreshHistory(next.tasks)
    const ids = new Set(next.tasks.map(t => t.id))
    const stale = next.unreadable ? (read(tasks) ?? []).filter(t => !ids.has(t.id)).slice(0, next.unreadable) : []
    set(tasks, [...next.tasks, ...stale])
    set(enabled, next.settingsRead ? next.enabled : null)
    set(failed, next.unreadable > 0)
    const incoming = next.settingsRead && !next.unreadable ? next.draftId ?? null : null
    set(available, incoming)
    if (read(suggestion) && !read(busy) && !next.unreadable && next.settingsRead && read(suggestion) !== incoming) {
      if (!read(edited)) {
        clearSuggestion()
        set(notice, ui(langOf(env.locale), 'noDraft'))
      }
    } else if (incoming && emptyComposer()) {
      await loadSuggestion(incoming, request)
      if (request !== revision) return
    }
    const key = read(requestKey)
    if (key && !read(busy) && !next.unreadable) {
      const receipt = await plugin.request('tasks.receipt', { key })
      if (request !== revision) return
      if (key === read(requestKey) && !read(busy) && receipt.id && next.tasks.some(t => t.panel && t.id === receipt.id)) {
        set(notice, ui(langOf(env.locale), 'received') + ' #' + receipt.id.slice(0, 8))
      }
    }
    const target = read(follow)
    if (target && !next.tasks.some(t => t.id === target.id && t.turns === target.after && canAsk(t))) {
      set(follow, null)
      if (!read(busy)) set(notice, ui(langOf(env.locale), 'changed'))
    }
    const active = next.tasks.find(t => t.id === read(expanded))
    if (!active || read(failed)) set(expanded, null)
    const saved = read(detail)
    if (!active || !saved || !same(active, saved) || read(failed)) await showDetail(active)
  } catch {
    if (request !== revision) return
    historyChanged()
    set(failed, true)
    set(enabled, null)
    set(expanded, null)
    await showDetail()
  }
}

export function setup(ctx: PanelContext): void {
  ctx.subscriptions.push(plugin.on('tasks.changed', () => void refresh()))
  void refresh()
}

function error(lang: Lang, result: Answer) {
  if (result.ok) return ''
  const aboutProject = projectProblem(lang, result.code)
  if (aboutProject) return aboutProject
  switch (result.code) {
    case 'busy': return ui(lang, 'busy')
    case 'no_workspace': return ui(lang, 'unsafe')
    case 'service_disabled': case 'settings_unread': return ui(lang, 'unavailable')
    case 'task_changed': case 'turn_changed': case 'not_done': return ui(lang, 'changed')
    case 'cli_open': return ui(lang, 'closeCliFirst')
    case 'prompt_size': case 'prompt_characters': case 'prompt_is_session': case 'prompt_is_command': return ui(lang, 'invalid')
    default: return ui(lang, 'uncertain')
  }
}

async function act(lang: Lang, fn: () => Promise<string>) {
  if (read(busy) || read(failed)) return
  set(busy, true)
  set(notice, '')
  try { set(notice, await fn()) }
  catch { set(notice, ui(lang, 'uncertain')) }
  finally {
    await refresh()
    set(busy, false)
  }
}

function servicePicker(lang: Lang, provider: ProviderId | null) {
  const settings = read(enabled)
  const label = ui(lang, 'pick')
  // Equal flex bases keep all three press targets stable, including on selection.
  return (
    <Box background="muted" radius="md" paddingY="xs">
      <Toolbar label={provider ? label + ' · ' + SERVICE_NAMES[provider] : label} gap="none">
        {PROVIDERS.map(p => (
          <Box key={p} grow width={0} minWidth={0} minHeight={30} justify="center" radius="md"
            border={provider === p ? 'accent' : false} background={provider === p ? 'card' : 'none'}>
            <List>
              <ListItem key={'service-' + p} current={provider === p}
                disabled={read(busy) || !settings?.[p]} onPress={() => {
                  if (read(busy) || read(follow) || !read(enabled)?.[p] || p === read(service)) return
                  if (read(suggestion)) set(edited, true)
                  set(service, p)
                  closeProject()
                  set(notice, '')
                }}>
                <Box direction="row" gap="none" align="center" justify="center" minWidth={0}>
                  <Box width={13} height={13} shrink={false} align="center" justify="center">
                    <Image src={`images/providers/${p}.png`} alt="" size="full" fit="contain" />
                  </Box>
                  <Box width={2} shrink={false} />
                  <Text size="xs" weight="medium" truncate>{SERVICE_NAMES[p]}</Text>
                </Box>
              </ListItem>
            </List>
          </Box>
        ))}
      </Toolbar>
    </Box>
  )
}

function compose(lang: Lang) {
  const t = (key: Parameters<typeof ui>[1]) => ui(lang, key)
  const settings = read(enabled)
  const target = read(follow)
  const provider = target ? target.provider : read(service)
  const source = target ? null : read(suggestion)
  const shareWith = source ? read(sharing) : null
  const waiting = read(available)
  const stale = !!source && source !== waiting && !!settings && !read(failed)
  const slot = target ? target.id + ':' + target.after : ''
  const value = target ? read(replies)[slot] ?? '' : read(draft)
  const locked = read(busy)
  // Only for a new task of the person: never for a follow-up or an agent's draft.
  const mayPick = !target && !source && provider === 'claude' && !!settings?.claude
  const project = mayPick && projectOpen() ? pickedProject() : null
  const ready = !!((!mayPick || !projectOpen() || project) && settings && provider && settings[provider] && !read(failed) && value.trim() &&
    (!source || source === waiting) && !(read(requestKey).startsWith('agent-') && !source && !target))
  const send = () => act(lang, async () => {
    if (!ready || !provider || target !== read(follow)) return t('changed')
    if (target) {
      if (value !== read(replies)[slot]) return t('changed')
      const result = await plugin.request('tasks.followUp', { id: target.id, after: target.after, text: value })
      if (!result.ok) return error(lang, result)
      set(replies, { ...read(replies), [slot]: '' })
      set(follow, null)
      return t('continued')
    }
    if (provider !== read(service) || value !== read(draft) || source !== read(suggestion) ||
        (source && (source !== read(available) || shareWith !== read(sharing))) ||
        (mayPick && (projectOpen() ? !project || project !== pickedProject() : !!project))) return t('changed')
    const key = read(requestKey) || (source ? 'agent-' + source : globalThis.crypto.randomUUID())
    set(requestKey, key)
    const result = await plugin.request('tasks.dispatch', { provider, prompt: value, key, ...(shareWith ? { shareWith } : {}),
      ...(project ? { project: { repository: project.repository, digest: project.digest } } : {}) })
    if (!result.ok) {
      const refused = projectProblem(lang, result.code)
      if (refused) {
        set(requestKey, '')
        // Shown again as it is now. Sending it is a new decision.
        if (project) { void pickProject(project.repository, refused); return '' }
      }
      if (['prompt_size', 'prompt_characters', 'prompt_is_session', 'prompt_is_command', 'no_workspace', 'unknown_service', 'service_disabled'].includes(result.code)) set(requestKey, '')
      return error(lang, result)
    }
    clearSuggestion()
    if (source) set(available, null)
    set(requestKey, '')
    return t('submitted')
  })
  return (
    <Stack gap="sm">
      <Box direction="row" align="center" justify="between" wrap gap="xs">
        <Heading level={2}>{t('title')}</Heading>
        {target ? <Text muted size="xs">{SERVICE_NAMES[target.provider] + ' #' + target.id.slice(0, 8)}</Text>
          : !provider ? <Text muted size="xs">{t('pick')}</Text> : null}
      </Box>
      {stale ? (
        <Box direction="row" align="center" wrap gap="xs">
          <Text tone="warning" size="sm">{t('staleDraft')}</Text>
          <Button size="sm" variant="outline" disabled={locked} onPress={() => {
            if (read(busy) || source !== read(suggestion) || source === read(available)) return
            set(suggestion, null)
            set(edited, false)
            set(requestKey, '')
            set(notice, '')
          }}>{t('separate')}</Button>
        </Box>
      ) : source ? (
        <Box direction="row" align="center" gap="xs">
          <Box grow minWidth={0}><Text tone="warning" size="xs">{shareWith
            ? t(provider === 'antigravity' ? 'shareStatus' : provider === 'claude' ? 'shareClaude' : 'shareFirst') + ' #' + shareWith.slice(0, 8)
            : t('suggested')}</Text></Box>
          <Box shrink={false}>
            <Button size="xs" variant="ghost" disabled={locked || !!read(requestKey)} onPress={() => act(lang, async () => {
              if (source !== read(suggestion) || read(requestKey)) return t('changed')
              const result = await plugin.request('tasks.discardDraft', { id: source })
              if (!result.ok) return error(lang, result)
              clearSuggestion()
              set(available, null)
              return t('draftCleared')
            })}>{t('discardDraft')}</Button>
          </Box>
        </Box>
      ) : waiting && !target ? (
        <Box direction="row" align="center" wrap gap="xs">
          {emptyComposer(provider)
            ? <Button size="sm" onPress={() => loadSuggestion(waiting, revision, provider)}>{t('loadDraft')}</Button>
            : <Text muted size="sm">{t('waitingDraft')}</Text>}
        </Box>
      ) : null}
      {!target ? servicePicker(lang, provider) : null}
      {mayPick ? projectPicker(lang, locked, () => set(notice, '')) : null}
      <Textarea label={target ? t('followLabel') : t('task')} labelHidden
        placeholder={target ? t('followLabel') : t('prompt')} value={value} rows={source ? 5 : 2}
        maxLength={MAX_PROMPT_CHARS} disabled={locked}
        onChange={text => {
          if (read(busy) || target !== read(follow)) return
          if (target) set(replies, { ...read(replies), [slot]: text })
          else {
            if (read(suggestion) && text !== read(draft)) set(edited, true)
            set(draft, text)
          }
          set(notice, '')
        }} />
      <Box direction="row" gap="sm" align="center" justify="between" wrap={!!target}>
        {target
          ? <Button size="xs" variant="ghost" disabled={locked} onPress={async () => {
              set(follow, null)
              if (waiting && emptyComposer()) await loadSuggestion(waiting, revision)
            }}>{t('cancel')}</Button>
          : <Box grow minWidth={0}><Text muted size="xs">{t(project ? 'sendsProject' : 'textOnly')}</Text></Box>}
        <Box shrink={false}>
          <Button size="sm" icon="cloud" variant="solid" tone="accent" disabled={!ready || locked} onPress={send}>
            {locked ? t('sending') : target ? t(target.provider === 'antigravity' ? 'followSendAgy' : 'followSend') : t(project ? 'sendProject' : 'send')}
          </Button>
        </Box>
      </Box>
      {!locked && read(requestKey) && !target && !stale ? (
        <Box direction="row" align="center" wrap gap="xs">
          <Text tone="warning" size="sm">{t('pendingReceipt')}</Text>
          <Button size="sm" variant="outline" onPress={() => {
            set(requestKey, '')
            set(notice, '')
          }}>{t('separate')}</Button>
        </Box>
      ) : null}
      {settings && !PROVIDERS.some(p => settings[p]) ? <Text tone="warning" size="sm">{t('disabled')}</Text> : null}
      {!settings && read(tasks) && !read(failed) ? <Text tone="warning" size="sm">{t('unavailable')}</Text> : null}
      {read(notice) ? <Text size="sm">{read(notice)}</Text> : null}
    </Stack>
  )
}

async function toggle(task: TaskRow) {
  if (read(failed) || read(busy)) return
  const active = read(expanded) === task.id ? undefined : task
  set(expanded, active?.id ?? null)
  set(notice, '')
  set(asking, null)
  await showDetail(active)
}

// Style short inline code without making links, images or HTML in replies actionable.
function answerText(reply: string) {
  if (reply.includes('``')) return reply
  const parts = reply.split(/`([^`\r\n]+)`/)
  if (parts.length === 1 || parts.length > 65) return reply
  return parts.map((part, i) => i % 2 ? <Code key={String(i)}>{part}</Code> : part)
}

function details(row: TaskRow, lang: Lang) {
  const t = (key: Parameters<typeof ui>[1]) => ui(lang, key)
  if (!row.panel) {
    const short = row.id.slice(0, 8)
    if (!/^[a-f0-9]{32}$/.test(row.id)) return <Text muted size="sm">{t('legacy')}</Text>
    const match = (read(tasks) ?? []).filter(r => r.provider === row.provider && r.id.startsWith(short))
    return (
      <Stack gap="xs">
        {row.pendingDelivery ? <Text size="sm">{statusText(lang, row.status, row.queued, row.stoppedAnswer, row.unknownKind)} · {t('delivering')} × {row.pendingDelivery}</Text> : null}
        <Text muted size="sm">{row.pendingDelivery ? t('recover') : t('agent')}</Text>
        {row.stoppedAnswer ? <Text size="sm">{t('agentStoppedAnswer')}</Text> : unknownNext(lang, row.unknownKind) ? <Text size="sm">{unknownNext(lang, row.unknownKind)}</Text> : null}
        {match.length === 1 && /^[a-f0-9]{32}$/.test(row.id)
          ? <Text size="sm">{[t('query'), SERVICE_NAMES[row.provider] + ' #' + short, t('notAgain')].join(' ').trim()}</Text>
          : null}
      </Stack>
    )
  }
  const d = read(detail)
  if (!d || !same(row, d)) return <Text muted size="sm">{t(d === undefined ? 'waitingReply' : 'unavailableDetail')}</Text>
  const current = d.status === 'done' && d.turns === d.replyTurn && d.answeredTurn === d.turns
  const locked = read(busy)
  const redundant = current && d.reply && (d.reason?.code === 'codex_done' || d.reason?.code === 'claude_turn_ended')
  // Antigravity never reaches done: a stopped agent shows its last answer, labelled as not confirmed finished.
  const state = explainState(d, current, !!redundant)
  const followLine = explainFollowUp(d)
  return (
    <Stack gap="sm">
      {state === 'stopped' ? <Text size="sm">{ui(lang, 'agyStoppedAnswer')}</Text> : state === 'reason' ? <Text size="sm">{reasonText(lang, d.reason!.code, d.reason!.because)}</Text> : null}
      {d.reason?.code === 'claude_stopped' && d.reason.detail ? <Text size="sm">{d.reason.detail}</Text> : null}
      {followLine === 'close_cli' ? <Text size="sm">{t('closeCliFirst')}</Text> : followLine === 'no_id' ? <Text size="sm">{t('noConversationId')}</Text> : null}
      {followLine === 'claude_link' ? <Text size="sm">{t('claudeNoFollowUp')} {d.link}</Text> : null}
      {d.project ? <Text muted size="sm">{`${d.project.repository} · ${d.project.branch}`}</Text> : null}
      {d.project?.noPull ? (
        <Stack gap="xs">
          <Text tone="warning" size="sm">{t(NO_PULL[d.project.noPull])}</Text>
          <Box direction="row" wrap gap="xs">
            {d.project.noPull !== 'none' ? <Button size="sm" variant="outline" onPress={() => void shell?.openExternal(CONNECT_PAGE)}>{t('connectOpen')}</Button> : null}
            {d.link ? <Button size="sm" variant="outline" onPress={() => void shell?.openExternal(d.link!)}>{t('sessionOpen')}</Button> : null}
          </Box>
        </Stack>
      ) : null}
      {(current || state === 'stopped') && d.reply ? <Text>{answerText(d.reply)}</Text> : null}
      <Box direction="row" wrap gap="xs">
        {d.hasTerminal ? <Button size="sm" disabled={locked} onPress={() => act(lang, async () => {
          const result = await plugin.request('tasks.focus', { id: d.id, after: d.turns })
          return result.ok ? '' : t('gone')
        })}>{t('inspect')}</Button> : null}
        {d.can.check && (d.status === 'running' || d.status === 'unknown' || d.status === 'needs_input')
          ? <Button size="sm" variant="outline" disabled={locked} onPress={() => act(lang, async () =>
              error(lang, await plugin.request('tasks.check', { id: d.id })))}>
              {t(d.provider === 'claude' ? 'quota' : 'check')}
            </Button> : null}
        {canAsk(row) && d.can.followUp
          ? <Button size="xs" icon="agent" variant="ghost" disabled={locked} onPress={() => {
              set(follow, { id: d.id, after: d.turns, provider: d.provider })
              set(expanded, null)
              set(notice, '')
              void showDetail()
            }}>{t('follow')}</Button> : null}
        {d.canRestore ? <Button size="sm" disabled={locked} onPress={() => {
          if (read(draft).trim() || projectOpen() || read(follow) || read(requestKey) || read(suggestion)) { set(notice, t('keep')); return }
          set(draft, d.prompt)
          set(service, d.provider)
          set(requestKey, '')
          set(notice, t('restored'))
          if (d.project) void pickProject(d.project.repository)
        }}>{t('restore')}</Button> : null}
      </Box>
      {stopPanel(lang, d, locked)}
    </Stack>
  )
}

/**
 * Only what the service allows. A stop is never shown as done here: the status says so when the CLI reports it, and
 * a page is opened for the owner, who stops it there. A queued task that was not sent is only withdrawn.
 */
function stopPanel(lang: Lang, d: TaskDetail, locked: boolean) {
  const t = (key: Parameters<typeof ui>[1]) => ui(lang, key)
  if (d.stop === undefined) return null
  if (d.stop === 'owner') return <Text muted size="sm">{t('stopOwner')}</Text>
  if (d.stop === 'terminal') return <Text muted size="sm">{t('stopInTerminal')}</Text>
  if (d.stop === 'page') {
    const link = d.link
    return (
      <Stack gap="xs">
        <Text size="sm">{t('stopPage')}</Text>
        {link ? <Button size="sm" variant="outline" disabled={locked} onPress={() => void shell?.openExternal(link)}>{t('stopOpen')}</Button> : null}
      </Stack>
    )
  }
  const mode = d.stop === 'withdraw' ? 'withdraw' : 'stop'
  if (read(asking) !== mode) {
    return <Button size="sm" variant="outline" disabled={locked} onPress={() => set(asking, mode)}>{t(mode)}</Button>
  }
  return (
    <Stack gap="xs">
      <Text size="sm">{t(mode === 'withdraw' ? 'withdrawAsk' : 'stopAsk')}</Text>
      <Box direction="row" wrap gap="xs">
        <Button size="sm" disabled={locked} onPress={() => {
          set(asking, null)
          void act(lang, async () => {
            if (mode === 'withdraw') return error(lang, await plugin.request('tasks.forget', { id: d.id })) || ''
            const result = await plugin.request('tasks.stop', { id: d.id, after: d.turns })
            if (!result.ok) return error(lang, result)
            return result.sent ? t('stopRequested') : t('stopNotSent')
          })
        }}>{t(mode === 'withdraw' ? 'withdrawConfirm' : 'stopConfirm')}</Button>
        <Button size="sm" variant="ghost" disabled={locked} onPress={() => set(asking, null)}>{t('keepRunning')}</Button>
      </Box>
    </Stack>
  )
}

function priority(t: TaskRow): number {
  if (t.status === 'needs_input') return 0
  if (t.status === 'starting' || t.status === 'running') return 1
  return t.status === 'pending' && t.queued ? 2 : 3
}

function status(t: TaskRow, lang: Lang) {
  if (t.pendingDelivery) return <Badge tone="warning">{ui(lang, 'delivering')}</Badge>
  const text = statusText(lang, t.status, t.queued, t.stoppedAnswer, t.unknownKind)
  switch (t.status) {
    case 'needs_input': return <Badge tone="warning">{ui(lang, 'waiting')}</Badge>
    case 'starting':
    case 'running': return <Badge>{text}</Badge>
    case 'pending': return <Text muted size="xs">{text}</Text>
    case 'failed': return <Text tone="danger" size="xs">{text}</Text>
    case 'done':
      if (t.noPull) return <Badge tone="warning">{ui(lang, t.noPull === 'none' ? 'noPullRow' : 'noPullAccessRow')}</Badge>
      if (t.provider !== 'antigravity') {
        return t.turns > 0 && t.answeredTurn === t.turns
          ? <Badge tone="success">{ui(lang, 'answered')}</Badge>
          : <Text muted size="xs">{ui(lang, 'ended')}</Text>
      }
  }
  return <Text muted size="xs">{statusText(lang, 'unknown', false, t.stoppedAnswer, t.unknownKind)}</Text>
}

const NO_PULL = { push: 'noPullPush', access: 'noPullAccess', none: 'noPull' } as const

function defaultName(task: TaskRow) {
  return SERVICE_NAMES[task.provider] + ' #' + task.id.slice(0, 8)
}

function rows(list: TaskRow[], lang: Lang) {
  // Number by creation order, independently of the changing status order.
  const ordered = [...list].sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id))
  const names = ordered.map((t, i) => displayName(t.shortTitle) ?? (t.panel ? defaultName(t) : undefined) ?? `${ui(lang, 'fallback')} ${i + 1}`)
  return ordered.map((task, i) => {
    const name = names[i]!
    const title = names.indexOf(name) === names.lastIndexOf(name) ? name : `${i + 1} · ${name}`
    return { task, title }
  }).sort(({ task: a }, { task: b }) => priority(a) - priority(b) || b.updatedAt - a.updatedAt)
}

export default function Panel() {
  const lang = langOf(env.locale)
  const list = read(tasks)
  const error = read(failed)
  const history = taskHistory(rows(list ?? [], lang), lang, error || read(busy) || !read(enabled), () => {
    set(expanded, null)
    void showDetail()
  })
  return (
    <Stack gap="sm">
      {compose(lang)}
      {error ? <Text tone="warning">{ui(lang, 'failedList')}{list?.length ? ' · ' + ui(lang, 'stale') : ''}</Text> : null}
      {error || (list && !read(enabled)) ? <Button size="sm" onPress={refresh}>{ui(lang, 'refresh')}</Button> : null}
      {!error && !list ? <Skeleton lines={2} label={ui(lang, 'loading')} /> : null}
      {!error && list?.length === 0 ? <Text muted>{ui(lang, 'empty')}</Text> : null}
      {list?.length ? <Separator /> : null}
      {list?.length ? history.bar : null}
      {history.visible.map(({ task, title }) => {
        const pull = task.pullRequest
        return (
        <Stack key={task.id} gap="xs">
          <Box direction="row" align="center" gap="xs">
          <Box grow minWidth={0}><List>
            <ListItem icon={read(expanded) === task.id ? 'expand' : 'next'} disabled={error || read(busy)} onPress={() => toggle(task)}>
              <Box direction="row" align="center" gap="xs" grow minWidth={0}>
                {title === defaultName(task)
                  ? <Box direction="row" align="center" grow minWidth={0} gap="xs">
                      <Text weight="medium" truncate>{SERVICE_NAMES[task.provider]}</Text>
                      <Text muted size="xs" truncate>{'#' + task.id.slice(0, 8)}</Text>
                    </Box>
                  : <Box grow minWidth={0}><Text truncate>{title}</Text></Box>}
                <Box shrink={false}>{status(task, lang)}</Box>
              </Box>
            </ListItem>
          </List></Box>
          {pull ? <Box shrink={false}><Button size="xs" variant="outline" tooltip={ui(lang, 'openPull') + ' #' + pull.number} onPress={() => void shell?.openExternal(pull.link)}>{`PR #${pull.number}`}</Button></Box> : null}
          </Box>
          {!error && read(expanded) === task.id ? (
            <Box background="muted" radius="md" padding="md">
              <Stack gap="xs">{details(task, lang)}{history.single(task)}</Stack>
            </Box>
          ) : null}
        </Stack>
        )
      })}
      {history.more}
    </Stack>
  )
}
