// The lines a task detail says about its state and about follow-up. At most one of each, and never a reason text that
// contradicts a stopped answer: a stopped turn with an answer says "Stopped, answer available" and nothing else about the
// state. Pure, so the panel and the tests read the same decision.
import { stoppedWithAnswer } from './agy-answer'

export interface Explained {
  provider: string
  status: string
  reason?: { code: string; because?: string }
  reply?: string
  replyTurn?: number
  turns: number
  followUpNote?: 'close_cli' | 'no_id'
  link?: string
  can: { followUp: boolean }
}

export type StateLine = 'stopped' | 'reason'
export type FollowUpLine = 'close_cli' | 'no_id' | 'claude_link'

/** `redundant`: the reason repeats the answer the panel already shows, so it is not said again. */
export function explainState(d: Explained, current: boolean, redundant: boolean): StateLine | undefined {
  if (!current && stoppedWithAnswer(d)) return 'stopped'
  return d.reason && !redundant ? 'reason' : undefined
}

/** At most one line about follow-up: why it is not offered here, or where to continue by hand. */
export function explainFollowUp(d: Explained): FollowUpLine | undefined {
  if (d.followUpNote) return d.followUpNote
  if (d.provider === 'claude' && d.link && !d.can.followUp) return 'claude_link'
  return undefined
}
