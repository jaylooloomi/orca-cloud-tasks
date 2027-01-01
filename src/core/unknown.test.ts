import assert from 'node:assert/strict'
import { it } from 'node:test'
import { reasonText, statusText, unknownNext, type Lang } from '../i18n'
import { MAX_EVIDENCE, REASONS, type Evidence, type ReasonCode, type TaskStatus } from './types'
import { NOT_SENT, REFUSED_BEFORE_SENDING, reasonToShow, unknownKind, UNKNOWN_KINDS } from './unknown'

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
    'cli_missing', 'cli_shim', 'cli_start_failed', 'folder_missing', 'unsafe_path', 'project_changed', 'project_branch', 'project_unreadable', 'terminal_asks', 'codex_running',
    'codex_done', 'codex_refused', 'codex_turn_failed', 'claude_not_started', 'claude_created',
    'claude_turn_ended', 'claude_stopped', 'agy_working', 'agy_question'] as const)
    assert.equal(unknownKind(code), 'other', code)
})

it('marks as refused before sending only the codes whose text says that nothing was sent', () => {
  for (const code of ['project_changed', 'project_branch', 'project_unreadable'] as const) assert.ok(REFUSED_BEFORE_SENDING.includes(code), code)
  for (const code of REFUSED_BEFORE_SENDING) assert.match(reasonText('en', code), /nothing was sent|not be sent|not sent/i, code)
  // Unclear outcomes are never refused before sending: the agent must check the service instead.
  for (const code of ['launch_unclear', 'restart_unconfirmed', 'cli_no_session', 'codex_outcome_unknown', 'codex_turn_failed'] as const)
    assert.equal(REFUSED_BEFORE_SENDING.includes(code), false, code)
})

it('keeps one list of what proves that nothing was sent, checked for every reason code', () => {
  const failed = ['node_missing', 'cli_missing', 'cli_shim', 'cli_start_failed', 'folder_missing', 'unsafe_path', 'launch_failed',
    'project_changed', 'project_branch', 'project_unreadable', 'launcher_silent', 'codex_refused', 'claude_not_started']
  // These two are never the reason of a failed turn, so they are told to the agent but are no reason to take a turn back.
  const told = [...failed, 'follow_up_not_sent', 'restart_unsent']
  for (const code of REASONS) {
    assert.equal(NOT_SENT.has(code), failed.includes(code), code)
    assert.equal(REFUSED_BEFORE_SENDING.includes(code), told.includes(code), code)
    if (/nothing was sent/i.test(reasonText('en', code))) assert.ok(REFUSED_BEFORE_SENDING.includes(code), code + ' says that nothing was sent')
  }
})

it('says that a Claude task is still working, or waits for the answer, when a manual check leaves it unknown', () => {
  assert.equal(unknownKind('claude_working'), 'still_working')
  assert.equal(unknownKind('claude_question'), 'waiting_answer')
})

// The rule for the reason to show: the evidence of the current turn, read back from its end. A reading that learned
// nothing about Claude's state is skipped; the first one left decides. Evidence is written as withReason writes it.
const entry = (code: ReasonCode, status: TaskStatus, detail?: string): Evidence => ({ at: 0, status, code, ...(detail === undefined ? {} : { detail }) })
const created = entry('created', 'pending')
const asked = entry('claude_question', 'needs_input', 'red or blue?')
const unreadable = entry('claude_unreadable', 'unknown', 'no access')

it('shows the question when later readings cannot be read, however many times in a row', () => {
  assert.equal(reasonToShow([created, asked, unreadable])?.code, 'claude_question')
  assert.equal(reasonToShow([created, asked, unreadable, unreadable, entry('claude_no_reader', 'unknown'), entry('claude_check_slow', 'unknown')])?.detail, 'red or blue?')
})

it('shows the question of a 1.3.0 record that ended on it, with either checks code', () => {
  for (const code of ['claude_checks_over', 'claude_checks_off'] as const) {
    const shown = reasonToShow([created, asked, entry(code, 'unknown', 'red or blue?')])
    assert.deepEqual([shown?.code, shown?.detail], ['claude_question', 'red or blue?'], code)
    assert.equal(unknownKind(shown?.code), 'waiting_answer')
  }
  assert.equal(reasonToShow([created, asked, entry('claude_checks_off', 'unknown')])?.code, 'claude_question')
})

it('does not show a question that was answered: a working reading, a finished turn or an error after it', () => {
  for (const later of [entry('claude_working', 'running'), entry('claude_turn_ended', 'done'), entry('claude_turn_error', 'unknown', 'boom')]) {
    assert.equal(reasonToShow([created, asked, later])?.code, later.code, later.code)
  }
  // A working reading after the question ends the question: the last entry is the reason, as before.
  assert.equal(reasonToShow([created, asked, entry('claude_working', 'running'), unreadable])?.code, 'claude_unreadable')
})

it('never takes the question of an earlier turn: the walk stops at the start of the turn', () => {
  const again = entry('follow_up', 'pending')
  const shown = reasonToShow([created, asked, again, entry('claude_checks_over', 'unknown', 'no access')])
  assert.equal(shown?.code, 'claude_checks_over')
  assert.equal(reasonToShow([created, asked, again, unreadable])?.code, 'claude_unreadable')
})

it('works on the evidence it has, cut to the maximum of 20 entries', () => {
  const readings = Array.from({ length: MAX_EVIDENCE - 2 }, () => unreadable)
  const kept = [created, asked, ...readings]
  assert.equal(kept.length, MAX_EVIDENCE)
  assert.equal(reasonToShow(kept)?.code, 'claude_question', 'the question is still kept')
  assert.equal(reasonToShow([...kept, unreadable, unreadable].slice(-MAX_EVIDENCE))?.code, 'claude_unreadable', 'cut away by the limit: the last reading is shown')
})

it('shows the last entry when no question is in the turn, and nothing for no evidence', () => {
  assert.equal(reasonToShow([created, asked])?.code, 'claude_question')
  assert.equal(reasonToShow([created, unreadable])?.code, 'claude_unreadable')
  assert.equal(reasonToShow([]), undefined)
})
