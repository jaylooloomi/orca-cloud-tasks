// What the panel gets to see of a task. Long texts stay out of the list, because Orca draws at most
// 512 KiB in one panel; the details of one task have them in full.
import { clip, type Evidence, type ProviderId, type TaskRecord, type TaskStatus } from './types'
import { scrub } from './private'

const TITLE_CHARS = 160
const REASON_CHARS = 200

/** One row of the list. Long texts are cut; `tasks.get` has them in full. */
export interface TaskSummary {
  id: string
  provider: ProviderId
  /** Legacy prompt excerpt for existing clients. Never render this in the list. */
  title: string
  shortTitle?: string
  /** Turn of the last nonblank reply on this record. */
  answeredTurn?: number
  status: TaskStatus
  queued: boolean
  workspaceName: string
  createdAt: number
  updatedAt: number
  turns: number
  link?: string
  cloudId?: string
  reason?: Evidence
  /** Codex drafts: what the task would start with. Confirmed ones: what was confirmed. */
  environment?: string
  checkedAt?: number
  nextCheckAt?: number
  can: { check: boolean; followUp: boolean; open: boolean }
}

export interface TaskDetail extends TaskSummary {
  prompt: string
  workspacePath: string
  reply?: string
  /** The turn the reply belongs to. */
  replyTurn?: number
  /** Text of the latest follow-up. */
  followUp?: string
  history: Evidence[]
}

/** The original title field is a prompt excerpt. Never use it as a display name. */
export function displayName(value: unknown): string | undefined {
  if (typeof value !== 'string' || !value.trim() || /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\\/@:~]/u.test(value) || scrub(value) !== value) return undefined
  return clip(value.trim().replace(/ +/g, ' '), 24)
}

export function summaryOf(t: TaskRecord, draftEnvironment: string | undefined): TaskSummary {
  const environment = t.status === 'pending' && !t.queued ? draftEnvironment : t.environment
  const last = t.evidence.at(-1)
  return {
    id: t.id,
    provider: t.provider,
    shortTitle: typeof t.shortTitle !== 'string' || t.shortTitle.trim() === t.prompt.split(/\r?\n/, 1)[0]?.trim() ? undefined : displayName(t.shortTitle),
    answeredTurn: typeof t.lastReply === 'string' && /[^\s\p{C}]/u.test(t.lastReply) ? t.replyTurn : undefined,
    title: clip(t.prompt.replace(/\s+/g, ' ').trim(), TITLE_CHARS),
    status: t.status,
    queued: t.queued,
    workspaceName: t.workspace.name,
    createdAt: t.createdAt,
    updatedAt: t.updatedAt,
    turns: t.turns,
    link: t.link,
    cloudId: t.cloudId,
    reason: last?.detail === undefined ? last : { ...last, detail: clip(last.detail, REASON_CHARS) },
    ...(t.provider === 'codex' && environment ? { environment } : {}),
    checkedAt: t.checks?.lastAt,
    nextCheckAt: t.checks?.nextAt,
    can: {
      check: t.status !== 'pending' && t.runDir !== undefined,
      followUp: t.provider === 'codex' && t.status === 'done' && t.cloudId !== undefined,
      open: t.terminalId !== undefined || (t.provider === 'antigravity' && t.cloudId !== undefined)
    }
  }
}

export function detailOf(t: TaskRecord, draftEnvironment: string | undefined): TaskDetail {
  return {
    ...summaryOf(t, draftEnvironment),
    prompt: t.prompt,
    workspacePath: t.workspace.path,
    reply: t.lastReply,
    replyTurn: t.replyTurn,
    followUp: t.followUp,
    history: t.evidence
  }
}
