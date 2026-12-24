// Cloud Tasks panel, drawn with Orca's components. The worker does all the work. Text from a vendor
// is shown as plain text: nothing in it is run, and it is never turned into a link.
import {
  atom,
  Badge,
  Button,
  Callout,
  Card,
  CodeView,
  derived,
  EmptyState,
  env,
  Heading,
  host,
  KeyValue,
  plugin,
  read,
  RelativeTime,
  Row,
  Select,
  Separator,
  set,
  Skeleton,
  Stack,
  Text,
  Textarea,
  type PanelContext
} from 'orca'
import type { ErrorCode } from './core/service'
import { mayRun, type Reason } from './core/state'
import { MAX_PROMPT_CHARS, PROVIDERS, type Evidence, type ProviderId, type TaskStatus } from './core/types'
import type { TaskDetail, TaskSummary } from './core/view'
import { adviceText, counted, errorText, langOf, reasonText, SERVICE_NAMES, statusText, ui, type Lang, type UiKey } from './i18n'
import type { Answer, PanelState, WorkspaceRow } from './protocol'

type Load<T> = { state: 'loading' } | { state: 'failed' } | { state: 'ready'; value: T }
type Notice = { tone: 'warning' | 'neutral'; text: string }
type Tone = 'neutral' | 'accent' | 'success' | 'warning' | 'danger'

/** What the worker said last. */
const panel = atom<PanelState | null>(null)
/** It did not answer the last time. */
const failed = atom(false)
const places = atom<Load<{ workspaces: WorkspaceRow[]; hidden: number }>>({ state: 'loading' })
// The draft survives closing the panel; its key changes only after it was sent, so a double press
// or a repeated request finds the same task.
const service = atom<ProviderId>('service', 'codex', { persist: 'plugin' })
const prompt = atom('prompt', '', { persist: 'plugin' })
const place = atom<string | null>('workspace', null)
const draftKey = atom('draft-key', newKey())
const notice = atom<Notice | null>(null)
const busy = atom<string | null>(null)
const opened = atom<string | null>(null)
const detail = atom<TaskDetail | null>(null)
const removing = atom<string | null>(null)
const replyingTo = atom<string | null>(null)
const followUp = atom('follow-up', '')
/** The follow-up that was sent last, and the turns before it. Its answer can get lost. */
const sent = atom<{ id: string; turns: number } | null>(null)

const lang = derived<Lang>(() => langOf(env.locale))
const t = (key: UiKey): string => ui(read(lang), key)

function newKey(): string {
  return globalThis.crypto.randomUUID()
}

async function refresh(): Promise<void> {
  try {
    const state = await plugin.request('tasks.list', { locale: env.locale })
    set(panel, state)
    closeFollowUp(state.tasks)
    const id = read(opened)
    if (id !== null) set(detail, (await plugin.request('tasks.get', { id })).task)
    set(failed, false)
  } catch {
    set(failed, true)
  }
}

/**
 * Once the turn of a follow-up is there, its text is not offered again. A second press would pay for it twice.
 * Not before the answer to it has come: the new turn can be from another window, and this one refused.
 */
function closeFollowUp(tasks: TaskSummary[]): void {
  const last = read(sent)
  if (!last || read(busy) === followingUp(last.id) || !tasks.some((task) => task.id === last.id && task.turns > last.turns)) return
  set(sent, null)
  set(followUp, '')
  set(replyingTo, null)
}

async function loadPlaces(): Promise<void> {
  set(places, { state: 'loading' })
  try {
    const { workspaces, focusedId, hidden } = await plugin.request('workspaces.list')
    set(places, { state: 'ready', value: { workspaces, hidden } })
    const current = read(place)
    if (current === null || !workspaces.some((w) => w.id === current)) set(place, focusedId ?? workspaces[0]?.id ?? null)
  } catch {
    set(places, { state: 'failed' })
  }
}

/** Runs one action at a time and shows why it failed. Undefined when it did. */
async function act<T extends object>(name: string, work: () => Promise<Answer<T>>): Promise<T | undefined> {
  if (read(busy) !== null) return undefined
  set(busy, name)
  set(notice, null)
  try {
    const answer = await work()
    if (answer.ok) return answer
    warn(answer.code)
  } catch (err) {
    // Orca waits 30 s. The worker goes on, a slow Claude check for example, and the panel hears of the result.
    if ((err as { code?: unknown }).code === 'timeout') set(notice, { tone: 'neutral', text: t('goesOn') })
    else warn('internal')
  } finally {
    set(busy, null)
    await refresh()
  }
  return undefined
}

function warn(code: ErrorCode): void {
  set(notice, { tone: 'warning', text: errorText(read(lang), code) })
}

async function create(): Promise<void> {
  const made = await act('create', () =>
    plugin.request('tasks.create', { provider: read(service), prompt: read(prompt), workspaceId: read(place) ?? '', key: read(draftKey) })
  )
  if (!made) return
  set(prompt, '')
  set(draftKey, newKey())
}

/** Sends what the person saw along, so nothing else can be started. */
function confirm(id: string, { environment }: PanelState, provider: ProviderId): Promise<unknown> {
  const shown = provider === 'codex' && environment.id !== undefined ? { environment: environment.id } : {}
  return act(`confirm:${id}`, () => plugin.request('tasks.confirm', { id, ...shown }))
}

async function check(id: string): Promise<void> {
  const done = await act(`check:${id}`, () => plugin.request('tasks.check', { id }))
  if (!done) return
  const { seen } = done
  set(notice, { tone: 'neutral', text: seen ? inWords(seen) : t('sawNothing') })
}

async function openTerminal(id: string): Promise<void> {
  const done = await act(`open:${id}`, () => plugin.request('tasks.open', { id }))
  if (done?.result === 'nothing') set(notice, { tone: 'warning', text: t('terminalGone') })
  if (done?.result === 'resumed') set(notice, { tone: 'neutral', text: t('resumed') })
}

const followingUp = (id: string): string => `follow:${id}`

async function sendFollowUp({ id, turns }: TaskSummary): Promise<void> {
  set(sent, { id, turns })
  await act(followingUp(id), async () => {
    const answer = await plugin.request('tasks.followUp', { id, text: read(followUp), after: turns })
    // Refused, so a new turn is not this one, and the text stays.
    if (!answer.ok && answer.code !== 'launch_unsaved' && answer.code !== 'internal') set(sent, null)
    return answer
  })
}

/** Tells the worker what the person has seen, because the task can have changed since. */
async function remove(id: string, seen: { draft: true } | { warned: boolean }): Promise<void> {
  await act(`remove:${id}`, () => plugin.request('tasks.forget', { id, ...seen }))
  set(removing, null)
}

async function toggleDetails(id: string): Promise<void> {
  const next = read(opened) === id ? null : id
  set(opened, next)
  set(detail, null)
  if (next !== null) await refresh()
}

function inWords({ code, because, detail }: Reason): string {
  const text = reasonText(read(lang), code, because)
  return detail ? `${text}\n${detail}` : text
}

export function setup(ctx: PanelContext): void {
  ctx.subscriptions.push(plugin.on('tasks.changed', () => void refresh()))
  void refresh()
  void loadPlaces()
}

export default function Panel() {
  const l = read(lang)
  const state = read(panel)
  const message = read(notice)
  return (
    <Stack gap="md">
      <Row justify="between" align="center" wrap>
        <Heading level={2}>{t('title')}</Heading>
        {state ? <Badge tone={state.live > 0 ? 'accent' : 'neutral'}>{counted.live(l, state.live, state.maxLive)}</Badge> : null}
      </Row>
      <Text muted size="xs">{t('unofficial')}</Text>
      {message ? (
        <Callout tone={message.tone} title={message.tone === 'warning' ? t('problem') : undefined}>
          <Text size="sm">{message.text}</Text>
        </Callout>
      ) : null}
      {read(failed) ? (
        <Callout tone="danger" title={t('loadFailed')}>
          <Button size="sm" onPress={refresh}>{t('tryAgain')}</Button>
        </Callout>
      ) : null}
      {!state && !read(failed) ? <Skeleton lines={4} label={t('loading')} /> : null}
      {state && state.unreadable > 0 ? <Callout tone="warning">{counted.unreadable(l, state.unreadable)}</Callout> : null}
      {state && !state.settingsRead ? (
        <Callout tone="warning" title={t('settingsUnread')}>
          <Text size="sm">{t('settingsUnreadHelp')}</Text>
        </Callout>
      ) : null}
      {state ? <NewTask state={state} /> : null}
      {state ? <TaskList state={state} /> : null}
    </Stack>
  )
}

function NewTask({ state }: { state: PanelState }) {
  const l = read(lang)
  const where = read(places)
  const offered = PROVIDERS.filter((p) => state.enabled[p])
  if (offered.length === 0) return <Callout tone="neutral">{t('allDisabled')}</Callout>
  const chosen = offered.includes(read(service)) ? read(service) : offered[0]!
  const text = read(prompt)
  const rows = where.state === 'ready' ? where.value.workspaces : []
  const ready = text.trim() !== '' && read(place) !== null && read(busy) === null
  return (
    <Card title={t('newTask')}>
      <Stack gap="sm">
        <Select
          label={t('service')}
          value={chosen}
          options={offered.map((p) => ({ value: p, label: SERVICE_NAMES[p] }))}
          onChange={(value) => set(service, value as ProviderId)}
        />
        {where.state === 'failed' ? (
          <Row gap="xs" align="center" wrap>
            <Text size="sm" tone="warning">{t('placesFailed')}</Text>
            <Button size="sm" onPress={loadPlaces}>{t('tryAgain')}</Button>
          </Row>
        ) : where.state === 'ready' && rows.length === 0 ? (
          <Text size="sm" tone="warning">{t('noWorkspaces')}</Text>
        ) : (
          <Select
            label={t('workspace')}
            value={where.state === 'ready' ? (read(place) ?? undefined) : undefined}
            placeholder={where.state === 'loading' ? t('loadingPlaces') : undefined}
            options={rows.slice(0, 500).map((w) => ({ value: w.id, label: w.name }))}
            disabled={where.state !== 'ready'}
            onChange={(value) => set(place, value)}
          />
        )}
        {where.state === 'ready' && where.value.hidden > 0 ? (
          <Text muted size="xs">{counted.hidden(l, where.value.hidden)}</Text>
        ) : null}
        <Textarea
          label={t('task')}
          placeholder={t('taskHint')}
          value={text}
          rows={4}
          maxLength={MAX_PROMPT_CHARS}
          onChange={(value) => set(prompt, value)}
        />
        <Row justify="between" align="center" wrap>
          <Text muted size="xs">{counted.characters(l, text.length)}</Text>
          <Button
            variant="solid"
            disabled={!ready}
            onPress={() => {
              if (chosen !== read(service)) set(service, chosen)
              return create()
            }}
          >
            {t('review')}
          </Button>
        </Row>
      </Stack>
    </Card>
  )
}

function TaskList({ state }: { state: PanelState }) {
  if (state.tasks.length === 0) return <EmptyState icon="cloud" title={t('emptyTitle')} description={t('emptyBody')} />
  return (
    <Stack gap="sm">
      <Heading level={3}>{t('tasks')}</Heading>
      {state.tasks.map((task) => (
        <TaskCard key={task.id} task={task} state={state} />
      ))}
    </Stack>
  )
}

function TaskCard({ task, state }: { task: TaskSummary; state: PanelState }) {
  const l = read(lang)
  const draft = task.status === 'pending' && !task.queued
  const working = read(busy)
  const isBusy = working !== null
  const open = read(opened) === task.id
  const finished = task.status === 'done' || task.status === 'failed'
  return (
    <Card title={task.title}>
      <Stack gap="sm">
        <Row gap="xs" align="center" wrap>
          <Badge tone={toneOf(task.status)}>{statusText(l, task.status, task.queued)}</Badge>
          <Text size="xs" weight="medium">{SERVICE_NAMES[task.provider]}</Text>
          {task.turns > 1 ? <Text size="xs" muted>{counted.turn(l, task.turns)}</Text> : null}
          <Text size="xs" muted><RelativeTime at={task.updatedAt} /></Text>
        </Row>
        {draft ? <Review task={task} state={state} /> : <Why task={task} />}
        <Row gap="xs" wrap>
          {draft ? (
            <Button variant="solid" size="sm" disabled={isBusy} onPress={() => confirm(task.id, state, task.provider)}>
              {t('confirm')}
            </Button>
          ) : null}
          {task.link ? (
            <Button size="sm" variant="outline" icon="open-external" onPress={() => openLink(task.link!)}>{t('openBrowser')}</Button>
          ) : null}
          {task.can.open ? (
            <Button size="sm" variant="outline" icon="terminal" disabled={isBusy} onPress={() => openTerminal(task.id)}>{t('openTerminal')}</Button>
          ) : null}
          {task.can.check && (!finished || task.provider === 'claude') ? (
            <Button size="sm" variant="ghost" icon="refresh" disabled={isBusy} onPress={() => check(task.id)}>
              {working === `check:${task.id}` ? t('checking') : t('checkNow')}
            </Button>
          ) : null}
          {task.can.followUp ? (
            <Button size="sm" variant="ghost" onPress={() => set(replyingTo, read(replyingTo) === task.id ? null : task.id)}>{t('followUp')}</Button>
          ) : null}
          <Button size="sm" variant="ghost" onPress={() => toggleDetails(task.id)}>{open ? t('hide') : t('details')}</Button>
          {read(removing) !== task.id ? (
            <Button size="sm" variant="ghost" tone="danger" disabled={isBusy} onPress={() => (draft ? remove(task.id, { draft: true }) : set(removing, task.id))}>
              {draft ? t('discard') : t('remove')}
            </Button>
          ) : null}
        </Row>
        {task.can.followUp && read(replyingTo) === task.id ? <FollowUp task={task} /> : null}
        {read(removing) === task.id ? <Removing task={task} /> : null}
        {open ? <Details id={task.id} /> : null}
      </Stack>
    </Card>
  )
}

/** Whose quota a task uses: each service finds its account in another place. */
const ACCOUNT = { codex: 'codexAccount', claude: 'claudeAccount', antigravity: 'agyAccount' } as const satisfies Record<ProviderId, UiKey>

/** What the person confirms: which cloud, what it gets, and who pays. */
function Review({ task, state }: { task: TaskSummary; state: PanelState }) {
  const { environment } = state
  const items = [
    { label: t('goesTo'), value: SERVICE_NAMES[task.provider] },
    { label: t('workspace'), value: task.workspaceName }
  ]
  if (task.provider === 'codex') {
    const value = environment.state === 'set' ? environment.id! : environment.state === 'invalid' ? t('codexInvalid') : t('codexReadOnly')
    items.push({ label: t('codexEnvironment'), value }, { label: t('codeAccess'), value: t(environment.state === 'set' ? 'codexCode' : 'codexNoCode') })
  } else {
    items.push({ label: t('codeAccess'), value: task.provider === 'claude' ? t('claudeCode') : t('agyCode') })
  }
  if (task.provider === 'claude') items.push({ label: t('checks'), value: state.autoCheck ? t('checksOn') : t('checksOff') })
  items.push({ label: t('account'), value: t(ACCOUNT[task.provider]) })
  return (
    <Stack gap="xs">
      <Text size="sm" weight="semibold">{t('beforeSending')}</Text>
      <KeyValue label={t('beforeSending')} items={items} />
      {task.provider === 'codex' && environment.state === 'none' ? <Text size="xs" tone="warning">{t('codexReadOnlyHelp')}</Text> : null}
      {task.provider === 'antigravity' ? <Text size="xs" tone="warning">{t('agyPermissions')}</Text> : null}
      {!state.node ? <Text size="xs" tone="warning">{t(task.provider === 'codex' ? 'noNode' : 'noNodeHere')}</Text> : null}
    </Stack>
  )
}

function Why({ task }: { task: TaskSummary }) {
  const l = read(lang)
  const advice = task.reason && adviceText(l, task.reason.code, task.can.check)
  return (
    <Stack gap="xs">
      {task.reason ? <Text size="sm">{reasonText(l, task.reason.code, task.reason.because)}</Text> : null}
      {task.reason?.detail ? <Text size="xs" muted>{task.reason.detail}</Text> : null}
      {advice ? <Text size="sm">{advice}</Text> : null}
      {task.provider === 'codex' && !task.environment ? <Text size="xs" muted>{t('codexReadOnly')}</Text> : null}
      {task.checkedAt !== undefined ? (
        <Text size="xs" muted>{t('checked')}: <RelativeTime at={task.checkedAt} /></Text>
      ) : null}
      {task.nextCheckAt !== undefined ? (
        <Text size="xs" muted>{t('nextCheck')}: <RelativeTime at={task.nextCheckAt} /></Text>
      ) : null}
    </Stack>
  )
}

function FollowUp({ task }: { task: TaskSummary }) {
  const text = read(followUp)
  return (
    <Stack gap="xs">
      <Textarea label={t('followUpLabel')} value={text} rows={3} maxLength={MAX_PROMPT_CHARS} onChange={(value) => set(followUp, value)} />
      <Text size="xs" muted>{t('followUpNote')}</Text>
      <Row gap="xs">
        <Button size="sm" variant="solid" disabled={text.trim() === '' || read(busy) !== null} onPress={() => sendFollowUp(task)}>{t('sendFollowUp')}</Button>
        <Button size="sm" variant="ghost" onPress={() => set(replyingTo, null)}>{t('cancel')}</Button>
      </Row>
    </Stack>
  )
}

function Removing({ task }: { task: TaskSummary }) {
  const warns = mayRun(task.status)
  const codex = task.provider === 'codex'
  const warning = codex && task.status === 'starting' ? 'removeStarting' : codex ? 'removeCodex' : 'removeLive'
  return (
    <Callout tone={warns ? 'warning' : 'neutral'} title={t('removeTitle')}>
      <Stack gap="xs">
        <Text size="sm">{t(warns ? warning : 'removeBody')}</Text>
        {warns && codex && task.cloudId ? <Text size="xs" muted>{`${t('cloudId')}: ${task.cloudId}`}</Text> : null}
        <Row gap="xs" wrap>
          <Button size="sm" variant="solid" tone="danger" disabled={read(busy) !== null} onPress={() => remove(task.id, { warned: warns })}>{t('removeConfirm')}</Button>
          <Button size="sm" variant="ghost" onPress={() => set(removing, null)}>{t('cancel')}</Button>
        </Row>
      </Stack>
    </Callout>
  )
}

function Details({ id }: { id: string }) {
  const l = read(lang)
  const d = read(detail)
  if (!d || d.id !== id) return <Skeleton lines={3} label={t('loading')} />
  return (
    <Stack gap="sm">
      <Separator />
      {d.reply !== undefined ? (
        <Stack gap="xs">
          <Text size="sm" weight="semibold">{d.replyTurn !== undefined && d.turns > 1 ? counted.replyOfTurn(l, d.replyTurn) : t('reply')}</Text>
          <CodeView code={d.reply} label={t('reply')} wrap maxHeight="md" />
          <Text size="xs" muted>{t('replyNote')}</Text>
        </Stack>
      ) : null}
      <Stack gap="xs">
        <Text size="sm" weight="semibold">{t('fullTask')}</Text>
        <CodeView code={d.prompt} label={t('fullTask')} wrap maxHeight="sm" />
        {d.status === 'failed' ? (
          <Row>
            <Button size="sm" variant="ghost" icon="copy" onPress={() => copyToNew(d)}>{t('copyToNew')}</Button>
          </Row>
        ) : null}
      </Stack>
      {d.followUp !== undefined ? (
        <Stack gap="xs">
          <Text size="sm" weight="semibold">{t('latestFollowUp')}</Text>
          <CodeView code={d.followUp} label={t('latestFollowUp')} wrap maxHeight="sm" />
          {d.reason?.code === 'follow_up_not_sent' && d.can.followUp ? (
            <Row>
              <Button size="sm" variant="ghost" icon="copy" onPress={() => writeAgain(d)}>{t('writeAgain')}</Button>
            </Row>
          ) : null}
        </Stack>
      ) : null}
      <KeyValue
        label={t('details')}
        items={[
          { label: t('workspace'), value: d.workspacePath },
          { label: t('created'), value: new Date(d.createdAt).toLocaleString(env.locale) },
          ...(d.cloudId ? [{ label: t('cloudId'), value: d.cloudId }] : []),
          ...(d.provider === 'codex' && d.environment ? [{ label: t('codexEnvironment'), value: d.environment }] : [])
        ]}
      />
      <Stack gap="xs">
        <Text size="sm" weight="semibold">{t('history')}</Text>
        {[...d.history].reverse().map((e, i) => <Step key={`${e.at}-${i}`} step={e} />)}
      </Stack>
    </Stack>
  )
}

function Step({ step }: { step: Evidence }) {
  const l = read(lang)
  return (
    <Text size="xs" muted>
      <RelativeTime at={step.at} />{` · ${statusText(l, step.status)} · ${inWords(step)}`}
    </Text>
  )
}

function copyToNew(d: TaskDetail): void {
  set(service, d.provider)
  set(prompt, d.prompt)
  set(draftKey, newKey())
}

/** Opens the form with the text of a follow-up that was not sent. */
function writeAgain(d: TaskDetail): void {
  set(followUp, d.followUp ?? '')
  set(replyingTo, d.id)
}

function openLink(url: string): unknown {
  return url.startsWith('https://') ? host.call('shell.openExternal', { url }) : undefined
}

function toneOf(status: TaskStatus): Tone {
  switch (status) {
    case 'starting':
    case 'running':
      return 'accent'
    case 'needs_input':
    case 'unknown':
      return 'warning'
    case 'done':
      return 'success'
    case 'failed':
      return 'danger'
    default:
      return 'neutral'
  }
}
