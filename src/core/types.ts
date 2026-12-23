// Shared data shapes. Nothing here imports Orca, so the core runs under plain Node in tests.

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

/** Why a status changed: which signal or text the decision was based on. */
export interface Evidence {
  at: number
  source: string
  detail: string
}

export interface TaskRecord {
  id: string
  provider: ProviderId
  prompt: string
  createdAt: number
  updatedAt: number
  status: TaskStatus
  /** Confirmed by the person but waiting for a free slot. */
  queued: boolean
  /** Dedupes a double press or a repeated MCP call (reserved for phase 5). */
  idempotencyKey: string
  /** Codex: the folder the cloud task is started from. */
  cwd?: string
  /** Terminal providers: the workspace the terminal opens in. */
  workspaceId?: string
  /** Vendor identifier: Codex thread id, Claude session id, Antigravity conversation id. */
  cloudId?: string
  /** Page on the vendor site, https only. */
  link?: string
  terminalId?: string
  /** Codex: process id of the running turn; cleared when it ends. */
  pid?: number
  /** Codex: JSONL file of the latest turn. */
  outputFile?: string
  /** Codex: number of turns submitted (1 for a start, +1 per follow-up). */
  turns: number
  lastReply?: string
  error?: string
  /** Most recent transitions, newest last, capped. */
  evidence: Evidence[]
}

export const MAX_PROMPT_CHARS = 8000
export const MAX_REPLY_CHARS = 20000
export const MAX_EVIDENCE = 20
