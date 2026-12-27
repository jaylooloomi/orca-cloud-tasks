// Reasons of unknown agent rows: where they live, which turn they belong to, and when the feed asks for a refresh.
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { AgentFeed } from '../src/agent-feed.ts'

const id = n => n.toString(16).padStart(32, '0')
function home(t) {
  const dir = mkdtempSync(join(tmpdir(), 'ct-reasons-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const root = join(dir, '.orca-cloud-tasks', 'agent-v1')
  mkdirSync(join(root, 'rows'), { recursive: true })
  mkdirSync(join(root, 'reasons'), { recursive: true })
  return { dir, root }
}
// `now` is required: the row and the reason of one test must carry the same clock reading.
const row = (root, n, now, patch = {}) => writeFileSync(join(root, 'rows', id(n) + '.json'), JSON.stringify({
  version: 1, id: id(n), provider: 'antigravity', createdAt: now - 1000, updatedAt: now, status: 'unknown', queued: false,
  turns: 2, answeredTurn: 2, ...patch }))
const reason = (root, n, body) => writeFileSync(join(root, 'reasons', id(n) + '.json'), JSON.stringify(body))
const policy = { enabled: { codex: true, claude: true, antigravity: true }, maxLive: 2, autoCheck: true }

test('a reason counts only in its own folder and only for the row it was written for', t => {
  const { dir, root } = home(t)
  const now = Date.now()
  row(root, 1, now)
  reason(root, 1, { version: 2, turns: 2, updatedAt: now, reason: 'agy_stopped' })
  row(root, 2, now)
  reason(root, 2, { version: 2, turns: 1, updatedAt: now, reason: 'agy_stopped' })
  row(root, 3, now)
  writeFileSync(join(root, 'rows', id(3) + '.why'), JSON.stringify({ version: 1, reason: 'agy_stopped' }))
  row(root, 4, now)
  reason(root, 4, { version: 2, turns: 2, updatedAt: now - 5, reason: 'agy_stopped' })
  const shown = Object.fromEntries(new AgentFeed(dir).rows(now).map(r => [r.id.slice(-1), r]))
  assert.equal(shown['1'].stoppedAnswer, true)
  assert.equal(shown['1'].unknownKind, 'stopped_no_answer')
  // An older turn's reason never shows the stopped answer of a newer one.
  assert.equal(shown['2'].stoppedAnswer, undefined)
  assert.equal(shown['2'].unknownKind, undefined)
  assert.equal(shown['3'].stoppedAnswer, undefined)
  assert.equal(shown['4'].stoppedAnswer, undefined)
  assert.equal(JSON.stringify(shown).includes('agy_stopped'), false)
})

test('a missing or stale reason asks the helper to refresh, and a second read does not ask again', t => {
  const { dir, root } = home(t)
  const now = Date.now()
  row(root, 1, now)
  row(root, 2, now)
  reason(root, 2, { version: 2, turns: 1, updatedAt: now, reason: 'agy_stopped' })
  class Counting extends AgentFeed {
    pulses = 0
    pulse() { this.pulses++ }
  }
  const feed = new Counting(dir)
  feed.publish(policy)
  feed.rows(now, false)
  assert.equal(feed.pulses, 0, 'not installed: never starts the helper')
  feed.rows(now, true)
  assert.equal(feed.pulses, 1)
  for (let i = 0; i < 20; i++) feed.rows(now, true)
  assert.equal(feed.pulses, 1, 'the same rows are not asked again in this run')
  row(root, 3, now)
  feed.rows(now, true)
  assert.equal(feed.pulses, 2, 'a new row without a reason is asked once')
  feed.stop()
})

test('a reason that is current for its row asks nothing', t => {
  const { dir, root } = home(t)
  const now = Date.now()
  row(root, 1, now, { answeredTurn: undefined })
  reason(root, 1, { version: 2, turns: 2, updatedAt: now })
  class Counting extends AgentFeed {
    pulses = 0
    pulse() { this.pulses++ }
  }
  const feed = new Counting(dir)
  feed.publish(policy)
  feed.rows(now, true)
  assert.equal(feed.pulses, 0)
  feed.stop()
})

test('a refresh that did nothing is asked again: at most three times per row, at least a minute apart', t => {
  const { dir, root } = home(t)
  const t0 = 1_800_000_000_000
  row(root, 1, t0)
  class Counting extends AgentFeed {
    pulses = 0
    pulse() { this.pulses++ }
  }
  const feed = new Counting(dir)
  feed.publish(policy)
  for (let i = 0; i < 20; i++) feed.rows(t0, true)
  assert.equal(feed.pulses, 1, 'twenty reads in one moment start one helper')
  feed.rows(t0 + 59_999, true)
  assert.equal(feed.pulses, 1)
  feed.rows(t0 + 60_000, true)
  assert.equal(feed.pulses, 2, 'busy lock: nothing was written, so it is asked again')
  feed.rows(t0 + 120_000, true)
  assert.equal(feed.pulses, 3)
  feed.rows(t0 + 600_000, true)
  assert.equal(feed.pulses, 3, 'a permanently busy lock gets no fourth request')
  feed.stop()
})

test('a refresh that lands after a busy lock shows the reason, and then nothing more is asked', t => {
  const { dir, root } = home(t)
  const t0 = 1_800_000_000_000
  row(root, 1, t0)
  class Counting extends AgentFeed {
    pulses = 0
    pulse() { this.pulses++ }
  }
  const feed = new Counting(dir)
  feed.publish(policy)
  feed.rows(t0, true)
  assert.equal(feed.pulses, 1)
  // The helper that finally gets the lock writes the reason for this turn.
  reason(root, 1, { version: 2, turns: 2, updatedAt: t0, reason: 'agy_stopped' })
  const shown = feed.rows(t0 + 60_000, true).find(r => r.id === id(1))
  assert.equal(shown.stoppedAnswer, true)
  feed.rows(t0 + 600_000, true)
  assert.equal(feed.pulses, 1)
  feed.stop()
})

test('a Claude row that a manual check left unknown says that it is still working, or waits for the answer', t => {
  const { dir, root } = home(t)
  const now = Date.now()
  row(root, 1, now, { provider: 'claude' })
  reason(root, 1, { version: 2, turns: 2, updatedAt: now, reason: 'claude_working' })
  row(root, 2, now, { provider: 'claude' })
  reason(root, 2, { version: 2, turns: 2, updatedAt: now, reason: 'claude_question' })
  const shown = Object.fromEntries(new AgentFeed(dir).rows(now).map(r => [r.id.slice(-1), r]))
  assert.equal(shown['1'].unknownKind, 'still_working')
  assert.equal(shown['2'].unknownKind, 'waiting_answer')
  assert.equal(JSON.stringify(shown).includes('claude_question'), false)
})
