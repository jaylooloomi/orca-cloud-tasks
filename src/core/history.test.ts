import assert from 'node:assert/strict'
import { it } from 'node:test'
import { record } from './fakes'
import { rowOf, type TaskRow } from './view'
import { attention, group, history, PAGE, stamp, unknownOf } from './history'
import { STATUSES } from './types'

const row = (id: string, fields: Partial<TaskRow> = {}) => ({ task: { ...rowOf(record({ id, status: 'done', provider: 'codex' })), ...fields } })

it('never archives an unresolved task or treats a stopped Antigravity session as done', () => {
  for (const status of STATUSES) {
    assert.equal(group(row('one', { status }).task) === 'ended', status === 'done' || status === 'failed')
  }
  assert.equal(group(row('two', { provider: 'antigravity' }).task), 'attention')
  assert.equal(group(row('three', { queued: true, status: 'pending' }).task), 'active')
  for (const status of ['failed', 'done'] as const) {
    const waiting = row('unread', { status, pendingDelivery: 2 })
    const view = history([waiting], [stamp(waiting.task)], false, 'attention', null, PAGE)
    assert.deepEqual(view.visible, [waiting])
    assert.deepEqual(view.eligible, [])
    assert.equal(view.archivedCount, 0)
  }
})

it('paginates only ended records and shows all attention and active tasks', () => {
  const list = Array.from({ length: 180 }, (_, n) => row('ended' + n))
  list.push(row('running', { status: 'running' }), row('help', { status: 'needs_input' }))
  const view = history(list, [], false, 'all', null, PAGE)
  assert.equal(view.visible.length, 12)
  assert.equal(view.eligible.length, 180)
  assert.equal(view.more, 170)
  const next = history(list, view.eligible, false, 'all', null, PAGE)
  assert.deepEqual(next.visible.map(e => e.task.id), ['running','help'])
  assert.equal(next.archivedCount, 180)
})

it('combines filters, counts hidden attention and resurfaces later turns', () => {
  const prior = row('first', { turns: 1 })
  const list = [prior, row('second', { provider: 'claude', status: 'failed' }), row('help', { status: 'unknown' })]
  const marks = [stamp(prior.task)]
  const view = history(list, marks, false, 'failures', 'claude', PAGE)
  assert.equal(view.count, 1)
  assert.equal(view.hiddenAttention, 1)
  assert.equal(history(list, marks, true, 'ended', 'codex', PAGE).count, 1)
  prior.task.turns = 2
  assert.equal(history(list, marks, false, 'all', null, PAGE).count, 3)
})

const unknownRow = (id: string, fields: Partial<TaskRow> = {}) => row(id, { status: 'unknown', ...fields })

it('archives an unknown task only when nothing is pending, running or waiting', () => {
  const agent = unknownRow('agent')
  const stopped = unknownRow('stopped', { provider: 'antigravity', stoppedAnswer: true })
  const blocked = [
    unknownRow('delivery', { pendingDelivery: 1 }),
    unknownRow('queued', { queued: true }),
    row('draft', { status: 'pending' }),
    row('asks', { status: 'needs_input' }),
    row('running', { status: 'running' }),
    row('agy-done', { provider: 'antigravity', status: 'done' })
  ]
  const list = [agent, stopped, ...blocked]
  const view = history(list, [], false, 'all', null, PAGE)
  assert.deepEqual(view.unknown, [stamp(agent.task), stamp(stopped.task)])
  assert.deepEqual(view.eligible, [])
  assert.deepEqual(history(list, [], false, 'attention', null, PAGE).unknown, [stamp(agent.task)])
  const archived = history(list, view.unknown, true, 'all', null, PAGE)
  assert.deepEqual(archived.visible.map(e => e.task.id), ['agent', 'stopped'])
  assert.deepEqual(archived.eligible, view.unknown)
  assert.equal(archived.archivedCount, 2)
  assert.deepEqual(history(list, view.unknown, false, 'all', null, PAGE).unknown, [])
})

it('keeps the finished batch to finished tasks and counts unknown ones only in the current filter', () => {
  const finished = row('finished')
  const unknown = unknownRow('unknown')
  const list = [finished, unknown]
  const all = history(list, [], false, 'all', null, PAGE)
  assert.deepEqual(all.eligible, [stamp(finished.task)])
  assert.deepEqual(all.unknown, [stamp(unknown.task)])
  assert.equal(history(list, [], false, 'ended', null, PAGE).unknown.length, 0)
  assert.equal(history(list, [], false, 'failures', null, PAGE).unknown.length, 0)
})

it('does not nag about archived unknown tasks', () => {
  const unknown = unknownRow('unknown', { provider: 'codex' })
  const list = [unknown]
  assert.equal(history(list, [], false, 'ended', null, PAGE).hiddenAttention, 1)
  assert.equal(history(list, [stamp(unknown.task)], false, 'ended', null, PAGE).hiddenAttention, 0)
  assert.equal(history(list, [stamp(unknown.task)], true, 'all', null, PAGE).hiddenAttention, 0)
})

it('brings an archived row back for new progress, a follow-up or a status change, never for a plain check', () => {
  const unknown = unknownRow('unknown', { turns: 1, updatedAt: 5 })
  const mark = stamp(unknown.task)
  // A plain check that changes nothing, or only changes the reason, the checks or the reply, keeps the mark.
  assert.equal(stamp({ ...unknown.task, checks: undefined } as TaskRow), mark)
  assert.equal(history([unknown], [mark], true, 'all', null, PAGE).archivedCount, 1)
  for (const change of [{ turns: 2 }, { updatedAt: 6 }, { status: 'running' as const }]) {
    const later = { ...unknown.task, ...change }
    assert.notEqual(stamp(later), mark)
    assert.equal(history([{ task: later }], [mark], true, 'all', null, PAGE).archivedCount, 0)
  }
})

it('never archives a task that waits for an answer, and brings an archived one back when a check finds it waiting', () => {
  const working = row('ask', { status: 'unknown', unknownKind: 'still_working' })
  const marks = [stamp(working.task)]
  assert.equal(unknownOf(working.task), true)
  assert.equal(history([working], marks, true, 'all', null, PAGE).visible.length, 1)
  // The same status and turn, so the stamp is the same: only the code changed.
  const waiting = row('ask', { status: 'unknown', unknownKind: 'waiting_answer' })
  assert.equal(stamp(waiting.task), stamp(working.task))
  assert.equal(unknownOf(waiting.task), false)
  assert.equal(attention(waiting.task), true, 'it still counts as needing attention')
  const view = history([waiting], marks, false, 'all', null, PAGE)
  assert.deepEqual(view.visible, [waiting])
  assert.deepEqual([view.archivedCount, view.unknown], [0, []])
})
