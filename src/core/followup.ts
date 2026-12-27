// Which tasks a new turn may follow. Only a vendor that shows the same conversation both before and after the
// new turn is allowed here (docs/PLAN.md section 1, verification in docs/verification-log.md).
//   Codex: a finished turn with its thread id.
//   Antigravity: a stopped turn whose conversation id was printed when its CLI ended. "Stopped" is not "finished".
//   Claude: never. `claude --cloud=<session>` was refused for this account, so no turn can be sent to a session.
import type { TaskRecord } from './types'

/** Stopped turns that a person may continue: the last one stopped, or a continuation that was never sent. */
const AGY_STOPPED = new Set<string>(['agy_stopped', 'follow_up_not_sent'])

export function canContinue(t: TaskRecord): boolean {
  if (t.cloudId === undefined) return false
  if (t.provider === 'codex') return t.status === 'done'
  if (t.provider === 'antigravity') return t.status === 'unknown' && AGY_STOPPED.has(t.evidence.at(-1)?.code ?? '')
  return false
}

/**
 * Whether the panel offers Follow up: a continuable task whose newest turn has its own answer on record, or whose
 * continuation was not sent, so the same follow-up may be retried. An older turn's answer never counts.
 */
export function offersFollowUp(t: TaskRecord): boolean {
  if (!canContinue(t)) return false
  // A retry still needs the answer that came before it on record.
  const answered = typeof t.lastReply === 'string' && /[^\s\p{C}]/u.test(t.lastReply)
  if (t.evidence.at(-1)?.code === 'follow_up_not_sent') return answered
  return t.replyTurn === t.turns && answered
}
