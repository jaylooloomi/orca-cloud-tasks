// What is known about a task whose status is unknown: one enumerated kind per reason code.
// The table is exhaustive on purpose: a new reason code fails to compile until someone decides its kind.
import type { ReasonCode } from './types'

export const UNKNOWN_KINDS = ['closed', 'silent', 'error', 'unreadable', 'unsent', 'unchecked', 'restart', 'other'] as const
export type UnknownKind = typeof UNKNOWN_KINDS[number]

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
  follow_up_not_sent: 'other',
  // Not known whether it was sent: the service page must be checked before anything is sent again.
  launch_unclear: 'unsent',
  restart_unconfirmed: 'unsent',
  // Known to be unsent: withdraw() confirmed that nothing was handed over.
  restart_unsent: 'restart',
  files_unusable: 'unreadable',
  files_deleted: 'unreadable',
  terminal_asks: 'other',
  cli_waits: 'other',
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
  claude_working: 'other',
  claude_question: 'other',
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
  agy_stopped: 'other',
  agy_silent: 'silent',
  agy_error: 'error',
  agy_closed: 'closed',
  agy_not_reopened: 'unreadable',
  agy_other_conversation: 'unreadable'
}

export function unknownKind(code: ReasonCode | undefined): UnknownKind | undefined {
  return code === undefined ? undefined : KIND[code]
}
