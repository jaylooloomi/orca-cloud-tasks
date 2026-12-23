// Test double for `codex exec --cloud --json`. Behaviour is chosen by FAKE_CODEX_MODE, never by
// the prompt text, so the prompt can be any string. Used only by unit tests; never shipped.
const mode = process.env.FAKE_CODEX_MODE ?? 'ok'
const args = process.argv.slice(2)
const isResume = args[0] === 'exec' && args[1] === 'resume'
const cloudIdIndex = isResume ? 4 : -1

let stdin = ''
process.stdin.setEncoding('utf8')
process.stdin.on('data', (d) => (stdin += d))
process.stdin.on('end', () => main(stdin))

function emit(event) {
  process.stdout.write(`${JSON.stringify(event)}\n`)
}

function finish(reply, threadId) {
  emit({ type: 'thread.started', thread_id: threadId })
  emit({ type: 'turn.started' })
  emit({ type: 'item.completed', item: { id: 'item_0', type: 'agent_message', text: 'working', phase: 'commentary' } })
  emit({ type: 'item.completed', item: { id: 'item_1', type: 'agent_message', text: reply, phase: 'final_answer' } })
  emit({ type: 'turn.completed', usage: {} })
  process.exitCode = 0
}

function main(prompt) {
  if (!args.includes('--cloud') || !args.includes('--json')) {
    process.stderr.write('fake codex: missing --cloud or --json\n')
    process.exit(2)
  }
  if (isResume) {
    const id = args[cloudIdIndex] ?? ''
    if (!/^[A-Za-z0-9._-]+$/.test(id) || id === 'bad-id') {
      process.stderr.write('mutation outcome unknown; do not automatically retry\n')
      process.exit(126)
    }
  }
  const threadId = isResume ? args[cloudIdIndex] : 'fake-thread-1'
  switch (mode) {
    case 'ok':
      return finish(`ECHO:${prompt}`, threadId)
    case 'invalid-json':
      process.stdout.write('this is not json\n{"type":"unknown.event"}\n')
      return finish(`ECHO:${prompt}`, threadId)
    case 'no-thread-exit1':
      process.stderr.write('auth required: sign in to continue\n')
      process.exitCode = 1
      return
    case 'outcome-unknown':
      process.stderr.write('mutation outcome unknown; do not automatically retry\n')
      process.exitCode = 126
      return
    case 'thread-then-crash':
      emit({ type: 'thread.started', thread_id: threadId })
      process.exitCode = 1
      return
    case 'hang':
      emit({ type: 'thread.started', thread_id: threadId })
      setTimeout(() => {}, 60_000)
      return
    default:
      process.stderr.write(`fake codex: unknown mode ${mode}\n`)
      process.exitCode = 2
  }
}
