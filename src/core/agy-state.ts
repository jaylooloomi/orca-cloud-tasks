// Antigravity: turning the CLI's status data into a task status.
//
// The CLI runs our recorder (statusline.cjs) on state changes and gives it agent_state,
// conversation_id and a few counters. Recorded for one task (docs/verification-log.md):
//
//   authenticating -> idle (no conversation) -> working (conversation C) ... -> idle (same C)
//
// `idle` alone proves nothing: it is also the state before the task is picked up and after a
// conversation is resumed. A turn has ended only if work was seen in C and C then stayed idle.
import type { Observation } from './provider'
import { lastIndex } from './types'

/** One recorder run. `s` is when that process started: runs overlap, so file order is not time order. */
export interface AgyState {
  s: number
  state: string
  conversation?: string
  /** The CLI waits for the person to allow a tool. */
  confirm?: boolean
  /** Questions waiting for the person. */
  pending?: number
  /** Background tasks still running. */
  tasks?: number
  agents?: readonly string[]
}

const WORK: ReadonlySet<string> = new Set(['working', 'tool_use', 'reviewing'])
const AGENT_BUSY = /^(running|working|pending|active|in_progress)$/i
/** Idle gaps of 0.3 s between two steps have been recorded; the end of a turn must last longer. */
export const SETTLE_MS = 6000

export interface AgyFacts {
  states: readonly AgyState[]
  /** The conversation this run resumed. Without it, ours is the first one in which work was seen. */
  conversation?: string
  /** When the CLI ended or its terminal went away; no state can follow. */
  endedAt?: number
  /** The question box is on the screen. */
  asks: boolean
  question?: string
  reply?: string
  now: number
}

/** Undefined while there is nothing to say yet. */
export function decideAntigravity(facts: AgyFacts): Observation | undefined {
  const all = facts.states.map((row, i) => ({ row, i })).sort((a, b) => a.row.s - b.row.s || a.i - b.i).map((x) => x.row)
  const ours = facts.conversation ?? all.find((r) => WORK.has(r.state) && r.conversation)?.conversation
  const rows = ours === undefined ? [] : all.filter((r) => r.conversation === ours)
  const lastWork = lastIndex(rows, (r) => WORK.has(r.state))
  const latest = rows.at(-1)
  // The person can open another conversation in the same terminal; it says nothing about ours.
  const left = latest && all.slice(all.lastIndexOf(latest) + 1).find((r) => r.conversation && r.conversation !== ours)?.s
  const endedAt = left ?? facts.endedAt

  if (latest && lastWork >= 0) {
    if (latest.state === 'idle' && !isBusy(latest)) {
      let first = rows.length - 1
      while (first - 1 > lastWork && rows[first - 1]!.state === 'idle' && !isBusy(rows[first - 1]!)) first -= 1
      if ((endedAt ?? facts.now) - rows[first]!.s >= SETTLE_MS) {
        return { status: 'done', code: 'agy_turn_ended', patch: facts.reply !== undefined ? { lastReply: facts.reply } : {} }
      }
      if (endedAt === undefined) return undefined
    } else if (endedAt === undefined) {
      if (latest.confirm || (latest.state === 'tool_use' && facts.asks)) {
        return { status: 'needs_input', code: 'agy_question', detail: facts.question }
      }
      if (latest.state === 'error') return { status: 'unknown', code: 'agy_error' }
      return { status: 'running', code: 'agy_working' }
    }
  }
  if (endedAt !== undefined) return { status: 'unknown', code: 'agy_closed' }
  if (all.at(-1)?.state === 'error') return { status: 'unknown', code: 'agy_error' }
  return undefined
}

/** Idle, but something still runs or waits. */
function isBusy(r: AgyState): boolean {
  return (
    r.confirm === true ||
    (r.pending ?? 0) > 0 ||
    (r.tasks ?? 0) > 0 ||
    (r.agents ?? []).some((a) => AGENT_BUSY.test(a))
  )
}
