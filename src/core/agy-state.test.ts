// Antigravity's status data. SEEN is the sequence recorded from agy 1.6.3 in one live session with
// four turns (docs/verification-log.md); times are seconds after the start.
import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { decideAntigravity, SILENT_MS, type AgyFacts, type AgyState } from './agy-state'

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
const view = (states: AgyState[], sec: number, more: Partial<AgyFacts> = {}) =>
  decideAntigravity({ states: states.filter((r) => r.s <= sec * 1000), resumed: false, ended: false, live: false, now: sec * 1000, awakeSince: -Infinity, ...more })
const look = (...args: Parameters<typeof view>) => {
  const { seen } = view(...args)
  return seen && `${seen.status}/${seen.code}`
}
const RUNNING = 'running/agy_working'
const STOPPED = 'unknown/agy_stopped'
const CLOSED = 'unknown/agy_closed'
const ERROR = 'unknown/agy_error'
const ASKS = 'needs_input/agy_question'
const box = { question: 'red or blue?' }

describe('the recorded session', () => {
  it('says nothing before our conversation has started', () => {
    for (const sec of [0, 0.9, 1.5, 3.5]) assert.equal(look(SEEN, sec), undefined, `at ${sec} s`)
  })

  it('is running while it works, and unknown once it has stopped', () => {
    for (const [sec, expected] of [[4, RUNNING], [41, RUNNING], [42, STOPPED], [73, STOPPED], [75, RUNNING], [92, RUNNING], [119, STOPPED], [1000, STOPPED]] as const) {
      assert.equal(look(SEEN, sec), expected, `at ${sec} s`)
    }
  })

  it('needs the person while the question box is open', () => {
    assert.deepEqual(view(SEEN, 85, { asks: box }).seen, { status: 'needs_input', code: 'agy_question', detail: 'red or blue?' })
    assert.equal(look(SEEN, 85), RUNNING, 'a tool without a question')
  })
})

it('is never done, whatever the CLI reports, and never left running or waiting after its end', () => {
  const names = ['idle', 'working', 'tool_use', 'reviewing', 'authenticating', 'initializing', 'error', 'unnamed']
  const rows = names.flatMap((state) => [C, 'c2', undefined].map((conversation) => ({ state, ...(conversation ? { conversation } : {}) })))
  const [open, after] = [new Set<string | undefined>(), new Set<string | undefined>()]
  for (const a of rows) for (const b of rows) for (const c of rows) {
    const states = [a, b, c].map((r, i) => ({ ...r, s: i * 1000 }))
    for (const live of [false, true]) for (const resumed of [false, true]) for (const now of [3000, 24 * SILENT_MS]) {
      const facts = { states, live, resumed, now, awakeSince: -Infinity }
      open.add(decideAntigravity({ ...facts, ended: false }).seen?.status)
      if (live) after.add(decideAntigravity({ ...facts, ended: true }).seen?.status)
    }
  }
  assert.deepEqual([...open].sort(), ['running', 'unknown', undefined])
  assert.deepEqual([...after], ['unknown'])
})

describe('after work', () => {
  it('a question that is still open needs the person, also when the agent has become idle', () => {
    assert.equal(look([row(1, 'working', C), row(2, 'tool_use', C), row(9, 'idle', C)], 60, { asks: box }), ASKS)
    assert.equal(look([row(1, 'working', C), row(2, 'idle', C, { confirm: true })], 60), ASKS, 'a tool that waits to be allowed')
  })

  it('an error is unknown, and stays that when the agent becomes idle', () => {
    assert.equal(look([row(1, 'working', C), row(2, 'error', C)], 10), ERROR)
    assert.equal(look([row(1, 'working', C), row(2, 'error', C), row(3, 'idle', C)], 100), STOPPED)
    assert.equal(look([row(1, 'error')], 10), ERROR, 'before our conversation')
    assert.equal(look([row(1, 'working', C), row(2, 'error', C), row(3, 'working', C)], 10), RUNNING)
  })

  it('signing in, starting up or a state that we do not know is not work', () => {
    for (const state of ['authenticating', 'initializing', 'unnamed']) for (const conversation of [C, undefined]) {
      assert.equal(look([row(1, 'working', C), row(2, state, conversation)], 10), STOPPED, `${state} ${conversation}`)
    }
  })

  it('an hour without any news is not work either', () => {
    assert.equal(look([row(1, 'working', C)], SILENT_MS / 1000), RUNNING)
    assert.equal(look([row(1, 'working', C)], SILENT_MS / 1000 + 2), 'unknown/agy_silent')
  })

  it('but while the computer slept there could be no news', () => {
    const [woke, now] = [3 * SILENT_MS, (minutes: number) => 3 * SILENT_MS / 1000 + minutes * 60]
    assert.equal(look([row(1, 'working', C)], now(1), { awakeSince: woke }), RUNNING)
    assert.equal(look([row(1, 'working', C)], now(61), { awakeSince: woke }), 'unknown/agy_silent')
  })
})

describe('after the clock was set back', () => {
  const HOUR = 3600
  const at = (states: AgyState[], sec: number) => {
    const { seen } = decideAntigravity({ states, resumed: false, ended: false, live: false, now: sec * 1000, awakeSince: -Infinity })
    return seen && `${seen.status}/${seen.code}`
  }
  const before = [row(9 * HOUR, 'idle', C), row(9 * HOUR + 1, 'working', C)]

  it('the state that was written last is the newest, not the one with the latest time', () => {
    assert.equal(at([...before, row(HOUR, 'idle', C)], HOUR + 5), STOPPED)
    assert.equal(at([...before, row(HOUR, 'idle', C), row(HOUR + 9, 'working', C)], HOUR + 10), RUNNING)
  })

  it('but one that was only slower than the next one is still the older one', () => {
    assert.equal(at([row(1, 'working', C), row(8, 'idle', C), row(5, 'working', C)], 10), STOPPED)
  })

  it('and work of which nothing was heard since is no longer believed', () => {
    assert.equal(at(before, HOUR), 'unknown/agy_silent')
  })
})

describe('idle without work', () => {
  it('says nothing, as after a conversation was opened again', () => {
    const resumed = [row(0, 'authenticating'), row(0.3, 'idle'), row(3, 'idle', C)]
    for (const how of [{}, { resumed: true }]) assert.equal(look(resumed, 100, how), undefined)
    assert.equal(look(resumed, 100, { resumed: true, asks: box }), ASKS, 'but its question may still be open')
    assert.equal(look([...resumed, row(110, 'working', C)], 111, { resumed: true }), RUNNING)
  })

  it('but it says that nobody is waited for any more, when the task still counts as running or waiting', () => {
    const live = { resumed: true, live: true }
    const opened = [row(0, 'authenticating'), row(3, 'idle', C)]
    assert.equal(look(opened, 2, live), undefined, 'it is not open yet')
    assert.equal(look(opened, 9, live), STOPPED)
    assert.equal(look(opened, 9, { ...live, asks: box }), ASKS)
    assert.equal(look(opened, 9, { ...live, ended: true }), CLOSED, 'closed again')
    assert.equal(look([...opened, row(5, 'error', C)], 9, live), ERROR)
    assert.equal(look([...opened, row(5, 'idle', 'c2')], 9, live), CLOSED, 'left for another one')
  })

  it('and work without a conversation is nobody\'s', () => {
    assert.equal(look([row(1, 'working'), row(2, 'idle')], 100), undefined)
  })
})

describe('another conversation in the same terminal', () => {
  it('says nothing about ours, and the screen is not ours', () => {
    const other = [row(1, 'working', C), row(10, 'idle', 'c2'), row(11, 'working', 'c2')]
    assert.deepEqual([look(other, 100), view(other, 100).ours], [CLOSED, false])
    assert.equal(look(other, 100, { asks: box }), CLOSED, 'its question is not ours')
    const after = [row(1, 'working', C), row(5, 'idle', C), row(30, 'working', 'c2')]
    assert.deepEqual([look(after, 35), view(after, 35).ours], [STOPPED, false])
    const opened = [row(1, 'idle', C), row(5, 'working', 'c2')]
    assert.deepEqual([look(opened, 35, { resumed: true }), view(opened, 35, { resumed: true }).ours], [undefined, false])
  })

  it('and coming back to ours finishes nothing', () => {
    const back = [row(1, 'working', C), row(10, 'idle', 'c2'), row(20, 'idle', C)]
    assert.deepEqual([look(back, 100), view(back, 100).ours], [STOPPED, true])
  })

  it('knows when ours has worked last, which tells one stop from the next', () => {
    for (const [sec, worked] of [[2, undefined], [42, 3.6], [97, 91.6], [119, 113.2]] as const) assert.equal(view(SEEN, sec).worked, worked && worked * 1000, `at ${sec} s`)
    assert.equal(view([...SEEN, row(130, 'working', 'c2')], 131).worked, 113.2 * 1000, 'not that of another one')
  })

  it('the screen is ours only while the newest state says so', () => {
    assert.equal(view(SEEN, 42).ours, true)
    assert.equal(view(SEEN, 2).ours, false, 'before our conversation')
    assert.equal(view([...SEEN, row(130, 'idle')], 131).ours, false, 'a new conversation without an id yet')
  })
})

it('the end of the CLI leaves it open how the work went on', () => {
  assert.equal(look(SEEN, 60, { ended: true }), STOPPED)
  assert.equal(look(SEEN, 30, { ended: true }), CLOSED)
  assert.equal(look(SEEN, 85, { ended: true, asks: box }), CLOSED, 'nobody can answer any more')
  assert.equal(look(SEEN, 2, { ended: true }), CLOSED, 'before our conversation')
})

it('orders the records by time, because recorder runs overlap', () => {
  assert.equal(look([row(1, 'working', C), row(5, 'idle', C), row(4, 'working', C)], 100), STOPPED)
  assert.equal(look([row(1, 'working', C), row(5, 'working', C), row(4, 'idle', C)], 100), RUNNING)
})
