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
import { clip, MAX_DETAIL_CHARS, MAX_REPLY_CHARS } from './types'

export type ClaudeReading =
  | { state: 'turn_ended' | 'stopped' | 'working'; reply?: string }
  | { state: 'question'; question?: string; reply?: string }
  | { state: 'unreadable'; why: string }

type Row =
  | { kind: 'person' | 'claude' | 'output' | 'ended' | 'stopped' | 'other'; body: string[] }
  | { kind: 'call'; tool: string; body: string[] }

const PREAMBLE = 'The transcript below is verbatim content from another session'
const HEADER = /^\[(.+) \d{4}-\d{2}-\d{2} \d{2}:\d{2} UTC(, start only)?\]$/
const TURN_ENDED = /^\[turn ended \d{4}-\d{2}-\d{2} \d{2}:\d{2} UTC\]$/
const FOOTER = /^\[(no )?more pages · first [\w-]+ · last [\w-]+\]$/
const STOPPED = '[the turn was stopped or failed]'
const EMPTY = '[no messages on this page]'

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
    const call = /^Claude calls (\S.*)$/.exec(label)
    if (call) rows.push({ kind: 'call', tool: call[1]!, body: [] })
    else if (TURN_ENDED.test(line)) rows.push({ kind: 'ended', body: [] })
    else if (label.startsWith('turn ')) return bad('a turn row of an unknown kind')
    // Also "tool output or message to Claude", which the CLI writes for a row it cut short.
    else if (label.endsWith('message to Claude')) rows.push({ kind: 'person', body: [] })
    else if (label === 'Claude') rows.push({ kind: 'claude', body: [] })
    else if (label === 'tool output') rows.push({ kind: 'output', body: [] })
    // Such as "Claude or its tool call": some work, so the turn has not ended.
    else rows.push({ kind: 'other', body: [] })
  }

  const newest = rows.at(-1)
  if (!newest) return { state: 'working' }
  const messageAt = rows.map((r) => r.kind).lastIndexOf('person')
  const turn = rows.slice(messageAt + 1)
  const said = turn.filter((r) => r.kind === 'claude').at(-1)
  const reply = said && bodyOf(said) ? { reply: clip(bodyOf(said), MAX_REPLY_CHARS) } : {}

  // "stopped or failed" has not been seen live, so any place near the end of the turn counts: as its
  // own row before or after the turn's end, or as the text under it.
  const ends = turn.filter((r) => r.kind === 'ended')
  const stopped = turn.some((r) => r.kind === 'stopped') || ends.some((r) => bodyOf(r) === STOPPED)
  if ((newest.kind === 'ended' || newest.kind === 'stopped') && stopped) return { state: 'stopped', ...reply }
  if (newest.kind === 'ended') {
    if (bodyOf(newest) !== '') return bad('a turn end with text under it')
    // The end of a turn nobody asked for is not the end of ours.
    if (messageAt < 0 && complete) return bad('a turn end without a message before it')
    return { state: 'turn_ended', ...reply }
  }
  if (newest.kind === 'call' && newest.tool === 'AskUserQuestion') {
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
    case 'unreadable':
      return { status: 'unknown', code: 'claude_unreadable', detail: reading.why }
  }
}
