// The list row says "Stopped, answer available" for a stopped Antigravity answer, and nothing else changes.
import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { statusText } from '../i18n'
import { record } from './fakes'
import { rowOf } from './view'

const stopped = (over: Parameters<typeof record>[0] = {}) =>
  record({
    provider: 'antigravity',
    status: 'unknown',
    turns: 2,
    replyTurn: 2,
    lastReply: 'The answer is 42.',
    evidence: [{ status: 'unknown', code: 'agy_stopped', at: 5 }],
    ...over
  })

describe('list row label for a stopped Antigravity answer', () => {
  it('says so in both languages, and keeps Unknown for the other cases', () => {
    assert.equal(statusText('en', 'unknown', false, true), 'Stopped, answer available')
    assert.equal(statusText('zh-TW', 'unknown', false, true), '已停止，有答案')
    assert.equal(statusText('en', 'unknown'), 'Unknown')
    assert.equal(statusText('zh-TW', 'unknown'), '狀態不明')
  })

  it('is set on the row when the answer belongs to this turn, and the row never carries the reply text', () => {
    const row = rowOf(stopped())
    assert.equal(row.stoppedAnswer, true)
    assert.equal(row.status, 'unknown')
    assert.equal(JSON.stringify(row).includes('The answer is 42.'), false)
  })

  it('stays unknown without a flag for every other case', () => {
    const cases: [string, ReturnType<typeof stopped>][] = [
      ['no answer', stopped({ lastReply: undefined, replyTurn: undefined })],
      ['blank answer', stopped({ lastReply: '  \n' })],
      ['answer of an older turn', stopped({ replyTurn: 1 })],
      ['silent agent', stopped({ evidence: [{ status: 'unknown', code: 'agy_silent', at: 5 }] })],
      ['no evidence', stopped({ evidence: [] })],
      ['claude', stopped({ provider: 'claude' })],
      ['running', stopped({ status: 'running' })]
    ]
    for (const [name, task] of cases) {
      const row = rowOf(task)
      assert.equal(row.stoppedAnswer, undefined, name)
      assert.notEqual(row.status, 'done', name)
    }
  })

  it('a done Antigravity task never gets the label (the panel shows it as Unknown, as before)', () => {
    const row = rowOf(stopped({ status: 'done' }))
    assert.equal(row.stoppedAnswer, undefined)
  })
})

describe('notification title for a stopped Antigravity answer', () => {
  it('carries the label in both languages, and the plain title otherwise', async () => {
    const { worker } = await import('../i18n')
    const row = stopped()
    assert.equal(worker.notice('en', row).title, 'Cloud Tasks · Antigravity: Stopped, answer available')
    assert.equal(worker.notice('zh-TW', row).title, 'Cloud Tasks · Antigravity: 已停止，有答案')
    assert.equal(worker.notice('en', stopped({ lastReply: undefined, replyTurn: undefined })).title, 'Cloud Tasks · Antigravity')
    assert.equal(worker.notice('en', stopped({ status: 'done' })).title.includes('Stopped'), false)
  })
})
