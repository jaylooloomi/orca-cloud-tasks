// What the panel gets to see of a task. Long texts stay out of the list: a panel answer is limited
// to 1 MiB and Orca refuses to draw a text of more than 16 KiB.
import { clip, type Evidence, type ProviderId, type TaskRecord, type TaskStatus } from './types'

const TITLE_CHARS = 160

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
  reason?: Evidence
  /** Codex drafts: what the task would start with. Codex tasks: what it was started with. */
  environment?: string
  checkedAt?: number
  nextCheckAt?: number
  can: { check: boolean; followUp: boolean; open: boolean }
}

export interface TaskDetail extends TaskSummary {
  prompt: string
  workspacePath: string
  cloudId?: string
  reply?: string
  /** The turn the reply belongs to. */
  replyTurn?: number
  history: Evidence[]
}

export function summaryOf(t: TaskRecord, draftEnvironment: string | undefined): TaskSummary {
  const environment = t.turns === 0 ? draftEnvironment : t.environment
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
    reason: t.evidence.at(-1),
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
    cloudId: t.cloudId,
    reply: t.lastReply,
    replyTurn: t.replyTurn,
    history: t.evidence
  }
}
