// Task text that a vendor CLI would take for something else.
import assert from 'node:assert/strict'
import { it } from 'node:test'
import { promptProblem } from './prompt'
import { PROVIDERS } from './types'

it('ordinary text is fine for every service, also when it starts with a dash or holds shell characters', () => {
  for (const text of ['Fix the login bug', '--dangerously-skip-permissions', '-p', '$(date) `x` "y" %PATH%\n第二行', 'see https://claude.ai/code/session_1 and go on']) {
    for (const p of PROVIDERS) assert.equal(promptProblem(p, text), undefined, `${p}: ${text}`)
  }
})

it('empty, oversized and unsendable text is refused', () => {
  for (const p of PROVIDERS) {
    assert.equal(promptProblem(p, ''), 'prompt_size')
    assert.equal(promptProblem(p, 'x'.repeat(8001)), 'prompt_size')
    assert.equal(promptProblem(p, 'a\0b'), 'prompt_characters')
  }
})

it('text that is only a session would open that session in Claude, so it is refused there', () => {
  for (const text of ['session_01ABCdef', 'cse_01ABC', 'https://claude.ai/code/session_01?from=cli', 'claude.ai/code/session_01', 'HTTPS://CLAUDE.AI/code/x']) {
    assert.equal(promptProblem('claude', text), 'prompt_is_session', text)
    assert.equal(promptProblem('codex', text), undefined)
  }
})

it('text that Antigravity would run as a command is refused there', () => {
  for (const text of ['/exit', '!rm -rf x']) {
    assert.equal(promptProblem('antigravity', text), 'prompt_is_command', text)
    assert.equal(promptProblem('claude', text), undefined)
  }
})
