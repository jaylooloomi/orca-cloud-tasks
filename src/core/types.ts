// Shared data shapes. Nothing here imports Orca, so the core runs under plain Node in tests.
import type { ProjectPreview } from './project'

export const PROVIDERS = ['codex', 'claude', 'antigravity'] as const
export type ProviderId = (typeof PROVIDERS)[number]

export const STATUSES = [
  'pending',
  'starting',
  'running',
  'needs_input',
  'done',
  'failed',
  'unknown'
] as const
export type TaskStatus = (typeof STATUSES)[number]

/** Why a status was set. Every code has a text in both languages (src/i18n.ts). */
export const REASONS = [
  // The person and the queue
  'created',
  'confirmed',
  'slot_free',
  'follow_up',
  // Starting: nothing was sent
  'node_missing',
  'cli_missing',
  'cli_shim',
  'cli_start_failed',
  'folder_missing',
  'unsafe_path',
  'launch_failed',
  // A project task, before anything was sent
  'project_changed',
  'project_branch',
  'project_unreadable',
  'launcher_silent',
  'follow_up_not_sent',
  // Starting: not known whether it was sent
  'launch_unclear',
  'restart_unconfirmed',
  'restart_unsent',
  // Its files on this computer
  'files_unusable',
  'files_deleted',
  // The CLI in the terminal
  'terminal_asks',
  'claude_wants_upload',
  'cli_waits',
  'cli_no_session',
  // Codex
  'codex_running',
  'codex_done',
  'codex_refused',
  'codex_turn_failed',
  'codex_outcome_unknown',
  'codex_ended_early',
  'codex_cut_off',
  'codex_other_task',
  // Claude
  'claude_not_started',
  'claude_created',
  'claude_working',
  'claude_question',
  'claude_turn_ended',
  'claude_stopped',
  'claude_turn_error',
  'claude_unclear_end',
  'claude_no_answer',
  'claude_unreadable',
  'claude_no_reader',
  'claude_check_slow',
  'claude_checks_off',
  'claude_checks_over',
  // Antigravity
  'agy_working',
  'agy_question',
  'agy_stopped',
  'agy_silent',
  'agy_error',
  'agy_closed',
  'agy_not_reopened',
  'agy_other_conversation'
] as const
export type ReasonCode = (typeof REASONS)[number]

export interface Evidence {
  at: number
  status: TaskStatus
  code: ReasonCode
  /** What is behind it: why a follow-up was not sent. */
  because?: ReasonCode
  /** Text that came with it (a CLI message, a question), without private things. Untrusted; shown as plain text. */
  detail?: string
}

export interface TaskWorkspace {
  id: string
  name: string
  /** Folder on this computer. */
  path: string
}

/** Claude: how often the session was looked at. Saved before each check, because a check uses quota. */
export interface ClaudeChecksMade {
  /** Automatic checks so far. */
  count: number
  /** Checks in a row that could not be read. */
  failures: number
  lastAt?: number
  /** When the next automatic one is due, if there is one. */
  nextAt?: number
}

export interface TaskRecord {
  /** Optional display name supplied separately by the dispatcher. */
  shortTitle?: string
  id: string
  provider: ProviderId
  prompt: string
  createdAt: number
  /** Last status change. */
  updatedAt: number
  status: TaskStatus
  /** Confirmed by the person but waiting for a free slot. */
  queued: boolean
  /** This draft can be copied, but its previous sidebar submission has been revoked. */
  queueRevoked?: true
  /** Dedupes a double press. */
  idempotencyKey: string
  /** Created with the dedicated text-only panel action. Never inferred from a public status file. */
  panel?: true
  /** Private route for the first response of an explicitly shared sidebar draft. */
  returnRoute?: string
  /** True only when Claude's full transcript confirms this answer is to the original request. */
  originalTurn?: boolean
  workspace: TaskWorkspace
  /** Turns started so far: 1 for the task, +1 per follow-up. */
  turns: number
  /** Text of the latest follow-up. When it was not sent, the person can use it again. */
  followUp?: string
  /** When the latest turn was started. */
  startedAt?: number
  /** Folder of the latest turn: its launcher, what the launcher recorded, and the output. */
  runDir?: string
  /** Codex: the cloud environment that the person confirmed. Without one the cloud workspace is read-only. */
  environment?: string
  /** A GitHub project that the person picked for this task in the sidebar, as it was shown to them. */
  project?: ProjectPreview
  /** Vendor id: Codex thread, Claude session, or the Antigravity conversation that can be resumed. */
  cloudId?: string
  /** Page on the vendor's site, https only. */
  link?: string
  terminalId?: string
  checks?: ClaudeChecksMade
  lastReply?: string
  /** The turn lastReply belongs to; lower than `turns` while a follow-up has no reply yet. */
  replyTurn?: number
  /** Most recent reasons, newest last, capped. */
  evidence: Evidence[]
}

export const MAX_PROMPT_CHARS = 8000
export const MAX_REPLY_CHARS = 20000
export const MAX_DETAIL_CHARS = 500
export const MAX_EVIDENCE = 20

/** Shortens untrusted text before it is stored or shown. Never cuts a character in half. */
export function clip(text: string, max: number): string {
  if (text.length <= max) return text
  const cut = text.slice(0, max)
  return `${/[\uD800-\uDBFF]$/.test(cut) ? cut.slice(0, -1) : cut}…`
}

/** Without undefined fields. Orca refuses to store a value that has one. */
export function plain<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T
}

/** Index of the last item that passes, or -1. (Orca's typings stop at ES2022, before findLastIndex.) */
export function lastIndex<T>(list: readonly T[], test: (item: T) => boolean): number {
  for (let i = list.length - 1; i >= 0; i--) if (test(list[i]!)) return i
  return -1
}
