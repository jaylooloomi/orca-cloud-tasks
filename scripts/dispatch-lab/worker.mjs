// Offline experiment. All clients use one worker and one serialized writer.
// The grant is read from a mock host, never from a tool argument.
import { createHash } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import { LaunchError } from '../../src/core/provider.ts'
import { rowOf } from '../../src/core/view.ts'

const queues = new WeakMap()
const denied = () => ({ isError: true, content: [{ type: 'text', text: 'Unavailable' }] })
const nonempty = value => typeof value === 'string' && value.trim() !== '' && value.length <= 1024
const digest = fields => createHash('sha256').update(JSON.stringify(fields)).digest('hex')
const show = task => {
  const { id, turns, answeredTurn } = rowOf(task)
  let status = task.status
  if (status === 'pending' && task.queued) status = 'queued'
  if (task.provider === 'antigravity' && status === 'done') status = 'unknown'
  const reply = status === 'done' && turns > 0 && answeredTurn === turns ? task.lastReply : undefined
  const data = { id, status, reply }
  return { content: [{ type: 'text', text: JSON.stringify(data) }] }
}

function hasAccess(g) {
  return g?.source === 'direct-user' && g.read === true &&
    [g.owner, g.workspace?.id, g.workspace?.path, g.conversation, g.event].every(nonempty) &&
    g.principal === g.owner && g.target === g.workspace.id && g.origin === g.conversation
}

function canStart(g) {
  return hasAccess(g) && g.intent === 'dispatch-now' && g.spend === true && g.upload === true &&
    ['codex', 'claude', 'antigravity'].includes(g.provider) && g.allowed?.[g.provider] === true &&
    typeof g.prompt === 'string' && !!g.prompt.trim()
}

const eventKey = g => 'lab-' + digest([g.owner, g.conversation, g.event])
const scopeOf = g => digest([g.owner, g.conversation, g.workspace.id, g.workspace.path])

// Attach only to the simulated provider. This last check also applies to queued jobs.
// No Grant object is ever accepted from the MCP client.
export function guardLaunch(launch, getStorage, grantForTask) {
  return async (task, prompt) => {
    const saved = await getStorage().get(task.idempotencyKey)
    const g = grantForTask(task.id)
    if (!canStart(g) || saved?.id !== task.id || saved.scope !== scopeOf(g) ||
        eventKey(g) !== task.idempotencyKey || task.workspace.id !== g.workspace.id ||
        task.workspace.path !== g.workspace.path || task.provider !== g.provider ||
        task.prompt !== g.prompt.trim() || prompt !== task.prompt) {
      throw new LaunchError({ code: 'service_disabled' }, true)
    }
    return launch(task, prompt)
  }
}

export function dispatch(service, host, params, kv) {
  if (!service || !kv || typeof host !== 'function') return denied()
  // Pin identity and event before waiting behind another caller. Never borrow a later turn.
  const original = structuredClone(host())
  const current = () => hasAccess(original) && isDeepStrictEqual(original, host())
  const call = structuredClone(params)
  const previous = queues.get(service) ?? Promise.resolve()
  const result = previous.then(() => handle(service, kv, original, current, call)).catch(denied)
  queues.set(service, result.then(() => undefined))
  return result
}

async function handle(service, kv, g, current, params) {
  if (!current() || !params || Object.keys(params).some(k => !['name', 'arguments'].includes(k))) return denied()
  const { name, arguments: args = {} } = params
  if (!args || typeof args !== 'object' || Array.isArray(args)) return denied()
  const scope = scopeOf(g)
  const visible = t => t?.workspace.id === g.workspace.id && t.workspace.path === g.workspace.path &&
    g.allowed?.[t.provider] === true && /^lab-[a-f0-9]{64}$/.test(t.idempotencyKey)
  if (name === 'cloud_get' && Object.keys(args).length === 1 && nonempty(args.id)) {
    const task = service.get(args.id)
    if (!visible(task)) return denied()
    const saved = await kv.get(task.idempotencyKey)
    return current() && saved?.scope === scope && saved.id === task.id ? show(task) : denied()
  }
  if (name !== 'cloud_start' || Object.keys(args).length || !canStart(g)) return denied()
  const { provider, prompt } = g
  const key = eventKey(g)
  const existing = await kv.get(key)
  if (!current()) return denied()
  if (existing !== null) {
    // An interrupted claim or a forgotten task is never a reason to resubmit.
    const old = existing.scope === scope && existing.id && service.get(existing.id)
    return old && visible(old) && (old.status !== 'pending' || old.queued) && old.idempotencyKey === key &&
      old.provider === provider && old.prompt === prompt.trim() ? show(old) : denied()
  }
  // Reserve before writing a draft. A crash here costs availability, never a second launch.
  await kv.set(key, { scope })
  if (!current()) return denied()
  const task = await service.create({ provider, prompt, shortTitle: g.title, workspace: g.workspace, idempotencyKey: key })
  if (task.status !== 'pending' || task.queued || !visible(task) || task.idempotencyKey !== key) return denied()
  // There is no draft editor. Drop only our own unconfirmed draft, never a queued or started job.
  try {
    if (!current()) return denied()
    await kv.set(key, { scope, id: task.id })
    if (!current()) return denied()
    const confirmed = await service.confirm(task.id)
    return current() ? show(confirmed) : denied()
  } finally {
    const remaining = service.get(task.id)
    if (remaining?.status === 'pending' && !remaining.queued && remaining.idempotencyKey === key) {
      await service.forget(task.id, { draft: true })
    }
  }
}
