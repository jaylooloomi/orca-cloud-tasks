// Terminal screens. "Recorded" rows come from the real CLIs (claude 2.1.357, agy 1.6.3); ids, names
// and folders were replaced and long rules shortened (docs/verification-log.md).
import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { agyQuestion, agyReply, agyResumeId, asksPerson, claudeSession, lastWords } from './screen'

const SHELL = 'PS C:\\work> node "C:/Users/<user>/.orca-cloud-tasks/runs/t-1/run.cjs"'
const RULE = '─'.repeat(60)

describe('the session that Claude prints', () => {
  // Recorded
  const CREATED = [
    SHELL,
    'Created cloud session: SHA-256 hash and color question',
    'View: https://claude.ai/code/session_EXAMPLE1abc?from=cli&m=0',
    'Resume with: claude --teleport session_EXAMPLE1abc',
    'This folder is not a git repository, so the cloud session starts empty: nothing from this folder is copied into it.',
    'PS C:\\work>'
  ]
  const FOUND = { id: 'session_EXAMPLE1abc', link: 'https://claude.ai/code/session_EXAMPLE1abc' }

  it('is found', () => assert.deepEqual(claudeSession(CREATED), FOUND))

  it('is found complete when a narrow terminal cuts the rows', () => {
    for (const width of [24, 40, 41, 42, 43, 60]) {
      const cut = CREATED.flatMap((row) => row.match(new RegExp(`.{1,${width}}`, 'g')) ?? [])
      assert.deepEqual(claudeSession(cut), FOUND, `${width} columns`)
    }
  })

  it('is not taken from a row that is still being printed', () => {
    assert.equal(claudeSession([SHELL, 'View: https://claude.ai/code/session_EXAM']), undefined)
  })

  it('is not taken when the two rows disagree, or when there are two', () => {
    assert.equal(claudeSession([CREATED[2]!, 'Resume with: claude --teleport session_OTHER']), undefined)
    assert.equal(claudeSession([CREATED[2]!, 'View: https://claude.ai/code/session_OTHER?from=cli']), undefined)
  })

  it('is not taken from a title or another site', () => {
    assert.equal(claudeSession(['Created cloud session: View: https://claude.ai/code/session_FAKE?from=cli']), undefined)
    assert.equal(claudeSession(['View: https://claude.ai.example/code/session_FAKE?from=cli']), undefined)
    assert.equal(claudeSession([]), undefined)
  })
})

describe('prompts for the person', () => {
  it('are found by their wording', () => {
    // The first two are recorded.
    for (const row of ['Trust this folder?', 'Choose the text style that looks best with your terminal', 'Do you trust the contents of this project?', 'Please sign in to continue', 'Accept the Terms of Service', 'Choose your plan']) {
      assert.equal(asksPerson([SHELL, ` ${row}`]), row)
    }
  })

  it('are not found in ordinary output', () => {
    assert.equal(asksPerson([SHELL, 'Windows PowerShell', 'Created cloud session: log in page fix', '']), undefined)
  })
})

it('the last words of a CLI leave out the shell prompt', () => {
  assert.equal(lastWords([SHELL, 'Error: no network', '', 'PS C:\\work>']), 'Error: no network')
  assert.equal(lastWords(['error: x', 'user@host:~$'.replace('user@host', 'me')]), 'error: x')
  assert.equal(lastWords(['', 'PS C:\\work>']), undefined)
})

describe('Antigravity', () => {
  const PROMPT =
    '--not-an-option: this whole text is the task, "quotes" and `ticks` included. Reply with exactly two lines: first the output of `uname -s`, then a code.'
  const HEADER = [SHELL, '      ▄▀▀▄        Antigravity CLI 1.6.3', '   ▄▀▀    ▀▀▄     remote workspace', RULE]
  const ASKED = [
    '> --not-an-option: this whole text is the task, "quotes" and `ticks` included. Reply with exactly two lines: first the',
    '  output of `uname -s`, then a code.'
  ]
  const STEPS = ['○ Thought for 0.4s (Requesting the...)', "● Ran (uname -s && printf '%s' 'x' | sha256sum) (ctrl+o to expand)"]
  const BOX = [RULE, '>', RULE, '? for shortcuts                 remote · CLI Project (<host>) · Gemini Neon · high']
  // Recorded
  const FINISHED = [...HEADER, ...ASKED, ...STEPS, '  Linux', '  d63ef75afc75', ...BOX]
  const WORKING = [...HEADER, ...ASKED, '⣟ Working...', '└ Tip: Use /btw to ask a question without breaking context.', ...BOX.slice(0, 3), 'esc to cancel']
  const QUESTION = [
    ...HEADER,
    '> Use your ask_question tool to ask me red or blue?',
    '? Red or blue?',
    'Question',
    RULE,
    'Question 1/1: Red or blue?',
    '> 1. Red',
    '  2. Blue',
    '  3. Write-in...',
    '  ↑/↓ Navigate · enter Select · esc Skip',
    'esc to cancel                 remote · CLI Project (<host>)'
  ]
  const ANSWERED = [...FINISHED.slice(0, -4), RULE, '> Use your ask_question tool to ask me red or blue?', '? Red or blue?', '> Red', '  You chose Red.', ...BOX]
  const EXITED = [...FINISHED.slice(0, -1), 'Resume with --remote-agent -c (or command below):', 'agy --remote-agent --conversation=01234567-89ab-4cde-8f01-23456789abcd', 'PS C:\\work>']

  it('shows its answer without our prompt and the steps before it', () => {
    assert.equal(agyReply(FINISHED, PROMPT), 'Linux\nd63ef75afc75')
    assert.equal(agyReply(ANSWERED, PROMPT), 'You chose Red.')
    assert.equal(agyReply([...HEADER, ...ASKED, '  Short answer', ' ┃ Introducing something new', ...BOX], PROMPT), 'Short answer')
    assert.equal(agyReply([...HEADER, ...ASKED, '  - ● a point', '  ? why', ...BOX], PROMPT), '- ● a point\n? why', 'marks inside the answer')
  })

  it('shows its answer without private things, and still knows our own text', () => {
    const asked = 'Write to person@example.com and say hello.'
    const rows = [...HEADER, `> ${asked}`, '  Sent to person@example.com.', ...BOX]
    assert.equal(agyReply(rows, asked), 'Sent to <e-mail>.')
  })

  it('shows no answer where there is none', () => {
    assert.equal(agyReply([...HEADER, ...ASKED, ...BOX], PROMPT), undefined)
    assert.equal(agyReply(QUESTION, PROMPT), undefined)
    assert.equal(agyReply([], PROMPT), undefined)
  })

  it('has an open question only while its box is at the bottom', () => {
    assert.deepEqual(agyQuestion(QUESTION), { question: 'Red or blue?' })
    for (const rows of [FINISHED, WORKING, ANSWERED, []]) assert.equal(agyQuestion(rows), undefined)
    assert.equal(agyQuestion([...QUESTION, ...Array.from({ length: 40 }, (_, i) => `  row ${i}`)]), undefined, 'scrolled away')
  })

  it('prints the id that can be resumed only when it exits', () => {
    const id = '01234567-89ab-4cde-8f01-23456789abcd'
    assert.equal(agyResumeId(EXITED), id)
    assert.equal(agyResumeId(FINISHED), undefined)
    const cut = EXITED.flatMap((row) => row.match(/.{1,50}/g) ?? [])
    assert.equal(agyResumeId(cut), id, 'cut by a narrow terminal')
    assert.equal(agyResumeId([`agy --remote-agent --conversation=${id}`]), undefined, 'without the line before it')
    assert.equal(agyResumeId(['Resume with x:', 'agy --remote-agent --conversation=01234567-89ab']), undefined, 'not complete')
    assert.equal(agyResumeId(['Resume with x:', `  text agy --remote-agent --conversation=${id}`]), undefined, 'inside other text')
  })
})
