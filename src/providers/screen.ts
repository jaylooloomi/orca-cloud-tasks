// Reads the text of a vendor CLI's terminal. Pure: samples in screen.test.ts are the only truth.
// Rule: a status is set only from an explicit signal. Completion is NOT detected here, because no
// verified completion line exists yet, so a started session stays `unknown` with its link.

export interface ScreenFacts {
  /** A session link or id printed by the CLI, when present. */
  link?: string
  cloudId?: string
  /** A prompt that needs the person (trust, sign-in, plan, terms). Never answered here. */
  needsInput?: string
  /** The CLI reported it could not start. */
  startFailed?: string
  /** Our launcher line was echoed and the shell prompt is back: the CLI has exited. */
  cliExited: boolean
}

const CLAUDE_LINK = /https:\/\/claude\.ai\/code\/(session_[A-Za-z0-9_-]+)/
const CLAUDE_TELEPORT = /--teleport\s+(session_[A-Za-z0-9_-]+)/
const ANTIGRAVITY_CONVERSATION = /--conversation=([A-Za-z0-9_-]{4,128})/
const NEEDS_INPUT = [
  /\btrust (this|the) (folder|project)\b|\btrust the contents\b/i,
  /do you trust/i,
  /\bplease (sign|log) ?in\b|\b(sign|log) ?in (to|first|with) (continue|claude|codex|your)\b/i,
  /\bauthentication required\b|\bnot (signed|logged) in\b/i,
  /choose (a|your) plan|payment (required|method)|add a payment|subscription required/i,
  /terms of service|accept the terms/i
]
const START_FAILED = /could not start|command not found|is not recognized as|not recognized as an internal/i

const PS_PROMPT = /^PS [^>]*> ?$/
const LAUNCHER_ECHO = 'launch.cjs'

export function parseScreen(lines: readonly string[], cli: 'claude' | 'antigravity'): ScreenFacts {
  const facts: ScreenFacts = { cliExited: false }
  const nonEmpty = lines.map((l) => l.trim()).filter((l) => l.length > 0)
  const last = nonEmpty.at(-1) ?? ''
  facts.cliExited = nonEmpty.some((l) => l.includes(LAUNCHER_ECHO)) && PS_PROMPT.test(last)
  for (const line of nonEmpty) {
    if (facts.startFailed === undefined && START_FAILED.test(line) && line.length < 300) facts.startFailed = line
    if (facts.needsInput === undefined && NEEDS_INPUT.some((re) => re.test(line))) facts.needsInput = line
    if (cli === 'claude') {
      const link = CLAUDE_LINK.exec(line)
      if (link && facts.link === undefined) {
        facts.link = `https://claude.ai/code/${link[1]}`
        facts.cloudId = link[1]
      }
      const teleport = CLAUDE_TELEPORT.exec(line)
      if (teleport && facts.cloudId === undefined) facts.cloudId = teleport[1]
    } else {
      const conversation = ANTIGRAVITY_CONVERSATION.exec(line)
      if (conversation && facts.cloudId === undefined) facts.cloudId = conversation[1]
    }
  }
  return facts
}
