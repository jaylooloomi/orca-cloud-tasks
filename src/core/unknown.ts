// What is known about a task whose status is unknown: one enumerated kind per reason code.
// The table is exhaustive on purpose: a new reason code fails to compile until someone decides its kind.
import type { Evidence, ReasonCode } from './types'

export const UNKNOWN_KINDS = ['closed', 'silent', 'error', 'unreadable', 'unsent', 'unchecked', 'restart', 'stopped_no_answer', 'followup_unsent', 'still_working', 'waiting_answer', 'other'] as const
export type UnknownKind = typeof UNKNOWN_KINDS[number]

// `other` (no text of its own) is used only for codes that cannot be the last reason of an unknown task:
// created, confirmed, slot_free, follow_up (transitions, status pending or starting); node_missing, launcher_silent,
// launch_failed, cli_missing, cli_shim, cli_start_failed, folder_missing, unsafe_path,
// project_changed, project_branch, project_unreadable (refused before sending: failed);
// terminal_asks, agy_question (needs_input); codex_running, claude_created, agy_working (running or starting);
// codex_done, claude_turn_ended (done); codex_refused, codex_turn_failed, claude_not_started, claude_stopped (failed).
// claude_working and claude_question are not in this list: a check that leaves a Claude task unknown keeps its code
// (providers/claude.ts: a manual check, or the last automatic one), so each has a kind of its own.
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
  project_changed: 'other',
  project_branch: 'other',
  project_unreadable: 'other',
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
  claude_wants_upload: 'other',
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
  codex_cut_off: 'unsent',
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

/** Each of these proves that the text of a failed turn did not leave this computer. The one list: add a new code here. */
export const NOT_SENT: ReadonlySet<ReasonCode> = new Set<ReasonCode>([
  'node_missing',
  'cli_missing',
  'cli_shim',
  'cli_start_failed',
  'folder_missing',
  'unsafe_path',
  'launch_failed',
  'project_changed',
  'project_branch',
  'project_unreadable',
  'launcher_silent',
  'codex_refused',
  'claude_not_started'
])

// Refused before the text left this computer, so nothing was sent and the agent must not say it was. Every code
// whose message says "Nothing was sent" is here; the last two are never the reason of a failed turn. Unclear outcomes
// (launch_unclear, restart_unconfirmed, cli_no_session, codex_outcome_unknown, ...) are not: the service page must be
// checked before anything is sent again.
export const REFUSED_BEFORE_SENDING: readonly ReasonCode[] = [...NOT_SENT, 'follow_up_not_sent', 'restart_unsent']

export function unknownKind(code: ReasonCode | undefined): UnknownKind | undefined {
  return code === undefined ? undefined : KIND[code]
}

// Readings that learned nothing about Claude's state: the reading failed, or the checks were off, used up or too slow.
// The walk back over a turn skips them. The turn starts with created or follow_up, and the walk stops there.
const LEARNED_NOTHING: ReadonlySet<ReasonCode> = new Set<ReasonCode>(['claude_checks_over', 'claude_checks_off', 'claude_unreadable', 'claude_no_reader', 'claude_check_slow'])
const TURN_START: ReadonlySet<ReasonCode> = new Set<ReasonCode>(['created', 'follow_up'])

/**
 * The evidence entry that gives the reason for an unknown task: the question of the current turn when the first
 * entry (read back from the end) that learned something is an open question; otherwise the last entry.
 * One rule for the panel, the summary and the agent rows, so they agree.
 */
export function reasonToShow(evidence: readonly Evidence[]): Evidence | undefined {
  const last = evidence.at(-1)
  for (let i = evidence.length - 1; i >= 0; i--) {
    const { code } = evidence[i]
    if (TURN_START.has(code)) break
    if (LEARNED_NOTHING.has(code)) continue
    return code === 'claude_question' ? evidence[i] : last
  }
  return last
}
