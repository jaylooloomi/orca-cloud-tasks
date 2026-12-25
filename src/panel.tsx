import { atom, Box, env, Heading, plugin, read, Separator, set, Skeleton, Stack, Text, type PanelContext } from 'orca'
import { displayName, type TaskRow } from './core/view'
import { langOf, statusText, ui, type Lang } from './i18n'
import type {} from './protocol'

const tasks = atom<TaskRow[] | null>(null)
const failed = atom(false)

export function setup(ctx: PanelContext): void {
  let revision = 0
  async function refresh() {
    const request = ++revision
    try {
      const next = await plugin.request('tasks.list', { locale: env.locale })
      if (request !== revision) return
      // An agent row can be available even when the old local store is not.
      // Keep at most one previous row per unreadable record until recovery.
      const ids = new Set(next.tasks.map(t => t.id))
      const stale = next.unreadable ? (read(tasks) ?? []).filter(t => !ids.has(t.id)).slice(0, next.unreadable) : []
      set(tasks, [...next.tasks, ...stale])
      set(failed, next.unreadable > 0)
    } catch {
      if (request === revision) set(failed, true)
    }
  }
  ctx.subscriptions.push(plugin.on('tasks.changed', () => void refresh()))
  void refresh()
}

function priority(t: TaskRow): number {
  if (t.status === 'needs_input') return 0
  if (t.status === 'starting' || t.status === 'running') return 1
  return t.status === 'pending' && t.queued ? 2 : 3
}

function status(t: TaskRow, lang: Lang) {
  const text = statusText(lang, t.status, t.queued)
  switch (t.status) {
    case 'needs_input': return <Text tone="warning" size="sm">⚠ {ui(lang, 'waiting')}</Text>
    case 'starting':
    case 'running': return <Text tone="accent" size="sm">◔ {text}</Text>
    case 'pending': return <Text muted size="sm">◷ {text}</Text>
    case 'failed': return <Text tone="danger" size="sm">⊗ {text}</Text>
    case 'done':
      if (t.provider !== 'antigravity') {
        return t.turns > 0 && t.answeredTurn === t.turns
          ? <Text tone="success" size="sm">✓ {ui(lang, 'answered')}</Text>
          : <Text muted size="sm">◉ {ui(lang, 'ended')}</Text>
      }
  }
  return <Text muted size="sm">⊖ {statusText(lang, 'unknown')}</Text>
}

function rows(list: TaskRow[], lang: Lang) {
  // Number by creation order, independently of the changing status order.
  const ordered = [...list].sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id))
  const names = ordered.map((t, i) => displayName(t.shortTitle) ?? `${ui(lang, 'fallback')} ${i + 1}`)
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
  return (
    <Stack gap="sm">
      <Heading level={2}>{ui(lang, 'title')}</Heading>
      {error ? <Text tone="warning">{ui(lang, 'failedList')}{list?.length ? ' · ' + ui(lang, 'stale') : ''}</Text> : null}
      {!error && !list ? <Skeleton lines={2} label={ui(lang, 'loading')} /> : null}
      {!error && list?.length === 0 ? <Text muted>{ui(lang, 'empty')}</Text> : null}
      {rows(list ?? [], lang).map(({ task, title }) => (
        <Stack key={task.id} gap="sm">
          <Separator />
          <Box direction="row" gap="sm" align="center" paddingY="xs">
            <Box grow minWidth={0}><Text truncate>{title}</Text></Box>
            <Box shrink={false}>{status(task, lang)}</Box>
          </Box>
        </Stack>
      ))}
    </Stack>
  )
}
