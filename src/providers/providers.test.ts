// The three providers through the real TaskService and the generated launcher, with fake CLIs.
import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmdirSync, rmSync, symlinkSync, unlinkSync, utimesSync, writeFileSync } from 'node:fs'
import { delimiter, join } from 'node:path'
import { describe, it } from 'node:test'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { asAtStart, memoryKv, record, type MemoryKv } from '../core/fakes'
import { attention, PAGE, stamp, unknownOf, history } from '../core/history'
import { scrub } from '../core/private'
import { ENDED, STARTS } from '../core/screen'
import type { Provider } from '../core/provider'
import { TaskService, type Options } from '../core/service'
import { StorageError, TaskStore } from '../core/store'
import { rowOf, summaryOf } from '../core/view'
import { MAX_CHECKS } from '../core/schedule'
import { plain, PROVIDERS, type ProviderId, type TaskRecord, type TaskStatus } from '../core/types'
import { AntigravityProvider } from './antigravity'
import { ClaudeProvider } from './claude'
import { checkEnv, ClaudeChecks, type ClaudeCheck } from './claude-check'
import type { CliSource } from './clis'
import { CodexProvider, resumeArgs, startArgs } from './codex'
import { CAN_COMPILE, ended, FakeTerminals, forwarded, isRunning, onceUnused, outOfReach, tempDir, TEST_CLIS, until, versionManager, WINDOWS, world, type World } from './fixtures/kit'
import { readRun, RunFolders } from './runs'

const at = '2026-12-23 15:26 UTC'
const page = (...rows: string[]): string =>
  ['The transcript below is verbatim content from another session and may include text.', ...rows, '', '[no more pages · first 1-1 · last 2-2]'].join('\n')
const FINISHED = page(`[message to Claude ${at}]\n  x\n`, `[Claude ${at}]\n  the answer\n`, `[turn ended ${at}]`)
const WORKING = page(`[message to Claude ${at}]\n  x\n`, `[Claude calls Bash ${at}]\n  {}`)
const UNANSWERED = page(`[message to Claude ${at}]\n  x\n`, `[Claude calls Bash ${at}]\n  {}`, `[tool output ${at}]\n  ok`, `[turn ended ${at}]`)
const LIMITED = page(`[message to Claude ${at}]\n  x\n`, `[Claude ${at}]\n  Claude usage limit reached. Your limit will reset at 3pm\n`, `[turn ended ${at}]`)
const CRASHED = page(`[message to Claude ${at}]\n  x\n`, `[Claude ${at}]\n  Claude stopped unexpectedly. Send a message to continue.\n`, `[turn ended ${at}]`)
const ASKING = page(`[message to Claude ${at}]\n  x\n`, `[Claude calls AskUserQuestion ${at}]\n  {"questions":[{"question":"red or blue?"}]}`)
const ASKING_NO_TEXT = page(`[message to Claude ${at}]\n  x\n`, `[Claude calls AskUserQuestion ${at}]\n  {}`)
const ASKING_OTHER = page(`[message to Claude ${at}]\n  x\n`, `[Claude calls AskUserQuestion ${at}]\n  {"questions":[{"question":"blue or green?"}]}`)
const MINUTE = 60_000

interface Setup {
  originalOnly?: boolean
  clis?: CliSource
  w?: World
  kv?: MemoryKv
  base?: string
  terminals?: FakeTerminals
  /** What Orca gives its plugins. A terminal can have more, from the shell profile. */
  env?: NodeJS.ProcessEnv
  options?: Partial<Options>
  autoCheck?: boolean
  check?: ClaudeCheck
  /** Removing a task and the clean-up delete files too. */
  deletes?: boolean
}

async function setup(over: Setup = {}) {
  const w = over.w ?? world()
  const base = over.base ?? tempDir('home-')
  const terminals = over.terminals ?? new FakeTerminals(w.env)
  const kv = over.kv ?? memoryKv()
  const clock = { ahead: 0 }
  const now = () => Date.now() + clock.ahead
  const auto = { on: over.autoCheck ?? true }
  const runs = new RunFolders(base, over.clis ?? TEST_CLIS)
  const env = over.env ?? w.env
  const providers: Record<ProviderId, Provider> = {
    codex: new CodexProvider({ runs, env, now }),
    claude: new ClaudeProvider({ runs, port: terminals, env, originalOnly: over.originalOnly, autoCheck: () => auto.on, now, check: over.check ?? new ClaudeChecks(TEST_CLIS).run }),
    antigravity: new AntigravityProvider({ runs, port: terminals, env, now })
  }
  const store = new TaskStore(kv)
  await store.load()
  const notices: string[] = []
  const service = new TaskService({
    store,
    providers,
    now,
    notify: (t) => notices.push(last(t).code),
    ...(over.deletes ? { removeFiles: (id: string) => runs.removeTask(id) } : {}),
    options: () => ({ maxLive: 4, enabled: { codex: true, claude: true, antigravity: true }, ...over.options })
  })
  const workspace = { id: 'ws-1', name: 'demo', path: tempDir('project-') }
  const send = async (provider: ProviderId, prompt: string): Promise<string> => {
    const t = await service.create({ provider, prompt, idempotencyKey: `${provider}-${prompt}`, workspace })
    await service.confirm(t.id, { environment: over.options?.environment })
    return t.id
  }
  const task = (id: string): TaskRecord => service.get(id)!
  const reach = (id: string, status: TaskStatus, turns = 1): Promise<void> =>
    until(async () => (await service.tick(), task(id).status === status && task(id).turns === turns), () => `${status}, is ${task(id).status} ${JSON.stringify(task(id).evidence.at(-1))}`)
  /** Time in which the computer is awake: the looks go on. */
  const later = async (ms: number): Promise<void> => {
    for (let left = ms; left > 0; left -= 30_000) {
      clock.ahead += Math.min(left, 30_000)
      await service.tick()
    }
  }
  return { w, base, terminals, kv, clock, auto, runs, providers, store, service, workspace, send, task, reach, later, notices }
}
const last = (t: TaskRecord) => t.evidence.at(-1)!
/** What a launcher recorded. */
const events = (dir: string): Array<{ type: string; pid?: number }> =>
  readFileSync(join(dir, 'events.jsonl'), 'utf8').trim().split('\n').map((line) => JSON.parse(line) as { type: string; pid?: number })

/** A Codex that has not reached the cloud when its task is removed, on a computer that does not end programs. */
async function removed(kill: 'fails' | 'missing' | 'denied', started: 'by the launcher' | 'by a shell') {
  const w = world(['codex'])
  if (started === 'by a shell') forwarded(w, 'codex')
  w.set('codex', { mode: 'silent' })
  const stub = fileURLToPath(new URL('./fixtures/no-kill.cjs', import.meta.url)).replaceAll('\\', '/')
  Object.assign(w.env, { FAKE_KILL: kill, NODE_OPTIONS: `--require "${stub}"` })
  const s = await setup({ w })
  const id = await s.send('codex', 'x')
  await until(() => w.calls('codex').length === 1, 'the CLI')
  const { runDir } = s.task(id)
  await s.service.forget(id, { warned: true })
  return { s, id, dir: runDir!, cli: w.calls('codex')[0]! }
}

describe('codex', () => {
  it('has constant arguments, and ids only in a safe shape', () => {
    assert.deepEqual(startArgs(), ['exec', '--cloud', '--json', '--skip-git-repo-check', '-'])
    assert.deepEqual(startArgs('env_123'), ['exec', '--cloud', '--json', '--skip-git-repo-check', '--env', 'env_123', '-'])
    assert.deepEqual(resumeArgs('abc-123'), ['exec', 'resume', '--cloud', '--json', '--skip-git-repo-check', 'abc-123', '-'])
    for (const bad of ['', '-x', 'x; rm -rf /', 'a b', 'a&b']) {
      assert.throws(() => resumeArgs(bad))
      if (bad) assert.throws(() => startArgs(bad))
    }
  })

  it('sends the text unchanged, from an empty folder and not from the project, and reports the answer', async () => {
    const s = await setup({ options: { environment: 'env_123' } })
    const prompt = '--quote " tick ` dollar $(date) pct %PATH% newline\nline2 你好 back\\slash'
    const id = await s.send('codex', prompt)
    await s.reach(id, 'done')
    const [call] = s.w.calls('codex')
    assert.equal(call!.stdin, prompt)
    assert.equal(call!.cwd, s.runs.neutral)
    assert.deepEqual(readdirSync(s.runs.neutral), [])
    assert.deepEqual(call!.args.slice(-3), ['--env', 'env_123', '-'])
    assert.deepEqual([s.task(id).cloudId, s.task(id).lastReply, s.task(id).environment], ['thread-1', `ECHO:${prompt}`, 'env_123'])
  })

  it('sends a follow-up to the same cloud task', async () => {
    const s = await setup({ options: { environment: 'env_123' } })
    const id = await s.send('codex', 'first')
    await s.reach(id, 'done')
    assert.equal((await s.service.followUp(id, 'second', 1)).lastReply, 'ECHO:first')
    await s.reach(id, 'done', 2)
    const [, call] = s.w.calls('codex')
    assert.deepEqual([call!.stdin, call!.args], ['second', ['exec', 'resume', '--cloud', '--json', '--skip-git-repo-check', 'thread-1', '-']])
    assert.deepEqual([s.task(id).lastReply, s.task(id).replyTurn], ['ECHO:second', 2])
  })

  it('keeps the id of a run with more than 4 MB of output', async () => {
    const s = await setup()
    s.w.set('codex', { mode: 'long' })
    const id = await s.send('codex', 'x')
    await s.reach(id, 'done')
    assert.equal(s.task(id).cloudId, 'thread-1')
  })

  for (const [mode, status, code] of [
    ['noisy', 'done', 'codex_done'],
    ['signed-out', 'failed', 'codex_refused'],
    ['no-thread', 'unknown', 'codex_ended_early'],
    ['killed', 'unknown', 'codex_ended_early'],
    ['outcome-unknown', 'unknown', 'codex_outcome_unknown'],
    ['crash', 'unknown', 'codex_ended_early']
  ] as const) {
    it(`is ${status} after "${mode}"`, async () => {
      const s = await setup()
      s.w.set('codex', { mode })
      const id = await s.send('codex', 'x')
      await s.reach(id, status)
      assert.equal(last(s.task(id)).code, code)
      if (status !== 'done') assert.ok(s.task(id).status !== 'done' && s.w.calls('codex').length === 1)
    })
  }

  // On a busy computer, Codex can end after its log was read and before its process is looked for.
  const started = { type: 'thread.started', thread_id: 'thread-1' }
  const answer = [started, { type: 'item.completed', item: { type: 'agent_message', text: 'the answer', phase: 'final_answer' } }, { type: 'turn.completed', usage: {} }]
  for (const [what, end, status, code] of [
    ['an early end', { exit: 1, err: 'stream disconnected before completion' }, 'unknown', 'codex_ended_early'],
    ['a refused start', { exit: 1, err: 'Not logged in. Run `codex login` or set CODEX_API_KEY.' }, 'failed', 'codex_refused'],
    ['a finished answer', { exit: 0, out: answer }, 'done', 'codex_done'],
    ['an end from outside, which nothing recorded', {}, 'unknown', 'codex_cut_off']
  ] as [string, { exit?: number; err?: string; out?: object[] }, TaskStatus, string][]) {
    it(`sees ${what} between the look into the log and the one for the process`, async (t) => {
      const runs = new RunFolders(tempDir('home-'), TEST_CLIS)
      const dir = runs.pathOf('gap', 1)
      mkdirSync(dir, { recursive: true })
      const log = (e: object) => appendFileSync(join(dir, 'events.jsonl'), JSON.stringify({ t: Date.now(), ...e }) + '\n')
      const pid = 987_654_321
      log({ type: 'launcher', command: 'codex', args: [], pid })
      let looks = 0
      const real = process.kill.bind(process)
      t.mock.method(process, 'kill', (id: number, signal?: string | number) => {
        if (id !== pid) return real(id, signal)
        if (looks++ === 0) {
          if (end.out) writeFileSync(join(dir, 'out.jsonl'), end.out.map((e) => JSON.stringify(e) + '\n').join(''))
          if (end.err) writeFileSync(join(dir, 'err.txt'), end.err)
          if (end.exit !== undefined) log({ type: 'exit', code: end.exit })
        }
        throw Object.assign(new Error('gone'), { code: 'ESRCH' })
      })
      const seen = await new CodexProvider({ runs }).observe(record({ id: 'gap', provider: 'codex', status: 'starting', turns: 1, runDir: dir }))
      assert.ok(looks > 0)
      assert.deepEqual([seen?.status, seen?.code, seen?.patch?.lastReply], [status, code, end.out && 'the answer'])
    })
  }

  it('is failed when the CLI or Node is missing', async () => {
    const s = await setup({ w: world([]) })
    const id = await s.send('codex', 'x')
    await s.reach(id, 'failed')
    assert.equal(last(s.task(id)).code, 'cli_missing')
    const runs = new RunFolders(s.base, TEST_CLIS)
    const provider = new CodexProvider({ runs, env: s.w.env, node: join(s.base, 'no-node') })
    const t = { ...s.task(id), runDir: runs.pathOf(id, 9) }
    await assert.rejects(provider.launch(t, 'x'), (err: { reason?: { code: string } }) => err.reason?.code === 'node_missing')
    assert.equal(provider.withdraw(t), true)
  })

  it('runs to the end when only a shell can start Codex', { skip: !WINDOWS && 'Windows only' }, async () => {
    const s = await setup()
    forwarded(s.w, 'codex')
    const id = await s.send('codex', 'x & calc')
    await s.reach(id, 'done')
    await s.service.followUp(id, 'y', 1)
    await s.reach(id, 'done', 2)
    assert.deepEqual([s.task(id).cloudId, s.task(id).lastReply], ['thread-1', 'ECHO:y'])
  })

  describe('with the "node" of a version manager, which starts Node through cmd.exe', { skip: WINDOWS ? !CAN_COMPILE && 'no C# compiler here' : 'Windows only' }, () => {
    it('opens no window', async () => {
      for (const how of ['started by Node', 'started by a shell']) {
        const w = world(['codex'])
        const log = versionManager(w)
        w.set('codex', { mode: 'window' })
        if (how === 'started by a shell') forwarded(w, 'codex')
        const s = await setup({ w })
        await s.reach(await s.send('codex', 'x'), 'done')
        assert.deepEqual(readFileSync(log, 'utf8').trim().split('\n'), ['hidden', 'hidden'], `the start, and Codex ${how}`)
      }
    })

    it('refuses the CLI that it puts in front of PATH, which once started real tasks', async () => {
      const w = world(['codex'])
      const other = world(['codex'])
      versionManager(w, { PATH_FIRST: other.bin })
      const s = await setup({ w, clis: { within: w.dir } })
      const id = await s.send('codex', 'x')
      await s.reach(id, 'failed')
      assert.deepEqual([last(s.task(id)).code, last(s.task(id)).detail?.startsWith(scrub(other.bin))], ['launch_failed', true])
      assert.deepEqual([...w.calls(), ...other.calls()], [])
    })
  })

  it('is unknown while the CLI names no cloud task for long, and goes on when it does', async () => {
    const s = await setup()
    s.w.set('codex', { mode: 'silent' })
    const id = await s.send('codex', 'x')
    await until(() => s.w.calls('codex').length === 1, 'the CLI')
    await s.service.tick()
    assert.equal(s.task(id).status, 'starting')
    s.clock.ahead += 2 * MINUTE
    await s.reach(id, 'unknown')
    assert.equal(last(s.task(id)).code, 'launch_unclear')
    s.w.signal('go')
    await until(async () => (await s.service.check(id), s.task(id).status === 'done'), 'done')
  })

  // Side by side, because they mostly wait: the launcher looks once a second.
  describe('that is removed', { concurrency: 8 }, () => {
    for (const how of ['by the launcher', 'by a shell'] as const) {
      it(`is ended when it is removed before it has reached the cloud, and only then (started ${how})`, { skip: how === 'by a shell' && !WINDOWS && 'Windows only' }, async () => {
        const s = await setup()
        if (how === 'by a shell') forwarded(s.w, 'codex')
        /** The launcher, the CLI itself, and what that has started. */
        const processes = (id: string): number[] => {
          const { pid, helper } = s.w.calls('codex').at(-1)!
          return [events(join(s.base, 'runs', `${id}-1`))[0]!.pid!, pid, ...(helper ? [helper] : [])]
        }
        s.w.set('codex', { mode: 'silent' })
        for (const sign of ['new', 'old, as after a sleep of the computer']) {
          const before = s.w.calls('codex').length
          const early = await s.send('codex', `early, last sign of life ${sign}`)
          await until(() => s.w.calls('codex').length > before, 'the CLI')
          const ends = processes(early)
          assert.deepEqual(ends.map(isRunning), [true, true, true])
          const at = new Date(Date.now() - 10 * MINUTE)
          if (sign !== 'new') utimesSync(join(s.task(early).runDir!, 'alive'), at, at)
          await s.service.forget(early, { warned: true })
          // Not a short limit: taskkill asks a service of Windows, which can take seconds to answer.
          await until(() => !ends.some(isRunning), `the end of the launcher and of the CLI, sign ${sign}`)
        }

        s.w.set('codex', { mode: 'wait' })
        const late = await s.send('codex', 'late')
        await s.reach(late, 'running')
        const { runDir } = s.task(late)
        await s.service.forget(late, { warned: true })
        assert.deepEqual([existsSync(join(runDir!, 'stop')), ...processes(late).map(isRunning)], [false, true, true], 'its cloud task exists already')
      })
    }

    for (const [problem, how] of [['taskkill fails', 'fails'], ['there is no taskkill', 'missing'], ['taskkill may not be started', 'denied']] as const) {
      it(`is ended when it is removed also when ${problem}, and only then recorded as stopped`, { skip: !WINDOWS && 'Windows only' }, async () => {
        const { dir, cli } = await removed(how, 'by the launcher')
        await until(() => events(dir).some((e) => e.type === 'stopped'), 'the record')
        // The record comes when the files are free, which can be a moment before the system lets go of the process
        // (on a loaded runner that was the one failure seen). Wait for that, then check that both are gone.
        await until(() => !isRunning(cli.pid) && !isRunning(cli.helper!), 'the CLI and its helper to be gone')
        assert.deepEqual([isRunning(cli.pid), isRunning(cli.helper!)], [false, false])
        assert.deepEqual(events(dir).map((e) => e.type), ['launcher', 'spawned', 'stopped'])
      })
    }

    for (const how of WINDOWS ? (['fails', 'denied'] as const) : (['fails'] as const)) it(`is not recorded as stopped while nothing ends it, and keeps its files until it has ended (taskkill: ${how})`, async () => {
      const { s, id, dir, cli } = await removed(how, WINDOWS ? 'by a shell' : 'by the launcher')
      await until(() => events(dir).some((e) => e.type === 'stop_failed'), 'the record that it goes on')
      assert.deepEqual([isRunning(cli.pid), isRunning(cli.helper!), existsSync(join(dir, 'out.jsonl')), s.runs.removeTask(id)], [true, true, true, false])
      assert.equal(events(dir).some((e) => e.type === 'stopped' || e.type === 'exit'), false)
      s.w.signal('go')
      await until(() => events(dir).at(-1)!.type === 'stopped', 'its end')
      assert.deepEqual([isRunning(cli.pid), isRunning(cli.helper!)], [false, false])
      await until(() => s.runs.removeTask(id), 'its files to be deleted')
    })
  })

  it('ends no program by its number: after a restart of the computer that can be any program', async () => {
    const runs = new RunFolders(tempDir('home-'), TEST_CLIS)
    const dir = runs.pathOf('job', 1)
    runs.create(dir, { cli: 'codex', args: startArgs(), prompt: 'stdin', cwd: runs.base }, 'x')
    const other = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore', detached: !WINDOWS })
    try {
      writeFileSync(join(dir, 'events.jsonl'), `${JSON.stringify({ t: Date.now(), type: 'launcher', pid: other.pid, command: 'codex', args: [] })}\n`)
      writeFileSync(join(dir, 'alive'), '')
      const at = new Date(Date.now() - 200_000)
      utimesSync(join(dir, 'alive'), at, at)
      new CodexProvider({ runs }).abandon(record({ runDir: dir }))
      await new Promise((r) => setTimeout(r, 1000))
      assert.deepEqual([other.exitCode, other.signalCode], [null, null])
    } finally {
      other.kill('SIGKILL')
    }
  })

  it('goes on when the worker is killed, and a new worker finds the result', async () => {
    // A second process plays the worker. It is killed as soon as Codex has started.
    const w = world(['codex'])
    w.set('codex', { mode: 'wait' })
    const base = tempDir('home-')
    const project = tempDir('project-')
    const src = (file: string): string => JSON.stringify(pathToFileURL(join(fileURLToPath(new URL('.', import.meta.url)), file)).href)
    const program = join(tempDir(), 'worker.mts')
    writeFileSync(program, `
      const { CodexProvider } = await import(${src('codex.ts')})
      const { RunFolders } = await import(${src('runs.ts')})
      const runs = new RunFolders(${JSON.stringify(base)}, ${JSON.stringify(TEST_CLIS)})
      const p = new CodexProvider({ runs })
      await p.launch({ id: 'job', runDir: runs.pathOf('job', 1), workspace: { path: ${JSON.stringify(project)} } }, 'hello')
      setInterval(() => {}, 1000)`)
    const worker = spawn(process.execPath, ['--import', import.meta.resolve('tsx'), program], { env: w.env, stdio: 'inherit' })
    await until(() => w.calls('codex').length === 1, 'the CLI')
    // With all that Windows takes for its children. Now, because its number can belong to anybody once it has ended.
    if (WINDOWS) spawnSync('taskkill', ['/pid', String(worker.pid), '/t', '/f'], { windowsHide: true })
    worker.kill('SIGKILL')
    await ended(worker)
    w.signal('go')
    const out = join(base, 'runs', 'job-1', 'out.jsonl')
    await until(() => existsSync(out) && readFileSync(out, 'utf8').includes('turn.completed'), 'the result after the worker was gone')
  })

  it('is found again after a restart and not sent again', async () => {
    const first = await setup()
    first.w.set('codex', { mode: 'wait' })
    const id = await first.send('codex', 'x')
    await first.reach(id, 'running')
    const second = await setup({ w: first.w, base: first.base, kv: memoryKv(first.kv.data) })
    await asAtStart(second.service)
    assert.equal(second.task(id).status, 'running')
    first.w.signal('go')
    await second.reach(id, 'done')
    assert.equal(first.w.calls('codex').length, 1)
  })
})

describe('claude', () => {
  it('starts in the workspace folder and is running once the session exists', async () => {
    const s = await setup()
    const id = await s.send('claude', '--dangerously-skip-permissions "x"\nline 2')
    await s.reach(id, 'running')
    const t = s.task(id)
    assert.deepEqual([t.cloudId, t.link], ['session_EXAMPLE1', 'https://claude.ai/code/session_EXAMPLE1'])
    assert.deepEqual(s.w.calls('claude')[0]!.args, ['--cloud=--dangerously-skip-permissions "x"\nline 2'])
    assert.equal(s.w.calls('claude')[0]!.cwd, s.workspace.path)
    assert.equal(s.terminals.opened[0]!.workspaceId, 'ws-1')
    assert.equal(s.terminals.opened[0]!.command.includes('dangerously'), false)
  })

  it('is not sent when the workspace folder is gone; the other two do not get its files', async () => {
    const s = await setup()
    rmdirSync(s.workspace.path)
    // At work until the test ends: what is running only for a moment can end between two looks.
    s.w.set('agy', { mode: 'work' })
    for (const [provider, cli, status] of [['claude', 'claude', 'failed'], ['codex', 'codex', 'done'], ['antigravity', 'agy', 'running']] as const) {
      await s.reach(await s.send(provider, 'x'), status)
      assert.equal(s.w.calls(cli).length, status === 'failed' ? 0 : 1, cli)
      if (provider === 'claude') assert.deepEqual(s.terminals.opened, [], 'nor does a terminal open for it')
    }
    const claude = s.store.list().find((t) => t.provider === 'claude')!
    assert.deepEqual([last(claude).code, last(claude).detail], ['folder_missing', scrub(s.workspace.path)])
    assert.equal(existsSync(join(claude.runDir!, 'prompt.txt')), false, 'the text does not stay on the disk')
  })

  it('shows what the CLI says about the code that it uses', async () => {
    const s = await setup()
    s.w.set('claude', { note: 'Branch demo is not on GitHub as of the last fetch, so the cloud session starts from main.' })
    const id = await s.send('claude', 'x')
    await s.reach(id, 'running')
    assert.match(last(s.task(id)).detail!, /^Branch demo is not on GitHub/)
  })

  it('is checked after a minute, with the profile of the terminal and nothing else from its environment', async () => {
    const s = await setup()
    s.w.transcript(FINISHED)
    const id = await s.send('claude', 'x')
    await s.reach(id, 'running')
    await s.service.tick()
    assert.equal(s.w.calls().filter((c) => c.check).length, 0, 'not yet')
    s.clock.ahead += MINUTE + 1000
    await s.reach(id, 'done')
    assert.equal(s.task(id).lastReply, 'the answer')
    const checks = s.w.calls().filter((c) => c.check)
    assert.equal(checks.length, 1)
    assert.equal(checks[0]!.configDir, s.w.env.CLAUDE_CONFIG_DIR)
    assert.equal(checks[0]!.env!.includes('EXTRA_SECRET'), false)
    assert.deepEqual(checks[0]!.tools, ['mcp__claude-code-remote__list_events'])
    assert.equal(checks[0]!.cwd, s.runs.neutral)
    assert.deepEqual(readdirSync(s.runs.neutral), [])
    s.clock.ahead += 60 * MINUTE
    await s.service.tick()
    assert.equal(s.w.calls().filter((c) => c.check).length, 1, 'a finished turn is not checked again')
  })

  it('needs the person for a trust prompt, and goes on after it', async () => {
    const s = await setup()
    s.w.set('claude', { mode: 'trust' })
    const id = await s.send('claude', 'x')
    await s.reach(id, 'needs_input')
    assert.deepEqual([last(s.task(id)).code, last(s.task(id)).detail], ['terminal_asks', 'Trust this folder?'])
    assert.equal((await s.service.open(id)), 'focused')
    s.w.signal('go')
    await s.reach(id, 'running')
  })

  it('needs the person for the first start of the CLI, which asks for a text style', async () => {
    const s = await setup()
    s.w.set('claude', { mode: 'first-run' })
    const id = await s.send('claude', 'x')
    await s.reach(id, 'needs_input')
    assert.deepEqual([last(s.task(id)).code, last(s.task(id)).detail], ['terminal_asks', 'Choose the text style that looks best with your terminal'])
    s.w.signal('go')
    await s.reach(id, 'running')
  })

  it('needs the person at once when it asks whether it may upload the repository, and goes on after a Yes', async () => {
    const s = await setup()
    s.w.set('claude', { mode: 'upload' })
    const id = await s.send('claude', 'x')
    await s.reach(id, 'needs_input')
    assert.deepEqual([last(s.task(id)).code, last(s.task(id)).detail, s.notices], ['terminal_asks', 'Upload this repository to Anthropic?', ['terminal_asks']])
    s.w.signal('go')
    await s.reach(id, 'running')
  })

  for (const code of [0, 1]) for (const seenBefore of [true, false]) {
    it(`has failed, and nothing was sent, after the answer No (exit ${code}, ${seenBefore ? 'the question was seen' : 'answered at once'})`, async () => {
      const s = await setup()
      s.w.set('claude', { mode: 'upload', code, says: 'Nothing was uploaded and no cloud session was started.' })
      if (!seenBefore) s.w.signal('no')
      const id = await s.send('claude', 'x')
      if (seenBefore) await s.reach(id, 'needs_input')
      s.w.signal('no')
      await until(() => s.terminals.opened[0]!.child!.exitCode !== null, 'the exit')
      s.clock.ahead += 6000
      await s.reach(id, 'failed')
      assert.deepEqual([last(s.task(id)).code, last(s.task(id)).detail], ['claude_not_started', 'Nothing was uploaded and no cloud session was started.'])
      assert.deepEqual([s.w.calls().length, s.task(id).cloudId], [1, undefined])
    })
  }

  it('is unknown after that question when the CLI does not say what it did', async () => {
    const s = await setup()
    s.w.set('claude', { mode: 'upload', code: 1, says: 'Error: aborted' })
    const id = await s.send('claude', 'x')
    await s.reach(id, 'needs_input')
    s.w.signal('no')
    await until(() => s.terminals.opened[0]!.child!.exitCode !== null, 'the exit')
    s.clock.ahead += 6000
    await s.reach(id, 'unknown')
    assert.deepEqual([last(s.task(id)).code, last(s.task(id)).detail], ['cli_no_session', 'Error: aborted'])
  })

  it('is unknown when the CLI ended without a session, with its last words', async () => {
    const s = await setup()
    s.w.set('claude', { mode: 'no-session' })
    const id = await s.send('claude', 'x')
    await until(() => s.terminals.opened[0]!.child!.exitCode !== null, 'the exit')
    await s.service.tick()
    assert.equal(s.task(id).status, 'starting', 'the last rows may still come')
    s.clock.ahead += 6000
    await s.reach(id, 'unknown')
    assert.deepEqual([last(s.task(id)).code, last(s.task(id)).detail], ['cli_no_session', 'Error: no network'])
  })

  it('keeps no private things from the screen, and never the prompt of the shell, which names person and computer', async () => {
    const prompts = {
      'PowerShell': ['PS C:\\work\\secret>'],
      'Git Bash': ['person@BOX MINGW64 /d/work/secret (main)', '$'],
      'zsh of macOS': ['person@Box-of-a-person secret %'],
      'fish': ['person@box ~/secret (main)>'],
      'cmd.exe': ['C:\\my work\\secret>']
    }
    for (const [shell, prompt] of Object.entries(prompts)) for (const says of ['Error: person@example.com may not do this', undefined]) {
      const s = await setup()
      s.w.set('claude', { mode: says ? 'no-session' : 'quiet-end', says })
      const id = await s.send('claude', 'x')
      const terminal = s.terminals.opened[0]!
      await ended(terminal.child!)
      terminal.rows = [`${prompt[0]} the command`, ...terminal.rows, ...prompt]
      s.clock.ahead += 6000
      await s.reach(id, 'unknown')
      assert.equal(last(s.task(id)).detail, says && 'Error: <e-mail> may not do this', shell)
      assert.equal(/person@|secret/.test(JSON.stringify([...s.kv.data])), false)
    }
  })

  const scripted = (...texts: string[]) => {
    const asked: string[] = []
    const check: ClaudeCheck = async (_cli, id) => {
      asked.push(id)
      const text = texts.length > 1 ? texts.shift()! : texts[0]!
      return text === 'broken' ? { kind: 'refused', why: 'a failed call', says: 'no access' } : { kind: 'transcript', text }
    }
    return { asked, check }
  }

  /** Ticks at the time of each planned check, at most `times` times. Returns the gaps before them, in minutes. */
  const goOn = async (s: Awaited<ReturnType<typeof setup>>, id: string, times: number): Promise<number[]> => {
    const gaps: number[] = []
    for (let i = 0; i < times; i++) {
      const next = s.task(id).checks?.nextAt
      if (next === undefined) break
      // To the nearest half minute: the clock of this test runs on.
      gaps.push(Math.round((next - (Date.now() + s.clock.ahead)) / (MINUTE / 2)) / 2)
      s.clock.ahead = next - Date.now() + 50
      await s.service.tick()
    }
    return gaps
  }

  it('shares only the exact Claude turn, even when a later web reply was ready at the first check', async () => {
    const continued = page(`[message to Claude ${at}]\n  x\n`, `[Claude ${at}]\n  initial\n`, `[turn ended ${at}]`,
      `[message to Claude ${at}]\n  another question\n`, `[Claude ${at}]\n  private\n`, `[turn ended ${at}]`)
    for (const text of [FINISHED, continued, FINISHED.replace('  x', '  unrelated')]) {
      const s = await setup({ check: scripted(text).check, originalOnly: true })
      const id = await s.send('claude', 'x')
      await s.reach(id, 'running')
      await s.service.check(id)
      assert.equal(s.task(id).lastReply, text === FINISHED ? 'the answer' : undefined)
      assert.equal(s.task(id).originalTurn, text === FINISHED)
    }
  })

  it('is checked with growing gaps and a last time, then left to the person', async () => {
    const { asked, check } = scripted(WORKING)
    const s = await setup({ check })
    const id = await s.send('claude', 'x')
    await s.reach(id, 'running')
    const gaps = await goOn(s, id, 40)
    assert.deepEqual(gaps.slice(0, 9), [1, 1.5, 2, 3, 4, 6, 8, 10, 10])
    assert.equal(asked.length, 24)
    assert.deepEqual([s.task(id).status, last(s.task(id)).code], ['unknown', 'claude_checks_over'])
    assert.deepEqual(s.notices, ['claude_checks_over'], 'the person is told')
    s.clock.ahead += 24 * 60 * MINUTE
    await s.service.tick()
    assert.equal(asked.length, 24, 'no more checks')
  })

  it('gets no more than 24 automatic checks, however often the person looks', async () => {
    const { asked, check } = scripted(WORKING)
    const s = await setup({ check })
    const id = await s.send('claude', 'x')
    await s.reach(id, 'running')
    await s.service.check(id)
    assert.deepEqual([asked.length, s.task(id).checks!.count], [1, 0], 'a check by hand is one of its own')
    assert.equal((await goOn(s, id, 40)).length, 24)
    for (let i = 0; i < 3; i++) {
      assert.equal((await s.service.check(id)).seen!.code, 'claude_working')
      s.clock.ahead += 24 * 60 * MINUTE
      await s.service.tick()
    }
    assert.equal(asked.length, 1 + 24 + 3)
    assert.deepEqual([s.task(id).status, s.task(id).checks!.count, s.task(id).checks!.nextAt], ['unknown', 24, undefined])
  })

  it('starts no check that could not be counted', async () => {
    const { asked, check } = scripted(WORKING)
    const s = await setup({ check })
    const id = await s.send('claude', 'x')
    await s.reach(id, 'running')
    s.kv.broken = true
    for (let i = 0; i < 100; i++) {
      s.clock.ahead += MINUTE
      await s.service.tick().catch(() => undefined)
    }
    await assert.rejects(s.service.check(id), StorageError)
    assert.equal(asked.length, 0)
    s.kv.broken = false
    await s.service.tick()
    assert.equal(asked.length, 1)
  })

  it('counts a check whose result could not be saved, and one that ended with the worker', async () => {
    for (const how of ['not saved', 'stopped']) {
      let asked = 0
      const s = await setup({
        check: async () => {
          asked += 1
          s.kv.broken = how === 'not saved'
          return how === 'stopped' ? { kind: 'stopped' } : { kind: 'transcript', text: FINISHED }
        }
      })
      const id = await s.send('claude', 'x')
      await s.reach(id, 'running')
      for (let i = 0; i < 60; i++) {
        s.clock.ahead += 11 * MINUTE
        await s.service.tick().catch(() => undefined)
        s.kv.broken = false
      }
      assert.equal(asked, 24, how)
      assert.deepEqual([s.task(id).status, last(s.task(id)).code], ['unknown', 'claude_checks_over'], how)
    }
  })

  it('does not get its checks back when the stored record goes back', async () => {
    const { asked, check } = scripted(WORKING)
    const s = await setup({ check })
    const id = await s.send('claude', 'x')
    await s.reach(id, 'running')
    await goOn(s, id, 1)
    const old = s.task(id)
    await goOn(s, id, 40)
    await s.store.mutate(() => s.store.put(old))
    for (let i = 0; i < 5; i++) {
      s.clock.ahead += 60 * MINUTE
      await s.service.tick()
    }
    assert.equal(asked.length, 24)
    assert.equal(s.task(id).status, 'unknown')
  })

  it('is checked once for presses during a check', async () => {
    let asked = 0
    let answer = (): void => undefined
    const s = await setup({
      check: async () => {
        asked += 1
        await new Promise<void>((r) => (answer = r))
        return { kind: 'transcript', text: WORKING }
      }
    })
    const id = await s.send('claude', 'x')
    await s.reach(id, 'running')
    const presses = [1, 2, 3].map(() => s.service.check(id))
    await until(() => asked > 0, 'the check')
    answer()
    // Each check that starts now would wait for an answer of its own.
    const seen = await Promise.race([Promise.all(presses), new Promise<never>((_, no) => setTimeout(no, 2000, new Error('another check runs')))])
    assert.deepEqual([asked, seen.map((r) => r.seen?.code)], [1, ['claude_working', 'claude_working', 'claude_working']])
  })

  it('is tried again when it cannot be read, after three times about every hour, and the person hears of the end', async () => {
    const { asked, check } = scripted('broken')
    const s = await setup({ check })
    const id = await s.send('claude', 'x')
    await s.reach(id, 'running')
    const gaps = await goOn(s, id, 3)
    assert.deepEqual([s.task(id).status, last(s.task(id)).code, last(s.task(id)).detail], ['unknown', 'claude_unreadable', 'no access'])
    assert.ok(s.task(id).link, 'the link stays')
    gaps.push(...(await goOn(s, id, 40)))
    assert.deepEqual(gaps, [1, 1.5, 2, ...Array(21).fill(60)])
    assert.equal(asked.length, 24)
    assert.deepEqual([last(s.task(id)).code, s.notices], ['claude_checks_over', ['claude_checks_over']])
  })

  describe('whose turn ended without an answer', () => {
    it('is looked at once more, then the person is told, and nothing more is spent', async () => {
      const { asked, check } = scripted(UNANSWERED)
      const s = await setup({ check, options: { maxLive: 1 } })
      const id = await s.send('claude', 'x')
      await s.reach(id, 'running')
      const next = await s.send('claude', 'the next one')
      await goOn(s, id, 1)
      assert.deepEqual([s.task(id).status, last(s.task(id)).code, s.notices, s.task(next).queued], ['unknown', 'claude_unclear_end', [], true], 'another turn may begin')
      await goOn(s, id, 1)
      assert.deepEqual([last(s.task(id)).code, s.notices, s.task(next).queued], ['claude_no_answer', ['claude_no_answer'], false])
      assert.deepEqual([asked.length, s.task(id).checks!.nextAt], [2, undefined])
      for (let i = 0; i < 3; i++) {
        s.clock.ahead += 24 * 60 * MINUTE
        await s.service.tick()
      }
      assert.deepEqual([s.task(id).checks!.count, last(s.task(id)).code], [2, 'claude_no_answer'])
    })

    it('goes on when another turn has begun', async () => {
      const { check } = scripted(UNANSWERED, WORKING, UNANSWERED, UNANSWERED, FINISHED)
      const s = await setup({ check })
      const id = await s.send('claude', 'x')
      await s.reach(id, 'running')
      const seen: string[] = []
      for (let i = 0; i < 4; i++) {
        await goOn(s, id, 1)
        seen.push(last(s.task(id)).code)
      }
      assert.deepEqual(seen, ['claude_unclear_end', 'claude_working', 'claude_unclear_end', 'claude_no_answer'])
      assert.equal((await s.service.check(id)).seen?.code, 'claude_turn_ended')
      assert.equal(s.task(id).status, 'done')
    })

    it('counts two looks within a minute as one', async () => {
      const { check } = scripted(UNANSWERED)
      const s = await setup({ check, autoCheck: false })
      const id = await s.send('claude', 'x')
      await s.reach(id, 'unknown')
      const look = async () => (await s.service.check(id)).seen?.code
      assert.deepEqual([await look(), await look()], ['claude_unclear_end', 'claude_unclear_end'])
      s.clock.ahead += MINUTE
      assert.deepEqual([await look(), await look()], ['claude_no_answer', 'claude_no_answer'])
      assert.equal(s.task(id).checks!.nextAt, undefined)
    })

    it('is told so also when it was seen at the last automatic check', async () => {
      const { asked, check } = scripted(...Array.from({ length: 23 }, () => WORKING), UNANSWERED)
      const s = await setup({ check })
      const id = await s.send('claude', 'x')
      await s.reach(id, 'running')
      await goOn(s, id, 40)
      assert.deepEqual([asked.length, last(s.task(id)).code, s.notices], [24, 'claude_no_answer', ['claude_no_answer']])
    })
  })

  for (const [how, ending, status, code] of [
    ['without an answer', UNANSWERED, 'unknown', 'claude_no_answer'],
    ['with a limit', LIMITED, 'unknown', 'claude_turn_error'],
    ['with a crash', CRASHED, 'failed', 'claude_turn_error']
  ] as const) {
    it(`whose turn ended ${how} is not checked again by itself because a check by hand could not read it`, async () => {
      const answers = [ending]
      const asked: string[] = []
      const s = await setup({ check: async (_cli, id) => (asked.push(id), answers[0] === 'broken' ? { kind: 'refused', why: 'a failed call', says: 'no access' } : { kind: 'transcript', text: answers[0]! }) })
      const id = await s.send('claude', 'x')
      await s.reach(id, 'running')
      await goOn(s, id, 3)
      const byItself = asked.length
      const isOver = (byHand: number, what: string): void => {
        assert.deepEqual([asked.length, s.task(id).status, last(s.task(id)).code, s.task(id).checks!.nextAt, s.notices], [byItself + byHand, status, code, undefined, [code]], what)
      }
      isOver(0, 'the end')

      answers[0] = 'broken'
      const { seen } = await s.service.check(id)
      assert.deepEqual([seen?.code, seen?.detail], ['claude_unreadable', 'no access'], 'the person who asked is told')
      await s.later(90 * MINUTE)
      isOver(1, 'after a check that could not read it')
      answers[0] = ending
      await s.service.check(id)
      await s.later(90 * MINUTE)
      isOver(2, 'after one that could')

      answers[0] = 'broken'
      await s.service.check(id)
      answers[0] = WORKING
      await s.service.check(id)
      assert.deepEqual([s.task(id).status, s.task(id).checks!.nextAt !== undefined], ['running', true], 'the person went on in the browser')
    })
  }

  for (const [what, code, how, times] of [
    ['whose turn ended without an answer', 'claude_no_answer', UNANSWERED, 3],
    ['whose turn ended with a limit', 'claude_turn_error', LIMITED, 3],
    ['with no automatic check left', 'claude_checks_over', WORKING, 40],
    ['with automatic checks turned off', 'claude_checks_off', undefined, 0],
    ['that has finished', 'claude_turn_ended', FINISHED, 3]
  ] as const) {
    it(`${what} is still known as that after its folder could not be used for a while, and is not checked again`, async () => {
      const asked: string[] = []
      const s = await setup({ autoCheck: how !== undefined, check: async (_cli, id) => (asked.push(id), { kind: 'transcript', text: how! }) })
      const id = await s.send('claude', 'x')
      await s.reach(id, how ? 'running' : 'unknown')
      await goOn(s, id, times)
      const before = [asked.length, plain(s.task(id)), [...s.notices]]
      assert.equal(last(s.task(id)).code, code)

      // Somebody moves all runs to another drive, with a link in their place, and takes that back.
      await until(() => s.terminals.opened[0]!.child!.exitCode !== null, 'the end of the terminal')
      const moved = join(tempDir(), 'runs')
      renameSync(s.runs.runs, moved)
      symlinkSync(moved, s.runs.runs, WINDOWS ? 'junction' : 'dir')
      await s.later(5 * MINUTE)
      assert.equal((await s.service.check(id)).seen?.code, 'files_unusable', 'the person who asks is told')
      unlinkSync(s.runs.runs)
      renameSync(moved, s.runs.runs)
      await s.later(180 * MINUTE)
      assert.deepEqual([asked.length, plain(s.task(id)), s.notices], before)
    })
  }

  it('has finished also when its answer is so long that the page shows only the start', async () => {
    const { asked, check } = scripted(page(`[message to Claude ${at}]\n  x\n`, `[Claude or its tool call ${at}, start only]\n  A long report`, `[turn ended ${at}]`))
    const s = await setup({ check })
    const id = await s.send('claude', 'x')
    await s.reach(id, 'running')
    await goOn(s, id, 5)
    assert.deepEqual([s.task(id).status, s.task(id).lastReply, asked.length], ['done', 'A long report…', 1])
  })

  it('is found finished after a long time without access', async () => {
    const s = await setup({ check: scripted('broken', 'broken', 'broken', 'broken', FINISHED).check })
    const id = await s.send('claude', 'x')
    await s.reach(id, 'running')
    await goOn(s, id, 40)
    assert.deepEqual([s.task(id).status, s.notices], ['done', ['claude_turn_ended']])
  })

  it('keeps its slot when one check could not be read, and gives it up after three', async () => {
    const s = await setup({ check: scripted('broken', WORKING, 'broken').check, options: { maxLive: 1 } })
    const id = await s.send('claude', 'x')
    await s.reach(id, 'running')
    const next = await s.send('codex', 'next')
    const seen: unknown[] = []
    for (let i = 0; i < 5; i++) {
      await goOn(s, id, 1)
      seen.push([s.task(id).status, s.task(next).queued])
    }
    assert.deepEqual(seen, [['unknown', true], ['running', true], ['unknown', true], ['unknown', true], ['unknown', false]])
  })

  it('does not need the person for ever when nobody would see the answer, and keeps the question', async () => {
    const s = await setup({ check: scripted(ASKING).check, options: { maxLive: 1 } })
    const id = await s.send('claude', 'x')
    await s.reach(id, 'running')
    const next = await s.send('codex', 'next')
    await goOn(s, id, 1)
    assert.deepEqual([s.task(id).status, s.task(next).queued], ['needs_input', true])
    await goOn(s, id, 40)
    assert.deepEqual([s.task(id).status, last(s.task(id)).code, last(s.task(id)).detail], ['unknown', 'claude_question', 'red or blue?'])
    assert.equal(s.task(next).queued, false, 'the slot is released')
    assert.equal(s.task(id).checks!.nextAt, undefined, 'no check is planned')
    // Told once: the question was announced when it began, and it is the same question now.
    assert.deepEqual(s.notices, ['claude_question'])
  })

  it('does not need the person for ever either when the automatic checks are turned off', async () => {
    const { asked, check } = scripted(ASKING)
    const s = await setup({ check })
    const id = await s.send('claude', 'x')
    await s.reach(id, 'running')
    await goOn(s, id, 1)
    s.auto.on = false
    await s.service.tick()
    assert.deepEqual([s.task(id).status, last(s.task(id)).code, last(s.task(id)).detail], ['unknown', 'claude_question', 'red or blue?'])
    assert.equal(s.task(id).checks!.nextAt, undefined, 'no next check is shown')
    await s.service.check(id)
    assert.deepEqual([s.task(id).status, last(s.task(id)).code, last(s.task(id)).detail], ['unknown', 'claude_question', 'red or blue?'])
    assert.equal(asked.length, 2)
  })

  it('is checked again when the automatic checks are turned on', async () => {
    const { asked, check } = scripted(WORKING)
    const s = await setup({ check, autoCheck: false })
    const id = await s.send('claude', 'x')
    await s.reach(id, 'unknown')
    s.auto.on = true
    s.clock.ahead += 2 * MINUTE
    await s.service.tick()
    assert.deepEqual([asked.length, s.task(id).status, s.task(id).checks!.count], [1, 'running', 1])
  })

  it('with automatic checks off, is only checked when the person asks, and holds no slot', async () => {
    const { asked, check } = scripted(WORKING, FINISHED)
    const s = await setup({ check, autoCheck: false })
    const id = await s.send('claude', 'x')
    await s.reach(id, 'unknown')
    assert.equal(last(s.task(id)).code, 'claude_checks_off')
    s.clock.ahead += 24 * 60 * MINUTE
    await s.service.tick()
    assert.equal(asked.length, 0)
    await s.service.check(id)
    assert.deepEqual([s.task(id).status, last(s.task(id)).code], ['unknown', 'claude_working'])
    await s.service.check(id)
    assert.equal(s.task(id).status, 'done')
  })

  it('a Claude task without a known end can still be checked after the days that files are kept, and then its files go', async () => {
    const { asked, check } = scripted(FINISHED)
    const s = await setup({ check, autoCheck: false, deletes: true })
    const id = await s.send('claude', 'x')
    await s.reach(id, 'unknown')
    const dir = s.task(id).runDir!
    s.w.signal('quit')
    await until(() => readRun(dir, Date.now()).alive === false, 'the end of the launcher')
    await s.service.cleanUp(Infinity)
    assert.deepEqual([existsSync(dir), s.task(id).runDir], [true, dir])
    await s.service.check(id)
    assert.deepEqual([s.task(id).status, asked.length], ['done', 1])
    await until(async () => (await s.service.cleanUp(Infinity), !existsSync(dir)), 'its files to be deleted')
  })

  it('says that a manual check found the Claude task still working, and that it can be archived', async () => {
    const s = await setup({ check: scripted(WORKING).check, autoCheck: false })
    const id = await s.send('claude', 'x')
    await s.reach(id, 'unknown')
    await s.service.check(id)
    const row = rowOf(s.task(id))
    assert.deepEqual([row.status, last(s.task(id)).code, row.unknownKind], ['unknown', 'claude_working', 'still_working'])
    assert.equal(unknownOf(row), true)
  })

  it('does not stay running when the automatic checks are turned off later', async () => {
    const s = await setup({ check: scripted(WORKING).check })
    const id = await s.send('claude', 'x')
    await s.reach(id, 'running')
    s.auto.on = false
    await s.service.tick()
    assert.equal(s.task(id).status, 'unknown')
  })

    it('is shown as waiting when automatic checks are turned off, and cannot be archived', async () => {
      const s = await setup({ check: scripted(ASKING).check })
      const id = await s.send('claude', 'x')
      await s.reach(id, 'running')
      await goOn(s, id, 1)
      s.auto.on = false
      await s.service.tick()
      const row = rowOf(s.task(id))
      assert.deepEqual([row.status, last(s.task(id)).code, row.unknownKind], ['unknown', 'claude_question', 'waiting_answer'])
      assert.equal(unknownOf(row), false)
      assert.equal(history([{ task: row }], [], false, 'all', null, PAGE).unknown.length, 0, 'not in the batch')
      assert.equal(attention(row), true, 'it counts as needing attention')
    })

    it('is shown as waiting when the last automatic check is used up, and cannot be archived', async () => {
      const s = await setup({ check: scripted(ASKING).check })
      const id = await s.send('claude', 'x')
      await s.reach(id, 'running')
      await goOn(s, id, 40)
      const row = rowOf(s.task(id))
      assert.deepEqual([row.status, last(s.task(id)).code, row.unknownKind], ['unknown', 'claude_question', 'waiting_answer'])
      assert.equal(unknownOf(row), false)
    })

    it('is shown as waiting, with the question of its turn, when the last check cannot read the page', async () => {
      const { asked, check } = scripted(...[...Array<string>(MAX_CHECKS - 1).fill(ASKING), 'broken'])
      const s = await setup({ check })
      const id = await s.send('claude', 'x')
      await s.reach(id, 'running')
      await goOn(s, id, 40)
      assert.equal(asked.length, MAX_CHECKS, 'the broken page is the last check')
      assert.deepEqual([last(s.task(id)).code, last(s.task(id)).detail], ['claude_checks_over', 'no access'])
      const row = rowOf(s.task(id))
      assert.equal(row.unknownKind, 'waiting_answer')
      assert.equal(unknownOf(row), false)
      assert.deepEqual([summaryOf(s.task(id), undefined).reason?.code, summaryOf(s.task(id), undefined).reason?.detail], ['claude_question', 'red or blue?'])
    })

    it('keeps a question shown as waiting when the next page cannot be read, and cannot archive it', async () => {
      const s = await setup({ check: scripted(ASKING, 'broken', 'broken').check })
      const id = await s.send('claude', 'x')
      await s.reach(id, 'running')
      await goOn(s, id, 1)
      assert.equal(s.task(id).status, 'needs_input')
      await goOn(s, id, 2)
      const row = rowOf(s.task(id))
      assert.deepEqual([row.status, last(s.task(id)).code, row.unknownKind], ['unknown', 'claude_unreadable', 'waiting_answer'])
      assert.equal(unknownOf(row), false, 'single archive refuses it')
      assert.equal(history([{ task: row }], [], false, 'all', null, PAGE).unknown.length, 0, 'not in the batch')
      assert.equal(summaryOf(s.task(id), undefined).reason?.detail, 'red or blue?', 'the panel shows the question')
    })

    it('shows a 1.3.0 record that ended on a question as waiting, whichever checks code it has', async () => {
      const s = await setup({ check: scripted(ASKING).check })
      const id = await s.send('claude', 'x')
      await s.reach(id, 'running')
      await goOn(s, id, 1)
      const task = s.task(id)
      const question = task.evidence.find((e) => e.code === 'claude_question')!
      for (const code of ['claude_checks_over', 'claude_checks_off'] as const) {
        const legacy = { ...task, status: 'unknown' as const, evidence: [question, { at: question.at + 1, status: 'unknown' as const, code, detail: 'red or blue?' }] }
        const row = rowOf(legacy)
        assert.deepEqual([row.unknownKind, unknownOf(row), summaryOf(legacy, undefined).reason?.code], ['waiting_answer', false, 'claude_question'], code)
      }
    })

    it('is not shown as waiting once the answer has arrived', async () => {
      const s = await setup({ check: scripted(ASKING, WORKING).check })
      const id = await s.send('claude', 'x')
      await s.reach(id, 'running')
      await goOn(s, id, 1)
      await goOn(s, id, 1)
      assert.equal(s.task(id).status, 'running')
      s.auto.on = false
      await s.service.tick()
      assert.equal(rowOf(s.task(id)).unknownKind, 'unchecked')
      assert.equal(last(s.task(id)).detail, undefined)
    })

    it('comes back from the archive when a check finds the question open again', async () => {
      const s = await setup({ check: scripted(ASKING, WORKING, ASKING).check })
      const id = await s.send('claude', 'x')
      await s.reach(id, 'running')
      await goOn(s, id, 1)
      await goOn(s, id, 1)
      s.auto.on = false
      await s.service.tick()
      const archived = rowOf(s.task(id))
      const marks = [stamp(archived)]
      assert.equal(history([{ task: archived }], marks, true, 'all', null, PAGE).visible.length, 1, 'archived as unchecked')
      await s.service.check(id)
      const found = rowOf(s.task(id))
      assert.equal(found.unknownKind, 'waiting_answer')
      assert.equal(history([{ task: found }], marks, false, 'all', null, PAGE).visible.length, 1, 'back in the list')
    })

  it('is still waiting for the answer when checks end, and the question has no text', async () => {
    const s = await setup({ check: scripted(ASKING_NO_TEXT).check })
    const id = await s.send('claude', 'x')
    await s.reach(id, 'running')
    await goOn(s, id, 1)
    s.auto.on = false
    await s.service.tick()
    assert.deepEqual([s.task(id).status, last(s.task(id)).code, rowOf(s.task(id)).unknownKind], ['unknown', 'claude_question', 'waiting_answer'])
    assert.equal(unknownOf(rowOf(s.task(id))), false)
  })

  it('shows and tells a question that the last automatic check is the first to see', async () => {
    const { asked, check } = scripted(...[...Array<string>(MAX_CHECKS - 1).fill(WORKING), ASKING])
    const s = await setup({ check })
    const id = await s.send('claude', 'x')
    await s.reach(id, 'running')
    await goOn(s, id, 40)
    assert.equal(asked.length, MAX_CHECKS, 'the question is the last check')
    assert.deepEqual([s.task(id).status, last(s.task(id)).code, last(s.task(id)).detail], ['unknown', 'claude_question', 'red or blue?'])
    assert.equal(s.task(id).checks!.nextAt, undefined)
    assert.deepEqual(s.notices, ['claude_question'], 'the person is told')
  })

  it('shows and tells a second question of the same turn, when the checks end on it', async () => {
    const { asked, check } = scripted(ASKING, ...Array<string>(MAX_CHECKS - 2).fill(ASKING), ASKING_OTHER)
    const s = await setup({ check })
    const id = await s.send('claude', 'x')
    await s.reach(id, 'running')
    await goOn(s, id, 40)
    assert.equal(asked.length, MAX_CHECKS)
    assert.deepEqual([s.task(id).status, last(s.task(id)).code, last(s.task(id)).detail], ['unknown', 'claude_question', 'blue or green?'])
    assert.deepEqual(s.notices, ['claude_question', 'claude_question'], 'each question is told once')
  })

  it('finds a session again that the person continued in the browser', async () => {
    const s = await setup({ check: scripted(FINISHED, WORKING, FINISHED).check })
    const id = await s.send('claude', 'x')
    await s.reach(id, 'running')
    for (const status of ['done', 'running', 'done']) {
      await s.service.check(id)
      assert.equal(s.task(id).status, status)
    }
  })
})

describe('the Claude check with a CLI', () => {
  const runClaudeCheck = new ClaudeChecks(TEST_CLIS).run
  const cli = (w: World) => ({ command: process.execPath, args: [join(w.dir, 'claude.cjs')] })
  const prepared = (setting: Record<string, unknown>, text = FINISHED): World => {
    const w = world([])
    const kit = join(fileURLToPath(new URL('.', import.meta.url)), 'fixtures', 'fake-cli.cjs')
    writeFileSync(join(w.dir, 'claude.cjs'), `process.env.FAKE_NAME='claude';process.env.FAKE_DIR=${JSON.stringify(w.dir)};require(${JSON.stringify(kit)})`)
    w.set('claude', setting)
    w.transcript(text)
    return w
  }

  it('returns the raw page and ends the CLI, which would go on otherwise', async () => {
    const w = prepared({})
    const started = Date.now()
    assert.deepEqual(await runClaudeCheck(cli(w), 'session_A1', w.dir), { kind: 'transcript', text: FINISHED })
    assert.ok(Date.now() - started < 10_000)
  })

  it('denies a tool it did not know, tries once more, and remembers it for the next check', async () => {
    const w = prepared({ tools: ['mcp__claude-code-remote__list_events', 'BrandNewTool'] })
    const { run } = new ClaudeChecks(TEST_CLIS)
    for (let i = 0; i < 3; i++) assert.equal((await run(cli(w), 'session_A1', w.dir)).kind, 'transcript')
    assert.deepEqual(w.calls().map((c) => c.tools!.length), [2, 1, 1, 1])
  })

  it('reads nothing when a tool cannot be turned off, or the reader is missing', async () => {
    for (const tools of [['mcp__claude-code-remote__list_events', 'bad name'], ['Other']]) {
      const w = prepared({ tools })
      assert.equal((await runClaudeCheck(cli(w), 'session_A1', w.dir)).kind, 'refused')
    }
  })

  it('does not start anything that is not a full path, or for a strange id', async () => {
    assert.equal((await runClaudeCheck({ command: 'claude', args: [] }, 'session_A1', '.')).kind, 'refused')
    await assert.rejects(async () => runClaudeCheck({ command: process.execPath, args: [] }, '--help', '.'))
    assert.equal((await runClaudeCheck({ command: join(tempDir(), 'none'), args: [] }, 'session_A1', '.')).kind, 'refused')
  })

  it('ends with the worker, and starts no other CLI after that', async () => {
    const w = prepared({ mode: 'hang' })
    const checks = new ClaudeChecks(TEST_CLIS)
    const check = checks.run(cli(w), 'session_A1', w.dir)
    await until(() => w.calls().length === 1, 'the CLI')
    checks.stop()
    assert.deepEqual(await check, { kind: 'stopped' })
    assert.deepEqual(await checks.run(cli(w), 'session_A1', w.dir), { kind: 'stopped' })
    assert.equal(w.calls().length, 1)
  })

  it('starts no CLI from outside the one folder that was named', async () => {
    const w = prepared({})
    await assert.rejects(new ClaudeChecks({ within: tempDir() }).run(cli(w), 'session_A1', w.dir), /is not in the folder/)
    assert.deepEqual(w.calls(), [])
  })

  it('passes on only a short list of variables', () => {
    const env = checkEnv({ command: 'x', args: [], configDir: '/p' }, { PATH: 'a', HOME: 'h', ANTHROPIC_API_KEY: 'k', CLAUDE_CONFIG_DIR: 'other', NODE_OPTIONS: '--x' })
    assert.deepEqual(env, { PATH: 'a', HOME: 'h', CLAUDE_CONFIG_DIR: '/p' })
  })
})

describe('antigravity', () => {
  it('starts in an empty folder of its own, with settings for this session only', async () => {
    const s = await setup()
    const id = await s.send('antigravity', '--x "y"')
    await until(() => s.w.calls('agy').length === 1, 'the CLI')
    const [call] = s.w.calls('agy')
    assert.equal(call!.cwd, s.runs.neutral)
    assert.deepEqual([call!.args[0], call!.args[1], call!.args[3]], ['--remote-agent', '--settings', '-i=--x "y"'])
    const settings = JSON.parse(readFileSync(join(s.w.dir, 'agy-settings.json'), 'utf8'))
    assert.deepEqual(settings.trustedWorkspaces, [s.runs.neutral])
    assert.equal(settings.statusLine.stack_with_default, true)
    // Otherwise it asks the terminal a question when it starts, and a cut answer lands in its input box.
    assert.equal(call!.osc7501, 'off')
    assert.ok(s.task(id).runDir!.startsWith(s.runs.runs))
  })

  it('has stopped after its work, shows the answer, and is never called finished', async () => {
    const s = await setup()
    const id = await s.send('antigravity', 'do it')
    await s.reach(id, 'unknown')
    assert.equal(last(s.task(id)).code, 'agy_stopped')
    // The CLI can report that it is idle a moment before its screen shows it.
    await until(async () => (await s.service.tick(), s.task(id).lastReply !== undefined), 'the answer')
    assert.equal(s.task(id).lastReply, 'the answer')
    assert.equal(s.task(id).cloudId, undefined, 'the id in the status data cannot be resumed')
    assert.equal(readFileSync(join(s.task(id).runDir!, 'events.jsonl'), 'utf8').includes('person@'), false)

    s.w.signal('quit')
    await until(async () => (await s.service.tick(), s.task(id).cloudId !== undefined), 'the id printed at the end')
    assert.equal(s.task(id).cloudId, '01234567-89ab-4cde-8f01-23456789abcd')
    assert.equal(s.task(id).evidence.some((e) => e.status === 'done'), false)
    assert.deepEqual(s.notices, ['agy_stopped'])
  })

  it('needs the person while it asks', async () => {
    const s = await setup()
    s.w.set('agy', { mode: 'ask' })
    const id = await s.send('antigravity', 'ask me')
    await s.reach(id, 'needs_input')
    assert.equal(last(s.task(id)).detail, 'Red or blue?')
  })

  it('is unknown when its terminal closes during the work', async () => {
    const s = await setup()
    s.w.set('agy', { mode: 'work' })
    const id = await s.send('antigravity', 'x')
    await s.reach(id, 'running')
    s.terminals.close('term-0')
    await s.reach(id, 'unknown')
    assert.equal(last(s.task(id)).code, 'agy_closed')
    s.w.signal('quit')
  })

  it('opens the conversation again in a new terminal, which sends nothing and finishes nothing', async () => {
    const s = await setup()
    s.w.set('agy', { mode: 'work' })
    const id = await s.send('antigravity', 'x')
    await s.reach(id, 'running')
    assert.equal(await s.service.open(id), 'focused')
    s.w.signal('quit')
    await until(async () => (await s.service.tick(), s.task(id).cloudId !== undefined), 'the id')
    assert.equal(s.task(id).status, 'unknown')
    assert.equal(await s.service.open(id), 'resumed')
    await until(() => s.w.calls('agy').length === 2, 'the second start')
    const args = s.w.calls('agy')[1]!.args
    assert.equal(args.at(-1), '--conversation=01234567-89ab-4cde-8f01-23456789abcd')
    assert.equal(args.some((a) => a.startsWith('-i')), false)
    s.clock.ahead += 30 * MINUTE
    await s.service.tick()
    assert.deepEqual([s.task(id).status, last(s.task(id)).code], ['unknown', 'agy_closed'], 'idle after a resume proves nothing')
  })

  it('a follow-up sends its text to the same conversation, and only its own answer is kept for it', async () => {
    const s = await setup()
    const id = await s.send('antigravity', 'first')
    await s.reach(id, 'unknown')
    await until(async () => (await s.service.tick(), s.task(id).lastReply === 'the answer'), 'the first answer')
    s.w.signal('quit')
    await until(async () => (await s.service.tick(), s.task(id).cloudId !== undefined), 'the id printed at the end')
    const cloudId = s.task(id).cloudId!
    // A signal that stays would end the next CLI at once: it is removed, and each CLI gets its own.
    rmSync(join(s.w.dir, 'quit'), { force: true })

    await s.service.followUp(id, 'second', 1)
    await until(() => s.w.calls('agy').length === 2, 'the second start')
    const args = s.w.calls('agy')[1]!.args
    assert.deepEqual(args.slice(-2), [`--conversation=${cloudId}`, '-i=second'])
    await until(async () => (await s.service.tick(), s.task(id).turns === 2 && s.task(id).lastReply === 'answer of second'), 'the answer of the follow-up')
    assert.deepEqual([s.task(id).status, last(s.task(id)).code, s.task(id).replyTurn], ['unknown', 'agy_stopped', 2])

    // The conversation the id names is the one that was continued: nothing else was started.
    s.w.signal('quit')
    await until(async () => (await s.service.tick(), s.task(id).cloudId === cloudId && last(s.task(id)).code === 'agy_stopped' && s.task(id).turns === 2), 'the end')
    assert.equal(s.w.calls('agy').length, 2, 'nothing else was started')
  })

  it('a follow-up that prints another conversation at its end is not shown as the same one', async () => {
    const s = await setup()
    const id = await s.send('antigravity', 'first')
    await s.reach(id, 'unknown')
    await until(async () => (await s.service.tick(), s.task(id).lastReply === 'the answer'), 'the first answer')
    s.w.signal('quit')
    await until(async () => (await s.service.tick(), s.task(id).cloudId !== undefined), 'the id')
    rmSync(join(s.w.dir, 'quit'), { force: true })
    s.w.set('agy', { mode: 'other-id' })
    await s.service.followUp(id, 'second', 1)
    await until(async () => (await s.service.tick(), s.task(id).lastReply === 'answer of second'), 'the answer')
    s.w.signal('quit')
    await until(async () => (await s.service.tick(), s.task(id).turns === 2 && s.task(id).evidence.at(-1)!.code === 'agy_other_conversation'), () => 'the refusal')
    assert.equal(s.task(id).cloudId, '01234567-89ab-4cde-8f01-23456789abcd')
  })

  it('a follow-up whose folder cannot be made is not sent, is not shown as sent, and is not repeated', async () => {
    const s = await setup()
    const id = await s.send('antigravity', 'first')
    await s.reach(id, 'unknown')
    await until(async () => (await s.service.tick(), s.task(id).lastReply === 'the answer'), 'the first answer')
    s.w.signal('quit')
    await until(async () => (await s.service.tick(), s.task(id).cloudId !== undefined), 'the id')
    rmSync(join(s.w.dir, 'quit'), { force: true })
    // The folder of the next turn is in the way, so the CLI cannot be handed the text.
    writeFileSync(s.runs.pathOf(id, 2), '')
    await s.service.followUp(id, 'second', 1)
    // Not provable as unsent, so it is unknown and is never sent again by a retry.
    assert.deepEqual([s.task(id).status, last(s.task(id)).code, s.task(id).lastReply], ['unknown', 'launch_unclear', 'the answer'])
    assert.equal(s.w.calls('agy').length, 1, 'nothing was started')
    // Its folder cannot be read, so the CLI cannot be shown to be closed: no second start, whatever the turn number.
    await assert.rejects(s.service.followUp(id, 'second', 2), (err: { code?: string }) => err.code === 'cli_open')
    assert.equal(s.w.calls('agy').length, 1)
  })

  it('stopped with its CLI still open: a follow-up is refused before anything is sent, and the turn is not used', async () => {
    const s = await setup()
    const id = await s.send('antigravity', 'first')
    await s.reach(id, 'unknown')
    await until(async () => (await s.service.tick(), s.task(id).lastReply === 'the answer'), 'the first answer')
    // Nothing has ended the CLI: it stays open at its prompt, so no id is printed yet.
    assert.equal(s.task(id).cloudId, undefined)
    await assert.rejects(s.service.followUp(id, 'second', 1), (err: { code?: string }) => err.code === 'cli_open')
    assert.deepEqual([s.task(id).turns, s.task(id).status, last(s.task(id)).code, s.task(id).followUp], [1, 'unknown', 'agy_stopped', undefined])
    assert.equal(s.w.calls('agy').length, 1, 'no second CLI was started')
    assert.equal(s.service.followUpNote(s.task(id)), 'close_cli')
    // The same refusal is given again, and nothing about the first turn changes.
    await assert.rejects(s.service.followUp(id, 'second', 1), (err: { code?: string }) => err.code === 'cli_open')
    assert.equal(s.task(id).turns, 1)
  })

  it('reopened, and its CLI is still alive: a follow-up is refused, and it is not sent beside that CLI', async () => {
    const s = await setup()
    const id = await s.send('antigravity', 'first')
    await s.reach(id, 'unknown')
    await until(async () => (await s.service.tick(), s.task(id).lastReply === 'the answer'), 'the first answer')
    s.w.signal('quit')
    await until(async () => (await s.service.tick(), s.task(id).cloudId !== undefined), 'the id')
    rmSync(join(s.w.dir, 'quit'), { force: true })
    assert.equal(await s.service.open(id), 'resumed')
    await until(() => s.w.calls('agy').length === 2, 'the reopened CLI')
    await assert.rejects(s.service.followUp(id, 'second', 1), (err: { code?: string }) => err.code === 'cli_open')
    assert.equal(s.task(id).turns, 1)
    assert.equal(s.w.calls('agy').length, 2, 'the reopened CLI is the only one')
    // Once it is closed, the same follow-up can be sent.
    s.w.signal('quit')
    await until(async () => (await s.service.tick(), s.service.busy(s.task(id)) === false), () => 'the reopened CLI closed ' + JSON.stringify(s.task(id).evidence.slice(-2)))
    await s.service.followUp(id, 'second', 1)
    await until(async () => (await s.service.tick(), s.task(id).lastReply === 'answer of second'), 'the answer of the follow-up')
    assert.equal(s.w.calls('agy').length, 3)
  })

  it('a note about follow-up only for a stopped turn: none while starting, running or waiting for the person', async () => {
    const s = await setup()
    s.w.set('agy', { mode: 'work' })
    const id = await s.send('antigravity', 'first')
    assert.equal(s.task(id).status, 'starting')
    assert.equal(s.service.followUpNote(s.task(id)), undefined)
    await s.reach(id, 'running')
    assert.equal(s.service.followUpNote(s.task(id)), undefined, 'running: the CLI is working, nobody is told to close it')
    const asking = await setup()
    asking.w.set('agy', { mode: 'ask' })
    const waiting = await asking.send('antigravity', 'first')
    await asking.reach(waiting, 'needs_input')
    assert.equal(asking.service.followUpNote(asking.task(waiting)), undefined, 'needs_input: no note')
  })

  it('a second follow-up for a turn that is already there is refused', async () => {
    const s = await setup()
    const id = await s.send('antigravity', 'first')
    await s.reach(id, 'unknown')
    await until(async () => (await s.service.tick(), s.task(id).lastReply === 'the answer'), 'the first answer')
    s.w.signal('quit')
    await until(async () => (await s.service.tick(), s.task(id).cloudId !== undefined), 'the id')
    await s.service.followUp(id, 'second', 1)
    await assert.rejects(s.service.followUp(id, 'third', 1), (err: { message?: string }) => /turn_changed/.test(String(err.message ?? err)))
  })
})

describe('antigravity, with a CLI that the test plays', () => {
  const RULE = '─'.repeat(40)
  const answered = (asked: string, ...answer: string[]): string[] => [RULE, `> ${asked}`, ...answer.map((r) => `  ${r}`), RULE, '>', RULE, '? for shortcuts']
  const BOX = ['Question', RULE, 'Question 1/1: Red or blue?', '> 1. Red', '  2. Blue', '  ↑/↓ Navigate · enter Select · esc Skip']
  const printed = (id: string): string[] => ['Resume with --remote-agent -c (or command below):', `agy --remote-agent --conversation=${id}`]
  /** The start of this answer is above the rows that can be read. */
  const LONG = [...Array.from({ length: 396 }, (_, i) => `  row ${i}`), RULE, '>', RULE, '? for shortcuts']
  const A = '01234567-89ab-4cde-8f01-aaaaaaaaaaaa'
  const B = '01234567-89ab-4cde-8f01-bbbbbbbbbbbb'

  async function played(prompt = 'task A', options: Partial<Options> = {}, over: Setup = {}) {
    const s = await setup({ options, ...over })
    s.terminals.silent = true
    const id = await s.send('antigravity', prompt)
    const event = (type: string, more: object = {}): void =>
      appendFileSync(join(s.task(id).runDir!, 'events.jsonl'), `${JSON.stringify({ t: Date.now() + s.clock.ahead, type, ...more })}\n`)
    /** The launcher reports, as when its command runs (again) in the terminal. */
    const starts = (): void => event('launcher', { pid: process.pid, command: 'agy', args: [] })
    const says = (state: string, conversation?: string): void => {
      s.clock.ahead += 1000
      event('state', { s: Date.now() + s.clock.ahead, state, conversation })
    }
    const shows = (...rows: string[]): void => void (s.terminals.opened.at(-1)!.rows = rows)
    const ends = (): void => event('exit', { code: 0 })
    /** Two looks: what is there for a moment only does not count. */
    const now = async (): Promise<string> => {
      for (let i = 0; i < 2; i++) await s.service.tick()
      return `${s.task(id).status}/${last(s.task(id)).code}`
    }
    starts()
    return { ...s, id, event, starts, says, shows, ends, now, t: () => s.task(id) }
  }

  /** One that has worked, stopped and ended. Its conversation can be opened again. */
  async function closed(options: Partial<Options> = {}, answer = 'answer of A') {
    const s = await played('task A', options)
    s.says('working', 'c1')
    s.says('idle', 'c1')
    s.shows(...answered('task A', answer), ...printed(A), ENDED)
    s.ends()
    assert.deepEqual([await s.now(), s.t().cloudId, s.t().lastReply], ['unknown/agy_stopped', A, answer])
    s.clock.ahead += 1000
    return s
  }

  /** The same one in its new terminal. */
  async function reopened(...how: Parameters<typeof closed>) {
    const s = await closed(...how)
    assert.equal(await s.service.open(s.id), 'resumed')
    s.shows()
    s.starts()
    return s
  }

  it('is not finished while its question is open, also when the agent has become idle', async () => {
    const s = await played()
    s.says('working', 'c1')
    s.says('tool_use', 'c1')
    s.shows(...BOX)
    assert.equal(await s.now(), 'needs_input/agy_question')
    s.says('idle', 'c1')
    s.clock.ahead += 10 * MINUTE
    assert.equal(await s.now(), 'needs_input/agy_question')
    assert.deepEqual(s.notices, ['agy_question'])
  })

  it('is not finished after an error or a cancelled turn', async () => {
    const s = await played()
    s.says('working', 'c1')
    s.says('error', 'c1')
    assert.equal(await s.now(), 'unknown/agy_error')
    s.says('idle', 'c1')
    s.clock.ahead += 10 * MINUTE
    assert.equal(await s.now(), 'unknown/agy_stopped')
    assert.equal(s.t().evidence.some((e) => e.status === 'done'), false)
  })

  it('does not need the person for the words of its answer while a menu is in the place of the input box', async () => {
    const words = 'Users who are not logged in see this page.'
    const s = await played('task A', { maxLive: 1 })
    s.says('working', 'c1')
    s.says('idle', 'c1')
    s.shows(...answered('task A', words))
    assert.equal(await s.now(), 'unknown/agy_stopped')
    s.shows(RULE, '> task A', `  ${words}`, RULE, 'Configuration', '> Agent Mode')
    assert.equal(await s.now(), 'unknown/agy_stopped')
    const next = await s.send('antigravity', 'the next one')
    assert.deepEqual([s.notices, s.task(next).queued], [['agy_stopped'], false])
  })

  it('is still running after the short idle between two steps', async () => {
    const s = await played()
    s.says('working', 'c1')
    s.says('idle', 'c1')
    await s.service.tick()
    s.says('working', 'c1')
    assert.equal(await s.now(), 'running/agy_working')
    assert.deepEqual(s.notices, [])
  })

  it('needs the person when it asks to sign in during the work, and is not running then in any case', async () => {
    const s = await played()
    s.says('working', 'c1')
    assert.equal(await s.now(), 'running/agy_working')
    s.says('authenticating')
    assert.equal(await s.now(), 'unknown/agy_stopped')
    s.shows('Antigravity CLI', 'Please sign in to continue')
    assert.equal(await s.now(), 'needs_input/terminal_asks')
  })

  it('does not take the task text for a question', async () => {
    const asked = 'fix: Please sign in to continue is shown twice'
    const s = await played(asked)
    s.shows(RULE, `> ${asked}`)
    assert.equal(await s.now(), 'starting/confirmed')
  })

  it('gives up its slot when no status arrives, and says that somebody must look', async () => {
    const s = await played('one', { maxLive: 1 })
    const next = await s.send('antigravity', 'two')
    assert.equal(s.task(next).queued, true)
    s.clock.ahead += 2 * MINUTE
    assert.equal(await s.now(), 'unknown/agy_silent')
    assert.equal(s.task(next).status, 'starting')
    assert.deepEqual(s.notices, ['agy_silent'])
    s.says('working', 'c1')
    assert.equal(await s.now(), 'running/agy_working', 'it was only late')
  })

  it('keeps its answer and its id when the person goes to another conversation in the same terminal', async () => {
    const s = await played()
    s.says('working', 'c1')
    s.says('idle', 'c1')
    s.shows(...answered('task A', 'answer of A'))
    assert.equal(await s.now(), 'unknown/agy_stopped')
    s.says('working', 'c2')
    s.shows('> something else', '  Users who are not logged in see this page.', ...BOX)
    assert.equal(await s.now(), 'unknown/agy_stopped', 'neither the question nor the words are ours')
    s.says('idle', 'c2')
    s.shows(...answered('something else', 'answer of B'))
    await s.now()
    assert.equal(s.t().lastReply, 'answer of A')
    s.shows(...answered('something else', 'answer of B'), ...printed(B), ENDED)
    s.ends()
    await s.now()
    assert.deepEqual([s.t().lastReply, s.t().cloudId], ['answer of A', undefined])
  })

  it('never exchanges its id, and takes none from a CLI that the person starts later', async () => {
    const s = await played()
    s.says('working', 'c1')
    s.says('idle', 'c1')
    const atEnd = [...answered('task A', 'answer of A'), ...printed(A), ENDED]
    s.shows(...atEnd)
    s.ends()
    await s.now()
    assert.equal(s.t().cloudId, A)
    s.shows(...atEnd, ...answered('by hand', 'answer by hand'), ...printed(B))
    s.clock.ahead += 2 * MINUTE
    await s.now()
    assert.deepEqual([s.t().cloudId, s.t().lastReply], [A, 'answer of A'])
    // Opened again, and left for another conversation there.
    assert.equal(await s.service.open(s.id), 'resumed')
    s.starts()
    s.says('idle', A)
    s.says('working', B)
    s.says('idle', B)
    s.shows(...answered('in B', 'answer of B'), ...printed(B), ENDED)
    s.ends()
    await s.now()
    assert.deepEqual([s.t().cloudId, s.t().lastReply, s.t().status], [A, 'answer of A', 'unknown'])
  })

  describe('opened again', () => {
    /** Another task waits for the only slot. */
    const slot = async (s: Awaited<ReturnType<typeof played>>): Promise<() => TaskStatus | 'queued'> => {
      const next = await s.send('antigravity', 'the next one')
      return () => (s.task(next).queued ? 'queued' : s.task(next).status)
    }

    it('gives its slot back when its question is left open and the terminal closed', async () => {
      const s = await reopened({ maxLive: 1 })
      s.says('idle', A)
      s.shows(...BOX)
      assert.equal(await s.now(), 'needs_input/agy_question')
      const next = await slot(s)
      s.shows(...BOX, ENDED)
      s.ends()
      assert.deepEqual([await s.now(), next()], ['unknown/agy_closed', 'starting'])
    })

    it('gives it back when the question is skipped and nothing runs after it', async () => {
      const s = await reopened({ maxLive: 1 })
      s.says('idle', A)
      s.shows(...BOX)
      assert.equal(await s.now(), 'needs_input/agy_question')
      const next = await slot(s)
      // Drawn again, it can be cut.
      s.shows(...LONG)
      assert.deepEqual([await s.now(), next()], ['unknown/agy_stopped', 'starting'])
      assert.equal(s.t().lastReply, 'answer of A')
    })

    it('gives it back when the person has signed in and sends nothing', async () => {
      const s = await reopened({ maxLive: 1 })
      s.says('authenticating')
      s.shows('Please sign in to continue')
      assert.equal(await s.now(), 'needs_input/terminal_asks')
      const next = await slot(s)
      s.says('idle')
      s.shows()
      assert.deepEqual([await s.now(), next()], ['needs_input/terminal_asks', 'queued'], 'it is just starting')
      s.says('idle', A)
      s.shows(...answered('task A', 'answer of A'))
      assert.deepEqual([await s.now(), next()], ['unknown/agy_stopped', 'starting'])
    })

    for (const [what, more, code] of [['is open', ['idle', A], 'agy_stopped'], ['never says anything', undefined, 'agy_silent']] as const) {
      it(`gives it back when its command was run once more between two looks and ${what}`, async () => {
        const s = await reopened({ maxLive: 1 })
        s.says('working', A)
        assert.equal(await s.now(), 'running/agy_working')
        const next = await slot(s)
        s.ends()
        s.starts()
        if (more) s.says(...more)
        else await s.later(130_000)
        assert.deepEqual([await s.now(), next()], [`unknown/${code}`, 'starting'])
      })
    }

    it('gives it back when its new terminal never runs the command', async () => {
      const s = await reopened({ maxLive: 1 })
      s.says('working', A)
      await s.now()
      const next = await slot(s)
      // Its terminal is gone, and the person opens it again before the next look.
      s.ends()
      s.clock.ahead += 1000
      assert.equal(await s.service.open(s.id), 'resumed')
      assert.deepEqual([await s.now(), next()], ['running/agy_working', 'queued'])
      await s.later(100_000)
      assert.deepEqual([await s.now(), next()], ['unknown/agy_not_reopened', 'starting'])
    })

    it('does not take an old answer on its screen for a prompt', async () => {
      const words = 'Users who are not logged in see this page.'
      const s = await reopened({}, words)
      const screens = [answered('task A', words), [RULE, '> task A', `  ${words}`]]
      for (const rows of screens) {
        s.shows(...rows)
        assert.equal(await s.now(), 'unknown/agy_stopped')
      }
      s.says('idle', A)
      for (const rows of screens) {
        s.shows(...rows)
        assert.equal(await s.now(), 'unknown/agy_stopped', 'its conversation is known')
      }
      s.shows('Antigravity CLI', 'Please sign in to continue')
      assert.equal(await s.now(), 'needs_input/terminal_asks')
    })

    for (const [what, type, more] of [['is not found', 'refused', { reason: 'cli_missing', detail: 'agy' }], ['does not start', 'spawn_error', { code: 'EACCES' }]] as const) {
      it(`has not failed when the CLI ${what}: it was sent long ago`, async () => {
        const s = await closed()
        const told = [...s.notices]
        assert.equal(await s.service.open(s.id), 'resumed')
        s.event(type, more)
        await s.later(2 * MINUTE)
        assert.deepEqual([await s.now(), last(s.t()).detail, s.notices], ['unknown/agy_not_reopened', undefined, told])
        assert.equal(s.t().evidence.some((e) => e.status === 'failed'), false)
        s.clock.ahead += 1000
        assert.equal(await s.service.open(s.id), 'resumed', 'the next try')
        s.starts()
        s.says('working', A)
        assert.equal(await s.now(), 'running/agy_working')
      })
    }

    it('notices within seconds how the opening went, also for a task from last week', async () => {
      const s = await closed()
      s.clock.ahead += 7 * 24 * 60 * MINUTE
      await s.now()
      assert.equal(await s.service.open(s.id), 'resumed')
      s.event('refused', { reason: 'cli_missing', detail: 'agy' })
      assert.equal(await s.now(), 'unknown/agy_not_reopened')
      s.clock.ahead += 1000
      assert.equal(await s.service.open(s.id), 'resumed', 'the next try, at once')
    })

    it('keeps its reason while its new terminal says nothing', async () => {
      const s = await reopened()
      await s.later(130_000)
      assert.equal(await s.now(), 'unknown/agy_stopped')
    })

    it('has one terminal, however often the person asks for it before its launcher comes', async () => {
      const s = await closed()
      assert.deepEqual([await s.service.open(s.id), await s.service.open(s.id)], ['resumed', 'focused'])
      assert.equal(s.terminals.opened.length, 2)
      s.clock.ahead += 2 * MINUTE
      assert.equal(await s.service.open(s.id), 'resumed', 'it never came')
    })

    it('is followed in the terminal that was opened, also when Orca could not save it at once', async () => {
      const s = await closed()
      const before = s.t().runDir
      s.kv.broken = true
      assert.equal(await s.service.open(s.id), 'resumed')
      await assert.rejects(s.service.open(s.id), StorageError, 'nothing more is opened')
      assert.equal(s.terminals.opened.length, 2)
      s.kv.broken = false
      await s.service.tick()
      assert.notEqual(s.t().runDir, before)
      assert.deepEqual([s.t().terminalId, await s.service.open(s.id)], ['term-1', 'focused'])
    })
  })

  it('shows no answer of another conversation that is on the screen before the status says so', async () => {
    const s = await played()
    s.says('working', 'c1')
    s.says('idle', 'c1')
    s.shows(...answered('task A', 'answer of A'))
    assert.equal(await s.now(), 'unknown/agy_stopped')
    await s.later(20_000)
    s.shows(...answered('something else', 'answer of B'))
    await s.now()
    assert.equal(s.t().lastReply, 'answer of A')

    const next = await setup({ w: s.w, base: s.base, kv: s.kv, terminals: s.terminals })
    next.clock.ahead = s.clock.ahead
    for (let i = 0; i < 3; i++) await next.service.tick()
    assert.equal(next.task(s.id).lastReply, 'answer of A', 'a worker that has just started')

    // Shorter than the time between two looks
    s.says('working', 'c1')
    s.says('idle', 'c1')
    s.shows(...answered('and more', 'second answer of A'))
    await s.now()
    assert.equal(s.t().lastReply, 'second answer of A')
  })

  it('a worker that has just started says at once how a CLI has ended', async () => {
    const s = await closed()
    const next = await setup({ w: s.w, base: s.base, kv: s.kv, terminals: s.terminals })
    assert.equal((await next.service.check(s.id)).seen?.code, 'agy_stopped')
  })

  it('shows no answer either that comes while the screen is read', async () => {
    const s = await played()
    s.says('working', 'c1')
    s.says('idle', 'c1')
    s.shows(...answered('task A', 'answer of A'))
    await s.service.tick()
    const read = s.terminals.read.bind(s.terminals)
    s.terminals.read = async (id) => {
      s.shows(...answered('something else', 'answer of B'))
      s.says('idle', 'c2')
      return read(id)
    }
    await s.now()
    assert.equal(s.t().lastReply, undefined)
  })

  it('still works after the computer slept for two hours, and the next one waits', async () => {
    const s = await played('first', { maxLive: 1 })
    s.says('working', 'c1')
    assert.equal(await s.now(), 'running/agy_working')
    const next = await s.send('antigravity', 'second')
    s.clock.ahead += 120 * MINUTE
    assert.deepEqual([await s.now(), s.task(next).queued], ['running/agy_working', true])
    await s.later(61 * MINUTE)
    assert.deepEqual([await s.now(), s.task(next).queued], ['unknown/agy_silent', false], 'an hour in which it could have reported')
  })

  it('does not count the work before its command was run again in the terminal', async () => {
    const s = await played()
    s.says('working', 'c1')
    s.ends()
    assert.equal(await s.now(), 'unknown/agy_closed')
    s.starts()
    s.says('authenticating')
    s.says('idle', 'c1')
    assert.equal(await s.now(), 'unknown/agy_closed')
  })

  it('takes no id from the words of an answer', async () => {
    const s = await played()
    s.says('working', 'c1')
    s.shows(...answered('task A', ...printed(B)), ENDED)
    s.ends()
    await s.now()
    assert.equal(s.t().cloudId, undefined)
  })

  it('does not show the answer before as the newest one', async () => {
    const s = await played()
    s.says('working', 'c1')
    s.says('idle', 'c1')
    s.shows(...answered('task A', 'first answer'))
    await s.now()
    assert.equal(s.t().lastReply, 'first answer')
    s.says('working', 'c1')
    s.says('idle', 'c1')
    s.shows(...LONG)
    await s.now()
    assert.equal(s.t().lastReply, undefined)
  })

  it('says why when the CLI ended before anything began, as one without this option does', async () => {
    const s = await played()
    s.shows('$ the command', STARTS, 'flags provided but not defined: -remote-agent', ENDED, '$')
    s.ends()
    assert.equal(await s.now(), 'unknown/agy_closed')
    assert.equal(last(s.t()).detail, 'flags provided but not defined: -remote-agent')
  })

  it('keeps no row of a screen that is in use, because the last one names the computer', async () => {
    const s = await played()
    s.says('error')
    s.shows('$ the command', STARTS, RULE, '>', RULE, '? for shortcuts      name-of-the-computer')
    assert.equal(await s.now(), 'unknown/agy_error')
    assert.equal(last(s.t()).detail, undefined)
  })
})

describe('a home folder that a shell would interpret', { skip: !WINDOWS && 'Windows only' }, () => {
  // Codex gets no terminal, but the "node" of a version manager hands its arguments to cmd.exe.
  for (const provider of PROVIDERS) {
    it(`${provider}: is refused at once, with the reason, before anything is sent`, async () => {
      for (const [name, sign] of [['R&D-', '& (U+0026)'], ['a^b-', '^ (U+005E)'], ['%OS%-', '% (U+0025)'], ['a\u201d b-', '\u201d (U+201D)']] as const) {
        const s = await setup({ base: tempDir(name) })
        if (CAN_COMPILE) versionManager(s.w)
        const id = await s.send(provider, 'x')
        assert.deepEqual([s.task(id).status, last(s.task(id)).code, last(s.task(id)).detail], ['failed', 'unsafe_path', sign])
        assert.deepEqual([s.terminals.opened, s.w.calls()], [[], []])
      }
    })
  }
})

describe('a terminal that does not do its part', () => {
  for (const provider of ['claude', 'antigravity'] as const) {
    it(`${provider}: a CLI that runs but shows no cloud task does not stay "starting"`, async () => {
      const s = await setup()
      s.w.set(provider === 'claude' ? 'claude' : 'agy', { mode: 'silent' })
      const id = await s.send(provider, 'x')
      await until(() => s.w.calls().length === 1, 'the CLI')
      await s.service.tick()
      assert.equal(s.task(id).status, 'starting')
      s.clock.ahead += 2 * MINUTE
      await s.reach(id, 'unknown')
      assert.equal(last(s.task(id)).code, provider === 'claude' ? 'cli_waits' : 'agy_silent')
      assert.deepEqual(s.notices, [last(s.task(id)).code], 'somebody has to look')
      s.w.signal('go')
      if (provider === 'claude') await until(async () => (await s.service.check(id), s.task(id).status === 'running'), 'running')
    })

    it(`${provider}: a terminal opens also when the plugin finds no Node.js, because its PATH can be another one`, async () => {
      const w = world()
      // A folder of that name is no program, and a relative path would mean the project.
      const env = { ...w.env, PATH: [w.bin, 'relative', tempDir()].join(delimiter) }
      mkdirSync(join(w.bin, WINDOWS ? 'node.exe' : 'node'))
      const s = await setup({ w, env })
      await s.send(provider, 'x')
      await until(() => w.calls().length === 1, 'the CLI in the terminal')

      s.terminals.silent = true
      const id = await s.send(provider, 'y')
      assert.equal(s.task(id).status, 'starting')
      s.clock.ahead += 2 * MINUTE
      await s.reach(id, 'failed')
      assert.equal(last(s.task(id)).code, 'node_missing', 'the likely reason when nothing came of it')
      assert.equal(s.w.calls().length, 1)
    })

    it(`${provider}: does not need the person for ever when its prompt is gone and nothing comes after it`, async () => {
      const s = await setup({ options: { maxLive: 1 } })
      s.terminals.silent = true
      const [id, next] = [await s.send(provider, 'first'), await s.send(provider, 'second')]
      appendFileSync(join(s.task(id).runDir!, 'events.jsonl'), `${JSON.stringify({ t: Date.now(), type: 'launcher', pid: process.pid, command: provider, args: [] })}\n`)
      const shows = (...rows: string[]): void => void (s.terminals.opened[0]!.rows = rows)
      shows('Please sign in to continue')
      await s.later(5 * MINUTE)
      assert.deepEqual([s.task(id).status, s.task(next).queued], ['needs_input', true], 'as long as it asks')
      shows('Signed in.')
      await s.later(MINUTE)
      shows('Please sign in to continue')
      await s.later(MINUTE)
      shows('Signed in.')
      await s.later(MINUTE)
      assert.deepEqual([s.task(id).status, s.task(next).queued], ['needs_input', true], 'it may still begin')
      // The person closes the lid. When the computer wakes, it gets the same time again.
      s.clock.ahead += 60 * MINUTE
      await s.later(MINUTE)
      assert.equal(s.task(id).status, 'needs_input')
      await s.later(MINUTE)
      assert.deepEqual([s.task(id).status, last(s.task(id)).code, s.task(next).queued], ['unknown', provider === 'claude' ? 'cli_waits' : 'agy_silent', false])
    })

    it(`${provider}: a terminal that cannot be opened means failed, and nothing was sent`, async () => {
      const s = await setup()
      s.terminals.fail = 'before'
      const id = await s.send(provider, 'x')
      assert.deepEqual([s.task(id).status, last(s.task(id)).code, last(s.task(id)).detail], ['failed', 'launch_failed', 'no such workspace'])
      assert.deepEqual(s.w.calls(), [])
    })

    it(`${provider}: a terminal that never runs the command is given up, and sends nothing later either`, async () => {
      const s = await setup()
      s.terminals.silent = true
      const id = await s.send(provider, 'x')
      await s.service.tick()
      assert.equal(s.task(id).status, 'starting')
      s.clock.ahead += 2 * MINUTE
      await s.reach(id, 'failed')
      assert.equal(last(s.task(id)).code, 'launcher_silent')
      assert.equal(await ended(s.terminals.run(0)), 3)
      assert.deepEqual(s.w.calls(), [])
    })
  }

  for (const provider of PROVIDERS) {
    it(`${provider}: a start that Orca needs too long to save is given up, and sends nothing afterwards`, async () => {
      const s = await setup()
      const t = await s.service.create({ provider, prompt: 'x', idempotencyKey: 'x', workspace: s.workspace })
      const { set } = s.kv
      let release: (() => void) | undefined
      s.kv.set = async (key, value) => {
        if ((value as TaskRecord).status === 'starting') await new Promise<void>((r) => (release = r))
        return set(key, value)
      }
      const confirmed = s.service.confirm(t.id)
      await until(() => release !== undefined, 'the save')
      s.clock.ahead += 2 * MINUTE
      const look = s.service.tick()
      await new Promise((r) => setTimeout(r, 50))
      release!()
      await Promise.all([confirmed, look])
      assert.deepEqual([s.task(t.id).status, last(s.task(t.id)).code], ['failed', 'launcher_silent'])
      await new Promise((r) => setTimeout(r, 500))
      assert.deepEqual([s.terminals.opened, s.w.calls()], [[], []])
    })
  }

  it('is unknown when Orca answers with an error although the terminal has started', async () => {
    const s = await setup()
    const taken = s.providers.claude.withdraw.bind(s.providers.claude)
    s.terminals.fail = 'late'
    // The launcher takes the text before the plugin can take it back.
    s.providers.claude.withdraw = (t) => {
      const until = Date.now() + 10_000
      while (!existsSync(join(t.runDir!, 'taken')) && Date.now() < until);
      return taken(t)
    }
    const id = await s.send('claude', 'x')
    assert.deepEqual([s.task(id).status, last(s.task(id)).code], ['unknown', 'launch_unclear'])
  })
})

describe('while no folder can be made for a run', () => {
  for (const provider of PROVIDERS) {
    it(`${provider}: a new task has failed, because nothing was sent`, async () => {
      // A file is in its place, or in the place of the folder above, as with a home on a drive that is away.
      for (const inPlaceOf of ['runs', '.']) {
        const base = join(tempDir('home-'), 'base')
        if (inPlaceOf === 'runs') mkdirSync(base)
        writeFileSync(join(base, inPlaceOf), '')
        const s = await setup({ base })
        const id = await s.send(provider, 'x')
        assert.deepEqual([s.task(id).status, last(s.task(id)).code], ['failed', 'launch_failed'], inPlaceOf)
        assert.deepEqual([s.terminals.opened, s.w.calls()], [[], []])
      }
    })
  }

  for (const provider of PROVIDERS) {
    it(`${provider}: has failed also when something else is wrong as well`, async () => {
      const project = await setup({ base: join(tempDir('home-'), 'base') })
      writeFileSync(project.base, '')
      project.workspace.path = join(project.workspace.path, 'gone')
      const path = await setup({ base: join(tempDir('home-'), WINDOWS ? 'a;b' : 'a\nb') })
      writeFileSync(path.base, '')
      for (const s of [project, path]) {
        const id = await s.send(provider, 'x')
        assert.equal(s.task(id).status, 'failed', JSON.stringify(last(s.task(id))))
        assert.deepEqual([s.terminals.opened, s.w.calls()], [[], []])
      }
    })
  }

  it('codex: a follow-up was not sent either, and the next one is', async () => {
    const s = await setup()
    const id = await s.send('codex', 'first')
    await s.reach(id, 'done')
    await until(() => s.runs.removeTask(id), 'the end of the launcher')
    rmdirSync(s.runs.runs)
    writeFileSync(s.runs.runs, '')
    await s.service.followUp(id, 'second', 1)
    assert.deepEqual([s.task(id).status, last(s.task(id)).code, last(s.task(id)).because, s.task(id).lastReply], ['done', 'follow_up_not_sent', 'launch_failed', 'ECHO:first'])
    assert.equal(s.w.calls('codex').length, 1)

    unlinkSync(s.runs.runs)
    await s.service.followUp(id, 'second', s.task(id).turns)
    await s.reach(id, 'done', 3)
    assert.equal(s.task(id).lastReply, 'ECHO:second')
  })

  for (const provider of PROVIDERS) {
    it(`${provider}: is unknown nevertheless when the folder of this turn is there already, with a text that was taken`, async () => {
      for (const project of ['there', 'gone']) {
        const s = await setup()
        const t = await s.service.create({ provider, prompt: 'x', idempotencyKey: 'x', workspace: s.workspace })
        const dir = s.runs.pathOf(t.id, 1)
        mkdirSync(dir, { recursive: true })
        writeFileSync(join(dir, 'taken'), '')
        if (project === 'gone') rmdirSync(s.workspace.path)
        await s.service.confirm(t.id)
        assert.deepEqual([s.task(t.id).status, last(s.task(t.id)).code], ['unknown', 'launch_unclear'], `Orca went back to an older record of a task that was sent; its project is ${project}`)
        assert.deepEqual([s.terminals.opened, s.w.calls()], [[], []])
        for (let looks = 0; looks < 2; looks++) await s.later(2 * MINUTE)
        assert.equal(last(s.task(t.id)).code, 'launch_unclear', 'that there is no record of a launcher says nothing new')
      }
    })
  }
})

describe('while the folder with all runs cannot be reached', () => {
  for (const provider of PROVIDERS) {
    it(`${provider}: a task that runs stays as it is, nobody is called, and it goes on afterwards`, async () => {
      let checked = 0
      const s = await setup({ check: async () => (checked++, { kind: 'transcript', text: FINISHED }) })
      s.w.set('codex', { mode: 'wait' })
      s.w.set('agy', { until: 'go' })
      const id = await s.send(provider, 'x')
      await s.reach(id, 'running')
      const before = plain(s.task(id))
      const back = outOfReach(s.base)
      try {
        await s.later(3 * MINUTE)
        await s.service.check(id)
        assert.deepEqual([plain(s.task(id)), s.notices, checked], [before, [], 0])
      } finally {
        back()
      }
      s.w.signal('go')
      await s.reach(id, provider === 'antigravity' ? 'unknown' : 'done')
      assert.deepEqual([last(s.task(id)).code, s.w.calls().length], [{ codex: 'codex_done', claude: 'claude_turn_ended', antigravity: 'agy_stopped' }[provider], 1])
    })
  }

  it('a task that is just starting is not given up', async () => {
    const s = await setup()
    s.w.set('codex', { mode: 'silent' })
    const id = await s.send('codex', 'x')
    await until(() => s.w.calls('codex').length === 1, 'the CLI')
    const back = outOfReach(s.base)
    try {
      s.w.signal('go')
      await until(() => !isRunning(s.w.calls('codex')[0]!.pid), 'the end of the CLI')
      await s.later(3 * MINUTE)
      assert.equal(s.task(id).status, 'starting')
    } finally {
      back()
    }
    await s.reach(id, 'done')
  })

  it('a removed task is remembered until its files have been deleted', async () => {
    const s = await setup({ deletes: true })
    const id = await s.send('codex', 'x')
    await s.reach(id, 'done')
    const dir = s.task(id).runDir!
    await until(() => readRun(dir, Date.now()).alive === false, 'the end of the launcher')
    const mark = (): boolean => [...s.kv.data.keys()].some((key) => key.startsWith('removed.'))
    const back = outOfReach(s.base)
    try {
      await s.service.forget(id)
      await s.service.cleanUp(0)
      assert.deepEqual([s.runs.removeTask(id), mark()], [false, true])
    } finally {
      back()
    }
    assert.equal(existsSync(dir), true)
    await until(async () => (await s.service.cleanUp(0), !existsSync(dir)), 'its files to be deleted')
    assert.equal(mark(), false)
  })
})

describe('when the files of a task are deleted while it runs', () => {
  const HELD = { codex: { mode: 'wait' }, claude: { mode: 'trust' }, antigravity: { until: 'go' } } as const
  const ways: Record<string, (dir: string, base: string) => void> = {
    'its folder': (dir) => (readdirSync(dir).forEach((name) => unlinkSync(join(dir, name))), rmdirSync(dir)),
    'the whole folder of the plugin': (_, base) => rmSync(base, { recursive: true }),
    'its record': (dir) => unlinkSync(join(dir, 'events.jsonl')),
    // The launcher goes on, and writes that its CLI has ended.
    'its record, which was begun anew': (dir) => writeFileSync(join(dir, 'events.jsonl'), '{"t":1,"type":"exit","code":0,"signal":null}\n')
  }

  /** A task that is under way and has one in the queue behind it. Its CLI has ended since, which nobody has seen yet. */
  async function underWay(provider: ProviderId) {
    const s = await setup({ options: { maxLive: 1 } })
    for (const [name, cli] of [['codex', 'codex'], ['claude', 'claude'], ['antigravity', 'agy']] as const) s.w.set(cli, HELD[name])
    const id = await s.send(provider, 'x')
    await s.reach(id, provider === 'claude' ? 'needs_input' : 'running')
    const next = await s.send(provider, 'next')
    assert.equal(s.task(next).queued, true)
    const dir = s.task(id).runDir!
    for (const name of ['go', 'quit']) s.w.signal(name)
    await until(() => readRun(dir, Date.now()).exit !== undefined && !readRun(dir, Date.now()).alive, 'the end of the launcher')
    s.notices.length = 0
    return { s, id, next, dir, before: plain(s.task(id)) }
  }

  for (const provider of PROVIDERS) {
    for (const [what, remove] of Object.entries(ways)) {
      it(`${provider}: is unknown without ${what}, calls the person once and frees its place`, async () => {
        const { s, id, next, dir } = await underWay(provider)
        await onceUnused(() => remove(dir, s.base))
        for (let looks = 0; looks < 2; looks++) await s.later(2 * MINUTE)
        assert.deepEqual([s.task(id).status, last(s.task(id)).code, s.notices.filter((code) => code === 'files_deleted')], ['unknown', 'files_deleted', ['files_deleted']])
        assert.equal(s.task(next).queued, false)
      })
    }

    it(`${provider}: stays as it is while its record is there and cannot be opened`, async () => {
      const { s, id, next, dir, before } = await underWay(provider)
      const back = outOfReach(join(dir, 'events.jsonl'), ['openSync'])
      try {
        await s.later(3 * MINUTE)
        assert.deepEqual([plain(s.task(id)), s.notices, s.task(next).queued], [before, [], true])
      } finally {
        back()
      }
    })
  }
})

describe('when the person has moved the folder of the plugin and left a link in its place', () => {
  const tree = (dir: string): string[] =>
    readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? tree(join(dir, e.name)) : [`${join(dir, e.name)}: ${readFileSync(join(dir, e.name), 'utf8')}`]))

  it('works behind it, and changes there only what the plugin has named', async () => {
    // Windows allows links of the second kind only to some. The computers of CI may make them, and have to.
    for (const kind of WINDOWS ? (['junction', 'dir'] as const) : (['dir'] as const)) {
      const target = tempDir('other-drive-')
      const base = join(tempDir('home-'), '.orca-cloud-tasks')
      try {
        symlinkSync(target, base, kind)
      } catch (err) {
        if (kind === 'junction' || process.env.CI || (err as NodeJS.ErrnoException).code !== 'EPERM') throw err
        continue
      }
      for (const dir of ['photos', 'runs/photos', 'runs/notes-1']) {
        mkdirSync(join(target, dir), { recursive: true })
        writeFileSync(join(target, dir, 'keep.txt'), dir)
      }
      writeFileSync(join(target, 'runs', 'keep.txt'), 'runs')
      const others = tree(target)

      const s = await setup({ base, deletes: true, check: async () => ({ kind: 'transcript', text: FINISHED }) })
      for (const [provider, status, reply] of [['codex', 'done', 'ECHO:x'], ['claude', 'done', 'the answer'], ['antigravity', 'unknown', undefined]] as const) {
        const id = await s.send(provider, 'x')
        await until(async () => ((await s.service.check(id)), s.task(id).status === status), status)
        if (reply !== undefined) assert.equal(s.task(id).lastReply, reply)
        const dir = join(target, 'runs', `${id}-1`)
        assert.deepEqual([existsSync(join(dir, 'events.jsonl')), last(s.task(id)).code === 'files_unusable'], [true, false])
        s.w.signal('quit')
        await s.service.forget(id, { warned: true })
        await until(async () => (await s.service.cleanUp(0), !existsSync(dir)), 'its files to be deleted')
      }
      assert.deepEqual([tree(target), readdirSync(target).sort()], [others, ['empty', 'photos', 'runs']])
    }
  })

  /** A link that leads to a folder on another drive, and what takes that drive away and brings it back. */
  function moved() {
    const target = tempDir('other-drive-')
    const base = join(tempDir('home-'), '.orca-cloud-tasks')
    symlinkSync(target, base, WINDOWS ? 'junction' : 'dir')
    const move = (from: string, to: string): Promise<void> => onceUnused(() => renameSync(from, to))
    return { target, base, takeAway: () => move(target, `${target}-away`), bringBack: () => move(`${target}-away`, target) }
  }

  it('takes no file for deleted while the other drive is away, and deletes them afterwards', async () => {
    const { target, base, takeAway, bringBack } = moved()
    const s = await setup({ base, deletes: true })
    const [gone, old] = [await s.send('codex', 'x'), await s.send('codex', 'y')] as const
    const folders = [gone, old].map((id) => join(target, 'runs', `${id}-1`))
    for (const id of [gone, old]) await s.reach(id, 'done')
    await until(() => folders.every((dir) => !readRun(dir, Date.now()).alive), 'the end of the launchers')
    const marks = (): number => [...s.kv.data.keys()].filter((key) => key.startsWith('removed.')).length
    await takeAway()
    await s.service.forget(gone)
    await s.service.cleanUp(Infinity)
    assert.deepEqual([marks(), s.task(old).runDir !== undefined], [1, true])
    await bringBack()
    await until(async () => (await s.service.cleanUp(Infinity), !folders.some((dir) => existsSync(dir))), 'the files to be deleted')
    assert.deepEqual([marks(), s.task(old).runDir], [0, undefined])
  })

  for (const provider of PROVIDERS) {
    it(`${provider}: leaves a task as it is while the other drive is away, and goes on afterwards`, async () => {
      const { base, takeAway, bringBack } = moved()
      const s = await setup({ base, check: async () => ({ kind: 'transcript', text: FINISHED }) })
      s.w.set('codex', { mode: 'wait' })
      s.w.set('claude', { mode: 'trust' })
      s.w.set('agy', { until: 'go' })
      const id = await s.send(provider, 'x')
      await s.reach(id, provider === 'claude' ? 'needs_input' : 'running')
      s.w.signal('go')
      // One that is told to quit before it has reported the end of its work was closed during it.
      if (provider === 'antigravity') await until(() => readRun(s.task(id).runDir, Date.now()).states.at(-1)?.state === 'idle', 'the end of its work')
      s.w.signal('quit')
      await until(() => !readRun(s.task(id).runDir, Date.now()).alive, 'the end of the launcher')
      const before = plain(s.task(id))
      await takeAway()
      await s.later(3 * MINUTE)
      assert.deepEqual([plain(s.task(id)), s.notices], [before, provider === 'claude' ? ['terminal_asks'] : []])
      await bringBack()
      await until(async () => (await s.later(MINUTE), ['done', 'unknown'].includes(s.task(id).status)), 'the end')
      assert.equal(last(s.task(id)).code, { codex: 'codex_done', claude: 'claude_turn_ended', antigravity: 'agy_stopped' }[provider])
    })
  }
})

describe('a stored task that names a folder of something else', () => {
  /** What Codex, Antigravity and a launcher left there. Its first line names the program that a Claude check would start. */
  const elsewhere = (): string => {
    const dir = tempDir('elsewhere-')
    const rows = [
      { t: 1, type: 'launcher', pid: 1, command: join(dir, 'a program'), args: [] },
      ...['idle', 'working', 'idle'].map((state, i) => ({ t: 2 + i, s: 2 + i, type: 'state', state, conversation: 'c1' })),
      { t: 9, type: 'exit', code: 0, signal: null }
    ]
    const out = [{ type: 'thread.started', thread_id: 'thread-9' }, { type: 'item.completed', item: { type: 'agent_message', text: 'not ours', phase: 'final_answer' } }, { type: 'turn.completed' }]
    for (const [name, lines] of [['events.jsonl', rows], ['out.jsonl', out]] as const) writeFileSync(join(dir, name), lines.map((l) => `${JSON.stringify(l)}\n`).join(''))
    return dir
  }
  const content = (dir: string): string[] => readdirSync(dir).map((name) => `${name}: ${readFileSync(join(dir, name), 'utf8')}`)

  for (const provider of PROVIDERS) {
    it(`${provider}: is kept and shown as unknown, and that folder is not used`, async () => {
      for (const status of ['starting', 'running', 'needs_input'] as const) {
        const dir = elsewhere()
        const before = content(dir)
        const now = Date.now()
        const stored = record({
          id: 't', provider, status, turns: 1, startedAt: now, updatedAt: now, runDir: dir, evidence: [{ at: now, status, code: 'confirmed' }],
          ...(status === 'starting' ? {} : provider === 'claude' ? { cloudId: 'session_A1', checks: { count: 1, failures: 0, ...(status === 'running' ? { nextAt: now } : {}) } } : { cloudId: 'cloud-1' })
        })
        let checked = 0
        const s = await setup({ kv: memoryKv([['format', 1], ['task.t', plain(stored)]]), check: async () => (checked++, { kind: 'transcript', text: FINISHED }) })
        await asAtStart(s.service)
        await s.later(2 * MINUTE)
        await s.service.check('t')
        assert.deepEqual([s.task('t').status, last(s.task('t')).code, s.task('t').lastReply, s.task('t').checks?.nextAt], ['unknown', 'files_unusable', undefined, undefined], status)
        assert.deepEqual([s.notices, checked, s.terminals.opened.length], [['files_unusable'], 0, 0])
        await s.service.forget('t', { warned: true })
        assert.deepEqual([content(dir), s.service.list()], [before, []])
      }
    })
  }

  it('keeps what is known of a turn that has ended, or that is not looked at again by itself', async () => {
    for (const [provider, status, code] of [['codex', 'done', 'codex_done'], ['claude', 'done', 'claude_turn_ended'], ['claude', 'unknown', 'claude_unreadable']] as const) {
      const stored = record({ id: 't', provider, status, turns: 1, updatedAt: Date.now(), runDir: elsewhere(), cloudId: 'cloud-1', lastReply: 'ours', evidence: [{ at: 1, status, code }] })
      const s = await setup({ kv: memoryKv([['format', 1], ['task.t', plain(stored)]]) })
      await asAtStart(s.service)
      await s.later(2 * MINUTE)
      assert.equal((await s.service.check('t')).seen?.code, 'files_unusable')
      assert.deepEqual([s.task('t').status, last(s.task('t')).code, s.task('t').lastReply, s.notices], [status, code, 'ours', []])
    }
  })
})

describe('after the computer slept', () => {
  for (const [provider, cli, mode, status, code] of [
    ['codex', 'codex', 'wait', 'running', 'codex_ended_early'],
    ['claude', 'claude', 'trust', 'needs_input', 'cli_no_session'],
    ['antigravity', 'agy', 'work', 'running', 'agy_closed']
  ] as const) {
    it(`${provider}: a turn that still runs keeps its state and its slot until its next sign of life is late`, async () => {
      const s = await setup({ options: { maxLive: 1 } })
      s.w.set(cli, { mode })
      const id = await s.send(provider, 'first')
      await s.reach(id, status)
      const next = await s.send(provider, 'second')
      const told = s.notices.length
      const lastSign = (ago: number): void => {
        const at = new Date(Date.now() - ago)
        utimesSync(join(s.task(id).runDir!, 'alive'), at, at)
      }
      lastSign(10 * MINUTE)
      await s.service.tick()
      assert.deepEqual([s.task(id).status, s.task(next).queued, s.notices.length], [status, true, told])
      s.clock.ahead += MINUTE
      await s.service.tick()
      assert.deepEqual([s.task(id).status, last(s.task(id)).code, s.task(next).queued], ['unknown', code, false])

      // A worker that starts later knows nothing of this, and the process id can belong to another program.
      lastSign(20 * MINUTE)
      s.clock.ahead += 2 * MINUTE
      await s.service.tick()
      assert.deepEqual([s.task(id).status, last(s.task(id)).code], ['unknown', code])
    })
  }
})

describe('after the clock was set back', () => {
  const BACK = -8 * 60 * MINUTE

  it('a terminal that never runs the command is given up nevertheless', async () => {
    const s = await setup()
    s.terminals.silent = true
    const id = await s.send('claude', 'x')
    s.clock.ahead = BACK
    await s.service.tick()
    assert.deepEqual([s.task(id).status, last(s.task(id)).code], ['failed', 'launcher_silent'])
  })

  it('a CLI that ended without a session is noticed nevertheless', async () => {
    const s = await setup()
    s.w.set('claude', { mode: 'no-session' })
    const id = await s.send('claude', 'x')
    await until(() => readRun(s.task(id).runDir, Date.now()).exit !== undefined, 'the end of the CLI')
    s.clock.ahead = BACK
    await s.service.tick()
    assert.deepEqual([s.task(id).status, last(s.task(id)).code], ['unknown', 'cli_no_session'])
  })
})

describe('a crash at any moment', () => {
  for (const provider of ['codex', 'claude', 'antigravity'] as const) {
    it(`${provider}: is never sent twice, and never finished without its own evidence`, async () => {
      const s = await setup()
      const id = await s.send(provider, 'once')
      await until(() => s.w.calls().length === 1, 'the start')
      for (const copy of s.kv.copies) {
        const saved = copy.get(`task.${id}`) as TaskRecord | undefined
        if (!saved) continue
        // As if the crash had come before the launcher took the text: same record, new folder.
        const base = tempDir('home-')
        const again = await setup({ w: s.w, base, kv: memoryKv([[`task.${id}`, { ...saved, ...(saved.runDir ? { runDir: join(base, 'runs', `${id}-1`) } : {}) }]]) })
        await asAtStart(again.service)
        assert.equal(again.terminals.opened.length, 0)
        assert.equal(again.task(id).status, saved.status === 'pending' ? 'pending' : 'unknown', `saved as ${saved.status}`)
      }
      assert.equal(s.w.calls().length, 1)
      s.w.signal('quit')
    })
  }
})

describe('fake call log', () => {
  it('can be read between creation and the first append', () => {
    const w = world()
    writeFileSync(join(w.dir, 'calls.jsonl'), '')
    assert.deepEqual(w.calls(), [])
  })

  it('publishes only complete rows and still rejects a broken complete row', () => {
    const w = world()
    const file = join(w.dir, 'calls.jsonl')
    writeFileSync(file, '{"name":"codex"}\n{"name":"cla')
    assert.deepEqual(w.calls(), [{ name: 'codex' }])
    appendFileSync(file, 'ude"}')
    assert.deepEqual(w.calls('claude'), [])
    appendFileSync(file, '\n')
    assert.deepEqual(w.calls('claude'), [{ name: 'claude' }])
    appendFileSync(file, '{"name":\n{"name":"agy"}\n')
    assert.throws(() => w.calls('agy'), SyntaxError)
  })
})

describe('whether the CLI of an Antigravity conversation may still be open', () => {
  const agy = () => {
    const runs = new RunFolders(tempDir(), TEST_CLIS)
    const task = record({ id: 'agy', provider: 'antigravity', status: 'unknown', turns: 1, runDir: runs.pathOf('agy', 1) })
    return { runs, task, provider: new AntigravityProvider({ runs, port: new FakeTerminals({}) }) }
  }

  it('is busy while its run record cannot be read, and not once the record shows that it ended', { skip: !WINDOWS && 'Windows only' }, async () => {
    const { task, provider } = agy()
    mkdirSync(task.runDir!, { recursive: true })
    const events = join(task.runDir!, 'events.jsonl')
    const launcher = JSON.stringify({ t: Date.now(), type: 'launcher', pid: process.pid, command: 'agy' }) + '\n'
    writeFileSync(events, launcher)
    assert.equal(provider.busy(task), true)
    const shell = join(process.env.SystemRoot!, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
    const lock = spawn(shell, ['-NoProfile', '-NonInteractive', '-Command',
      "$f = [IO.File]::Open($env:EVENT_FILE, 'Open', 'Read', 'Delete'); try { [Console]::ReadLine() } finally { $f.Dispose() }"
    ], { windowsHide: true, stdio: ['pipe', 'ignore', 'ignore'], env: { ...process.env, EVENT_FILE: events } })
    try {
      await until(() => readRun(task.runDir, Date.now()).unread === true, 'the event file lock')
      assert.equal(provider.busy(task), true, 'nobody can tell that it is closed')
    } finally {
      lock.stdin.end('\n')
      await ended(lock)
    }
    writeFileSync(events, launcher + JSON.stringify({ t: Date.now(), type: 'exit', code: 0 }) + '\n')
    assert.equal(provider.busy(task), false)
  })

  it('is not busy when its files were cleaned up, so an old task is not blocked', () => {
    const { runs, task, provider } = agy()
    assert.equal(runs.read({ ...task, runDir: undefined }, Date.now()).unread, true)
    assert.equal(provider.busy({ ...task, runDir: undefined }), false)
  })
})
