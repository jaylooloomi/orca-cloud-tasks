// Cloud Tasks panel. Draws with Orca's components; the worker does all the work. Text only:
// vendor replies are shown as plain text and never executed or turned into links by this file.
import {
  atom,
  Badge,
  Button,
  Callout,
  Card,
  EmptyState,
  env,
  Heading,
  host,
  Input,
  plugin,
  read,
  Row,
  Select,
  Stack,
  Text,
  Textarea,
  set,
  type PanelContext
} from 'orca'
import { type Lang, strings, statusLabel, errorText } from './i18n'

type Status = 'pending' | 'starting' | 'running' | 'needs_input' | 'done' | 'failed' | 'unknown'
interface Task {
  id: string
  provider: 'codex' | 'claude' | 'antigravity'
  prompt: string
  status: Status
  queued: boolean
  cwd?: string
  cloudId?: string
  link?: string
  lastReply?: string
  error?: string
  turns: number
  updatedAt: number
  evidence: Array<{ at: number; source: string; detail: string }>
}

const tasks = atom<Task[]>('tasks', [])
const maxLive = atom(2)
const provider = atom<'codex' | 'claude' | 'antigravity'>('provider', 'codex', { persist: 'plugin' })
const prompt = atom('prompt', '', { persist: 'plugin' })
const folder = atom('folder', '', { persist: 'plugin' })
const draftKey = atom('draft-key', '')
const followUpFor = atom<string | null>(null)
const followUpText = atom('follow-up', '')
const notice = atom<string | null>(null)
const busy = atom(false)

function lang(): Lang {
  return env.locale.toLowerCase().startsWith('zh') ? 'zh-TW' : 'en'
}

function newKey(): string {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`
}

async function refresh(): Promise<void> {
  const answer = await plugin.request('tasks.list')
  set(tasks, answer.tasks as Task[])
  set(maxLive, answer.maxLive)
}

async function run(action: () => Promise<unknown>): Promise<void> {
  set(notice, null)
  set(busy, true)
  try {
    await action()
  } catch (err) {
    const code = (err as { code?: string }).code
    set(notice, errorText(lang(), code, (err as Error).message))
  } finally {
    set(busy, false)
    await refresh()
  }
}

/** Shows the cloud service, the folder and the quota cost before a task is confirmed. */
function confirmCopy(l: Lang, p: string): string {
  return strings(l).confirmWarning.replace('{provider}', p)
}

export function setup(ctx: PanelContext): void {
  ctx.subscriptions.push(plugin.on('tasks.changed', () => void refresh()))
  void refresh()
}

export default function Panel() {
  const l = lang()
  const s = strings(l)
  const list = read(tasks)
  const isBusy = read(busy)
  const selectedProvider = read(provider)

  const create = () =>
    run(async () => {
      if (!read(draftKey)) set(draftKey, newKey())
      await plugin.request('tasks.create', {
        provider: read(provider),
        prompt: read(prompt),
        cwd: read(folder),
        key: read(draftKey)
      })
      set(prompt, '')
      set(draftKey, '')
    })

  const confirm = (id: string) => run(() => plugin.request('tasks.confirm', { id }))
  const refreshOne = (id: string) => run(() => plugin.request('tasks.refresh', { id }))
  const forget = (id: string) => run(() => plugin.request('tasks.forget', { id }))
  const sendFollowUp = (id: string) =>
    run(async () => {
      await plugin.request('tasks.followUp', { id, text: read(followUpText) })
      set(followUpText, '')
      set(followUpFor, null)
    })
  const openLink = (url: string) => {
    if (!url.startsWith('https://')) return
    void host.call('shell.openExternal', { url })
  }

  const running = list.filter((t) => t.status === 'starting' || t.status === 'running' || t.status === 'needs_input')

  return (
    <Stack gap="md">
      <Row justify="between" align="center">
        <Heading>{s.title}</Heading>
        <Badge tone={running.length > 0 ? 'accent' : 'neutral'}>
          {s.runningCount(running.length, read(maxLive))}
        </Badge>
      </Row>
      <Text muted size="xs">{s.unofficial}</Text>

      {read(notice) ? (
        <Callout tone="warning" title={s.noticeTitle}>
          {read(notice)}
        </Callout>
      ) : null}

      <Card title={s.newTask}>
        <Stack gap="sm">
          <Select
            label={s.service}
            value={selectedProvider}
            options={[
              { value: 'codex', label: 'Codex' },
              { value: 'claude', label: 'Claude' },
              { value: 'antigravity', label: 'Antigravity' }
            ]}
            onChange={(value) => set(provider, value as 'codex')}
          />
          {selectedProvider === 'codex' ? (
            <Input label={s.folder} value={read(folder)} placeholder={s.folderPlaceholder} onChange={(v) => set(folder, v)} />
          ) : (
            <Text muted size="xs">{s.terminalProviderNote}</Text>
          )}
          <Textarea label={s.prompt} value={read(prompt)} rows={4} maxLength={8000} onChange={(v) => set(prompt, v)} />
          <Row justify="end">
            <Button onPress={create} disabled={isBusy || read(prompt).trim().length === 0}>
              {s.createDraft}
            </Button>
          </Row>
        </Stack>
      </Card>

      {list.length === 0 ? (
        <EmptyState title={s.emptyTitle} description={s.emptyBody} />
      ) : (
        <Stack gap="sm">
          {list.map((t) => (
            <Card key={t.id} title={t.prompt.length > 60 ? `${t.prompt.slice(0, 60)}…` : t.prompt}>
              <Stack gap="xs">
                <Row gap="xs" wrap>
                  <Badge tone={statusTone(t.status)}>{statusLabel(l, t.status, t.queued)}</Badge>
                  <Text size="xs" muted>{t.provider}</Text>
                  {t.turns > 1 ? <Text size="xs" muted>{s.turns(t.turns)}</Text> : null}
                </Row>
                {t.cloudId ? <Text size="xs" muted truncate>{`${s.cloudId}: ${t.cloudId}`}</Text> : null}
                {t.status === 'pending' && !t.queued ? (
                  <Text size="xs" muted>{confirmCopy(l, t.provider)}</Text>
                ) : null}
                {t.lastReply ? <Text size="sm">{t.lastReply}</Text> : null}
                {t.error ? <Text size="xs" tone="danger">{t.error}</Text> : null}
                <Text size="xs" muted>{t.evidence.at(-1)?.detail ?? ''}</Text>
                <Row gap="xs" wrap>
                  {t.status === 'pending' && !t.queued ? (
                    <Button variant="solid" onPress={() => confirm(t.id)} disabled={isBusy}>
                      {s.confirm}
                    </Button>
                  ) : null}
                  {t.status !== 'pending' ? (
                    <Button variant="ghost" onPress={() => refreshOne(t.id)} disabled={isBusy}>
                      {s.refresh}
                    </Button>
                  ) : null}
                  {t.link ? (
                    <Button variant="ghost" onPress={() => openLink(t.link!)}>
                      {s.openLink}
                    </Button>
                  ) : null}
                  {t.provider === 'codex' && t.status === 'done' ? (
                    <Button variant="ghost" onPress={() => set(followUpFor, read(followUpFor) === t.id ? null : t.id)}>
                      {s.followUp}
                    </Button>
                  ) : null}
                  <Button variant="ghost" tone="danger" onPress={() => forget(t.id)}>
                    {s.forget}
                  </Button>
                </Row>
                {read(followUpFor) === t.id ? (
                  <Stack gap="xs">
                    <Textarea label={s.followUpLabel} value={read(followUpText)} rows={2} maxLength={8000} onChange={(v) => set(followUpText, v)} />
                    <Row justify="end">
                      <Button onPress={() => sendFollowUp(t.id)} disabled={isBusy || read(followUpText).trim().length === 0}>
                        {s.sendFollowUp}
                      </Button>
                    </Row>
                  </Stack>
                ) : null}
              </Stack>
            </Card>
          ))}
        </Stack>
      )}
    </Stack>
  )
}

function statusTone(status: Status): 'neutral' | 'accent' | 'warning' | 'success' | 'danger' {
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
