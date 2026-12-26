// What is known about a task whose status is unknown: one enumerated kind per reason code.
// The table is exhaustive on purpose: a new reason code fails to compile until someone decides its kind.
import type { Evidence, ReasonCode } from './types'

export const UNKNOWN_KINDS = ['closed', 'silent', 'error', 'unreadable', 'unsent', 'unchecked', 'restart', 'stopped_no_answer', 'followup_unsent', 'still_working', 'waiting_answer', 'other'] as const
export type UnknownKind = typeof UNKNOWN_KINDS[number]

// `other` (no text of its own) is used only for codes that cannot be the last reason of an unknown task:
// created, confirmed, slot_free, follow_up (transitions, status pending or starting); node_missing, launcher_silent,
// launch_failed, cli_missing, cli_shim, cli_start_failed, folder_missing, unsafe_path (refused before sending: failed);
// terminal_asks, agy_question (needs_input); codex_running, claude_created, agy_working (running or starting);
// codex_done, claude_turn_ended (done); codex_refused, codex_turn_failed, claude_not_started, claude_stopped (failed).
// claude_working and claude_question are not in this list: a manual check that leaves a Claude task unknown keeps
// its code (providers/claude.ts, the check with no automatic check after it), so each has a kind of its own.
const KIND: Record<ReasonCode, UnknownKind> = {
  created: 'other',
  confirmed: 'other',
  slot_free: 'other',
  follow_up: 'other',
  node_missing: 'other',
  cli_missing: 'other',
  cli_shim: 'other',
  cli_start_failed: 'other',
  folder_missing: 'other',
  unsafe_path: 'other',
  launch_failed: 'other',
  launcher_silent: 'other',
  follow_up_not_sent: 'followup_unsent',
  // Not known whether it was sent: the service page must be checked before anything is sent again.
  launch_unclear: 'unsent',
  restart_unconfirmed: 'unsent',
  // Known to be unsent: withdraw() confirmed that nothing was handed over.
  restart_unsent: 'restart',
  files_unusable: 'unreadable',
  files_deleted: 'unreadable',
  terminal_asks: 'other',
  // Quiet for 90 seconds: the same words as a silent Antigravity, which is what this is.
  cli_waits: 'silent',
  // The tool ended without showing a session: whether the request went through is not known.
  cli_no_session: 'unsent',
  codex_running: 'other',
  codex_done: 'other',
  codex_refused: 'other',
  codex_turn_failed: 'other',
  codex_outcome_unknown: 'unreadable',
  codex_ended_early: 'unreadable',
  codex_other_task: 'unreadable',
  claude_not_started: 'other',
  claude_created: 'other',
  // Still running at the last check, and nobody checks again by itself.
  claude_working: 'still_working',
  // Its question is open. It is not archived: see unknownOf in core/history.ts.
  claude_question: 'waiting_answer',
  claude_turn_ended: 'other',
  claude_stopped: 'other',
  claude_turn_error: 'error',
  claude_unclear_end: 'unreadable',
  claude_no_answer: 'unreadable',
  claude_unreadable: 'unreadable',
  claude_no_reader: 'unreadable',
  claude_check_slow: 'unreadable',
  // Automatic checks are off, so nobody looks again; the person has to look.
  claude_checks_off: 'unchecked',
  claude_checks_over: 'unreadable',
  agy_working: 'other',
  agy_question: 'other',
  // Stopped without an answer: the plugin cannot tell whether it finished, so it says only that.
  agy_stopped: 'stopped_no_answer',
  agy_silent: 'silent',
  agy_error: 'error',
  agy_closed: 'closed',
  agy_not_reopened: 'unreadable',
  agy_other_conversation: 'unreadable'
}

export function unknownKind(code: ReasonCode | undefined): UnknownKind | undefined {
  return code === undefined ? undefined : KIND[code]
}

// The checks that end a Claude turn for good: the status is still unknown, and the code is the check's, not the reading's.
const ENDED_CHECKS: ReadonlySet<ReasonCode> = new Set<ReasonCode>(['claude_checks_off', 'claude_checks_over'])

/**
 * The reason to show for a task, from its evidence. When the checks ended while a Claude question was open, that is
 * the question: the entry before the ending holds the question, and the ending carries the same text. A reading with
 * text of its own (an unreadable page, an error, an answer) differs from the question, and a question without text
 * is not claimed. Only the shown reason changes; the stored evidence and the status do not.
 */
export function shownReason(evidence: readonly Evidence[]): ReasonCode | undefined {
  const last = evidence.at(-1)
  if (last === undefined) return undefined
  if (!ENDED_CHECKS.has(last.code)) return last.code
  const before = evidence.at(-2)
  const open = before?.code === 'claude_question' && before.detail !== undefined && last.detail === before.detail
  return open ? 'claude_question' : last.code
}
