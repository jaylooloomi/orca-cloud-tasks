// Codex `exec --cloud --json` output. Parsing and the status decision are pure, so they are tested
// with recorded samples. Everything the cloud returns is untrusted text: stored and shown, never run.
import type { Observation } from './provider'
import { clip, MAX_REPLY_CHARS, type TaskRecord } from './types'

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
        out.errors.push(message ?? String(e.type))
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
 * What Codex says when it refuses to start, before it sends anything. These texts are in the program of
 * version 0.179.0. Only they prove that there is no cloud task: any other error, such as a lost
 * connection, may have come after the request arrived.
 */
const REFUSALS = [
  /^(Error: )?(Not inside a trusted directory and --skip-git-repo-check was not specified|Not logged in\. Run `codex login`|Sign in with ChatGPT and reopen Codex to use Cloud|Cloud requires a selected account)/m,
  /^(Error: )?(--cloud cannot (apply|enforce) |--env requires |Cloud resume uses the thread's saved environment|invalid or oversized mutation request; nothing was sent)/m,
  // Its argument parser
  /^error: ((unexpected argument|unrecognized subcommand|invalid value|unexpected value|a value is required for|the argument) '|the following required arguments were not provided)/m
]

/**
 * Turns the facts into a status; undefined when nothing new is known.
 * A turn is done only with turn.completed AND a cloud id. A run that ended without completion is
 * never done: it is unknown, or failed when Codex refused before it sent anything.
 */
export function decideCodex(facts: CodexFacts): Observation | undefined {
  const { parsed, alive, exit, knownId } = facts
  const id = knownId ?? parsed.threadId
  const stderr = facts.stderr.trim()
  const error = parsed.errors.at(-1) ?? (stderr || undefined)
  const patch: Partial<TaskRecord> = {}
  if (knownId === undefined && parsed.threadId !== undefined) patch.cloudId = parsed.threadId
  if (parsed.reply !== undefined) patch.lastReply = parsed.reply

  if (knownId !== undefined && parsed.threadId !== undefined && parsed.threadId !== knownId) {
    return { status: 'unknown', code: 'codex_other_task', detail: `${knownId} / ${parsed.threadId}` }
  }
  if (parsed.completed && id !== undefined) {
    return { status: 'done', code: 'codex_done', patch }
  }
  if (parsed.failed && id !== undefined) {
    return { status: 'failed', code: 'codex_turn_failed', detail: error, patch }
  }
  if (alive && !exit) {
    return id !== undefined && parsed.threadId !== undefined
      ? { status: 'running', code: 'codex_running', patch }
      : undefined
  }
  if (/outcome unknown/i.test(stderr)) {
    return { status: 'unknown', code: 'codex_outcome_unknown', detail: error, patch }
  }
  const refusal = [stderr, ...parsed.errors].find((text) => REFUSALS.some((re) => re.test(text)))
  if (refusal !== undefined && parsed.threadId === undefined && exit?.code) {
    return { status: 'failed', code: 'codex_refused', detail: refusal }
  }
  // The launcher is gone and wrote no end of Codex: something ended it from outside.
  if (!exit && id === undefined) return { status: 'unknown', code: 'codex_cut_off', detail: error, patch }
  return { status: 'unknown', code: 'codex_ended_early', detail: error ?? (exit?.code ? `exit ${exit.code}` : undefined), patch }
}
