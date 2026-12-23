// Codex `exec --cloud --json` output. Parsing and the status decision are pure so they can be
// tested with recorded samples. Everything the cloud returns is untrusted text: it is only stored
// and shown, never executed.
import { MAX_REPLY_CHARS, type TaskStatus } from './types'

export interface CodexParse {
  /** Cloud task id from thread.started, only if it has a safe shape. */
  threadId?: string
  completed: boolean
  /** Final answer text, or the last agent message once the turn completed. */
  reply?: string
  errors: string[]
  invalidLines: number
}

const SAFE_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/
const MAX_ERROR_CHARS = 500

export function isSafeCloudId(id: unknown): id is string {
  return typeof id === 'string' && SAFE_ID.test(id)
}

function clip(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max)}…` : text
}

export function parseCodexJsonl(text: string): CodexParse {
  const out: CodexParse = { completed: false, errors: [], invalidLines: 0 }
  let lastAgentText: string | undefined
  let finalText: string | undefined
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim()
    if (!line) continue
    let event: unknown
    try {
      event = JSON.parse(line)
    } catch {
      out.invalidLines += 1
      continue
    }
    if (typeof event !== 'object' || event === null || Array.isArray(event)) {
      out.invalidLines += 1
      continue
    }
    const e = event as Record<string, unknown>
    switch (e.type) {
      case 'thread.started':
        if (out.threadId === undefined && isSafeCloudId(e.thread_id)) out.threadId = e.thread_id
        break
      case 'turn.completed':
        out.completed = true
        break
      case 'turn.failed':
      case 'error': {
        const message = typeof e.message === 'string' ? e.message : String(e.type)
        out.errors.push(clip(message, MAX_ERROR_CHARS))
        break
      }
      case 'item.completed': {
        const item = e.item as Record<string, unknown> | undefined
        if (item?.type === 'agent_message' && typeof item.text === 'string') {
          lastAgentText = item.text
          if (item.phase === 'final_answer') finalText = item.text
        }
        break
      }
      default:
        break
    }
  }
  const reply = finalText ?? (out.completed ? lastAgentText : undefined)
  if (reply !== undefined) out.reply = clip(reply, MAX_REPLY_CHARS)
  return out
}

export interface CodexFacts {
  parsed: CodexParse
  /** The process is still running (or we cannot tell, and treat it as running). */
  alive: boolean
  /** Exit code seen in this worker session; undefined after a restart. */
  exitCode?: number
  /** Start of stderr, if any. */
  stderr: string
  /** The task already has a cloud id from an earlier turn. */
  knownCloudId: boolean
  /** This worker session launched the process (so its exit will be reported here). */
  ownRun: boolean
}

export interface CodexDecision {
  status?: TaskStatus
  source: string
  detail: string
  reply?: string
  error?: string
}

/**
 * Turns the facts into a status. Returns status undefined when nothing new is known.
 * Rule: a turn is done only with turn.completed AND a cloud id. A dead process without
 * completion is never done; it is unknown (or failed when no cloud task was created).
 */
export function decideCodex(facts: CodexFacts): CodexDecision {
  const { parsed, alive, exitCode, stderr, knownCloudId, ownRun } = facts
  const hasId = parsed.threadId !== undefined || knownCloudId

  if (parsed.completed && hasId) {
    return { status: 'done', source: 'turn.completed', detail: 'the cloud task finished this turn', reply: parsed.reply }
  }
  if (alive) {
    return hasId
      ? { status: 'running', source: 'process alive', detail: 'cloud task created; turn not finished yet' }
      : { source: 'process alive', detail: 'waiting for the cloud task id' }
  }
  if (exitCode === undefined && ownRun) {
    // The process is gone but its exit event has not arrived yet: wait for it, do not guess.
    return { source: 'exit pending', detail: 'waiting for the process to report how it ended' }
  }
  if (/outcome unknown/i.test(stderr)) {
    return {
      status: 'unknown',
      source: 'stderr',
      detail: 'codex reported the outcome is unknown; it was not retried'
    }
  }
  const error = parsed.errors[0] ?? (stderr.trim() ? clip(stderr.trim(), MAX_ERROR_CHARS) : undefined)
  if (hasId) {
    return {
      status: 'unknown',
      source: exitCode === undefined ? 'process gone' : `exit ${exitCode}`,
      detail: 'the turn ended without a completion event; check the cloud task before acting',
      error
    }
  }
  if (exitCode === undefined) {
    return {
      status: 'unknown',
      source: 'process gone',
      detail: 'could not confirm the cloud task was created; it was not retried',
      error
    }
  }
  return { status: 'failed', source: `exit ${exitCode}`, detail: 'no cloud task was created', error: error ?? `exit ${exitCode}` }
}
