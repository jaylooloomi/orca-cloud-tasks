// Unit tests for the state machine, the store and the scheduler. No Orca, no network.
import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { clampMaxLive, liveCount, nextQueued } from './scheduler'
import { IllegalTransition, canTransition, transition } from './state'
import { TaskStore, type KeyValue } from './store'
import type { TaskRecord, TaskStatus } from './types'

function task(partial: Partial<TaskRecord> = {}): TaskRecord {
  return {
    id: 't1',
    provider: 'codex',
    prompt: 'hello',
    createdAt: 1,
    updatedAt: 1,
    status: 'pending',
    queued: false,
    idempotencyKey: 'k1',
    turns: 0,
    evidence: [],
    ...partial
  }
}

function memoryKv(initial: unknown = undefined): KeyValue & { data: Map<string, unknown> } {
  const data = new Map<string, unknown>()
  if (initial !== undefined) data.set('tasks.v1', initial)
  return {
    data,
    async get(key) {
      return data.get(key)
    },
    async set(key, value) {
      data.set(key, JSON.parse(JSON.stringify(value)))
    }
  }
}

describe('state machine', () => {
  it('allows the documented forward path', () => {
    assert.ok(canTransition('pending', 'starting'))
    assert.ok(canTransition('starting', 'running'))
    assert.ok(canTransition('running', 'done'))
    assert.ok(canTransition('unknown', 'done'))
  })

  it('never allows a silent jump back to pending or to done from pending', () => {
    const all: TaskStatus[] = ['pending', 'starting', 'running', 'needs_input', 'done', 'failed', 'unknown']
    for (const from of all) assert.equal(canTransition(from, 'pending'), false, `${from} -> pending`)
    assert.equal(canTransition('pending', 'done'), false)
    assert.equal(canTransition('unknown', 'starting'), false, 'an unknown task is never resent')
  })

  it('throws on an illegal move and records evidence on a legal one', () => {
    assert.throws(() => transition(task(), 'done', { source: 'x', detail: 'y' }, 5), IllegalTransition)
    const next = transition(task({ status: 'pending', queued: true }), 'starting', { source: 'confirm', detail: 'user' }, 9)
    assert.equal(next.status, 'starting')
    assert.equal(next.queued, false)
    assert.deepEqual(next.evidence, [{ at: 9, source: 'confirm', detail: 'user' }])
  })

  it('caps the evidence list', () => {
    let t = task({ status: 'starting' })
    for (let i = 0; i < 40; i++) t = transition(t, i % 2 ? 'running' : 'needs_input', { source: 's', detail: String(i) }, i)
    assert.equal(t.evidence.length, 20)
    assert.equal(t.evidence.at(-1)?.detail, '39')
  })
})

describe('TaskStore', () => {
  it('saves after each mutation and reloads the same records', async () => {
    const kv = memoryKv()
    const store = new TaskStore(kv)
    await store.load()
    await store.mutate(() => store.put(task({ id: 'a', createdAt: 2 })))
    await store.mutate(() => store.put(task({ id: 'b', createdAt: 3 })))
    const again = new TaskStore(kv)
    await again.load()
    assert.deepEqual(
      again.list().map((t) => t.id),
      ['b', 'a']
    )
  })

  it('runs mutations one at a time even when they await', async () => {
    const store = new TaskStore(memoryKv())
    await store.load()
    const order: string[] = []
    const first = store.mutate(async () => {
      await new Promise((r) => setTimeout(r, 20))
      order.push('first')
    })
    const second = store.mutate(() => {
      order.push('second')
    })
    await Promise.all([first, second])
    assert.deepEqual(order, ['first', 'second'])
  })

  it('drops malformed stored records instead of trusting them', async () => {
    const kv = memoryKv([task({ id: 'ok' }), { id: 'bad', status: 'done' }, null, 'x'])
    const store = new TaskStore(kv)
    await store.load()
    assert.deepEqual(store.list().map((t) => t.id), ['ok'])
    assert.equal(store.droppedOnLoad, 3)
  })

  it('a failing mutation does not block later ones', async () => {
    const store = new TaskStore(memoryKv())
    await store.load()
    await assert.rejects(store.mutate(() => { throw new Error('boom') }))
    await store.mutate(() => store.put(task({ id: 'after' })))
    assert.ok(store.get('after'))
  })
})

describe('scheduler', () => {
  it('counts live tasks and picks the oldest queued one when a slot is free', () => {
    const tasks = [
      task({ id: 'live', status: 'running', createdAt: 1 }),
      task({ id: 'q2', queued: true, createdAt: 5 }),
      task({ id: 'q1', queued: true, createdAt: 4 }),
      task({ id: 'idle', queued: false, createdAt: 0 })
    ]
    assert.equal(liveCount(tasks), 1)
    assert.equal(nextQueued(tasks, 2)?.id, 'q1')
    assert.equal(nextQueued(tasks, 1), undefined, 'at the limit, nothing starts')
  })

  it('clamps the configured limit', () => {
    assert.equal(clampMaxLive(undefined), 2)
    assert.equal(clampMaxLive(0), 1)
    assert.equal(clampMaxLive(99), 4)
    assert.equal(clampMaxLive(2.5), 2)
  })
})
