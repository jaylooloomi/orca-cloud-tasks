// Terminal screens. "Recorded" rows come from the real CLIs (claude 2.1.357, agy 1.6.3); ids, names
// and folders were replaced and long rules shortened (docs/verification-log.md).
import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { agyAsks, agyQuestion, agyReply, agyResumeId, asksPerson, atEnd, claudeCodeNote, claudeSession, claudeStartedNothing, ENDED, lastWords, STARTS } from './screen'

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

  it('comes with what the CLI says about the code, when that is not the current state of the folder', () => {
    assert.equal(claudeCodeNote(CREATED), CREATED[4])
    assert.equal(claudeCodeNote(CREATED.slice(0, 4)), undefined)
    // Put together from the texts in the program and the vendor's documentation; not seen live.
    const branch = 'Branch fix/login is not on GitHub as of the last fetch, so the cloud session starts from the default branch, main.'
    assert.equal(claudeCodeNote([...CREATED.slice(0, 4), branch, 'PS C:\\work>']), branch)
    assert.equal(claudeCodeNote([...CREATED.slice(0, 4), branch.slice(0, 60), branch.slice(60), 'PS C:\\work>']), branch, 'cut into rows')
    assert.equal(claudeCodeNote(['Created cloud session: Branch x is not on GitHub']), undefined, 'a title')
  })
})

describe('prompts for the person', () => {
  it('are found by their wording', () => {
    // The first two are recorded.
    for (const row of ['Trust this folder?', 'Choose the text style that looks best with your terminal', 'Do you trust the contents of this project?', 'Please sign in to continue', 'Accept the Terms of Service', 'Choose your plan']) {
      assert.equal(asksPerson([SHELL, ` ${row}`], 'do it'), row)
    }
  })

  it('are not found in the person\'s own text, which the screen repeats', () => {
    const asked = 'fix: Please sign in to continue is shown twice, and do you trust it?'
    assert.equal(asksPerson([SHELL, `> ${asked}`], asked), undefined)
    assert.equal(asksPerson([SHELL, '> fix: Please sign in to continue is', '  shown twice, and do you trust it?'], asked), undefined, 'cut into rows')
    assert.equal(asksPerson([SHELL, `> ${asked}`, 'Do you trust this folder?'], asked), 'Do you trust this folder?')
  })

  it('are not found in ordinary output', () => {
    assert.equal(asksPerson([SHELL, 'Windows PowerShell', 'Created cloud session: log in page fix', ''], 'do it'), undefined)
  })
})

describe('a menu at the end of the screen', () => {
  const START = [SHELL, STARTS]
  // Recorded in Orca by the coordinator, in a Git repository that is not on GitHub.
  const ABOUT = [
    'Upload this repository to Anthropic?',
    'D:\\work\\project',
    "This cloud session isn't starting from GitHub, so Claude Code would upload your local repository instead, including",
    'unpushed commits and uncommitted changes to tracked files.'
  ]
  const KEYS = 'enter to confirm · esc to cancel'
  const UPLOAD = [...ABOUT, "❯ No, don't start the session", "  Yes, upload it and don't ask again for this repository", KEYS]
  const cut = (rows: readonly string[], width: number): string[] => rows.flatMap((row) => row.match(new RegExp(`.{1,${width}}`, 'g')) ?? [])

  it('waits for the person, who is shown what it asks', () => {
    assert.equal(asksPerson([...START, ...UPLOAD], 'do it'), ABOUT[0])
    assert.equal(asksPerson([...START, ...ABOUT, "  No, don't start the session", "❯ Yes, upload it and don't ask again for this repository", KEYS, ''], 'do it'), ABOUT[0], 'the other option is marked')
    for (const width of [40, 60, 100]) assert.equal(asksPerson(cut([...START, ...UPLOAD], width), 'do it'), ABOUT[0], `${width} columns`)
    assert.equal(asksPerson(cut([...START, ...UPLOAD], 28), 'do it'), 'Upload this repository to An', 'its row was cut')
  })

  it('does so also when nobody has seen that question before', () => {
    const TITLE = 'Pick an environment for this session'
    for (const keys of ['enter to confirm', 'esc to cancel', 'Enter to select · ↑/↓ to navigate · Esc to go back', 'Press Enter to continue or Esc to exit', '↑/↓ Navigate · enter Select · esc Skip', '(esc to cancel)']) {
      for (const pad of ['', ' ', '   ']) {
        const menu = [TITLE, '  Default', '❯ Other', '  None', keys].map((row) => pad + row)
        assert.equal(asksPerson([...START, 'Checking the repository...', ...menu], 'do it'), TITLE, keys)
      }
    }
    assert.equal(asksPerson([...START, 'Is this right?', 'All files are sent.', '❯ Yes', '  No', KEYS], 'do it'), 'Is this right?', 'the question, not what is said about it')
    assert.equal(asksPerson([...START, 'Is this right?', '❯ Yes', KEYS, TITLE, '❯ Default', KEYS], 'do it'), TITLE, 'not the question before it')
    assert.equal(asksPerson([...START, '❯ Yes', '  No', KEYS], 'do it'), '❯ Yes', 'it says nothing else')
    assert.equal(asksPerson([...START, TITLE, '❯ Default', '  Other', 'enter to select · esc', ' to cancel'], 'do it'), TITLE, 'the row with its keys was cut')
  })

  it('is not one that has been answered, or something else', () => {
    for (const [what, rows] of Object.entries({
      'it goes on': [...UPLOAD, 'Uploading the repository…'],
      'it goes on, and can be stopped': [...UPLOAD.slice(0, -1), 'Uploading the repository… (esc to cancel)'],
      'it goes on under its keys': [...UPLOAD, 'Uploading the repository… (esc to cancel)'],
      'nothing is marked': [...ABOUT, KEYS],
      'no keys': ['Pick one', '❯ Default', '  Other'],
      'keys in a sentence': ['❯ Default', 'Now press enter to confirm what you have chosen before.']
    })) assert.equal(asksPerson([...START, ...rows], 'do it'), undefined, what)
    assert.equal(asksPerson(["❯ /bin/sh -c 'cd \"$1\" && exec node run.cjs' sh '/home/<user>/runs/t-1'", STARTS, 'esc to cancel'], 'do it'), undefined, 'the prompt of a shell')
    assert.equal(asksPerson([...START, '> do it', 'enter to send · esc to cancel'], 'do it'), undefined, 'what the person has asked')
    assert.equal(asksPerson([...START, '> and a test for it', 'esc to cancel'], 'do it'), undefined, 'what the person has asked after that, with the key that stops the work')
  })

  it('is not one in the person\'s own text, which the screen repeats', () => {
    const asked = ['Add a test for this screen:', ...UPLOAD].join('\n')
    for (const width of [60, 200]) {
      const rows = cut(asked.split('\n'), width).map((row, i) => (i === 0 ? `> ${row}` : `  ${row}`))
      assert.equal(asksPerson([...START, ...rows], asked), undefined, `${width} columns`)
      assert.equal(asksPerson([...START, ...rows, 'Pick one', '❯ Yes', KEYS], asked), 'Pick one', 'a real one under it')
    }
    assert.equal(asksPerson([...START, 'Pick one', '❯ No', '  Yes', KEYS], `Now confirm: No. ${KEYS}`), 'Pick one', 'the text has some of the same words')
    assert.equal(asksPerson([...START, ...UPLOAD], `Translate this option:\n${UPLOAD[4]}`), ABOUT[0], 'the text has one of its options')
  })
})

describe('a Claude CLI that has started nothing', () => {
  // From the program of 2.1.357: the answer No, and a terminal in which it cannot ask. How it prints them was not seen.
  const NO = 'Nothing was uploaded and no cloud session was started.'
  const CANNOT = "Nothing was uploaded and no cloud session was started: Claude Code can't ask here whether to upload your repository. Run this command in an interactive terminal and answer Yes."
  const said = (rows: readonly string[], own = 'do it') => claudeStartedNothing(atEnd([SHELL, STARTS, ...rows, ENDED, 'PS C:\\work>']), own)

  it('says so itself', () => {
    for (const text of [NO, CANNOT]) {
      assert.equal(said([text]), text)
      assert.equal(said(['❯ No, don\'t start the session', 'enter to confirm · esc to cancel', `Error: ${text}`, '']), `Error: ${text}`)
      for (const width of [30, 53, 80]) assert.equal(said(text.match(new RegExp(`.{1,${width}}`, 'g'))!)?.replace(/\s/g, ''), text.replace(/\s/g, ''), `${width} columns`)
    }
  })

  it('is known by these words only, and only as its own', () => {
    for (const rows of [
      ['Error: no network'],
      ['Nothing was uploaded.'],
      [`Created cloud session: ${NO}`],
      [NO, 'View: https://claude.ai/code/session_EXAMPLE1'],
      [NO, 'Resume with: claude --teleport session_EXAMPLE1']
    ]) assert.equal(said(rows), undefined, rows.join(' / '))
    assert.equal(said([NO], `fix the message "${NO}"`), undefined, 'the words of the task')
    assert.equal(claudeStartedNothing([SHELL, NO, STARTS], 'do it'), undefined, 'from before its start')
    assert.equal(claudeStartedNothing(atEnd([SHELL, STARTS, NO]), 'do it'), undefined, 'it has not ended')
  })
})

it('the last words of a CLI are what it wrote itself, whatever the shell looks like', () => {
  const words = (...rows: string[]) => lastWords(atEnd([SHELL, ...rows, 'me@BOX MINGW64 /d/work (main)', '$']))
  assert.equal(words(STARTS, 'Error: no network', '', ENDED), 'Error: no network')
  assert.equal(words(STARTS, 'Error: no network >', ENDED), 'Error: no network >')
  assert.equal(words(STARTS, ENDED), undefined, 'it wrote nothing')
  assert.equal(words(STARTS, 'Error: no network'), undefined, 'the launcher did not see the end')
  assert.equal(words('runs/t-1/run.cjs"', ENDED), undefined, 'its start is not there')
})

it('an address that the terminal has cut into two rows is not kept in part', () => {
  const whole = 'jane.doe@example.com'
  for (let at = 1; at < whole.length; at++) {
    const [first, second] = [whole.slice(0, at), whole.slice(at)]
    assert.equal(asksPerson(['', `Please sign in to continue as ${first}`, `${second} or choose another`], 'do it'), 'Please sign in to continue as <e-mail>')
    assert.equal(lastWords(atEnd([STARTS, `Error: no access for ${first}`, `${second} here`, ENDED])), '<e-mail> here')
  }
  assert.equal(asksPerson(['Please sign in to continue: jane@box'], 'do it'), 'Please sign in to continue: <e-mail>', 'nor the name of the computer')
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
  const ID = '01234567-89ab-4cde-8f01-23456789abcd'
  const PRINTED = ['Resume with --remote-agent -c (or command below):', `agy --remote-agent --conversation=${ID}`]
  // Recorded, but for our own last line
  const EXITED = [...FINISHED.slice(0, -1), ...PRINTED, ENDED, 'PS C:\\work>']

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
    assert.equal(agyReply([...HEADER, ...ASKED, ...BOX], PROMPT), '')
    const long = [...Array.from({ length: 396 }, (_, i) => `  row ${i}`), ...BOX]
    assert.equal(agyReply(long, PROMPT), '', 'the start of the answer is above the rows that can be read')
    for (const other of [QUESTION, [SHELL], []]) assert.equal(agyReply(other, PROMPT), undefined, 'not its usual screen')
  })

  it('asks for something where its input box should be, or before it has begun', () => {
    const signIn = [...HEADER, 'Please sign in to continue']
    for (const begun of [true, false]) for (const resumed of [true, false]) assert.equal(agyAsks(signIn, PROMPT, { begun, resumed }), 'Please sign in to continue')
    const answer = [...HEADER, ...ASKED, '  Accept the terms of service on that page.', ...BOX]
    assert.equal(agyAsks(answer, PROMPT, { begun: true, resumed: false }), undefined, 'words of an answer')
    assert.equal(agyAsks([...signIn, ...BOX], PROMPT, { begun: false, resumed: false }), 'Please sign in to continue', 'no answer can be there yet')
  })

  it('waits with a menu that nobody has seen before only until it has begun: later the person can open one', () => {
    const menu = [...HEADER, 'Pick a project', '> 1. Default', '  2. Other', '↑/↓ Navigate · enter Select · esc Skip', 'esc to cancel                 remote · CLI Project (<host>)']
    assert.equal(agyAsks(menu, PROMPT, { begun: false, resumed: false }), 'Pick a project')
    for (const how of [{ begun: false, resumed: true }, { begun: true, resumed: false }]) assert.equal(agyAsks(menu, PROMPT, how), undefined)
    for (const rows of [WORKING, FINISHED, [...HEADER, ...ASKED, 'esc to cancel']]) assert.equal(agyAsks(rows, PROMPT, { begun: false, resumed: false }), undefined, 'its usual screen')
  })

  it('does not wait because the text of the task holds a line with the mark of a menu', () => {
    const asked = 'Why does this fail?\n❯ npm test --workspace=server\nError: no such file'
    const how = { begun: false, resumed: false }
    for (const width of [24, 80]) {
      const text = asked.split('\n').flatMap((row, i) => `${i === 0 ? '>' : ' '} ${row}`.match(new RegExp(`.{1,${width}}`, 'g'))!)
      const working = [...HEADER, ...text, ...WORKING.slice(HEADER.length + ASKED.length)]
      assert.equal(agyAsks(working, asked, how), undefined, `${width} columns`)
      assert.equal(agyAsks([...working, 'Pick a project', '❯ Default', '  Other', 'esc to cancel'], asked, how), 'Pick a project', 'a real one under it')
    }
  })

  for (const how of [{ begun: false, resumed: true }, { begun: true, resumed: true }, { begun: true, resumed: false }]) {
    it(`asks for nothing with the words of its conversation, with or without its input box (${JSON.stringify(how)})`, () => {
      const old = [...HEADER, ...ASKED, "● Ran (grep -r 'terms of service' .)", '  Users who are not logged in see this page.']
      const MENU = [RULE, 'Configuration', '> Agent Mode', '  Theme', 'esc to close']
      for (const [what, rows] of [
        ['its input box is not there yet', old],
        ['a menu is in its place', [...old, ...MENU]],
        ['what was asked is above the rows that can be read', [old.at(-1)!, ...MENU]],
        ['the person has asked something else', [...HEADER, '> Why am I not logged in?', '  And where are the terms of service?', ...MENU]],
        ['the terminal was made smaller, and has cut the rows again', [...HEADER, '  Users who are', 'not logged in see this page.', ...MENU]]
      ] as const) {
        assert.equal(agyAsks(rows, PROMPT, how), undefined, what)
        assert.equal(agyAsks([...rows, ...BOX], PROMPT, how), undefined)
      }
      assert.equal(agyAsks([...old, 'Please sign in to continue'], PROMPT, how), 'Please sign in to continue', 'a real prompt under it')
      const choice = ['Do you trust this folder?', '> 1. Yes', '  2. No']
      for (const before of [HEADER, old]) assert.equal(agyAsks([...before, ...choice], PROMPT, how), 'Do you trust this folder?')
      assert.equal(agyAsks([...HEADER, ...choice, ...ASKED, ...BOX], PROMPT, how), undefined, 'a prompt that was answered long ago')
      assert.equal(agyAsks([...HEADER, ' Do you trust this folder?', ' > 1. Yes'], PROMPT, how), 'Do you trust this folder?')
    })
  }

  it('has an open question only while its box is at the bottom', () => {
    assert.deepEqual(agyQuestion(QUESTION), { question: 'Red or blue?' })
    for (const rows of [FINISHED, WORKING, ANSWERED, []]) assert.equal(agyQuestion(rows), undefined)
    assert.equal(agyQuestion([...QUESTION, ...Array.from({ length: 40 }, (_, i) => `  row ${i}`)]), undefined, 'scrolled away')
  })

  it('prints the id that can be resumed only when it exits', () => {
    const id = (rows: string[]) => agyResumeId(atEnd(rows))
    assert.equal(id(EXITED), ID)
    assert.equal(id(FINISHED), undefined)
    for (const width of [32, 36, 40, 48, 50]) {
      assert.equal(id(EXITED.flatMap((row) => row.match(new RegExp(`.{1,${width}}`, 'g')) ?? [])), ID, `${width} columns`)
    }
    assert.equal(id([PRINTED[1]!, ENDED]), undefined, 'without the line before it')
    assert.equal(id([PRINTED[0]!, 'agy --remote-agent --conversation=01234567-89ab', ENDED]), undefined, 'not complete')
  })

  it('an id is not taken from an answer, or from what the person started later', () => {
    const id = (rows: string[]) => agyResumeId(atEnd(rows))
    const inAnswer = [...HEADER, ...ASKED, ...PRINTED.map((r) => `  ${r}`), ...BOX.slice(0, 3)]
    assert.equal(id([...inAnswer, ENDED]), undefined, 'the CLI ended without printing one')
    assert.equal(id(inAnswer), undefined)
    const later = [...EXITED, 'PS C:\\work> agy --remote-agent', ...HEADER, '> something else', '  another answer', ...BOX.slice(0, 3), PRINTED[0]!, PRINTED[1]!.replace(/0/g, '1'), 'PS C:\\work>']
    assert.equal(id(later), ID)
    assert.equal(agyReply(atEnd(later), PROMPT), 'Linux\nd63ef75afc75')
    assert.deepEqual(atEnd(later.filter((r) => r !== ENDED)), [], 'the launcher did not see the end')
  })
})
