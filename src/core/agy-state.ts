// Antigravity: turning the CLI's status data into a task status.
//
// The CLI runs our recorder (statusline.cjs) and gives it agent_state and conversation_id. Recorded for
// one task (docs/verification-log.md):
//
//   authenticating -> idle (no conversation) -> working (conversation C) ... -> idle (same C)
//
// Nothing in this data says that a turn is finished: `idle` also follows a turn that was cancelled, that
// failed, or that waits for an answer. So nothing here leads to `done`. A task whose agent has stopped is
// unknown, and the person looks at its terminal.
import type { Observation } from './provider'
import { since } from './schedule'
import type { TaskStatus } from './types'

/** One recorder run. `s` is when that process started: runs overlap, so file order is not time order. */
export interface AgyState {
  s: number
  state: string
  conversation?: string
  /** The CLI waits for the person to allow a tool. */
  confirm?: boolean
}

const WORK: ReadonlySet<string> = new Set(['working', 'tool_use', 'reviewing'])
/** After this time without any news, "working" is no longer believed. */
export const SILENT_MS = 60 * 60_000
/** Recorder runs overlap by seconds. A state that is this much older than the one before it: the clock was set back. */
const SET_BACK_MS = 60_000

export interface AgyFacts {
  states: readonly AgyState[]
  /** This run opened a conversation again. Otherwise ours is the first one in which work was seen. */
  resumed: boolean
  /** The CLI has ended, or its terminal has gone away. */
  ended: boolean
  /** The question box, when it is on the screen. */
  asks?: { question?: string }
  now: number
}

export interface AgyView {
  /** Undefined while there is nothing to say. The type rules out `done`. */
  seen?: Observation & { status: Exclude<TaskStatus, 'done'> }
  /** The terminal shows our conversation, or did when the CLI ended: only then is its text about this task. */
  ours: boolean
}

function inOrder(states: readonly AgyState[]): AgyState[] {
  let latest = -Infinity
  let clock = 0
  const rows = states.map((row) => {
    if (row.s < latest - SET_BACK_MS) {
      clock++
      latest = row.s
    }
    latest = Math.max(latest, row.s)
    return { row, clock }
  })
  return rows.sort((a, b) => a.clock - b.clock || a.row.s - b.row.s).map(({ row }) => row)
}

export function decideAntigravity({ states, resumed, ended, asks, now }: AgyFacts): AgyView {
  const rows = inOrder(states)
  const newest = rows.at(-1)
  const conversation = rows.find((r) => r.conversation && (resumed || WORK.has(r.state)))?.conversation
  const ours = newest?.conversation !== undefined && newest.conversation === conversation
  if (newest === undefined || conversation === undefined) {
    if (ended) return { seen: { status: 'unknown', code: 'agy_closed' }, ours }
    return { ...(newest?.state === 'error' ? { seen: { status: 'unknown', code: 'agy_error' } } : {}), ours }
  }
  // The person can open another conversation in the same terminal. It says nothing about ours.
  const left = ended || (newest.conversation !== undefined && !ours)
  const own = rows.filter((r) => r.conversation === conversation)
  const last = left ? own.at(-1)! : newest
  if (!left && (asks !== undefined || last.confirm)) {
    return { seen: { status: 'needs_input', code: 'agy_question', ...(asks?.question ? { detail: asks.question } : {}) }, ours }
  }
  if (!own.some((r) => WORK.has(r.state))) return { ours }
  if (last.state === 'error') return { seen: { status: 'unknown', code: 'agy_error' }, ours }
  if (!WORK.has(last.state) || last.conversation === undefined) return { seen: { status: 'unknown', code: 'agy_stopped' }, ours }
  if (left) return { seen: { status: 'unknown', code: 'agy_closed' }, ours }
  if (since(last.s, now) > SILENT_MS) return { seen: { status: 'unknown', code: 'agy_silent' }, ours }
  return { seen: { status: 'running', code: 'agy_working' }, ours }
}
