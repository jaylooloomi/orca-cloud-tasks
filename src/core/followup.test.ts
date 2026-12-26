import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { canContinue, offersFollowUp } from './followup'
import { canTransition } from './state'
import { record } from './fakes'
import type { ReasonCode, TaskRecord, TaskStatus } from './types'

/** A task whose last evidence has this code, or none. */
function at(provider: TaskRecord['provider'], status: TaskStatus, code: ReasonCode | undefined, noId = false): TaskRecord {
  const evidence = code === undefined ? [] : [{ at: 1, status, code }]
  return record({ provider, status, cloudId: noId ? undefined : 'c-1', evidence, turns: 1 })
}

describe('canContinue', () => {
  it('Codex: only a finished turn that has its thread', () => {
    assert.equal(canContinue(at('codex', 'done', 'codex_done')), true)
    assert.equal(canContinue(at('codex', 'done', 'codex_done', true)), false)
    assert.equal(canContinue(at('codex', 'unknown', 'codex_ended_early')), false)
    assert.equal(canContinue(at('codex', 'running', undefined)), false)
  })

  it('Antigravity: a stopped turn with the id printed at its end, never a finished one', () => {
    assert.equal(canContinue(at('antigravity', 'unknown', 'agy_stopped')), true)
    assert.equal(canContinue(at('antigravity', 'unknown', 'follow_up_not_sent')), true, 'a follow-up that was not sent may be sent again')
    assert.equal(canContinue(at('antigravity', 'unknown', 'agy_stopped', true)), false, 'the id in the status data cannot be resumed')
    assert.equal(canContinue(at('antigravity', 'unknown', 'agy_error')), false)
    assert.equal(canContinue(at('antigravity', 'unknown', 'agy_silent')), false)
    assert.equal(canContinue(at('antigravity', 'done', 'codex_done')), false, 'Antigravity never has a done task')
    assert.equal(canContinue(at('antigravity', 'running', undefined)), false)
  })

  it('Claude: never, because the vendor does not offer a second turn (docs/PLAN.md section 1)', () => {
    assert.equal(canContinue(at('claude', 'done', 'claude_turn_ended')), false)
    assert.equal(canContinue(at('claude', 'unknown', 'claude_no_answer')), false)
  })
})

describe('a new turn may start only from a stopped Antigravity turn', () => {
  it('unknown -> starting is allowed for a follow-up, and for nothing else', () => {
    assert.equal(canTransition('unknown', 'starting', 'follow_up'), true)
    assert.equal(canTransition('unknown', 'starting', 'confirmed'), false, 'an unclear task is looked at again, not sent again')
    assert.equal(canTransition('unknown', 'starting', 'restart_unconfirmed'), false)
    assert.equal(canTransition('unknown', 'starting'), false)
  })
})

describe('after Esc was accepted and the agent stopped', () => {
  it('the answer is labelled stopped, and follow-up needs the printed id, not the stop', async () => {
    const { stoppedWithAnswer } = await import('./agy-answer')
    const t = record({ provider: 'antigravity', status: 'unknown', turns: 2, replyTurn: 2, lastReply: 'answer', evidence: [{ at: 1, status: 'unknown', code: 'agy_stopped' }] })
    assert.equal(stoppedWithAnswer({ provider: t.provider, status: t.status, reason: t.evidence.at(-1), reply: t.lastReply, replyTurn: t.replyTurn, turns: t.turns }), true)
    assert.equal(canContinue(t), false, 'no printed id: no follow-up')
    assert.equal(canContinue({ ...t, cloudId: 'c-1' }), true, 'with the printed id, and the CLI closed, the service allows it')
  })
})

describe('offersFollowUp: a retry needs an answer on record', () => {
  const unsent = (lastReply: string | undefined) => record({ provider: 'antigravity', status: 'unknown', cloudId: 'c-1', turns: 2, replyTurn: 1, lastReply, evidence: [{ at: 1, status: 'unknown', code: 'follow_up_not_sent' }] })
  it('a retry without an earlier non-blank answer is not offered', () => {
    assert.equal(offersFollowUp(unsent(undefined)), false)
    assert.equal(offersFollowUp(unsent('  \n ')), false, 'blank text is no answer')
    assert.equal(offersFollowUp(unsent('earlier answer')), true)
  })
})
