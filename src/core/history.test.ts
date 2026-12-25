import assert from 'node:assert/strict'
import { it } from 'node:test'
import { record } from './fakes'
import { rowOf, type TaskRow } from './view'
import { group, history, PAGE, stamp } from './history'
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
