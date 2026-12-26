import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { explainFollowUp, explainState, type Explained } from './explain'

const stopped: Explained = {
  provider: 'antigravity', status: 'unknown', reason: { code: 'agy_stopped' }, reply: 'the answer', replyTurn: 2, turns: 2,
  can: { followUp: false }
}

describe('a stopped task says one thing about its state and at most one thing about follow-up', () => {
  it('stopped with an answer: the label only, no reason text', () => {
    assert.equal(explainState(stopped, false, false), 'stopped')
  })

  it('stopped with the CLI open: one follow-up line, and the state is not repeated as a reason', () => {
    const d = { ...stopped, followUpNote: 'close_cli' as const }
    assert.equal(explainState(d, false, false), 'stopped')
    assert.equal(explainFollowUp(d), 'close_cli')
  })

  it('stopped without an answer: the reason text, and the follow-up line once', () => {
    const d = { ...stopped, reply: undefined, followUpNote: 'no_id' as const }
    assert.equal(explainState(d, false, false), 'reason')
    assert.equal(explainFollowUp(d), 'no_id')
  })

  it('a follow-up that is offered gets no line, and the state is the one of its turn', () => {
    const d = { ...stopped, can: { followUp: true } }
    assert.equal(explainFollowUp(d), undefined)
    assert.equal(explainState(d, false, false), 'stopped')
  })

  it('the current answer of a finished turn is not called stopped', () => {
    assert.equal(explainState({ ...stopped, status: 'done', provider: 'codex', reason: { code: 'codex_done' } }, true, false), 'reason')
  })

  it('a running or waiting task gets no follow-up line', () => {
    for (const status of ['starting', 'running', 'needs_input']) {
      assert.equal(explainFollowUp({ ...stopped, status, reply: undefined, reason: { code: 'agy_working' } }), undefined, status)
    }
  })

  it('Claude points to its page once, and only when follow-up is not offered', () => {
    const claude: Explained = { provider: 'claude', status: 'done', reason: { code: 'claude_turn_ended' }, turns: 1, can: { followUp: false }, link: 'https://claude.ai/code/session_x' }
    assert.equal(explainFollowUp(claude), 'claude_link')
    assert.equal(explainFollowUp({ ...claude, link: undefined }), undefined)
  })
})
