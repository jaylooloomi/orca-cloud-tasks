// The smoke test's way to Orca's terminals, with a stand-in for Orca's CLI.
import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { before, describe, it } from 'node:test'
import { ENDED } from '../src/core/screen.ts'
import { heard, tempDir, until, WINDOWS } from '../src/providers/fixtures/kit.ts'
import { terminalCommand } from '../src/providers/runs.ts'
import { OrcaTerminals } from './orca-terminals.mjs'

const option = (args, name) => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined)

describe('ending the CLI of Antigravity', () => {
  const RULE = '─'.repeat(60)
  const MENU = ['> /exit  Exit the CLI', '  ↑/↓ Navigate · enter Select · tab Complete', 'esc to cancel']

  /** Its screen as recorded (1.6.3). `sent` is what Enter has handed over: each line is a billed turn, or a command. */
  function screen({ box = '', width = 60, keys = true, above = ['● Ran (uname -s)', '  Linux'], arrives = () => ['', ''] } = {}) {
    const it = { box, sent: [], typed: '' }
    const rows = () => {
      if (it.box === null) return above
      const cut = `> ${it.box}`.match(new RegExp(`.{1,${width}}`, 'g')).map((r) => r.trimEnd())
      return [...above, RULE, ...cut, RULE, ...(it.box === '/exit' ? MENU : ['? for shortcuts                 remote'])]
    }
    const run = async (group, verb, ...args) => {
      if (verb === 'read') return { terminal: { tail: rows() } }
      const text = option(args, '--text') ?? ''
      it.typed += text
      if (keys && it.box !== null) {
        const [before, behind] = arrives(text)
        it.box += before
        for (const key of text) it.box = key === '\x7f' ? it.box.slice(0, -1) : it.box + key
        it.box += behind
      }
      if (args.includes('--enter')) it.sent.push(it.box), (it.box = '')
      return {}
    }
    return Object.assign(it, { exit: () => new OrcaTerminals({ run, every: 1, patience: 30 }).exit('term-1') })
  }

  it('types the command and presses Enter', async () => {
    const s = screen()
    await s.exit()
    assert.deepEqual(s.sent, ['/exit'])
  })

  it('takes away what lies in the input box: Enter would send it as a new turn', async () => {
    // Recorded. It cost a turn: an answer of the terminal, in front of the command.
    const s = screen({ box: '501;?:states=idle,working,done,blocked,error:kinds=permission,question,auth', width: 40 })
    await s.exit()
    assert.deepEqual(s.sent, ['/exit'])
  })

  it('looks again before Enter: something can arrive with the command, in front of it or behind it', async () => {
    for (const stray of [['0;rgb:ffff', ''], ['', '0;rgb:ffff']]) {
      const left = [stray]
      const s = screen({ arrives: (text) => (text === '/exit' && left.pop()) || ['', ''] })
      await s.exit()
      assert.deepEqual(s.sent, ['/exit'])
    }
  })

  it('does not press Enter when the box never holds the command alone', async () => {
    for (const how of [{ arrives: (text) => ['', text === '/exit' ? ' x' : ''] }, { box: 'left over', keys: false }]) {
      const s = screen(how)
      await assert.rejects(s.exit(), /Enter was not pressed/)
      assert.deepEqual(s.sent, [])
    }
  })

  it('types nothing where no input box is: when the CLI asks something, or has ended, or never came', async () => {
    const asks = [RULE, '> the task', '? Red or blue?', 'Question', RULE, 'Question 1/1: Red or blue?', '> 1. Red', '  2. Blue', '  ↑/↓ Navigate · enter Select · esc Skip']
    const ended = [RULE, '>', RULE, 'Resume with --remote-agent -c (or command below):', 'agy --remote-agent --conversation=01234567', ENDED, 'PS C:\\work>']
    for (const above of [asks, ended, ended.slice(0, 5), ['PS C:\\work>']]) {
      const s = screen({ box: null, above })
      await assert.rejects(s.exit(), /no input box/)
      assert.deepEqual([s.sent, s.typed], [[], ''])
    }
  })
})

describe('a Claude profile that was named', () => {
  /** Orca runs `create --command` in a shell, and `send` types into it. The account that is selected in Orca is another one. */
  function orca(dir, over = (command) => command) {
    const typed = []
    let child
    const run = async (group, verb, ...args) => {
      if (verb === 'create') {
        const env = { ...process.env, CLAUDE_CONFIG_DIR: 'C:\\selected-in-orca' }
        child = heard('shell', spawn(over(option(args, '--command')), { cwd: dir, env, shell: true, stdio: ['pipe', 'ignore', 'pipe'], windowsHide: true }))
        return { terminal: { handle: 'term-1' } }
      }
      if (option(args, '--text')) typed.push(option(args, '--text')), child.stdin.write(typed.at(-1))
      if (args.includes('--enter')) child.stdin.write('\r\n')
      if (verb === 'close') child.stdin.end()
      return {}
    }
    // Ends the shell even when the test fails before closeAll, so a failed wait cannot leave it for the cleanup hook.
    return { run, typed, stop: () => child?.kill() }
  }
  const windows = { skip: !WINDOWS && 'Windows only' }
  // The first start of Windows PowerShell in a job is cold: measured in CI at 2.4 s on an idle runner and 4.2 s to 6.9 s
  // beside the other test files, which is most of the 10 s the wait below allows. This start is not timed; the wait
  // then measures the start that matters, 0.5 s in the same run (docs/reviews.md, 1.3.1 Windows CI).
  before(() => {
    spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', 'exit 0'], { windowsHide: true, timeout: 120_000 })
  }, windows)

  it('is what the launcher gets, whichever one is selected in Orca', windows, async () => {
    const dir = tempDir('profile-')
    const folder = join(dir, 'a profile', 'home')
    writeFileSync(join(dir, 'run.cjs'), `require('fs').writeFileSync(__dirname + '/seen.txt', String(process.env.CLAUDE_CONFIG_DIR))`)
    const { run, typed, stop } = orca(dir)
    const port = new OrcaTerminals({ run, profile: { folder, note: join(dir, 'note.txt') } })
    const command = terminalCommand(join(dir, 'run.cjs'))
    try {
      await port.create({ title: 't', command })
      await until(() => existsSync(join(dir, 'seen.txt')) && readFileSync(join(dir, 'seen.txt'), 'utf8') !== '', 'the launcher')
      await port.closeAll()
      assert.equal(readFileSync(join(dir, 'seen.txt'), 'utf8'), folder)
      assert.deepEqual(typed, [command])
    } finally {
      stop()
    }
  })

  it('is looked at before anything is started: when the terminal has another one, nothing is', windows, async () => {
    const dir = tempDir('profile-')
    const { run, typed } = orca(dir, () => `echo C:\\another>note.txt`)
    const port = new OrcaTerminals({ run, patience: 1000, profile: { folder: join(dir, 'home'), note: join(dir, 'note.txt') } })
    await assert.rejects(port.create({ title: 't', command: 'node run.cjs' }), /does not use the Claude profile/)
    await port.closeAll()
    assert.deepEqual(typed, [])
  })

  it('is refused when a shell could take a part of its path for something else', async () => {
    for (const folder of ['C:\\a"b', 'C:\\$x', 'relative\\home', "C:\\it's"]) {
      const port = new OrcaTerminals({ run: async () => assert.fail('nothing may be opened'), profile: { folder, note: 'C:\\note.txt' } })
      await assert.rejects(port.create({ title: 't', command: 'node run.cjs' }), /cannot be used/)
    }
  })
})
