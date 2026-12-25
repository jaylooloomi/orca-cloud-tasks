// Codex output and the decision made from it, on samples in the recorded shape. No process runs.
import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { decideCodex, isSafeCloudId, parseCodexJsonl, type CodexFacts } from './codex-jsonl'

const line = (o: unknown): string => JSON.stringify(o)
const STARTED = line({ type: 'thread.started', thread_id: '01234567-89ab-4cde' })
const SAMPLE = [
  STARTED,
  line({ type: 'turn.started' }),
  line({ type: 'item.completed', item: { type: 'agent_message', text: 'working', phase: 'commentary' } }),
  line({ type: 'item.completed', item: { type: 'agent_message', text: 'ANSWER', phase: 'final_answer' } }),
  line({ type: 'turn.completed', usage: {} })
].join('\n')

describe('parseCodexJsonl', () => {
  it('reads the id, the final answer and completion', () => {
    const p = parseCodexJsonl(SAMPLE)
    assert.equal(p.threadId, '01234567-89ab-4cde')
    assert.equal(p.completed, true)
    assert.equal(p.reply, 'ANSWER')
    assert.equal(p.invalidLines, 0)
  })

  it('counts bad lines and ignores unknown events', () => {
    const p = parseCodexJsonl(`garbage\n${line({ type: 'mystery' })}\n[1,2]\nnull\n${SAMPLE}`)
    assert.equal(p.invalidLines, 3)
    assert.equal(p.reply, 'ANSWER')
  })

  it('takes the id from the start and the end from the end, and drops the cut lines between them', () => {
    const p = parseCodexJsonl(`${STARTED}\n{"type":"turn.com`, `pleted"}\n${SAMPLE.split('\n').slice(3).join('\n')}`)
    assert.equal(p.threadId, '01234567-89ab-4cde')
    assert.equal(p.completed, true)
    assert.equal(p.invalidLines, 0)
  })

  it('a partial last line (still being written) is not a completion', () => {
    const p = parseCodexJsonl(`${SAMPLE.split('\n').slice(0, 4).join('\n')}\n{"type":"turn.comp`)
    assert.equal(p.completed, false)
    assert.equal(p.invalidLines, 1)
  })

  it('caps very long replies without cutting a character in half', () => {
    const reply = (text: string) =>
      parseCodexJsonl(`${line({ type: 'item.completed', item: { type: 'agent_message', text, phase: 'final_answer' } })}\n${line({ type: 'turn.completed' })}`).reply!
    assert.ok(reply('x'.repeat(30000)).length <= 20001)
    assert.equal(reply(`${'x'.repeat(19999)}😀${'y'.repeat(50)}`).at(-2), 'x')
  })

  it('accepts only ids that are safe as an argument', () => {
    for (const bad of ['', '../../etc', '-x', '--env', 'a b', 'a;b', 'a"b', 'a\nb', '$(x)', 'x'.repeat(200), 5, undefined]) {
      assert.equal(isSafeCloudId(bad), false, String(bad))
    }
    assert.equal(parseCodexJsonl(line({ type: 'thread.started', thread_id: '../../etc' })).threadId, undefined)
  })
})

describe('decideCodex', () => {
  const facts = (text: string, more: Partial<CodexFacts> = {}): CodexFacts => ({ parsed: parseCodexJsonl(text), alive: false, stderr: '', ...more })
  const status = (text: string, more: Partial<CodexFacts> = {}) => decideCodex(facts(text, more))?.status

  it('is done only with a completed turn and an id', () => {
    assert.equal(status(SAMPLE, { exit: { code: 0 } }), 'done')
    assert.equal(status(SAMPLE, { alive: true }), 'done', 'the CLI may take a moment to exit')
    assert.equal(status(line({ type: 'turn.completed' }), { exit: { code: 0 } }), 'unknown')
    assert.equal(status(STARTED, { exit: { code: 0 } }), 'unknown', 'a clean exit alone proves nothing')
  })

  it('is running once the id is there, and says nothing before', () => {
    assert.equal(status(STARTED, { alive: true }), 'running')
    assert.equal(status('', { alive: true }), undefined)
    assert.equal(status('', { alive: true, knownId: 'abc' }), undefined, 'a follow-up that has not started yet')
  })

  it('is failed when the CLI refused before it sent anything', () => {
    // The first one was seen live. All of them are in the program of Codex 0.179.0.
    const refusals = [
      'Error: Not inside a trusted directory and --skip-git-repo-check was not specified.',
      'Error: --cloud cannot apply local provider, profile, permission, or worktree options',
      "error: unexpected argument '--cloud' found\n\nUsage: codex exec [OPTIONS] [PROMPT]",
      "error: the argument '--env <ENV_ID>' cannot be used with 'resume'",
      'Error: --env requires a saved environment ID',
      'Error: Not logged in. Run `codex login` or set CODEX_API_KEY.',
      'invalid or oversized mutation request; nothing was sent'
    ]
    for (const text of refusals) {
      for (const how of [facts('', { exit: { code: 1 }, stderr: `a warning\n${text}\n` }), facts(line({ type: 'error', message: text }), { exit: { code: 1 } })]) {
        const seen = decideCodex(how)
        assert.deepEqual([seen?.status, seen?.code], ['failed', 'codex_refused'], text)
        assert.ok(seen?.detail?.includes(text.split('\n')[0]!), text)
      }
      assert.equal(status('', { exit: { code: 1 }, stderr: text, knownId: 'abc' }), 'failed', 'a follow-up')
      assert.equal(status(STARTED, { exit: { code: 1 }, stderr: text }), 'unknown', 'after a cloud task was named')
      assert.equal(status('', { exit: { code: null }, stderr: text }), 'unknown', 'ended by a signal')
    }
  })

  it('is unknown when it ended with any other error, because a cloud task may exist', () => {
    for (const text of ['quota exceeded', 'stream disconnected before completion', 'error sending request', 'request timed out', 'auth required']) {
      for (const how of [facts('', { exit: { code: 1 }, stderr: text }), facts(line({ type: 'error', message: text }), { exit: { code: 1 } })]) {
        const seen = decideCodex(how)
        assert.deepEqual([seen?.status, seen?.code, seen?.detail], ['unknown', 'codex_ended_early', text])
      }
    }
  })

  it('and shows the number when it ended without a word, in a form that needs no translation', () => {
    assert.equal(decideCodex(facts('', { exit: { code: 3 } }))?.detail, 'exit 3')
    assert.equal(decideCodex(facts('', { exit: { code: 0 } }))?.detail, undefined)
  })

  it('is failed when Codex reports that the turn failed', () => {
    const seen = decideCodex(facts(`${STARTED}\n${line({ type: 'turn.failed', error: { message: 'model error' } })}`, { exit: { code: 1 } }))
    assert.deepEqual([seen?.status, seen?.code, seen?.detail], ['failed', 'codex_turn_failed', 'model error'])
  })

  it('is unknown in every other case', () => {
    assert.equal(status('', { exit: { code: 126 }, stderr: 'mutation outcome unknown; do not automatically retry' }), 'unknown')
    assert.equal(status(STARTED, { exit: { code: 1 } }), 'unknown', 'ended early')
    assert.equal(status(''), 'unknown', 'the launcher is gone')
    assert.equal(status('', { exit: { code: null } }), 'unknown', 'ended by a signal')
    assert.equal(status('', { exit: { code: 0 } }), 'unknown', 'a clean exit without anything')
    assert.equal(status('', { exit: { code: 1 } }), 'unknown', 'ended without a word, as when it was killed')
    assert.equal(status('', { exit: { code: 0xc000013a }, stderr: 'a warning' }), 'unknown', 'its console was closed (Windows)')
    assert.equal(status('', { exit: { code: 143 }, stderr: 'Terminated' }), 'unknown', 'a signal, as a shell reports it')
    assert.equal(status('', { exit: { code: 101 }, stderr: "thread 'main' panicked at src/main.rs" }), 'unknown', 'crashed')
    assert.equal(status('', { exit: { code: 1 }, knownId: 'abc' }), 'unknown', 'a follow-up without a trace')
  })

  it('never replaces an id it already has', () => {
    const seen = decideCodex(facts(SAMPLE, { knownId: 'another-id', exit: { code: 0 } }))
    assert.equal(seen?.status, 'unknown')
    assert.equal(seen?.code, 'codex_other_task')
    assert.equal(seen?.patch, undefined)
    assert.equal('cloudId' in (decideCodex(facts(SAMPLE, { knownId: '01234567-89ab-4cde' }))?.patch ?? {}), false)
  })
})
