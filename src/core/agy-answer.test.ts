// When Antigravity has stopped and its answer was read, the panel shows that answer as "stopped", never as done.
import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { hasAnswer, stoppedWithAnswer } from './agy-answer'

const stopped = {
  provider: 'antigravity',
  status: 'unknown',
  reason: { code: 'agy_stopped' },
  reply: 'The answer is 42.',
  replyTurn: 2,
  turns: 2
}

describe('stoppedWithAnswer', () => {
  it('shows an answer of a stopped Antigravity turn', () => {
    assert.equal(stoppedWithAnswer(stopped), true)
  })

  it('does not decide that a turn is finished: status done stays with the normal path', () => {
    assert.equal(stoppedWithAnswer({ ...stopped, status: 'done' }), false)
  })

  it('needs an answer that is not blank', () => {
    assert.equal(stoppedWithAnswer({ ...stopped, reply: undefined }), false)
    assert.equal(stoppedWithAnswer({ ...stopped, reply: ' \n\t' }), false)
  })

  it('never shows an answer of an earlier turn as the answer of this one', () => {
    assert.equal(stoppedWithAnswer({ ...stopped, replyTurn: 1 }), false)
  })

  it('applies to Antigravity only, and only to a stop', () => {
    assert.equal(stoppedWithAnswer({ ...stopped, provider: 'claude' }), false)
    assert.equal(stoppedWithAnswer({ ...stopped, reason: { code: 'agy_silent' } }), false)
    assert.equal(stoppedWithAnswer({ ...stopped, reason: undefined }), false)
  })
})

it('has one answer test: whitespace and invisible characters are no answer', () => {
  assert.equal(hasAnswer('\u200b'), false)
  assert.equal(hasAnswer(' \t\n\u00a0\ufeff '), false)
  assert.equal(hasAnswer(undefined), false)
  assert.equal(hasAnswer('ok'), true)
})
