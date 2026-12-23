// Codex JSONL parsing and the status decision, on recorded-shape samples. Pure; no process runs.
import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { decideCodex, parseCodexJsonl } from './codex-jsonl'

const line = (o: unknown) => JSON.stringify(o)
const SAMPLE = [
  line({ type: 'thread.started', thread_id: '6b2bdf8a-cd18-83ee' }),
  line({ type: 'turn.started' }),
  line({ type: 'item.completed', item: { type: 'agent_message', text: 'working', phase: 'commentary' } }),
  line({ type: 'item.completed', item: { type: 'agent_message', text: 'ANSWER', phase: 'final_answer' } }),
  line({ type: 'turn.completed', usage: {} })
].join('\n')

describe('parseCodexJsonl', () => {
  it('reads the id, the final answer and completion', () => {
    const p = parseCodexJsonl(SAMPLE)
    assert.equal(p.threadId, '6b2bdf8a-cd18-83ee')
    assert.equal(p.completed, true)
    assert.equal(p.reply, 'ANSWER')
    assert.equal(p.invalidLines, 0)
  })

  it('counts bad lines and ignores unknown events', () => {
    const p = parseCodexJsonl(`garbage\n${line({ type: 'mystery' })}\n[1,2]\n${SAMPLE}`)
    assert.equal(p.invalidLines, 2)
    assert.equal(p.reply, 'ANSWER')
  })

  it('rejects an unsafe thread id', () => {
    const p = parseCodexJsonl(line({ type: 'thread.started', thread_id: '../../etc' }))
    assert.equal(p.threadId, undefined)
  })

  it('a partial last line (still being written) is not a completion', () => {
    const p = parseCodexJsonl(SAMPLE.split('\n').slice(0, 4).join('\n') + '\n{"type":"turn.comp')
    assert.equal(p.completed, false)
    assert.equal(p.invalidLines, 1)
  })

  it('caps very long replies', () => {
    const p = parseCodexJsonl(line({ type: 'item.completed', item: { type: 'agent_message', text: 'x'.repeat(30000), phase: 'final_answer' } }) + '\n' + line({ type: 'turn.completed' }))
    assert.ok((p.reply ?? '').length <= 20001)
  })
})

describe('decideCodex', () => {
  const base = { alive: false, stderr: '', knownCloudId: false, ownRun: false }
  const parsed = parseCodexJsonl(SAMPLE)

  it('done needs completion and an id', () => {
    assert.equal(decideCodex({ ...base, parsed, exitCode: 0 }).status, 'done')
    const noId = parseCodexJsonl(line({ type: 'turn.completed' }))
    assert.notEqual(decideCodex({ ...base, parsed: noId, exitCode: 0 }).status, 'done')
  })

  it('a run of this session whose exit has not been reported yet is waited for, not unknown', () => {
    const none = parseCodexJsonl('')
    assert.equal(decideCodex({ ...base, parsed: none, ownRun: true }).status, undefined)
  })

  it('a run from an earlier session with no exit information is unknown when no id exists', () => {
    const none = parseCodexJsonl('')
    assert.equal(decideCodex({ ...base, parsed: none }).status, 'unknown')
  })

  it('a clean exit with no cloud id is failed', () => {
    const none = parseCodexJsonl(line({ type: 'error', message: 'quota exceeded' }))
    const d = decideCodex({ ...base, parsed: none, exitCode: 1 })
    assert.equal(d.status, 'failed')
    assert.equal(d.error, 'quota exceeded')
  })

  it('an alive process with an id is running; without an id, no status yet', () => {
    const started = parseCodexJsonl(line({ type: 'thread.started', thread_id: 'abc-1' }))
    assert.equal(decideCodex({ ...base, alive: true, parsed: started }).status, 'running')
    assert.equal(decideCodex({ ...base, alive: true, parsed: parseCodexJsonl('') }).status, undefined)
  })
})
