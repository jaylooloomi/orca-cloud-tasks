// The state machine, the store and the scheduler. No Orca, no network, no processes.
import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { memoryKv, record } from './fakes'
import { clampMaxLive, liveCount, nextQueued } from './scheduler'
import { twice } from './settings'
import { isDue } from './schedule'
import { canTransition, IllegalTransition, transition } from './state'
import { MAX_STORED_TASKS, StorageError, TaskStore } from './store'
import { clip, MAX_PROMPT_CHARS, MAX_REPLY_CHARS, REASONS, STATUSES } from './types'

describe('state machine', () => {
  it('allows the documented path', () => {
    assert.ok(canTransition('pending', 'starting'))
    assert.ok(canTransition('starting', 'running'))
    assert.ok(canTransition('running', 'done'))
    assert.ok(canTransition('unknown', 'done'))
    assert.ok(canTransition('done', 'starting'), 'a follow-up')
  })

  it('never sends again: only a draft or a finished turn can start one', () => {
    for (const from of STATUSES) {
      assert.equal(canTransition(from, 'pending'), false, `${from} -> pending`)
      assert.equal(canTransition(from, 'starting'), from === 'pending' || from === 'done', `${from} -> starting`)
    }
    assert.equal(canTransition('pending', 'done'), false)
  })

  it('throws on an illegal move and records the reason of a legal one', () => {
    assert.throws(() => transition(record(), 'done', { code: 'codex_done' }, 5), IllegalTransition)
    const next = transition(record({ queued: true }), 'starting', { code: 'confirmed', detail: 'x'.repeat(900) }, 9)
    assert.equal(next.status, 'starting')
    assert.equal(next.queued, false)
    assert.equal(next.updatedAt, 9)
    assert.deepEqual([next.evidence[0]!.at, next.evidence[0]!.code, next.evidence[0]!.status], [9, 'confirmed', 'starting'])
    assert.ok(next.evidence[0]!.detail!.length <= 501, 'vendor text is cut')
  })

  it('lets a finished turn become unknown only when its session was read and has gone on', () => {
    for (const from of ['done', 'failed'] as const) {
      assert.deepEqual(REASONS.filter((code) => canTransition(from, 'unknown', code)), ['claude_working', 'claude_question', 'claude_turn_error', 'claude_unclear_end', 'claude_no_answer'])
      assert.equal(canTransition(from, 'unknown'), false)
    }
  })

  it('caps the history', () => {
    let t = record({ status: 'starting' })
    for (let i = 0; i < 40; i++) t = transition(t, i % 2 ? 'running' : 'needs_input', { code: 'agy_working', detail: String(i) }, i)
    assert.equal(t.evidence.length, 20)
    assert.equal(t.evidence.at(-1)?.detail, '39')
  })
})

describe('TaskStore', () => {
  it('saves each task under its own key and loads the same records', async () => {
    const kv = memoryKv()
    const store = new TaskStore(kv)
    await store.load()
    await store.mutate(() => store.put(record({ id: 'a', createdAt: 2 })))
    await store.mutate(() => store.put(record({ id: 'b', createdAt: 3 })))
    assert.deepEqual([...kv.data.keys()].sort(), ['format', 'task.a', 'task.b'])
    const again = new TaskStore(kv)
    await again.load()
    assert.deepEqual(again.list().map((t) => t.id), ['b', 'a'])
    await again.mutate(() => again.remove('a'))
    assert.deepEqual([...kv.data.keys()], ['format', 'task.b', 'removed.a'], 'marked until its files are deleted')
    await again.filesDeleted('a')
    assert.deepEqual([...kv.data.keys()], ['format', 'task.b'])
  })

  it('runs mutations one at a time even when they wait', async () => {
    const store = new TaskStore(memoryKv())
    const order: string[] = []
    const first = store.mutate(async () => {
      await new Promise((r) => setTimeout(r, 20))
      order.push('first')
    })
    const second = store.mutate(() => void order.push('second'))
    await Promise.all([first, second])
    assert.deepEqual(order, ['first', 'second'])
  })

  it('leaves records alone that it cannot read, and keeps one that only has a reason it does not know', async () => {
    const noted = (code: unknown) => record({ id: 'later', evidence: [{ at: 1, status: 'done', code } as never] })
    const kv = memoryKv([
      ['task.ok', record({ id: 'ok' })], ['task.bad', { id: 'bad', status: 'done' }], ['task.x', record({ id: 'y' })], ['locale', 'en'],
      ['task.later', noted('codex_done_v2')], ['task.odd', { ...noted(7), id: 'odd' }], ['task.none', { ...record({ id: 'none' }), evidence: [null] }]
    ])
    const store = new TaskStore(kv)
    await store.load()
    assert.deepEqual(store.list().map((t) => t.id).sort(), ['later', 'ok'])
    assert.equal(store.droppedOnLoad, 4)
    assert.ok(kv.data.has('task.bad'))
  })

  it('does not take a storage that cannot be read for an empty one, not even in part', async () => {
    const kv = memoryKv()
    const first = new TaskStore(kv)
    await first.load()
    await first.mutate(() => { for (const id of ['a', 'b']) first.put(record({ id })) })
    const store = new TaskStore(kv)
    kv.unreadable = true
    await assert.rejects(store.load(), StorageError)
    kv.unreadable = false
    const { get } = kv
    kv.get = async (key) => (key === 'task.b' ? null : get(key))
    await assert.rejects(store.load(), StorageError, 'one record')
    kv.get = get
    await store.load()
    assert.deepEqual([store.list().length, store.droppedOnLoad], [2, 0])
  })

  it('nor one that it could read for a moment only, when our own key was written', async () => {
    const kv = memoryKv()
    const first = new TaskStore(kv)
    await first.mutate(() => first.put(record({ id: 'a' })))
    const { keys } = kv
    // Another program reads the file, and reads it again as soon as it has been written.
    kv.keys = async () => []
    const store = new TaskStore(kv)
    await assert.rejects(store.load(), StorageError)
    kv.keys = keys
    await store.load()
    assert.deepEqual(store.list().map((t) => t.id), ['a'])
  })

  it('keeps the mark of a removed task until its record is really gone, whatever Orca answers', async () => {
    const kv = memoryKv()
    const store = new TaskStore(kv)
    await store.load()
    await store.mutate(() => store.put(record({ id: 'a' })))
    const { delete: works } = kv
    kv.delete = async () => undefined
    await store.mutate(() => store.remove('a'))
    // It works again from the second one on.
    let calls = 0
    kv.delete = async (key) => { if (++calls > 1) await works(key) }
    await assert.rejects(store.filesDeleted('a'), StorageError)
    const again = new TaskStore(memoryKv(kv.data))
    await again.load()
    assert.deepEqual([again.list(), again.removed(), store.removed()], [[], ['a'], ['a']])
    await store.filesDeleted('a')
    assert.deepEqual([[...kv.data.keys()], store.removed()], [['format'], []])
    // An empty answer proves nothing: it is the one for a file that cannot be read.
    await store.mutate(() => store.put(record({ id: 'b' })))
    await store.mutate(() => store.remove('b'))
    kv.unreadable = true
    await assert.rejects(store.filesDeleted('b'), StorageError)
  })

  it('does not bring back a removed task when the last write is missing', async () => {
    const kv = memoryKv()
    const first = new TaskStore(kv)
    await first.mutate(() => first.put(record({ id: 'a' })))
    await first.mutate(() => first.remove('a'))
    const between = kv.copies.at(-2)!
    assert.ok(between.has('task.a') && between.has('removed.a'), 'a crash at this moment')
    const after = memoryKv(between)
    const store = new TaskStore(after)
    await store.load()
    assert.deepEqual([store.list(), store.removed()], [[], ['a']])
    await store.filesDeleted('a')
    assert.deepEqual([...after.data.keys()].filter((k) => k.endsWith('.a')), [])
    for (const copy of after.copies) {
      const again = new TaskStore(memoryKv(copy))
      await again.load()
      assert.deepEqual(again.list(), [], 'nor after a crash while the rest was deleted')
    }
  })

  it('undoes a change that could not be saved, and goes on', async () => {
    const kv = memoryKv()
    const store = new TaskStore(kv)
    await store.mutate(() => store.put(record({ id: 'a', status: 'pending' })))
    kv.broken = true
    await assert.rejects(store.mutate(() => store.put(record({ id: 'a', status: 'starting' }))), StorageError)
    assert.equal(store.get('a')!.status, 'pending')
    kv.broken = false
    await assert.rejects(store.mutate(() => { throw new Error('boom') }), /boom/)
    kv.broken = true
    await assert.rejects(store.mutate(() => store.remove('a')), StorageError)
    assert.deepEqual([store.get('a')!.id, store.removed()], ['a', []])
    kv.broken = false
    await store.mutate(() => store.put(record({ id: 'after' })))
    assert.ok(store.get('after'))
  })

  it('makes room with the tasks that ended first, never with a live, a draft or an unknown one', async () => {
    const store = new TaskStore(memoryKv())
    await store.mutate(() => {
      store.put(record({ id: 'live', status: 'running' }))
      store.put(record({ id: 'draft' }))
      store.put(record({ id: 'unknown', status: 'unknown' }))
      // The oldest one has had a follow-up since.
      for (let i = 0; i < MAX_STORED_TASKS; i++) store.put(record({ id: `d${i}`, createdAt: 10 + i, updatedAt: i === 0 ? 5000 : 10 + i, status: i % 2 ? 'done' : 'failed' }))
    })
    assert.equal(store.list().length, MAX_STORED_TASKS)
    assert.deepEqual(['live', 'draft', 'unknown', 'd0', 'd1', 'd2', 'd3', 'd4'].filter((id) => !store.get(id)), ['d1', 'd2', 'd3'])
    assert.deepEqual(store.removed(), ['d1', 'd2', 'd3'], 'their files are still to be deleted')
  })

  it('keeps room for the newest results, however long they are', async () => {
    const store = new TaskStore(memoryKv())
    const long = { prompt: '字'.repeat(MAX_PROMPT_CHARS), lastReply: '字'.repeat(MAX_REPLY_CHARS), status: 'done' } as const
    await store.mutate(() => store.put(record({ id: 'oldest', createdAt: 0, status: 'unknown' })))
    for (let i = 1; i <= MAX_STORED_TASKS; i++) await store.mutate(() => store.put(record({ id: `d${i}`, createdAt: i, updatedAt: i, ...long })))
    assert.ok(store.list().length >= 40, String(store.list().length))
    assert.equal(store.list()[0]!.id, `d${MAX_STORED_TASKS}`)
    assert.deepEqual([store.get('oldest')?.status, store.get('d1')], ['unknown', undefined])
    // The result that has just come in stays, also when its task is the oldest one.
    const [next, last] = store.list().filter((t) => t.status === 'done').slice(-2)
    await store.mutate(() => store.put({ ...last!, evidence: [{ at: 1, status: 'done', code: 'codex_done', detail: 'x'.repeat(100_000) }] }))
    assert.deepEqual([store.get(last!.id)?.id, store.get(next!.id)], [last!.id, undefined])
  })

  it('says when only open tasks are left and there are too many of them', async () => {
    const store = new TaskStore(memoryKv())
    await store.mutate(() => { for (let i = 0; i < MAX_STORED_TASKS; i++) store.put(record({ id: `t${i}`, createdAt: i })) })
    assert.equal(store.full(), false)
    await assert.rejects(store.mutate(() => {
      store.put(record({ id: 'more' }))
      if (store.full()) throw new Error('too many')
    }), /too many/)
    assert.equal(store.list().length, MAX_STORED_TASKS)
  })
})

describe('scheduler', () => {
  it('counts live tasks and picks the oldest queued one when a slot is free', () => {
    const tasks = [
      record({ id: 'live', status: 'running', createdAt: 1 }),
      record({ id: 'q2', queued: true, createdAt: 5 }),
      record({ id: 'q1', queued: true, createdAt: 4 }),
      record({ id: 'draft', createdAt: 0 })
    ]
    assert.equal(liveCount(tasks), 1)
    assert.equal(nextQueued(tasks, 2)?.id, 'q1')
    assert.equal(nextQueued(tasks, 1), undefined, 'at the limit, nothing starts')
  })

  it('a turn that seems to have ended without an answer keeps its slot until the second look', () => {
    const ended = record({ status: 'unknown', checks: { count: 1, failures: 0, nextAt: 5 }, evidence: [{ at: 1, status: 'unknown', code: 'claude_unclear_end' }] })
    assert.equal(liveCount([ended]), 1)
    assert.equal(liveCount([{ ...ended, checks: { count: 1, failures: 0 } }]), 0, 'when there is one')
    assert.equal(liveCount([{ ...ended, evidence: [{ at: 1, status: 'unknown', code: 'claude_checks_off' }] }]), 0)
  })

  it('clamps the configured limit', () => {
    assert.deepEqual([undefined, 0, 99, 2.5, 3].map(clampMaxLive), [2, 1, 4, 2, 3])
  })
})

it('an answer about the settings counts only when it is given twice, whichever of the two is the wrong one', async () => {
  const [own, defaults] = [{ maxLive: 1 }, { maxLive: 2 }]
  const order: unknown[] = []
  const ask = (...answers: object[]) => {
    order.length = 0
    return twice(async () => (order.push(answers[0]), answers.shift()), async () => order.push('pause'))
  }
  assert.deepEqual(await ask(own, { ...own }), own)
  assert.deepEqual(order, [own, 'pause', own])
  await assert.rejects(ask(own, defaults), /not the same/)
  await assert.rejects(ask(defaults, own), /not the same/)
})

it('a check is due at its time, and also when it is planned further ahead than any: the clock was set back', () => {
  const [now, hour] = [1_000_000_000, 60 * 60_000]
  assert.deepEqual([now - 1, now, now + 1, now + hour, now + hour + 1].map((at) => isDue(at, now)), [true, true, false, false, true])
})

it('text is cut without splitting a character', () => {
  assert.equal(clip('abc', 3), 'abc')
  assert.equal(clip('abcd', 3), 'abc…')
  assert.equal(clip('ab😀d', 3), 'ab…')
})
