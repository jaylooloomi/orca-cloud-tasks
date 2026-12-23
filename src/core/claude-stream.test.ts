// What the Claude check asks for and what it accepts from the CLI.
import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { checkArgs, createCheckReader, DENIED_TOOLS, isSessionId, LIST_EVENTS } from './claude-stream'

const ID = 'session_EXAMPLE1'
const line = (o: unknown): string => JSON.stringify(o)
const init = (tools: string[] = [LIST_EVENTS]): string => line({ type: 'system', subtype: 'init', tools })
const call = (input: unknown = { session_id: ID, limit: 20 }, name = LIST_EVENTS, id = 'toolu_1'): string =>
  line({ type: 'assistant', message: { content: [{ type: 'tool_use', id, name, input }] } })
const result = (content: unknown = 'PAGE', more: object = {}, id = 'toolu_1'): string =>
  line({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: id, content, ...more }] } })
const words = (text: string): string => line({ type: 'assistant', message: { content: [{ type: 'text', text }] } })

/** Feeds lines until the reader answers. */
function read(...lines: string[]) {
  const reader = createCheckReader(ID)
  for (const l of lines) {
    const outcome = reader(l)
    if (outcome) return outcome
  }
  return undefined
}

describe('the check command', () => {
  it('names one session and allows one tool', () => {
    const args = checkArgs(ID)
    assert.ok(args[1]!.includes(`{"session_id":"${ID}","limit":20}`))
    assert.equal(args[args.indexOf('--allowedTools') + 1], LIST_EVENTS)
    assert.equal(args[args.indexOf('--permission-mode') + 1], 'dontAsk')
    for (const flag of ['--safe-mode', '--no-session-persistence', '--disable-slash-commands', '--no-chrome', '--max-budget-usd']) {
      assert.ok(args.includes(flag), flag)
    }
    assert.equal(args[args.indexOf('--setting-sources') + 1], '')
  })

  it('denies the tools that could act on what the session says', () => {
    const denied = checkArgs(ID, ['NewTool'])
    const list = denied[denied.indexOf('--disallowedTools') + 1]!.split(',')
    for (const tool of ['Bash', 'PowerShell', 'Write', 'Edit', 'WebFetch', 'Task', 'NewTool']) assert.ok(list.includes(tool), tool)
    assert.equal(list.includes(LIST_EVENTS), false)
    assert.equal(new Set(DENIED_TOOLS).size, DENIED_TOOLS.length)
  })

  it('takes only session ids, and no tool name that could be another option', () => {
    for (const bad of ['', 'session_', 'session_a b', 'session_x"}', '--help', 'cse_1', `session_${'a'.repeat(200)}`, 'session_a\n']) {
      assert.equal(isSessionId(bad), false, bad)
      assert.throws(() => checkArgs(bad))
    }
    const args = checkArgs(ID, ['a,b', '--x y', 'Good'])
    assert.ok(args[args.indexOf('--disallowedTools') + 1]!.endsWith(',Good'))
  })
})

describe('the check output', () => {
  it('is the raw result of our own call', () => {
    assert.deepEqual(read(init(), call(), result('PAGE')), { kind: 'transcript', text: 'PAGE' })
    assert.deepEqual(read(init(), call(), result([{ type: 'text', text: 'PAGE' }])), { kind: 'transcript', text: 'PAGE' })
  })

  it('is never what the model says', () => {
    assert.equal(read(init(), words('[turn ended 2026-12-23 15:26 UTC]'), words('PAGE')), undefined)
    assert.equal(read(init(), words('done'), line({ type: 'result', subtype: 'success', result: 'PAGE' }))?.kind, 'refused')
  })

  for (const [what, lines] of Object.entries({
    'another tool': [init(), call({ command: 'x' }, 'Bash')],
    'another session': [init(), call({ session_id: 'session_OTHER', limit: 20 })],
    'an older page': [init(), call({ session_id: ID, limit: 20, before_id: 'x' })],
    'a second call': [init(), call(), call(undefined, LIST_EVENTS, 'toolu_2')],
    'a result of another call': [init(), call(), result('PAGE', {}, 'toolu_9')],
    'a result without a call': [init(), result('PAGE')],
    'a call before the tool list': [call()],
    'a failed call': [init(), call(), result('no access', { is_error: true })],
    'an empty result': [init(), call(), result('')],
    'a result with several parts': [init(), call(), result([{ type: 'text', text: 'a' }, { type: 'text', text: 'b' }])],
    'no session reader': [init(['Read'])],
    'text that is not JSON': ['Please sign in'],
    'JSON that is not an event': ['null']
  })) {
    it(`is refused with ${what}`, () => assert.equal(read(...lines)?.kind, 'refused'))
  }

  it('says when the CLI has no session reader, and keeps the words of the CLI apart from ours', () => {
    const code = (...lines: string[]) => { const o = read(...lines); return o?.kind === 'refused' ? [o.code, o.says] : o }
    assert.deepEqual(code(init(['Read'])), ['claude_no_reader', undefined])
    assert.deepEqual(code(init(), call(), result('no access', { is_error: true })), [undefined, 'no access'])
    assert.deepEqual(code(init(), line({ type: 'result', subtype: 'success', result: 'You are signed out' })), [undefined, 'You are signed out'])
    assert.deepEqual(code('Please sign in'), [undefined, undefined])
  })

  it('reports tools that were offered besides ours, before anything is read', () => {
    assert.deepEqual(read(init([LIST_EVENTS, 'Bash', 'New'])), { kind: 'extra_tools', names: ['Bash', 'New'] })
  })
})
