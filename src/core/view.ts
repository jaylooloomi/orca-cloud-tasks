// What the panel gets to see of a task. Long texts stay out of the list, because Orca draws at most
// 512 KiB in one panel; the details of one task have them in full.
import { clip, type Evidence, type ProviderId, type TaskRecord, type TaskStatus } from './types'

const TITLE_CHARS = 160
const REASON_CHARS = 200

/** One row of the list. Long texts are cut; `tasks.get` has them in full. */
export interface TaskSummary {
  id: string
  provider: ProviderId
  title: string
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

export function summaryOf(t: TaskRecord, draftEnvironment: string | undefined): TaskSummary {
  const environment = t.status === 'pending' && !t.queued ? draftEnvironment : t.environment
  const last = t.evidence.at(-1)
  return {
    id: t.id,
    provider: t.provider,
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
