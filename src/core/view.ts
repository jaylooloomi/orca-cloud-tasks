// What the panel gets to see of a task. Long texts stay out of the list, because Orca draws at most
// 512 KiB in one panel; the details of one task have them in full.
import { stoppedWithAnswer } from './agy-answer'
import { offersFollowUp } from './followup'
import { clip, type Evidence, type ProviderId, type TaskRecord, type TaskStatus } from './types'
import { scrub } from './private'
import { missingPullOf, pullRequestOf, storedProject, type MissingPull } from './project'
import { stopWay, type StopWay } from './stop'
import { reasonToShow, unknownKind, type UnknownKind } from './unknown'

const TITLE_CHARS = 160
const REASON_CHARS = 200

/** One row of the list. Long texts are cut; `tasks.get` has them in full. */
export interface TaskSummary {
  id: string
  panel?: true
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
  /** How this task can be stopped, if at all. Never a claim that it stopped. */
  stop?: StopWay
}

export interface TaskDetail extends TaskSummary {
  /** True only when the original terminal is still bound to a panel task. */
  hasTerminal?: true
  /** The GitHub project of this task, and the pull request that its answer names: what Claude says, not what GitHub was asked. */
  project?: { repository: string; branch: string; pullRequest?: { number: number; link: string }; noPull?: MissingPull }
  canRestore?: true
  /** Why a stopped task has no follow-up here: see TaskService.followUpNote. */
  followUpNote?: 'close_cli' | 'no_id'
  prompt: string
  workspacePath: string
  reply?: string
  /** The turn the reply belongs to. */
  replyTurn?: number
  /** Text of the latest follow-up. */
  followUp?: string
  history: Evidence[]
}

/** Reject paths and obvious secrets before clipping a separately supplied label. */
export function displayName(value: unknown): string | undefined {
  if (typeof value !== 'string' || !value.trim() || /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\\/@:~]/u.test(value) || scrub(value) !== value) return undefined
  return clip(value.trim().replace(/ +/g, ' '), 24)
}

export function taskLabel(value: unknown, prompt: string): string | undefined {
  const label = displayName(value)
  if (!label) return undefined
  const first = prompt.trim().split(/\r?\n/, 1)[0]!.replace(/\s+/g, ' ').trim()
  const prefix = label.replace(/…$/, '')
  if (first === label || (label.endsWith('…') && first.startsWith(prefix))) return undefined
  return label
}

export type TaskRow = Pick<TaskSummary, 'id' | 'provider' | 'panel' | 'shortTitle' | 'answeredTurn' | 'status' | 'queued' | 'createdAt' | 'updatedAt' | 'turns'> & {
  pendingDelivery?: number
  /** A stopped Antigravity agent whose answer was read. Only this flag goes to the list, never the text. */
  stoppedAnswer?: true
  /** Only the follow-up flag goes to the list (core/followup.ts). */
  followUp?: true
  /** For an unknown task: what is known about it, one enumerated kind (core/unknown.ts). */
  unknownKind?: UnknownKind
  /** The pull request that the answer of a project task names. */
  pullRequest?: { number: number; link: string }
  /** A finished project task whose answer names no pull request, and what that answer shows about the reason. */
  noPull?: MissingPull
}

/** Only from the answer of the current turn. */
const pullOf = (t: TaskRecord): ReturnType<typeof pullRequestOf> => (t.replyTurn === t.turns ? pullRequestOf(storedProject(t.project), t.lastReply) : undefined)

const noPullOf = (t: TaskRecord): ReturnType<typeof missingPullOf> =>
  (t.status === 'done' && t.replyTurn === t.turns ? missingPullOf(storedProject(t.project), t.lastReply) : undefined)

/** Explicit allowlist for tasks.list. A new detail field must never reach the panel by default. */
export function rowOf(t: TaskRecord): TaskRow {
  const pull = pullOf(t)
  const noPull = noPullOf(t)
  const why = t.status === 'unknown' ? unknownKind(reasonToShow(t.evidence)?.code) : undefined
  return {
    id: t.id,
    ...(t.panel === true ? { panel: true as const } : {}),
    ...(offersFollowUp(t) ? { followUp: true as const } : {}),
    provider: t.provider,
    shortTitle: taskLabel(t.shortTitle, t.prompt),
    answeredTurn: typeof t.lastReply === 'string' && /[^\s\p{C}]/u.test(t.lastReply) ? t.replyTurn : undefined,
    status: t.status,
    queued: t.queued,
    createdAt: t.createdAt,
    updatedAt: t.updatedAt,
    turns: t.turns,
    ...(stoppedWithAnswer({ provider: t.provider, status: t.status, reason: t.evidence.at(-1), reply: t.lastReply, replyTurn: t.replyTurn, turns: t.turns }) ? { stoppedAnswer: true as const } : {}),
    ...(why ? { unknownKind: why } : {}),
    ...(pull ? { pullRequest: pull } : {}),
    ...(noPull ? { noPull } : {})
  }
}

export function summaryOf(t: TaskRecord, draftEnvironment: string | undefined): TaskSummary {
  const environment = t.status === 'pending' && !t.queued ? draftEnvironment : t.environment
  const reason = reasonToShow(t.evidence)
  const stop = stopWay(t)
  return {
    ...rowOf(t),
    title: clip(t.prompt.replace(/\s+/g, ' ').trim(), TITLE_CHARS),
    workspaceName: t.workspace.name,
    link: t.link,
    cloudId: t.cloudId,
    reason: reason?.detail === undefined ? reason : { ...reason, detail: clip(reason.detail, REASON_CHARS) },
    ...(t.provider === 'codex' && environment ? { environment } : {}),
    checkedAt: t.checks?.lastAt,
    ...(stop ? { stop } : {}),
    nextCheckAt: t.checks?.nextAt,
    can: {
      check: t.status !== 'pending' && t.runDir !== undefined,
      followUp: offersFollowUp(t),
      open: t.terminalId !== undefined || (t.provider === 'antigravity' && t.cloudId !== undefined)
    }
  }
}

export function detailOf(t: TaskRecord, draftEnvironment: string | undefined): TaskDetail {
  const pull = pullOf(t)
  const noPull = noPullOf(t)
  const project = storedProject(t.project)
  return {
    ...summaryOf(t, draftEnvironment),
    ...(t.panel && t.terminalId ? { hasTerminal: true as const } : {}),
    ...(project ? { project: { repository: project.repository, branch: project.branch, ...(pull ? { pullRequest: pull } : {}), ...(noPull ? { noPull } : {}) } } : {}),
    prompt: t.prompt,
    workspacePath: t.workspace.path,
    reply: t.lastReply,
    replyTurn: t.replyTurn,
    followUp: t.followUp,
    history: t.evidence
  }
}
