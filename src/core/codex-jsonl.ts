// Codex `exec --cloud --json` output. Parsing and the status decision are pure, so they are tested
// with recorded samples. Everything the cloud returns is untrusted text: stored and shown, never run.
import type { Observation } from './provider'
import { clip, MAX_DETAIL_CHARS, MAX_REPLY_CHARS, type TaskRecord } from './types'

export interface CodexParse {
  /** Cloud task id from thread.started, only if it has a safe shape. */
  threadId?: string
  completed: boolean
  /** turn.failed was reported: the turn ended, without a result. */
  failed: boolean
  /** Final answer text, or the last agent message once the turn completed. */
  reply?: string
  errors: string[]
  invalidLines: number
}

const SAFE_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/

/** Safe as a command-line argument: it cannot start with a dash or hold a shell character. */
export function isSafeCloudId(id: unknown): id is string {
  return typeof id === 'string' && SAFE_ID.test(id)
}

/**
 * `head` is the start of the output and `tail` its end; tail is empty when head is everything.
 * The id is on the first line, so a long run must not lose it.
 */
export function parseCodexJsonl(head: string, tail = ''): CodexParse {
  const out: CodexParse = { completed: false, failed: false, errors: [], invalidLines: 0 }
  let lastAgentText: string | undefined
  let finalText: string | undefined
  // The cut goes through the middle of a line, so the last head line and the first tail line are dropped.
  const lines = tail
    ? [...head.split('\n').slice(0, -1), ...tail.split('\n').slice(1)]
    : head.split('\n')
  for (const raw of lines) {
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
        if (e.type === 'turn.failed') out.failed = true
        const nested = (e.error as { message?: unknown } | null | undefined)?.message
        const message = [e.message, nested].find((m) => typeof m === 'string') as string | undefined
        out.errors.push(clip(message ?? String(e.type), MAX_DETAIL_CHARS))
        break
      }
      case 'item.completed': {
        const item = e.item as Record<string, unknown> | null | undefined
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
  /** The launcher is still running, so the CLI is too. */
  alive: boolean
  /** Recorded by the launcher when the CLI ended. `code` is null when a signal ended it. */
  exit?: { code: number | null }
  stderr: string
  /** Id saved from an earlier turn or an earlier look. It is never replaced. */
  knownId?: string
}

/**
 * It gave up by itself. A crash (101, a Rust panic) or a kill (128 and more: a signal, or a Windows
 * code such as 0xC000013A when its console is closed) says nothing about what was already sent.
 */
const gaveUp = (code: number | null | undefined): boolean => typeof code === 'number' && code > 0 && code < 128 && code !== 101

/**
 * Turns the facts into a status; undefined when nothing new is known.
 * A turn is done only with turn.completed AND a cloud id. A run that ended without completion is
 * never done: it is unknown, or failed when the CLI gave up before a cloud task existed and said why.
 */
export function decideCodex(facts: CodexFacts): Observation | undefined {
  const { parsed, alive, exit, knownId } = facts
  const id = knownId ?? parsed.threadId
  const stderr = facts.stderr.trim()
  const error = parsed.errors.at(-1) ?? (stderr ? clip(stderr, MAX_DETAIL_CHARS) : undefined)
  const patch: Partial<TaskRecord> = {}
  if (knownId === undefined && parsed.threadId !== undefined) patch.cloudId = parsed.threadId
  if (parsed.reply !== undefined) patch.lastReply = parsed.reply

  if (knownId !== undefined && parsed.threadId !== undefined && parsed.threadId !== knownId) {
    return { status: 'unknown', code: 'codex_other_task', detail: `${knownId} / ${parsed.threadId}` }
  }
  if (parsed.completed && id !== undefined) {
    return { status: 'done', code: 'codex_done', patch: { ...patch, error: undefined } }
  }
  if (parsed.failed && id !== undefined) {
    return { status: 'failed', code: 'codex_turn_failed', detail: error, patch: { ...patch, error } }
  }
  if (alive && !exit) {
    return id !== undefined && parsed.threadId !== undefined
      ? { status: 'running', code: 'codex_running', patch }
      : undefined
  }
  if (/outcome unknown/i.test(stderr)) {
    return { status: 'unknown', code: 'codex_outcome_unknown', detail: error, patch: { ...patch, error } }
  }
  if (id === undefined && error !== undefined && gaveUp(exit?.code)) {
    return { status: 'failed', code: 'codex_failed', detail: error, patch: { error } }
  }
  const detail = error ?? (exit?.code ? `exit code ${exit.code}` : undefined)
  return { status: 'unknown', code: 'codex_ended_early', detail, patch: { ...patch, error: detail } }
}
