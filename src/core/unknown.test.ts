import assert from 'node:assert/strict'
import { it } from 'node:test'
import { statusText, unknownNext, type Lang } from '../i18n'
import { REASONS } from './types'
import { unknownKind, UNKNOWN_KINDS } from './unknown'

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
