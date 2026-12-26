// Antigravity has no completion signal the plugin can read (docs/verification-log.md). When the agent has
// stopped and its answer was read, the panel shows that answer under a status that does not claim the turn
// is finished. This decides only whether that answer is shown; the status itself stays unknown.

/** The fields of a task that the decision reads. */
export interface StoppedView {
  provider: string
  status: string
  reason?: { code: string }
  reply?: string
  replyTurn?: number
  turns: number
}

/** The one test for "has an answer", shared by the core and the helper. Only whitespace and invisible characters are no answer. */
export function hasAnswer(text: unknown): text is string {
  return typeof text === 'string' && /[^\s\p{C}]/u.test(text)
}

export function stoppedWithAnswer(v: StoppedView): boolean {
  return (
    v.provider === 'antigravity' &&
    v.status === 'unknown' &&
    v.reason?.code === 'agy_stopped' &&
    v.replyTurn === v.turns &&
    hasAnswer(v.reply)
  )
}
