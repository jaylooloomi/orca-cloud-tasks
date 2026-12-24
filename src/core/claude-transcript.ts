// Claude cloud sessions: reading the transcript that `mcp__claude-code-remote__list_events` returns.
//
// Rows look like this (recorded, see docs/verification-log.md):
//
//   [Claude 2026-12-23 15:26 UTC]
//     Linux                                  <- body lines are indented by two spaces
//
//   [turn ended 2026-12-23 15:26 UTC]
//
//   [no more pages · first <id> · last <id>]
//
// The tool indents every line of session content, so only its own rows start at the first column.
// Two rules follow. Lines are split at "\n" only: "\r" or a Unicode line separator inside content
// must not create a line for us that the tool did not see. And only a line that matches a known row
// completely counts; anything else that is not indented makes the page unreadable, never "done".
import type { Observation } from './provider'
import { clip, MAX_DETAIL_CHARS, MAX_REPLY_CHARS, type ReasonCode } from './types'

export type ClaudeReading =
  | { state: 'turn_ended' | 'stopped' | 'working'; reply?: string }
  | { state: 'question'; question?: string; reply?: string }
  /** The turn has ended, and its last message looks like an error of the CLI. */
  | { state: 'error'; reply: string }
  /** A turn has ended without an answer to the newest message. It can be the turn before that message. */
  | { state: 'unanswered' }
  /** `why` is for the log; `says` is what the CLI printed, for the person. */
  | { state: 'unreadable'; why: string; code?: ReasonCode; says?: string }

/** `cut`: the page shows only the start. `half`: so little that the CLI does not say whether Claude spoke or called a tool. */
type Row =
  | { kind: 'person' | 'claude' | 'half' | 'output' | 'ended' | 'stopped' | 'other'; cut?: boolean; body: string[] }
  | { kind: 'call'; tool: string; cut?: boolean; body: string[] }

const PREAMBLE = 'The transcript below is verbatim content from another session'
const HEADER = /^\[(.+) \d{4}-\d{2}-\d{2} \d{2}:\d{2} UTC(, start only)?\]$/
const TURN_ENDED = /^\[turn ended \d{4}-\d{2}-\d{2} \d{2}:\d{2} UTC\]$/
const FOOTER = /^\[(no )?more pages · first [\w-]+ · last [\w-]+\]$/
const STOPPED = '[the turn was stopped or failed]'
const EMPTY = '[no messages on this page]'
/** Tools with which Claude waits for the person. */
const ASKS: readonly string[] = ['AskUserQuestion', 'ExitPlanMode']
/** What follows these words when the CLI writes them. In a sentence about them, other words follow. */
const STOP = String.raw`(?=$|[.:|]| [·∙])`
/**
 * How the CLI begins the message that it writes when a limit, the login or the API ends a turn (texts of
 * 2.1.357, and "... limit reached" of older ones). An answer can begin like this too. Its status is then
 * unknown instead of finished, and the person reads the text.
 */
const CLI_ERROR = new RegExp(`^(?:${[
  String.raw`API Error(?::| \()`,
  String.raw`[^\n]{1,100} · (?:API Error|Please run /login|Run /status|Fix external API key)`,
  String.raw`Failed to authenticate(?: through the broker)?[.:]`,
  String.raw`(?:Not logged in|Login expired|Invalid API key|OAuth token (?:(?:has been )?revoked|(?:has )?expired))${STOP}`,
  String.raw`(?:Credit balance (?:is )?too low|(?:[\w-]+ ){1,4}limit reached|Prompt is too long|Request timed out)${STOP}`,
  String.raw`You['’]ve hit your (?:[^\n]{1,60} )?limit`,
  String.raw`You['’]re out of (?:extra usage|usage credits)`,
  String.raw`Your organization is out of usage credits(?: for Claude Code)?${STOP}`,
  String.raw`[A-Z][\w.]*(?: [\w.]+){0,2} is experiencing high load(?:, please use /model |\. Switch to )`,
  String.raw`Repeated 529 Overloaded errors`,
  String.raw`Server is temporarily limiting requests \(`,
  String.raw`Connection error\.$`,
  String.raw`(?:AWS|Google Cloud) credentials expired or invalid`,
  String.raw`(?:AWS|Google Cloud|Microsoft Foundry) authentication failed`,
  'Gateway refused the request',
  'Your account is on hold'
].join('|')})`)
const LONGEST_ERROR = 1000

export function readTranscript(text: string): ClaudeReading {
  const bad = (why: string): ClaudeReading => ({ state: 'unreadable', why })
  const lines = text.split('\n')
  while (lines.length > 0 && lines.at(-1) === '') lines.pop()
  if (!lines[0]?.startsWith(PREAMBLE)) return bad('the page does not start as expected')
  const footer = FOOTER.exec(lines.pop() ?? '')
  if (!footer) return bad('the page does not end as expected')
  const complete = footer[1] !== undefined

  const rows: Row[] = []
  for (const line of lines.slice(1)) {
    const last = rows.at(-1)
    if (line === '' || line.startsWith('  ')) {
      if (last) last.body.push(line.slice(2))
      else if (line !== '') return bad('text before the first row')
      continue
    }
    if (line === EMPTY) continue
    if (line === STOPPED) {
      rows.push({ kind: 'stopped', body: [] })
      continue
    }
    const header = HEADER.exec(line)
    if (!header) return bad('a row of an unknown kind')
    const label = header[1]!
    const cut = header[2] !== undefined
    const call = /^Claude calls (\S.*)$/.exec(label)
    if (call) rows.push({ kind: 'call', tool: call[1]!, cut, body: [] })
    else if (TURN_ENDED.test(line)) rows.push({ kind: 'ended', body: [] })
    else if (label.startsWith('turn ')) return bad('a turn row of an unknown kind')
    // Also "tool output or message to Claude", which the CLI writes for a row it cut short.
    else if (label.endsWith('message to Claude')) rows.push({ kind: 'person', cut, body: [] })
    else if (label === 'Claude') rows.push({ kind: 'claude', cut, body: [] })
    else if (label === 'Claude or its tool call') rows.push({ kind: 'half', cut: true, body: [] })
    else if (label === 'tool output') rows.push({ kind: 'output', cut, body: [] })
    // Some work, so the turn has not ended.
    else rows.push({ kind: 'other', cut, body: [] })
  }

  const newest = rows.at(-1)
  // With more pages, this one holds only events that the tool does not show.
  if (!newest) return complete ? { state: 'working' } : bad('a page without rows')
  const messageAt = rows.map((r) => r.kind).lastIndexOf('person')
  const turn = rows.slice(messageAt + 1)
  // Directly before the end of the turn Claude has spoken: a tool call would have its output there.
  const half = newest.kind === 'ended' && turn.at(-2)?.kind === 'half' ? turn.at(-2) : undefined
  const said = half ?? turn.filter((r) => r.kind === 'claude').at(-1)
  const words = said ? bodyOf(said) : ''
  const reply = words !== '' ? { reply: clip(said!.cut ? `${words}…` : words, MAX_REPLY_CHARS) } : {}

  // "stopped or failed" has not been seen live, so any place near the end of the turn counts: as its
  // own row before or after the turn's end, or as the text under it.
  const ends = turn.filter((r) => r.kind === 'ended')
  const stopped = turn.some((r) => r.kind === 'stopped') || ends.some((r) => bodyOf(r) === STOPPED)
  if ((newest.kind === 'ended' || newest.kind === 'stopped') && stopped) return { state: 'stopped', ...reply }
  if (newest.kind === 'ended') {
    if (bodyOf(newest) !== '') return bad('a turn end with text under it')
    // The end of a turn nobody asked for is not the end of ours.
    if (messageAt < 0 && complete) return bad('a turn end without a message before it')
    // A message can arrive during the work, and then this may be the end of the turn before it.
    if (!said) return { state: 'unanswered' }
    if (words.length <= LONGEST_ERROR && CLI_ERROR.test(words)) return { state: 'error', reply: words }
    return { state: 'turn_ended', ...reply }
  }
  if (newest.kind === 'call' && ASKS.includes(newest.tool)) {
    return { state: 'question', question: questionText(bodyOf(newest)), ...reply }
  }
  return { state: 'working', ...reply }
}

function bodyOf(row: Row): string {
  return row.body.join('\n').trim()
}

function questionText(json: string): string | undefined {
  try {
    const first = (JSON.parse(json) as { questions?: Array<{ question?: unknown }> }).questions?.[0]?.question
    return typeof first === 'string' ? clip(first, MAX_DETAIL_CHARS) : undefined
  } catch {
    return undefined
  }
}

/** The status for a reading. An unreadable page is unknown: the link still works. */
export function decideClaude(reading: ClaudeReading): Observation {
  const patch = 'reply' in reading && reading.reply !== undefined ? { lastReply: reading.reply } : {}
  switch (reading.state) {
    case 'turn_ended':
      return { status: 'done', code: 'claude_turn_ended', patch }
    case 'stopped':
      return { status: 'failed', code: 'claude_stopped', patch }
    case 'question':
      return { status: 'needs_input', code: 'claude_question', detail: reading.question, patch }
    case 'working':
      return { status: 'running', code: 'claude_working', patch }
    case 'error':
      return { status: 'unknown', code: 'claude_turn_error', detail: reading.reply, patch }
    case 'unanswered':
      return { status: 'unknown', code: 'claude_unclear_end', patch }
    case 'unreadable':
      return { status: 'unknown', code: reading.code ?? 'claude_unreadable', detail: reading.says }
  }
}
