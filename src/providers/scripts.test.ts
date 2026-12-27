// The generated scripts, run as files with fake CLIs. Nothing here needs a network or an account.
import assert from 'node:assert/strict'
import { spawn, spawnSync, type SpawnSyncOptions, type SpawnSyncReturns } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs'
import { uptime } from 'node:os'
import { delimiter, dirname, join, sep } from 'node:path'
import { describe, it } from 'node:test'
import { fileURLToPath } from 'node:url'
import { Worker } from 'node:worker_threads'
import { LaunchError } from '../core/provider'
import { ClaudeChecks } from './claude-check'
import type { CliSource } from './clis'
import { startArgs } from './codex'
import { CAN_COMPILE, ended, FakeTerminals, forwarded, heard, helpersSaid, nodeOnly, nodeShim, npmShim, outOfReach, plant, tempDir, TEST_CLIS, until, versionManager, WINDOWS, world, type World } from './fixtures/kit'
import type { Racer } from './fixtures/race'
import { quotePath, readRun, RunFolders, terminalCommand, type RunSpec } from './runs'
import { STATUSLINE_SCRIPT } from './scripts'

const TRICKY = `He said "hi" \`tick\` $(date) %PATH% ^& | < > ! 你好 it's\nline2 \\" \\\\ end\\`

function prepare(prompt: string | undefined, spec: Partial<RunSpec> = {}, base = tempDir(), clis: CliSource = TEST_CLIS) {
  const runs = new RunFolders(base, clis)
  const dir = runs.pathOf('task', 1)
  const script = runs.create(dir, { cli: 'claude', args: [], prompt: 'argument', prefix: '--cloud=', cwd: base, ...spec }, prompt)
  return { runs, dir, task: { id: 'task', runDir: dir }, script, view: () => readRun(dir, Date.now()) }
}
const start = (script: string, w: World, env: NodeJS.ProcessEnv = w.env): SpawnSyncReturns<string> =>
  spawnSync(process.execPath, [script], { env, encoding: 'utf8', timeout: 30_000 })

describe('the launcher', () => {
  it('checks text-only isolation again when a terminal finally starts the launcher', () => {
    const w = world()
    for (const change of ['hidden file', 'git parent', 'wrong cwd']) {
      const base = tempDir()
      const cwd = join(base, change === 'wrong cwd' ? 'project' : 'empty')
      mkdirSync(cwd)
      const { script, view } = prepare('should stay here', { textOnly: true, cwd }, base)
      if (change === 'hidden file') writeFileSync(join(cwd, '.local'), 'test')
      if (change === 'git parent') mkdirSync(join(base, '.git'))
      assert.equal(start(script, w).status, 4)
      assert.equal(view().notStarted?.code, 'launch_failed')
      assert.equal(w.calls().length, 0)
    }
  })

  it('records the folder of the Claude configuration for a Claude run, and for no other', () => {
    const w = world()
    const env = { ...w.env, CLAUDE_CONFIG_DIR: tempDir() }
    for (const [spec, recorded] of [
      [{ cli: 'claude' }, env.CLAUDE_CONFIG_DIR],
      [{ cli: 'codex', args: ['exec', '--skip-git-repo-check', '-'], prompt: 'stdin' }, undefined]
    ] as Array<[Partial<RunSpec>, string | undefined]>) {
      const { dir, script, view } = prepare('task text', spec)
      assert.equal(start(script, w, env).status, 0)
      assert.equal(view().launcher?.configDir, recorded)
      assert.equal(readFileSync(join(dir, 'events.jsonl'), 'utf8').includes('configDir'), recorded !== undefined)
    }
  })

  it("finds each CLI and Node in the folders of Orca's PATH when the shell of a chat has a reduced PATH", () => {
    // What a chat's shell gave the owner: a PATH with no npm, Volta or Node folder. Orca's PATH is in run.json.
    const w = world()
    const reduced = WINDOWS ? join(process.env.SystemRoot!, 'System32') : '/usr/bin:/bin'
    const orcaPath = [w.bin, nodeOnly()]
    const agySettings = join(tempDir(), 'settings.json')
    writeFileSync(agySettings, JSON.stringify({ statusLine: { type: 'command', command: `"${process.execPath}" -e 0` } }))
    w.signal('quit') // Antigravity waits for its window to be closed; the fake then ends.
    const cases: Array<[string, Partial<RunSpec>]> = [
      ['codex', { cli: 'codex', args: ['exec', '--skip-git-repo-check', '-'], prompt: 'stdin' }],
      ['claude', { cli: 'claude', args: [], prompt: 'argument', prefix: '--cloud=' }],
      ['agy', { cli: 'agy', args: ['--remote-agent', '--settings', agySettings], prompt: 'argument', prefix: '-i=' }]
    ]
    for (const [name, spec] of cases) {
      const { script, view } = prepare('task text', { ...spec, hostPath: orcaPath })
      const r = start(script, w, { ...w.env, PATH: reduced })
      assert.equal(r.status, 0, `${name}: ${r.stderr}`)
      const call = w.calls(name).at(-1)!
      assert.ok(call, `${name} was started`)
      for (const dir of orcaPath) assert.ok(call.path.split(delimiter).includes(dir), `${name} gets Orca's folders on its PATH`)
      assert.equal(view().exit?.code, 0)
    }
  })

  it("uses the CLI of the shell's own PATH, shim or not, before any program in Orca's folders", () => {
    const system = WINDOWS ? join(process.env.SystemRoot!, 'System32') : '/usr/bin:/bin'
    for (const kind of ['npm shim', 'shim that only a shell can start']) {
      const own = world(['codex'])
      if (kind !== 'npm shim') forwarded(own, 'codex')
      const host = world(['codex'])
      // A real program wins over a shim anywhere on one PATH. This one would fail: it is Node under another name.
      if (WINDOWS) copyFileSync(join(nodeOnly(), 'node.exe'), join(host.bin, 'codex.exe'))
      const { script, view } = prepare('task text', { cli: 'codex', args: ['exec', '--skip-git-repo-check', '-'], prompt: 'stdin', hostPath: [host.bin, nodeOnly()] })
      const r = start(script, own, { ...own.env, PATH: [own.bin, nodeOnly(), system].join(delimiter) })
      assert.equal(r.status, 0, `${kind}: ${r.stderr}`)
      assert.equal(own.calls('codex').length, 1, kind)
      assert.equal(view().exit?.code, 0, kind)
    }
  })

  it("takes a CLI from Orca's folders when the shell has only a shim that cannot carry the text", () => {
    const own = world(['claude'])
    const host = world(['claude'])
    if (!WINDOWS) return
    forwarded(own, 'claude')
    const { script } = prepare('task text', { cli: 'claude', hostPath: [host.bin, nodeOnly()] })
    const r = start(script, own, { ...own.env, PATH: [own.bin, nodeOnly()].join(delimiter) })
    assert.equal(r.status, 0, r.stderr)
    assert.equal(host.calls('claude').length, 1)
  })

  it('still refuses with cli_missing, and says nothing was sent, when neither PATH has the CLI', () => {
    const w = world()
    const reduced = WINDOWS ? join(process.env.SystemRoot!, 'System32') : '/usr/bin:/bin'
    for (const name of ['codex', 'claude', 'agy']) {
      const { script, view } = prepare('task text', { cli: name as RunSpec['cli'], args: [], prompt: 'argument', prefix: '--cloud=', hostPath: [nodeOnly()] })
      const r = start(script, w, { ...w.env, PATH: reduced })
      assert.equal(r.status, 4, name)
      assert.equal(view().notStarted?.code, 'cli_missing', name)
      assert.match(r.stderr, /Nothing was sent\./, name)
    }
    assert.equal(w.calls().length, 0)
  })

  it('hands the text over as one argument, character for character', () => {
    const w = world()
    for (const prompt of [TRICKY, '--dangerously-skip-permissions', '-p', '--help']) {
      const { script, dir, view } = prepare(prompt, {}, tempDir())
      const r = start(script, w)
      assert.equal(r.status, 0, r.stderr)
      assert.deepEqual(w.calls().at(-1)!.args, [`--cloud=${prompt}`])
      assert.deepEqual(readdirSync(dir).sort(), ['alive', 'events.jsonl', 'run.cjs', 'run.json', 'taken'], 'the text is gone')
      if (prompt.length > 10) assert.equal(readFileSync(join(dir, 'events.jsonl'), 'utf8').includes(prompt), false)
      assert.equal(view().exit?.code, 0)
    }
  })

  it('hands the text over on stdin, so that it is on no command line', () => {
    const w = world()
    const { script, dir } = prepare(TRICKY, { cli: 'codex', args: startArgs(), prompt: 'stdin' })
    assert.equal(start(script, w).status, 0)
    assert.equal(w.calls()[0]!.stdin, TRICKY)
    assert.deepEqual(w.calls()[0]!.args, startArgs())
    assert.match(readFileSync(join(dir, 'out.jsonl'), 'utf8'), /turn\.completed/)
  })

  it('sends at most once, also when its command runs again or twice at the same time', async () => {
    const w = world()
    const { script, view } = prepare('once')
    const runs = await Promise.all(
      Array.from({ length: 4 }, () => ended(heard('launcher', spawn(process.execPath, [script], { env: w.env, stdio: ['ignore', 'ignore', 'pipe'] }))))
    )
    assert.deepEqual(runs.sort(), [0, 3, 3, 3], `${runs.join()}${helpersSaid()}`)
    const again = start(script, w)
    assert.equal(again.status, 3)
    assert.match(again.stderr, /already started or withdrawn. Nothing was sent/)
    assert.equal(w.calls().length, 1)
    assert.equal(view().exit?.code, 0, 'the record of the first run is unchanged')
  })

  it('gives a text to one side only, when launchers and the plugin reach for it at the same moment', async () => {
    const base = tempDir()
    const runs = new RunFolders(base, TEST_CLIS)
    const rounds = 200
    for (let i = 1; i <= rounds; i++) runs.create(runs.pathOf('race', i), { cli: 'claude', args: [], prompt: 'argument', cwd: base }, 'x')
    const arrived = new Int32Array(new SharedArrayBuffer(4 * rounds))
    const sides = ['launcher', 'launcher', 'plugin', 'plugin'] as const
    const won = await Promise.all(
      sides.map((side) => new Promise<number[]>((resolve, reject) => {
        const workerData: Racer = { side, base, threads: sides.length, arrived }
        new Worker(new URL('./fixtures/race.ts', import.meta.url), { workerData }).once('message', resolve).once('error', reject)
      }))
    )
    const wrong = Array.from({ length: rounds }, (_, round) => {
      const started = won.filter((rounds, i) => sides[i] === 'launcher' && rounds.includes(round)).length
      // Both threads of the plugin may say so: a text that was taken back stays taken back.
      const takenBack = won.some((rounds, i) => sides[i] === 'plugin' && rounds.includes(round))
      return started + (takenBack ? 1 : 0)
    }).filter((winners) => winners !== 1)
    assert.deepEqual(wrong, [])
  })

  it('sends nothing after the text was taken back', () => {
    const w = world()
    const { runs, script, task } = prepare('x')
    assert.equal(runs.withdraw(task), true)
    assert.equal(start(script, w).status, 3)
    assert.equal(runs.withdraw(task), true, 'it stays taken back, also when the plugin asks again after a crash')
    assert.deepEqual(w.calls(), [])
  })

  it('sends nothing after the text was taken back before its folder was there', () => {
    const runs = new RunFolders(tempDir(), TEST_CLIS)
    const dir = runs.pathOf('task', 1)
    assert.equal(runs.withdraw({ id: 'task', runDir: dir }), true)
    assert.throws(() => runs.create(dir, { cli: 'claude', args: [], prompt: 'argument', cwd: runs.base }, 'x'), /EEXIST/)
    assert.deepEqual(readdirSync(dir), ['taken'])
    assert.deepEqual([runs.removeTask('task'), existsSync(dir)], [true, false])
  })

  it('starts no CLI whose task was removed a moment ago', () => {
    const w = world()
    const { runs, dir, task, script, view } = prepare('x', { cli: 'codex', args: startArgs(), prompt: 'stdin' })
    runs.stop(task)
    const r = spawnSync(process.execPath, [script, 'alone'], { env: w.env, encoding: 'utf8', timeout: 10_000 })
    assert.deepEqual([r.status, w.calls(), existsSync(join(dir, 'prompt.txt')), view().alive], [3, [], false, false], r.stderr)
  })

  it('and does not say so when the folder cannot be made', () => {
    const file = join(tempDir(), 'a file')
    writeFileSync(file, '')
    const runs = new RunFolders(file, TEST_CLIS)
    assert.equal(runs.withdraw({ id: 'task', runDir: runs.pathOf('task', 1) }), false)
  })

  it('and the text cannot be taken back after it was sent', () => {
    const { runs, script, task } = prepare('x')
    start(script, world())
    assert.equal(runs.withdraw(task), false)
  })

  it('refuses when the CLI or the folder is missing, and leaves no text behind', () => {
    const w = world([])
    const missing = prepare('x')
    assert.equal(start(missing.script, w).status, 4)
    assert.equal(missing.view().notStarted?.code, 'cli_missing')
    assert.equal(existsSync(join(missing.dir, 'prompt.txt')), false)
    const nowhere = prepare('x', { cwd: join(tempDir(), 'gone') })
    assert.equal(start(nowhere.script, world()).status, 4)
    assert.equal(nowhere.view().notStarted?.code, 'folder_missing')
  })

  it('says that nothing was sent only when there was something to send', () => {
    for (const [prompt, what] of [['x', 'a new task'], [undefined, 'a conversation that is opened again']] as const) {
      const { script } = prepare(prompt, { cli: 'agy', prompt: prompt ? 'argument' : 'none' })
      const { status, stderr } = start(script, world([]))
      assert.deepEqual([status, stderr.includes('"agy" command was not found'), stderr.includes('Nothing was sent')], [4, true, prompt !== undefined], what)
    }
  })

  it('does not take an error after the start of the CLI for a CLI that did not start', () => {
    // Node reports one when the CLI cannot be ended together with its terminal.
    const preload = join(tempDir(), 'late-error.cjs')
    writeFileSync(preload, `const cp = require('child_process'); const { spawn } = cp
      cp.spawn = (...args) => { const child = spawn(...args); child.on('spawn', () => child.emit('error', Object.assign(new Error('kill EPERM'), { code: 'EPERM' }))); return child }`)
    const { script, view } = prepare('x')
    const r = spawnSync(process.execPath, ['--require', preload, script], { env: world().env, encoding: 'utf8', timeout: 30_000 })
    assert.deepEqual([r.status, view().notStarted, view().exit?.code], [0, undefined, 0], r.stderr)
  })

  it('never starts a program that lies in the project folder', () => {
    const w = world([])
    const project = tempDir()
    for (const name of ['claude', 'claude.exe', 'claude.cmd', 'claude.bat']) writeFileSync(join(project, name), 'planted', { mode: 0o755 })
    const { script, view } = prepare('x', { cwd: project })
    const env = { ...w.env, PATH: `.${WINDOWS ? ';' : ':'}${w.env.PATH}` }
    const r = spawnSync(process.execPath, [script], { env, cwd: project, encoding: 'utf8' })
    assert.equal(r.status, 4, r.stderr)
    assert.equal(view().notStarted?.code, 'cli_missing')
  })

  it('gives the CLI no PATH that leads into the project, where it would find a "node" or a "git"', () => {
    const w = world()
    const { script } = prepare('x')
    const PATH = [join('node_modules', '.bin'), '.', w.env.PATH, '', '..'].join(delimiter)
    assert.equal(start(script, w, { ...w.env, PATH }).status, 0)
    assert.equal(w.calls()[0]!.path, w.env.PATH)
  })

  it('starts no CLI from outside the one folder that was named, wherever PATH leads', () => {
    const w = world()
    for (const [cli, prompt] of [['claude', 'argument'], ['agy', 'argument'], ['agy', 'none'], ['codex', 'stdin']] as const) {
      const { script, view } = prepare(prompt === 'none' ? undefined : 'x', { cli, prompt }, tempDir(), { within: tempDir() })
      const r = start(script, w)
      assert.equal(r.status, 4, r.stderr)
      assert.equal(view().notStarted?.code, 'launch_failed')
      assert.match(view().notStarted?.detail ?? '', /is not in the folder/)
    }
    assert.deepEqual(w.calls(), [])
  })

  it('needs to be told where CLIs may come from, and a test cannot say "installed"', () => {
    for (const make of [(c: CliSource) => new RunFolders(tempDir(), c), (c: CliSource) => new ClaudeChecks(c)]) {
      assert.throws(() => make('installed'), /a test must not/)
      for (const nothing of [undefined, {}, { within: 'relative' }, '']) assert.throws(() => make(nothing as CliSource), /say where/)
    }
  })

  it('records an exit code, and a CLI that was ended', async () => {
    const w = world()
    w.set('claude', { mode: 'no-session' })
    const failed = prepare('x')
    assert.equal(start(failed.script, w).status, 1)
    assert.equal(failed.view().exit?.code, 1)

    w.set('claude', { mode: 'trust' })
    const killed = prepare('x')
    const child = heard('launcher', spawn(process.execPath, [killed.script], { env: w.env, stdio: ['ignore', 'ignore', 'pipe'] }))
    await until(() => killed.view().alive, 'the launcher')
    child.kill('SIGKILL')
    await until(() => !killed.view().alive, 'the end')
    assert.equal(killed.view().exit, undefined)
    assert.ok(killed.view().goneAt)
    w.signal('go')
  })
})

describe('a launcher that runs, with an old sign of life', () => {
  const SECOND = 1000
  const HOUR = 3600 * SECOND
  const start = Date.parse('2026-01-01T00:00:00Z')

  function signed() {
    const dir = tempDir()
    writeFileSync(join(dir, 'events.jsonl'), `${JSON.stringify({ t: start, type: 'launcher', pid: process.pid, command: 'x', args: [] })}\n`)
    writeFileSync(join(dir, 'alive'), '')
    return {
      sign: (at: number) => utimesSync(join(dir, 'alive'), new Date(at), new Date(at)),
      look: (at: number): string => {
        const { alive, unsure, goneAt } = readRun(dir, at)
        return `${alive ? 'alive' : 'gone'}${unsure ? ', unsure' : ''}${goneAt === undefined ? '' : ` since ${goneAt - start}`}`
      }
    }
  }

  // After a sleep of the computer, or when its clock was moved, the next sign is seconds away.
  for (const [how, after] of [['the computer slept', HOUR], ['the clock was set back', -HOUR]] as const) {
    it(`may still run when ${how}: the next sign tells`, () => {
      const { sign, look } = signed()
      sign(start)
      assert.equal(look(start + 20 * SECOND), 'alive')
      const wake = start + after
      assert.equal(look(wake), 'alive, unsure')
      assert.equal(look(wake + 20 * SECOND), 'alive, unsure')
      sign(wake + 21 * SECOND)
      assert.equal(look(wake + 22 * SECOND), 'alive')
    })

    it(`is gone when ${how} and no other sign follows: its process id belongs to another program`, () => {
      const { sign, look } = signed()
      sign(start)
      const wake = start + after
      assert.equal(look(wake), 'alive, unsure')
      for (const later of [30, 60, 3600]) assert.equal(look(wake + later * SECOND), 'gone since 0')
    })
  }
})

describe('finding the CLI on Windows', { skip: WINDOWS ? false : 'Windows only' }, () => {
  const put = (dir: string, name: string, text: string): string => {
    mkdirSync(dirname(join(dir, name)), { recursive: true })
    writeFileSync(join(dir, name), text)
    return join(dir, name)
  }
  const fake = (name = 'claude') => `process.env.FAKE_NAME='${name}';require(${JSON.stringify(join(import.meta.dirname, 'fixtures', 'fake-cli.cjs'))})`

  it('follows npm, pnpm and forwarding .cmd files to the program itself', () => {
    const shims: Record<string, (dir: string) => string> = {
      npm: () => npmShim('pkg\\cli.js'),
      pnpm: () => '@SETLOCAL\r\n@IF EXIST "%~dp0\\node.exe" (\r\n  "%~dp0\\node.exe"  "%~dp0\\pkg\\cli.js" %*\r\n) ELSE (\r\n  @SET PATHEXT=%PATHEXT:;.JS;=;%\r\n  node  "%~dp0\\pkg\\cli.js" %*\r\n)\r\n',
      forwarder: (dir) => `@"${dir}\\pkg\\cli.js" %*\r\n`,
      'no extension': () => '@node "%~dp0\\pkg\\cli" %*\r\n'
    }
    for (const [kind, shim] of Object.entries(shims)) {
      const w = world([])
      put(w.bin, kind === 'no extension' ? 'pkg/cli' : 'pkg/cli.js', `#!/usr/bin/env node\n${fake()}`)
      put(w.bin, 'claude.cmd', shim(w.bin))
      const { script } = prepare(TRICKY)
      const r = start(script, w)
      assert.equal(r.status, 0, `${kind}: ${r.stderr}`)
      assert.deepEqual(w.calls().at(-1)?.args, [`--cloud=${TRICKY}`], kind)
    }
  })

  it('prefers a real program later on PATH to a shim', () => {
    const w = world(['claude'])
    const native = tempDir()
    // node.exe stands for the vendor's program: with "--cloud=x" it ends with an error of its own.
    writeFileSync(join(native, 'claude.exe'), readFileSync(process.execPath))
    const { script, view } = prepare('x')
    start(script, w, { ...w.env, PATH: `${w.env.PATH};${native}` })
    assert.equal(view().launcher?.command, join(native, 'claude.exe'))
    assert.deepEqual(w.calls(), [])
  })

  it('refuses a shim that needs a shell for task text, and uses it for Codex, whose arguments are constants', () => {
    const w = world()
    for (const name of ['claude', 'codex']) forwarded(w, name)
    const claude = prepare('x & calc')
    assert.equal(start(claude.script, w).status, 4)
    assert.deepEqual(claude.view().notStarted, { code: 'cli_shim', detail: join(w.bin, 'claude.cmd') })
    const codex = prepare(TRICKY, { cli: 'codex', args: startArgs(), prompt: 'stdin' })
    const r = start(codex.script, w)
    assert.equal(r.status, 0, r.stderr)
    assert.equal(w.calls('codex')[0]?.stdin, TRICKY)
    const unsafe = prepare('x', { cli: 'codex', args: ['exec', '--env', 'a&calc', '-'], prompt: 'stdin' })
    assert.equal(start(unsafe.script, w).status, 4, 'an argument that a shell would read')
  })

  it('starts nothing that lies in the project folder, where cmd.exe would look first', () => {
    const w = world()
    forwarded(w, 'codex')
    const project = tempDir('project-')
    const planted = plant(project, 'codex', 'forward', 'node')
    const { script } = prepare(TRICKY, { cli: 'codex', args: startArgs(), prompt: 'stdin', cwd: project })
    start(script, w)
    assert.deepEqual(planted.ran(), [])
    assert.equal(w.calls('codex')[0]?.stdin, TRICKY)
  })

  it('nor does a CLI that is a program and starts another one through cmd.exe', { skip: !CAN_COMPILE && 'no C# compiler here' }, () => {
    const w = world()
    forwarded(w, 'claude')
    copyFileSync(join(nodeShim(), 'node.exe'), join(w.bin, 'claude.exe'))
    const project = tempDir('project-')
    const planted = plant(project, 'forward')
    const { script } = prepare('x', { cwd: project })
    // What it starts is not the point here, only where it was found.
    start(script, w, { ...w.env, STARTS: 'forward', WINDOW_LOG: join(w.dir, 'windows.txt') })
    assert.deepEqual(planted.ran(), [])
  })
})

describe('the terminal command', () => {
  const system = (...names: string[]): string => join(process.env.SystemRoot ?? '', 'System32', ...names)
  const BASH = 'C:\\Program Files\\Git\\bin\\bash.exe'
  /** The shells that Orca can use, with the way to hand each of them one line. */
  const SHELLS: Array<[string, (line: string) => [string, string[], SpawnSyncOptions?], (string | false)?]> = WINDOWS
    ? [
        ['PowerShell 5.1', (line) => [system('WindowsPowerShell', 'v1.0', 'powershell.exe'), ['-NoProfile', '-NonInteractive', '-Command', line]]],
        ['cmd.exe', (line) => [system('cmd.exe'), ['/d', '/s', '/c', `"${line}"`], { windowsVerbatimArguments: true }]],
        ['Git Bash', (line) => [BASH, ['--noprofile', '--norc', '-c', line]], !existsSync(BASH) && 'Git Bash is not installed here']
      ]
    : [
        ['sh', (line) => ['/bin/sh', ['-c', line]]],
        ['bash', (line) => ['/bin/bash', ['--noprofile', '--norc', '-c', line]]],
        ...(process.platform === 'darwin' ? [['zsh', (line: string) => ['/bin/zsh', ['-f', '-c', line]]] as (typeof SHELLS)[number]] : [])
      ]
  /** Every kind of character that a path may hold and that is not refused. */
  const FOLDER = WINDOWS ? "it's 王 (1) {b} #[c] @=,+~-_. \u201f " : `it's 王 "q" $(x) \`y\` %z% !&|;<>*?\\ `

  /**
   * Runs the command as the terminal does: in the project, with a shell that shows what it does by default.
   * PATH begins with two places in the project, as in some people's profiles.
   */
  function inProject(shell: (typeof SHELLS)[number][1], w: World, launcher: 'there' | 'gone' = 'there') {
    const project = tempDir('project-')
    const bin = join(project, 'node_modules', '.bin')
    mkdirSync(bin, { recursive: true })
    // PowerShell looks for a program first and only then loads its own Set-Location, also for the last of these.
    const cmdlets = ['Import-Module', 'Set-Location', 'Get-Location', 'Microsoft.PowerShell.Management\\Set-Location']
    const planted = [project, bin].map((folder) => plant(folder, 'node', 'powershell', 'sh', 'claude', ...cmdlets))
    const env = { ...w.env, PATH: [join('.', 'node_modules', '.bin'), '', w.env.PATH].join(delimiter) }
    const { runs, script } = prepare(TRICKY, { cwd: project }, tempDir(FOLDER))
    if (launcher === 'gone') assert.equal(runs.removeTask('task'), true)
    const line = terminalCommand(script)
    assert.equal(line.includes('tick'), false, 'the task text is not in it')
    const [program, args, more] = shell(line)
    const r = spawnSync(program, args, { cwd: project, env, encoding: 'utf8', timeout: 30_000, ...more })
    // A shell goes to the launcher's folder first. The CLI must not be told that folder.
    if (!WINDOWS) for (const call of w.calls()) assert.deepEqual([call.cwd, call.pwd], [project, project])
    return { ran: planted.flatMap((p) => p.ran()), sent: w.calls().map((c) => c.args), said: `${r.stdout}${r.stderr}` }
  }

  for (const [name, shell, skip] of SHELLS) {
    it(`works in ${name}, and runs nothing that lies in the project`, { skip }, () => {
      const { ran, sent, said } = inProject(shell, world())
      assert.deepEqual([ran, sent], [[], [[`--cloud=${TRICKY}`]]], said)
    })

    it(`works in ${name} with a "node" that looks for the real one through cmd.exe`, { skip: skip || (WINDOWS ? !CAN_COMPILE && 'no C# compiler here' : 'Windows only') }, () => {
      const w = world()
      versionManager(w, { STARTS: 'node', PATH_FIRST: nodeOnly() })
      const { ran, sent, said } = inProject(shell, w)
      assert.deepEqual([ran, sent], [[], [[`--cloud=${TRICKY}`]]], said)
    })
  }

  it('starts nothing at all when the folder of the launcher is gone', () => {
    for (const [, shell, skip] of SHELLS) {
      if (skip) continue
      const { ran, sent } = inProject(shell, world(), 'gone')
      assert.deepEqual([ran, sent], [[], []])
    }
  })

  it('is refused for a path that a shell would still interpret', () => {
    // PowerShell ends a string at these quotes too. They are all that its own parser takes for one, of every
    // character there is (tried with 5.1). The folder in the second line ran a command in the review.
    const quotes = ['\u2018', '\u2019', '\u201a', '\u201b', '\u201c', '\u201d', '\u201e'].map((q) => `C:\\a${q}b`)
    const review = 'C:\\a\u201d,(Set-Content -Path marker.txt -Value PWNED),\u201cb'
    for (const bad of ['C:\\a"b', 'C:\\a`b', 'C:\\a$b', 'C:\\a%b%', 'C:\\a&b', 'C:\\a!b', 'C:\\a\nb', ...quotes, review]) {
      for (const make of [quotePath, terminalCommand]) {
        assert.throws(() => make(bad, 'win32'), (err: LaunchError) => err.reason?.code === 'unsafe_path', JSON.stringify(bad))
      }
    }
    assert.throws(() => quotePath('/a\nb', 'linux'))
    assert.equal(quotePath("/a'b $x", 'linux'), `'/a'\\''b $x'`)
    assert.equal(quotePath("C:\\it's\\b", 'win32'), `"C:/it's/b"`)
  })
})

describe('run folders', () => {
  it('are private and never reused', () => {
    const { runs, dir } = prepare('x')
    if (!WINDOWS) {
      const mode = (p: string) => (spawnSync('sh', ['-c', `ls -ld "${p}"`], { encoding: 'utf8' }).stdout.slice(0, 10))
      assert.equal(mode(dir), 'drwx------')
      assert.equal(mode(join(dir, 'prompt.txt')), '-rw-------')
    }
    assert.throws(() => runs.create(dir, { cli: 'claude', args: [], prompt: 'none', cwd: dir }), /EEXIST/)
    assert.throws(() => runs.pathOf('../x', 1))
  })

  it('are deleted for one task, with all its turns, and for no other', () => {
    const base = tempDir()
    const runs = new RunFolders(base, TEST_CLIS)
    const make = (id: string, turn: number, resume?: string): void => {
      runs.create(runs.pathOf(id, turn, resume), { cli: 'claude', args: [], prompt: 'none', cwd: base })
    }
    assert.equal(runs.removeTask('a'), true, 'nothing there yet')
    make('a', 1)
    make('a', 2)
    make('a', 2, 'k3')
    make('ab', 1)
    make('a-b', 1)
    const outside = tempDir()
    writeFileSync(join(outside, 'keep.txt'), 'x')
    // A link is not a run folder, whatever its name is.
    symlinkSync(outside, join(runs.runs, 'a-3'), 'junction')
    for (const name of ['a-x', 'a-1 copy', 'something else']) mkdirSync(join(runs.runs, name))
    for (const id of ['', '..', '.', '*', '../runs']) runs.removeTask(id)
    assert.equal(runs.removeTask('a'), false, 'the link is left')
    assert.deepEqual(readdirSync(runs.runs).sort(), ['a-1 copy', 'a-3', 'a-b-1', 'a-x', 'ab-1', 'something else'])
    assert.ok(existsSync(join(outside, 'keep.txt')))
  })

  it('are deleted whatever letters their path holds', () => {
    // rmSync of Node 24.13 for Windows deletes nothing there and says nothing, or ends the whole process.
    for (const name of ['é', '王小明']) {
      const { runs, dir } = prepare('x', {}, tempDir(name))
      assert.equal(runs.removeTask('task'), true)
      assert.equal(existsSync(dir), false, name)
    }
  })

  it('are kept after a CLI could not be ended, also when its launcher is gone, until the computer was started again', () => {
    const { runs, dir } = prepare('x')
    const gone = spawnSync(process.execPath, ['-e', '']).pid
    const started = Date.now() - uptime() * 1000
    for (const [t, more, deleted] of [[Date.now(), [], false], [Date.now(), [{ t: Date.now(), type: 'stopped' }], true], [started - 60_000, [], true]] as const) {
      mkdirSync(dir, { recursive: true })
      const rows = [{ t: t - 1000, type: 'launcher', pid: gone, command: 'codex', args: [] }, { t, type: 'stop_failed' }, ...more]
      writeFileSync(join(dir, 'events.jsonl'), rows.map((row) => `${JSON.stringify(row)}\n`).join(''))
      assert.deepEqual([runs.removeTask('task'), existsSync(dir)], [deleted, !deleted])
    }
  })

  it('keeps a stop request with an unread launcher record and retries after unlock', { skip: !WINDOWS && 'Windows only' }, async () => {
    const { runs, dir, view } = prepare('x')
    const events = join(dir, 'events.jsonl')
    const stop = join(dir, 'stop')
    const launcher = JSON.stringify({ t: Date.now(), type: 'launcher', pid: process.pid, command: 'codex' }) + '\n'
    writeFileSync(events, launcher)
    writeFileSync(stop, '')
    const clean = () => [runs.removeTask('task'), existsSync(dir), existsSync(stop), existsSync(events)]
    const kept = [false, true, true, true]
    assert.deepEqual(clean(), kept)
    // Deny reads but permit deletion, so the lock itself cannot protect the stop file.
    const shell = join(process.env.SystemRoot!, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
    const lock = heard('lock', spawn(shell, ['-NoProfile', '-NonInteractive', '-Command',
      // Refused while the test itself is reading the file, so it tries again.
      "for ($i = 0; !$f -and $i -lt 1000; $i++) { try { $f = [IO.File]::Open($env:EVENT_FILE, 'Open', 'Read', 'Delete') } catch { if (!$i) { $e = $_.Exception.InnerException; [Console]::Error.WriteLine('refused: ' + $e.GetType().Name + ' ' + $e.HResult.ToString('X8')) }; Start-Sleep -Milliseconds 5 } }; try { [Console]::ReadLine() } finally { $f.Dispose() }"
    ], { windowsHide: true, env: { ...process.env, EVENT_FILE: events } }))
    try {
      await until(() => view().unread === true, 'the event file lock')
      assert.equal(view().alive, false)
      assert.deepEqual(clean(), kept)
    } finally {
      lock.stdin.end('\n')
      await ended(lock)
    }
    assert.equal(view().alive, true)
    assert.deepEqual(clean(), kept)
    writeFileSync(events, launcher + JSON.stringify({ t: Date.now(), type: 'stopped' }) + '\n')
    assert.deepEqual(clean(), [true, false, false, false])
    assert.equal(runs.removeTask('task'), true)
  })

  it('are kept while their launcher runs', async () => {
    const w = world()
    w.set('claude', { mode: 'trust' })
    const { runs, script, view } = prepare('x')
    const terminals = new FakeTerminals(w.env)
    await terminals.create({ workspaceId: 'w', title: 't', command: terminalCommand(script) })
    await until(() => view().alive, 'the launcher')
    assert.equal(runs.removeTask('task'), false)
    assert.equal(view().alive, true, 'its records are still there')
    w.signal('go')
    await until(() => runs.removeTask('task'), 'the end')
    assert.deepEqual(readdirSync(runs.runs), [])
  })
})

describe('the folder that a stored task names', () => {
  /** What a launcher leaves, in a folder that does not belong to the task. */
  const fill = (dir: string): string => {
    mkdirSync(dir, { recursive: true })
    const rows = [{ t: 1, type: 'launcher', pid: 1, command: 'x', args: [] }, { t: 2, type: 'exit', code: 0 }]
    writeFileSync(join(dir, 'events.jsonl'), rows.map((row) => `${JSON.stringify(row)}\n`).join(''))
    writeFileSync(join(dir, 'prompt.txt'), 'keep')
    return dir
  }
  /** Every file in there with its text. */
  const tree = (dir: string): string[] =>
    readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? tree(join(dir, e.name)) : e.isFile() ? `${join(dir, e.name)}: ${readFileSync(join(dir, e.name), 'utf8')}` : []))
  /** The path is neither read nor written, and no folder is made. */
  const refused = (runs: RunFolders, id: string, runDir: unknown): void => {
    const task = { id, runDir }
    assert.deepEqual([runs.dirOf(task), runs.withdraw(task), runs.read(task, Date.now())], [undefined, false, { alive: false, states: [], unread: true }], `${id} with ${String(runDir)}`)
    runs.stop(task)
  }

  it('is used only when it has the name of a run of this task and lies where all of them are', () => {
    const { runs, dir, task } = prepare('x')
    const outside = fill(tempDir())
    fill(join(outside, 'task-1'))
    fill(runs.base)
    fill(runs.pathOf('other', 1))
    fill(runs.pathOf('task-1', 1))
    const before = [...tree(runs.base), ...tree(outside)]
    const up = `${runs.runs}${sep}..`
    for (const path of [up, `${up}${sep}runs${sep}task-1`, `${runs.runs}${sep}other-1${sep}..${sep}task-1`, runs.runs, `${dir}${sep}`, join(dir, 'deeper')]) refused(runs, 'task', path)
    for (const path of [outside, join(outside, 'task-1'), join(outside, 'runs', 'task-1'), 'task-1', join('runs', 'task-1'), '', 5, null, { a: 1 }]) refused(runs, 'task', path)
    for (const name of ['other-1', 'desk-1', 'task-1-1', 'task-1 ', 'task-1.', 'task-1:x', 'task-12345', 'task-', 'task', 'task-1-r']) refused(runs, 'task', join(runs.runs, name))
    for (const id of ['task-1', '..', '', 'tas']) refused(runs, id, dir)
    assert.deepEqual([...tree(runs.base), ...tree(outside)], before)
    assert.deepEqual([runs.dirOf(task), runs.withdraw(task)], [dir, true], 'its own can still be used')
  })

  it('is not used when a link stands in its place, or in the place of the one with all of them', () => {
    // Windows allows links of the second kind only to some. The computers of CI may make them, and have to.
    for (const kind of WINDOWS ? (['junction', 'dir'] as const) : (['dir'] as const)) {
      const place = tempDir()
      const target = fill(join(place, 'task-1'))
      const before = tree(place)
      const { runs, dir } = prepare('x')
      assert.equal(runs.removeTask('task'), true)
      try {
        symlinkSync(target, dir, kind)
      } catch (err) {
        if (kind === 'junction' || process.env.CI || (err as NodeJS.ErrnoException).code !== 'EPERM') throw err
        continue
      }
      refused(runs, 'task', dir)
      assert.equal(runs.removeTask('task'), false)

      const all = new RunFolders(tempDir(), TEST_CLIS)
      for (const name of [all.runs, all.neutral]) symlinkSync(place, name, kind)
      refused(all, 'task', all.pathOf('task', 1))
      assert.equal(all.removeTask('task'), false)
      assert.throws(() => all.create(all.pathOf('task', 2), { cli: 'claude', args: [], prompt: 'none', cwd: place }), LaunchError)
      assert.throws(() => all.ensureNeutral(), LaunchError, 'nor does a CLI start behind one')
      assert.deepEqual([tree(place), readdirSync(place)], [before, ['task-1']])
    }
  })

  it('is neither taken for a wrong one nor used while nobody can tell what is there', () => {
    const { runs, dir, task } = prepare('x')
    const back = outOfReach(runs.base, ['lstatSync'])
    try {
      assert.equal(runs.access(task), 'out of sight')
      refused(runs, 'task', dir)
      assert.equal(runs.removeTask('task'), false)
      assert.throws(() => runs.create(runs.pathOf('task', 2), { cli: 'claude', args: [], prompt: 'none', cwd: runs.base }), (err: LaunchError) => err instanceof LaunchError && err.nothingStarted)
    } finally {
      back()
    }
    assert.deepEqual([runs.access(task), runs.access({ id: 'task' }), readdirSync(runs.runs), readdirSync(dir).includes('stop')], ['usable', 'usable', ['task-1'], false])
    assert.equal(runs.removeTask('task'), true)
  })

  it('counts as deleted only when that can be seen, and not while a drive is away', () => {
    const home = tempDir()
    const base = join(home, 'base')
    const runs = new RunFolders(base, TEST_CLIS)
    const task = { id: 'task', runDir: runs.pathOf('task', 1) }
    const seen = (what: string, expected: unknown[]): void => assert.deepEqual([runs.access(task), runs.read(task, Date.now()).unread, runs.removeTask('task')], expected, what)
    const deleted = ['usable', undefined, true]
    const away = ['out of sight', true, false]
    seen('the folder of the plugin', deleted)
    mkdirSync(base)
    seen('the one with all runs', deleted)
    mkdirSync(runs.runs)
    seen('its own', deleted)
    renameSync(home, `${home}-away`)
    seen('the drive with the home folder', away)
    renameSync(`${home}-away`, home)
    renameSync(base, join(home, 'moved'))
    symlinkSync(join(home, 'moved'), base, WINDOWS ? 'junction' : 'dir')
    seen('its own, behind a link', deleted)
    renameSync(join(home, 'moved'), join(home, 'away'))
    seen('the drive behind the link', away)
  })

  it('is the same one when Windows writes its path in another way', { skip: !WINDOWS && 'Windows only' }, () => {
    for (const write of [(p: string) => p.toUpperCase(), (p: string) => p.toLowerCase(), (p: string) => p.replaceAll('\\', '/')]) {
      const { runs, dir, script } = prepare('x')
      const task = { id: 'task', runDir: write(dir) }
      assert.deepEqual([runs.dirOf(task), runs.withdraw(task)], [dir, true])
      assert.equal(start(script, world()).status, 3, 'the text was taken back')
    }
  })
})

describe('the smoke test', () => {
  /** Its PATH holds stand-ins only, and everything it writes stays in `w`. */
  const smoke = (w: World, args: string[], env: NodeJS.ProcessEnv): Promise<{ code: number | null; out: string }> =>
    new Promise((resolve) => {
      const child = spawn(process.execPath, ['--import', 'tsx', 'scripts/smoke.mjs', '--provider', 'codex', ...args], {
        cwd: fileURLToPath(new URL('../..', import.meta.url)),
        env: { ...w.env, TEMP: w.dir, TMP: w.dir, TMPDIR: w.dir, ...env },
        windowsHide: true
      })
      let out = ''
      for (const s of [child.stdout, child.stderr]) s.setEncoding('utf8').on('data', (d: string) => (out += d))
      child.on('close', (code) => resolve({ code, out }))
    })

  it('starts installed CLIs only when it is told to, and never in a test', async () => {
    const w = world()
    const outside = { NODE_TEST_CONTEXT: undefined }
    const [untold, inTest, other] = await Promise.all([
      smoke(w, [], outside), smoke(w, ['--live'], { NODE_TEST_CONTEXT: 'child' }), smoke(w, ['--claude-profile', w.dir], { CLOUD_TASKS_CLIS_WITHIN: w.dir })
    ])
    assert.deepEqual([untold.code, inTest.code, other.code], [2, 1, 2], untold.out + inTest.out + other.out)
    assert.match(untold.out, /SKIPPED .*add --live/)
    assert.match(other.out, /SKIPPED .*--claude-profile needs --provider claude/)
    assert.match(inTest.out, /a test must not start installed CLIs/)
    assert.deepEqual(w.calls(), [])
  })

  it('is not passed by a reply that only repeats the task', async () => {
    const w = world()
    const { code, out } = await smoke(w, [], { CLOUD_TASKS_CLIS_WITHIN: w.dir })
    assert.equal(code, 1, out)
    assert.match(out, /DRY RUN codex: FAIL \(the reply lacks Linux and [0-9a-f]{12}: "ECHO:/)
    assert.equal(w.calls('codex').length, 1)
  })
})

describe('the status recorder', () => {
  const run = (dir: string, data: unknown): SpawnSyncReturns<string> =>
    spawnSync(process.execPath, [join(dir, 'statusline.cjs')], { input: typeof data === 'string' ? data : JSON.stringify(data), encoding: 'utf8' })
  const recorder = (): string => {
    const dir = tempDir()
    writeFileSync(join(dir, 'statusline.cjs'), STATUSLINE_SCRIPT)
    return dir
  }

  it('keeps only the named fields, without e-mail address, folders or titles', () => {
    const dir = recorder()
    const r = run(dir, {
      agent_state: 'working', conversation_id: 'c1', email: 'person@example.com', cwd: '/home/<user>/x', conversation_title: 'secret title',
      tool_confirmation_pending: true, pending_input_count: 2, task_count: 1, subagents: [{ name: 'secret', status: 'running' }], quota: { a: 1 }
    })
    assert.equal(r.stdout, '', 'the default status line stays as it is')
    const { t, s, ...row } = JSON.parse(readFileSync(join(dir, 'events.jsonl'), 'utf8')) as Record<string, unknown>
    assert.deepEqual(row, { type: 'state', state: 'working', conversation: 'c1', confirm: true })
    assert.ok(Number(s) <= Number(t))
  })

  it('survives bad data, and leaves out repetitions only when the file has become long', () => {
    const dir = recorder()
    const states = () => readRun(dir, Date.now()).states.map((r) => r.state)
    run(dir, 'not json')
    run(dir, { agent_state: 'x y\nz' })
    for (const agent_state of ['idle', 'idle']) run(dir, { agent_state })
    assert.deepEqual(states(), ['unnamed', 'idle', 'idle'])
    writeFileSync(join(dir, 'events.jsonl'), `${'x'.repeat(1_000_000)}\n{"t":1,"s":1,"type":"state","state":"idle"}\n`)
    for (const agent_state of ['idle', 'working', 'working']) run(dir, { agent_state })
    assert.deepEqual(states(), ['idle', 'working'])
  })

  it('keeps the newest state when a run before it is slower', async () => {
    const dir = recorder()
    const data = (agent_state: string): string => JSON.stringify({ agent_state, conversation_id: 'c1' })
    run(dir, data('working'))
    // This one starts now, and gets its data only after the next one has finished.
    const slow = heard('status line', spawn(process.execPath, [join(dir, 'statusline.cjs')], { stdio: ['pipe', 'ignore', 'pipe'] }))
    await new Promise((r) => setTimeout(r, 300))
    run(dir, data('working'))
    slow.stdin.end(data('idle'))
    await ended(slow)
    const newest = readRun(dir, Date.now()).states.sort((a, b) => a.s - b.s).at(-1)
    assert.equal(newest?.state, 'working', `${newest?.state}${helpersSaid()}`)
  })
})
