// Stopping a task: only Antigravity has a key that the plugin may press, and only in its own terminal.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { record } from '../core/fakes'
import { stopWay } from '../core/stop'
import { interruptByEscape } from './stop'
import type { TerminalPort } from './terminal'

/** A terminal that shows `rows` and records what is typed into it. */
function port(rows: string[]): TerminalPort & { typed: Array<{ terminalId: string; text: string }> } {
  const typed: Array<{ terminalId: string; text: string }> = []
  return {
    typed,
    create: async () => 'term-1',
    read: async () => rows,
    focus: async () => true,
    send: async (terminalId: string, text: string) => {
      typed.push({ terminalId, text })
      return true
    }
  }
}

const PROMPT = 'Count from 1 to 40, one number per line.'
const SHOWN = ['> ' + PROMPT, '▸ Thought for 2s', '  1', '● Ran (sleep 4)']

const running = record({ provider: 'antigravity', panel: true, status: 'running', turns: 1, terminalId: 'term-1', cloudId: 'conv-1', prompt: PROMPT })

test('Esc goes to the task\'s own terminal only while its text is on screen and the turn runs', async () => {
  const p = port(SHOWN)
  assert.equal(await interruptByEscape(p, running, 1), true)
  assert.deepEqual(p.typed, [{ terminalId: 'term-1', text: '\u001b' }])
})

test('nothing is typed when the screen does not show this task\'s own text as an input line', async () => {
  // The shell echoes the command, which contains the text too. That is not the agent's prompt line.
  const p = port(["PS D:\\x> agy -i='" + PROMPT + "'", '  1'])
  assert.equal(await interruptByEscape(p, running, 1), false)
  assert.deepEqual(p.typed, [])
})

test('nothing is typed for a finished, queued, or older turn, or when the turn count differs', async () => {
  for (const t of [
    record({ ...running, status: 'done' }),
    record({ ...running, status: 'starting' }),
    record({ ...running, status: 'unknown' }),
    running
  ]) {
    const p = port(SHOWN)
    const after = t === running ? 2 : t.turns
    assert.equal(await interruptByEscape(p, t, after), false, `${t.status} after ${after}`)
    assert.deepEqual(p.typed, [])
  }
})

test('nothing is typed without a terminal of the task, or when the text is too short to recognise', async () => {
  const p = port(SHOWN)
  assert.equal(await interruptByEscape(p, record({ ...running, terminalId: undefined }), 1), false)
  assert.equal(await interruptByEscape(p, record({ ...running, prompt: 'hi' }), 1), false)
  assert.deepEqual(p.typed, [])
})

test('Claude and Codex never get a key press from the plugin, whatever the screen shows', async () => {
  for (const provider of ['claude', 'codex'] as const) {
    const t = record({ ...running, provider, terminalId: 'term-1', link: 'https://claude.ai/code/session_x' })
    const p = port(SHOWN)
    assert.equal(await interruptByEscape(p, t, 1), false)
    assert.deepEqual(p.typed, [])
  }
})

test('a queued local task is withdrawn, not stopped in the cloud', () => {
  assert.equal(stopWay(record({ panel: true, status: 'pending', queued: true })), 'withdraw')
  assert.equal(stopWay(record({ panel: true, status: 'pending', queued: false })), undefined)
})

test('the way to stop depends on the service: Esc for Antigravity, the page for Claude, the owner for Codex', () => {
  assert.equal(stopWay(running), 'escape')
  assert.equal(stopWay({ ...running, status: 'needs_input' }), 'terminal')
  // A stopped turn with its answer: nothing to stop, and no key.
  assert.equal(stopWay({ ...running, status: 'unknown', evidence: [{ at: 1, status: 'unknown', code: 'agy_stopped' }] }), undefined)
  assert.equal(stopWay({ ...running, status: 'unknown' }), 'owner')
  assert.equal(stopWay({ ...running, terminalId: undefined }), 'owner')
  const claude = record({ provider: 'claude', panel: true, status: 'running', turns: 1, cloudId: 'x', link: 'https://claude.ai/code/session_x' })
  assert.equal(stopWay(claude), 'page')
  assert.equal(stopWay({ ...claude, link: undefined }), 'owner')
  assert.equal(stopWay(record({ provider: 'codex', panel: true, status: 'running', turns: 1, cloudId: 'x' })), 'owner')
  for (const status of ['done', 'failed'] as const) assert.equal(stopWay({ ...running, status }), undefined)
  assert.equal(stopWay({ ...running, panel: undefined }), undefined)
})

test('a follow-up turn is recognised by its own text, and an earlier turn on the screen never causes a key press', async () => {
  const FOLLOW = 'Now count from 41 to 60, one number per line.'
  const follow = record({ ...running, turns: 2, followUp: FOLLOW })
  // Both turns are on the screen; the follow-up is the newest input line.
  assert.equal(await interruptByEscape(port(['> ' + PROMPT, '  1', '> ' + FOLLOW, '  41']), follow, 2), true)
  // Only the earlier turn's text is visible as the newest input: no key.
  const older = port(['> ' + PROMPT, '  1', '> ' + PROMPT])
  assert.equal(await interruptByEscape(older, follow, 2), false)
  assert.deepEqual(older.typed, [])
  // The follow-up's text is above an earlier turn's text: still no key, the newest line is not this turn.
  const above = port(['> ' + FOLLOW, '  41', '> ' + PROMPT, '  1'])
  assert.equal(await interruptByEscape(above, follow, 2), false)
  assert.deepEqual(above.typed, [])
  // A first turn (no follow-up) still uses its own text.
  assert.equal(await interruptByEscape(port(SHOWN), running, 1), true)
})

const QUESTION = ['Question', '─'.repeat(40), 'Question 1/1: Red or blue?', '> 1. Red', '  2. Blue', '  ↑/↓ Navigate · enter Select · esc Skip']

test('a waiting question gets no Esc, whatever the stored status says', async () => {
  // needs_input: the person answers or stops in the terminal; Esc would skip the question.
  const waiting = record({ ...running, status: 'needs_input' })
  const p = port([...SHOWN, ...QUESTION])
  assert.equal(await interruptByEscape(p, waiting, 1), false)
  assert.deepEqual(p.typed, [])
})

test('a question that appears after the status was stored as running is found on a fresh read, and no Esc is sent', async () => {
  // The stored status is running; the screen is read again right before the key and shows the question now.
  const p = port([...SHOWN, ...QUESTION])
  assert.equal(stopWay(running), 'escape')
  assert.equal(await interruptByEscape(p, running, 1), false)
  assert.deepEqual(p.typed, [])
})

test('the footer alone, with "esc Skip", also prevents Esc', async () => {
  const p = port([...SHOWN, '  ↑/↓ Navigate · enter Select · esc Skip'])
  assert.equal(await interruptByEscape(p, running, 1), false)
  assert.deepEqual(p.typed, [])
})

test('a running turn with no question on the fresh read still gets its one Esc', async () => {
  const p = port(SHOWN)
  assert.equal(await interruptByEscape(p, running, 1), true)
  assert.deepEqual(p.typed, [{ terminalId: 'term-1', text: '\u001b' }])
})
