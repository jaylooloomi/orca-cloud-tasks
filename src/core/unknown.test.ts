import assert from 'node:assert/strict'
import { it } from 'node:test'
import { statusText, unknownNext, type Lang } from '../i18n'
import { REASONS } from './types'
import { shownReason, unknownKind, UNKNOWN_KINDS } from './unknown'
import type { Evidence } from './types'

it('decides the kind of every reason code, so a new code cannot pass without a decision', () => {
  for (const code of REASONS) assert.ok(UNKNOWN_KINDS.includes(unknownKind(code)!), code)
  assert.equal(unknownKind(undefined), undefined)
})

it('keeps the cases apart: unsent, restarted before sending, closed, silent and unreadable', () => {
  assert.equal(unknownKind('launch_unclear'), 'unsent')
  assert.equal(unknownKind('restart_unconfirmed'), 'unsent')
  assert.equal(unknownKind('restart_unsent'), 'restart')
  assert.equal(unknownKind('agy_closed'), 'closed')
  assert.equal(unknownKind('agy_silent'), 'silent')
  assert.equal(unknownKind('claude_unreadable'), 'unreadable')
  assert.equal(unknownKind('files_deleted'), 'unreadable')
  assert.equal(unknownKind('agy_error'), 'error')
  assert.equal(unknownKind('claude_turn_error'), 'error')
  assert.equal(unknownKind('cli_no_session'), 'unsent')
  assert.equal(unknownKind('codex_other_task'), 'unreadable')
  assert.equal(unknownKind('claude_check_slow'), 'unreadable')
  assert.equal(unknownKind('claude_checks_off'), 'unchecked')
})

it('has a label and, except for the plain Unknown, a next step in both languages', () => {
  for (const kind of UNKNOWN_KINDS) for (const lang of ['en', 'zh-TW'] as Lang[]) {
    const label = statusText(lang, 'unknown', false, false, kind)
    assert.notEqual(label, '')
    if (kind === 'other') assert.equal(unknownNext(lang, kind), undefined)
    else {
      assert.notEqual(label, statusText(lang, 'unknown'))
      assert.ok(unknownNext(lang, kind))
    }
  }
  assert.equal(statusText('en', 'unknown', false, true, 'closed'), 'Stopped, answer available')
  assert.equal(statusText('zh-TW', 'unknown'), '狀態不明')
})

it('says what is known for the codes that can end an unknown task, and leaves the rest as the plain Unknown', () => {
  assert.equal(unknownKind('agy_stopped'), 'stopped_no_answer')
  assert.equal(unknownKind('cli_waits'), 'silent')
  assert.equal(unknownKind('follow_up_not_sent'), 'followup_unsent')
  // Never the last reason of an unknown task: transitional, running, waiting, done, failed or refused at launch.
  for (const code of ['created', 'confirmed', 'slot_free', 'follow_up', 'node_missing', 'launcher_silent', 'launch_failed',
    'cli_missing', 'cli_shim', 'cli_start_failed', 'folder_missing', 'unsafe_path', 'terminal_asks', 'codex_running',
    'codex_done', 'codex_refused', 'codex_turn_failed', 'claude_not_started', 'claude_created',
    'claude_turn_ended', 'claude_stopped', 'agy_working', 'agy_question'] as const)
    assert.equal(unknownKind(code), 'other', code)
})

it('says that a Claude task is still working, or waits for the answer, when a manual check leaves it unknown', () => {
  assert.equal(unknownKind('claude_working'), 'still_working')
  assert.equal(unknownKind('claude_question'), 'waiting_answer')
})

const ask = (detail?: string): Evidence => ({ at: 1, status: 'needs_input', code: 'claude_question', ...(detail === undefined ? {} : { detail }) })
const ended = (code: Evidence['code'], detail?: string): Evidence => ({ at: 2, status: 'unknown', code, ...(detail === undefined ? {} : { detail }) })

it('shows the open question when the checks ended while it was open, and nothing else', () => {
  assert.equal(shownReason([ask('red'), ended('claude_checks_off', 'red')]), 'claude_question')
  assert.equal(shownReason([ask('red'), ended('claude_checks_over', 'red')]), 'claude_question')
  assert.equal(shownReason([ask('red')]), 'claude_question')
  assert.equal(shownReason([ended('claude_checks_off', 'red')]), 'claude_checks_off')
  assert.equal(shownReason([]), undefined)
  // A reading with its own text is not the question: an unreadable page, an error, or an answer that arrived.
  assert.equal(shownReason([ask('red'), ended('claude_checks_over', 'no access')]), 'claude_checks_over')
  assert.equal(shownReason([ask('red'), ended('claude_checks_over')]), 'claude_checks_over')
  assert.equal(shownReason([ask('red'), { at: 2, status: 'unknown', code: 'claude_turn_error', detail: 'red' }, ended('claude_checks_over', 'red')]), 'claude_checks_over')
  assert.equal(shownReason([ask('red'), { at: 2, status: 'running', code: 'claude_working' }, ended('claude_checks_off')]), 'claude_checks_off')
  // A question without text cannot be told apart from another reading, so it is not claimed.
  assert.equal(shownReason([ask(), ended('claude_checks_over')]), 'claude_checks_over')
  // A later turn began after the question.
  assert.equal(shownReason([ask('red'), { at: 2, status: 'starting', code: 'follow_up' }, ended('claude_checks_off', 'red')]), 'claude_checks_off')
})
