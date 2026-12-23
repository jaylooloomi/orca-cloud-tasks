// Antigravity's status data. SEEN is the sequence recorded from agy 1.6.3 in one live session with
// four turns (docs/verification-log.md); times are seconds after the start.
import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { decideAntigravity, SETTLE_MS, type AgyFacts, type AgyState } from './agy-state'

const C = 'c1'
const row = (sec: number, state: string, conversation?: string, more: Partial<AgyState> = {}): AgyState => ({
  s: sec * 1000,
  state,
  ...(conversation ? { conversation } : {}),
  ...more
})
const SEEN: AgyState[] = [
  row(0.7, 'authenticating'),
  row(1.0, 'idle'),
  row(3.6, 'working', C),
  row(41.9, 'idle', C),
  row(74.4, 'working', C),
  row(81.1, 'tool_use', C),
  row(91.3, 'idle', C),
  row(91.6, 'working', C),
  row(96.0, 'idle', C),
  row(113.2, 'working', C),
  row(118.7, 'idle', C)
]
const look = (states: AgyState[], sec: number, more: Partial<AgyFacts> = {}) =>
  decideAntigravity({ states: states.filter((r) => r.s <= sec * 1000), asks: false, now: sec * 1000, ...more })
const statusAt = (sec: number, more: Partial<AgyFacts> = {}) => look(SEEN, sec, more)?.status

describe('the recorded session', () => {
  it('says nothing before our conversation has started', () => {
    for (const sec of [0, 0.9, 1.5, 3.5]) assert.equal(statusAt(sec), undefined, `at ${sec} s`)
  })

  it('is running while it works and finished once it stays idle', () => {
    assert.equal(statusAt(4), 'running')
    assert.equal(statusAt(41), 'running')
    assert.equal(statusAt(42), undefined, 'idle for a moment only')
    assert.equal(statusAt(48), 'done')
    assert.equal(statusAt(75), 'running', 'the person went on')
  })

  it('needs the person while the question box is open', () => {
    const seen = look(SEEN, 85, { asks: true, question: 'red or blue?' })
    assert.deepEqual(seen, { status: 'needs_input', code: 'agy_question', detail: 'red or blue?' })
    assert.equal(statusAt(85), 'running', 'a tool without a question')
  })

  it('does not end in the 0.3 s idle gap after the answer', () => {
    assert.equal(statusAt(91.5), undefined)
    assert.equal(statusAt(92), 'running')
    assert.equal(statusAt(103), 'done')
  })
})

describe('idle is not enough', () => {
  it('without work before it, as after a resume', () => {
    const resumed = [row(0, 'authenticating'), row(0.3, 'idle'), row(3, 'idle', C)]
    assert.equal(look(resumed, 100, { conversation: C }), undefined)
    assert.equal(look(resumed, 100), undefined)
  })

  it('without a conversation', () => {
    assert.equal(look([row(1, 'working'), row(2, 'idle')], 100), undefined)
  })

  it('while something still waits or runs in the background', () => {
    for (const more of [{ tasks: 1 }, { pending: 1 }, { agents: ['running'] }]) {
      assert.equal(look([row(1, 'working', C), row(2, 'idle', C, more)], 100)?.status, 'running', JSON.stringify(more))
    }
    assert.equal(look([row(1, 'working', C), row(2, 'idle', C, { confirm: true })], 100)?.status, 'needs_input')
    assert.equal(look([row(1, 'working', C), row(2, 'idle', C, { agents: ['done'] })], 100)?.status, 'done')
    assert.equal(look([row(1, 'working', C), row(2, 'idle', C, { tasks: 1 }), row(50, 'idle', C)], 52), undefined, 'counts from the real end')
  })

  it('in another conversation that the person opened in the same terminal', () => {
    const other = [row(1, 'working', C), row(10, 'idle', 'c2'), row(11, 'working', 'c2'), row(20, 'idle', 'c2')]
    assert.deepEqual(look(other, 100), { status: 'unknown', code: 'agy_closed' })
    const after = [row(1, 'working', C), row(5, 'idle', C), row(30, 'working', 'c2'), row(40, 'idle', 'c2')]
    assert.equal(look(after, 35)?.status, 'done', 'ours had ended before')
  })
})

describe('the end of the CLI', () => {
  it('keeps a finished turn finished', () => {
    assert.equal(statusAt(60, { endedAt: 55_000 }), 'done')
  })

  it('is unknown while it worked, asked, or had only just become idle', () => {
    assert.equal(statusAt(30, { endedAt: 30_000 }), 'unknown')
    assert.equal(statusAt(85, { endedAt: 85_000, asks: true }), 'unknown')
    assert.equal(statusAt(100, { states: SEEN.slice(0, 4), endedAt: 42_000 }), 'unknown')
    assert.equal(statusAt(2, { endedAt: 2000 }), 'unknown', 'before our conversation')
  })
})

it('orders the records by time, because recorder runs overlap', () => {
  const late = [row(1, 'working', C), row(5, 'idle', C), row(4, 'working', C)]
  assert.equal(look(late, 5 + SETTLE_MS / 1000)?.status, 'done')
  const wrong = [row(1, 'working', C), row(5, 'working', C), row(4, 'idle', C)]
  assert.equal(look(wrong, 100)?.status, 'running')
})

it('reports an error state as unknown, and work after it as running again', () => {
  assert.equal(look([row(1, 'working', C), row(2, 'error', C)], 10)?.code, 'agy_error')
  assert.equal(look([row(1, 'error')], 10)?.code, 'agy_error')
  assert.equal(look([row(1, 'working', C), row(2, 'error', C), row(3, 'working', C)], 10)?.status, 'running')
})
