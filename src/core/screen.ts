// Reads the text of a vendor CLI's terminal. Pure; screen.test.ts holds the recorded screens.
// A screen is never evidence that a task is done. It is used for four things: the session address
// Claude prints, prompts that wait for the person, the id Antigravity prints when it exits, and the
// reply text to show.
import { clip, lastIndex, MAX_DETAIL_CHARS, MAX_REPLY_CHARS } from './types'

/** Rows are cut at the terminal's width, so one printed line can continue on the next rows. */
function joinFrom(rows: readonly string[], start: number, count = 6): string {
  return rows.slice(start, start + count).map((r) => r.trim()).join('')
}

/** The address of the new session, or undefined when it is missing, cut off, or not unambiguous. */
export function claudeSession(rows: readonly string[]): { id: string; link: string } | undefined {
  const ids = new Set<string>()
  const resumable: string[] = []
  rows.forEach((row, i) => {
    if (/^\s*View: https:/.test(row)) {
      // The "?" right after the id proves that the id is complete.
      const id = /^View: https:\/\/claude\.ai\/code\/(session_[A-Za-z0-9]+)\?/.exec(joinFrom(rows, i))?.[1]
      if (id) ids.add(id)
    }
    if (/^\s*Resume with: claude --teleport/.test(row)) resumable.push(joinFrom(rows, i).replace(/^.*--teleport\s*/, ''))
  })
  const [id] = ids
  if (id === undefined || ids.size > 1) return undefined
  if (resumable.length > 0 && !resumable.some((r) => r.startsWith(id))) return undefined
  return { id, link: `https://claude.ai/code/${id}` }
}

const ASKS = [
  /\btrust (this|the) (folder|project|workspace)\b|\btrust the (contents|files)\b/i,
  /\bdo you trust\b/i,
  /\bplease (sign|log) ?in\b|\b(sign|log) ?in (to|first|with) (continue|claude|google|your)\b/i,
  /\bauthentication required\b|\bnot (signed|logged) in\b|\bselect (a )?login method\b/i,
  /\bchoose (a|your) plan\b|\bpayment (required|method)\b|\bsubscription required\b/i,
  /\bterms of service\b|\baccept the terms\b/i
]

/** A prompt about trust, sign-in, payment or terms. It is shown to the person and never answered. */
export function asksPerson(rows: readonly string[]): string | undefined {
  const row = rows.find((r) => ASKS.some((re) => re.test(r)))
  return row === undefined ? undefined : clip(row.trim(), MAX_DETAIL_CHARS)
}

/** The last row with text, without the shell prompt that follows when a CLI has ended. */
export function lastWords(rows: readonly string[]): string | undefined {
  const text = rows.map((r) => r.trim()).filter((r) => r !== '' && !/^PS [^>]*>$|^\S*[$%#>]$/.test(r))
  const last = text.at(-1)
  return last === undefined ? undefined : clip(last, MAX_DETAIL_CHARS)
}

/**
 * The conversation id that Antigravity prints when it exits. Only this id can be resumed: the one in
 * the status data belongs to the local session ("Remote agent conversation ... not found").
 */
export function agyResumeId(rows: readonly string[]): string | undefined {
  for (let i = rows.length - 1; i >= 0; i--) {
    if (!/^\s*agy --remote-agent /.test(rows[i]!)) continue
    const id = /^agy --remote-agent\s*--conversation=([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})(?![0-9a-f-])/.exec(joinFrom(rows, i, 3))?.[1]
    if (id && rows.slice(Math.max(0, i - 2), i).some((r) => /Resume with/.test(r))) return id
  }
  return undefined
}

const RULE = /^─{8,}/

/** Index of the input box: its upper rule, when the last rows hold "rule, >, rule". */
function inputBox(rows: readonly string[]): number {
  for (let i = rows.length - 1; i >= 2; i--) {
    if (RULE.test(rows[i]!.trim()) && /^>/.test(rows[i - 1]!.trim()) && RULE.test(rows[i - 2]!.trim())) return i - 2
  }
  return -1
}

/** The question box at the bottom of the screen, while Antigravity waits for an answer. */
export function agyQuestion(rows: readonly string[]): { question?: string } | undefined {
  const bottom = rows.filter((r) => r.trim() !== '').slice(-24)
  if (!bottom.some((r) => /enter Select · esc Skip/.test(r))) return undefined
  const row = bottom[lastIndex(bottom, (r) => /^\s*Question \d+\/\d+: /.test(r))]
  if (row === undefined) return undefined
  return { question: clip(row.trim().replace(/^Question \d+\/\d+: /, ''), MAX_DETAIL_CHARS) }
}

/**
 * The text of the last answer, for display only. The full conversation stays in the terminal.
 * Undefined when the screen does not look as recorded.
 */
export function agyReply(rows: readonly string[], prompt: string): string | undefined {
  const box = inputBox(rows)
  if (box < 0) return undefined
  const above = rows.slice(0, box)
  const asked = lastIndex(above, (r) => /^> /.test(r))
  if (asked < 0) return undefined
  // Rows that repeat our own prompt are not an answer; the prompt may wrap over several rows.
  const squeeze = (s: string): string => s.replace(/\s+/g, '')
  const own = squeeze(prompt)
  let start = asked
  let seen = ''
  while (start < above.length) {
    const next = seen + squeeze(start === asked ? above[start]!.slice(2) : above[start]!)
    if (!own.startsWith(next)) break
    seen = next
    start += 1
  }
  if (start === asked) start += 1
  const turn = above.slice(start)
  // Steps start at the first column; the answer is indented by two spaces.
  const step = lastIndex(turn, (r) => /^[●○?]/.test(r))
  const text = turn
    .slice(step + 1)
    .filter((r) => !/^\s*┃/.test(r) && !RULE.test(r.trim()))
    .map((r) => r.replace(/^ {2}/, '').trimEnd())
    .join('\n')
    .trim()
  return text ? clip(text, MAX_REPLY_CHARS) : undefined
}
