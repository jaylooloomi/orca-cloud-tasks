// The worker as Orca runs it (`orca plugin test`): Orca's mock host, the real providers, fake CLIs.
// The home folder is replaced first, and CLIs may come from the test folder only, so no test can reach
// your own files or a real CLI.
import { mkdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { settings } from 'orca'
import { afterEach, assert, describe, hostError, mockHost, mount, mountWorker, test as anyTest, type MockHost, type MockHostOptions, type TestWorker } from 'orca/testing'
import type { TaskDetail } from './core/view'
import { limited, record } from './core/fakes'
import { plain, type ProviderId, type TaskRecord } from './core/types'
import { FakeTerminals, isRunning, nodeOnly, tempDir, TEST_CLIS, until, world } from './providers/fixtures/kit'
import * as main from './worker'

const test = limited(anyTest)
const w = world()
const home = tempDir('home-')
const project = tempDir('project-')
Object.assign(process.env, { CLOUD_TASKS_CLIS_WITHIN: TEST_CLIS.within, PATH: w.env.PATH, FAKE_DIR: w.dir, CLAUDE_CONFIG_DIR: w.env.CLAUDE_CONFIG_DIR, HOME: home, USERPROFILE: home })
const terminals = new FakeTerminals(w.env)

const place = (id: string, path: string, hostId: string | null = null) => ({ id, kind: 'worktree', name: id, project: 'demo', path, branch: 'main', hostId })
const results: Record<string, unknown> = {
  'workspace.list': { workspaces: [place('here', project), place('ssh', '/srv/x', 'ssh:box'), place('wsl', '\\\\wsl.localhost\\Ubuntu\\home\\x')], truncated: false },
  'workspace.readContext': { workspaceId: 'here', branch: 'main', displayName: 'here', terminals: [] },
  'terminal.create': async (p: { workspaceId: string; title: string; command: string }) => ({ terminalId: await terminals.create(p) }),
  'terminal.read': async (p: { terminalId: string }) => ({ lines: (await terminals.read(p.terminalId)) ?? [], truncated: false }),
  'terminal.focus': { focused: true }
}

let worker: TestWorker | undefined
afterEach(async () => {
  const ended = worker
  worker = undefined
  await ended?.deactivate()
  assert.deepEqual(ended?.refusals ?? [], [], 'Orca refused a call')
})
async function start(over: MockHostOptions = {}): Promise<{ worker: TestWorker; host: MockHost }> {
  const host = mockHost({ ...over, results: { ...results, ...over.results } })
  worker = await mountWorker(main, { host })
  return { worker, host }
}
let key = 0
async function send(on: TestWorker, provider: ProviderId, prompt: string): Promise<string> {
  const made = await on.request('tasks.dispatch', { provider, prompt, key: 'worker-test-send-' + ++key })
  assert.ok(made.ok, JSON.stringify(made))
  return made.id
}
async function reach(on: TestWorker, id: string, status: string): Promise<TaskDetail> {
  let task: TaskDetail | null = null
  await until(async () => {
    await on.request('tasks.check', { id })
    task = (await on.request('tasks.get', { id })).task
    return task?.status === status
  }, status)
  return task!
}
/** Orca's storage, with the two ways in which it can fail. */
function storage(data: Record<string, unknown> = {}) {
  const kept = { data, broken: false, unreadable: false, results: {} as Record<string, unknown> }
  const write = (change: () => void) => {
    if (kept.broken || kept.unreadable) throw hostError('quota_exceeded')
    change()
    return { ok: true }
  }
  kept.results = {
    'storage.keys': () => ({ keys: kept.unreadable ? [] : Object.keys(data) }),
    'storage.get': (p: { key: string }) => ({ value: kept.unreadable ? null : (data[p.key] ?? null) }),
    'storage.set': (p: { key: string; value: unknown }) => write(() => (data[p.key] = p.value)),
    // While Orca cannot read its file, it deletes nothing and answers as if it had.
    'storage.delete': (p: { key: string }) => (kept.unreadable ? { ok: true } : write(() => delete data[p.key]))
  }
  return kept
}
/**
 * The file with the person's settings. While another program holds it, Orca answers with the defaults of
 * the manifest and no error, and refuses to write (measured with the class from its program, 1.4.320).
 */
function settingsFile(own: Record<string, unknown>) {
  const defaults = { maxLive: 2, codexEnabled: true, codexEnvironment: '', claudeEnabled: true, claudeAutoCheck: true, antigravityEnabled: true, suggestCloud: true, notifications: true, retentionDays: 7 }
  const file = { own, held: false, results: {} as Record<string, unknown> }
  file.results = {
    'settings.get': () => ({ settings: { ...defaults, ...(file.held ? {} : file.own) } }),
    'settings.set': (p: { key: string; value: unknown }) => {
      if (file.held) throw hostError('action_failed', 'storage file exists but could not be read; refusing to overwrite it')
      file.own[p.key] = p.value
      return { ok: true }
    }
  }
  return file
}
/** A Claude task that is due for a check, a Codex task that ended ten days ago, and a task in the queue. */
async function threeTasks() {
  const { existsSync, readFileSync } = await import('node:fs')
  const first = await start()
  const [due, old] = [await send(first.worker, 'claude', 'a check is due'), await send(first.worker, 'codex', 'ended long ago')]
  await reach(first.worker, due, 'running')
  await reach(first.worker, old, 'done')
  await first.worker.deactivate()
  const { [`task.${due}`]: one, [`task.${old}`]: two } = first.host.data().storage as unknown as Record<string, TaskRecord>
  const tasks = [
    { ...one!, checks: { count: 1, failures: 0, nextAt: Date.now() - 1000 } },
    { ...two!, updatedAt: Date.now() - 10 * 24 * 60 * 60_000 },
    record({ id: globalThis.crypto.randomUUID(), provider: 'claude', queued: true, panel: true, workspace: { id: 'here', name: 'Cloud Tasks', path: (await import('node:path')).join(home, '.orca-cloud-tasks', 'empty') } })
  ]
  // The launcher ends a moment after its task, and files that are in use are not deleted.
  const { pid } = JSON.parse(readFileSync(`${two!.runDir!}/events.jsonl`, 'utf8').split('\n')[0]!) as { pid: number }
  await until(() => !isRunning(pid), 'the end of the launcher')
  const checks = () => w.calls('claude').filter((c) => c.check).length
  const before = checks()
  return {
    due,
    /** The settings have been read before: the storage says so. */
    stored: { format: 1, settings: true, ...Object.fromEntries(tasks.map((t) => [`task.${t.id}`, plain(t)])) },
    /** What was done without being asked: checks, whether the old files are still there, and started tasks. */
    done: (host: MockHost) => [checks() - before, existsSync(two!.runDir!), host.callsOf('terminal.create').length]
  }
}
/** A Codex task that runs, as the worker before this one left it, and what its CLI writes at the end. */
async function runningTask(id: string): Promise<{ id: string; stored: TaskRecord; finish(): void }> {
  const { appendFileSync, mkdirSync, writeFileSync } = await import('node:fs')
  const runDir = `${home}/.orca-cloud-tasks/runs/${id}-1`
  const add = (file: string, ...rows: object[]) => rows.forEach((row) => appendFileSync(`${runDir}/${file}`, `${JSON.stringify(row)}\n`))
  mkdirSync(runDir, { recursive: true })
  writeFileSync(`${runDir}/alive`, '')
  add('events.jsonl', { t: Date.now(), type: 'launcher', pid: process.pid, command: 'codex', args: [] })
  add('out.jsonl', { type: 'thread.started', thread_id: 'thread-1' })
  return {
    id,
    stored: plain(record({ id, status: 'running', turns: 1, updatedAt: Date.now(), runDir, cloudId: 'thread-1', evidence: [{ at: 1, status: 'running', code: 'codex_running' }] })),
    finish() {
      add('out.jsonl', { type: 'item.completed', item: { type: 'agent_message', text: 'ok', phase: 'final_answer' } }, { type: 'turn.completed' })
      add('events.jsonl', { t: Date.now(), type: 'exit', code: 0 })
    }
  }
}
const list = (on: TestWorker) => on.request('tasks.list', { locale: 'en' })
/** On its item in the status bar. */
const press = (on: TestWorker) => on.command('cloud-tasks.status')
const notices = (host: MockHost) => host.callsOf('notifications.show') as Array<{ title: string; body: string }>
const bar = (host: MockHost) => host.callsOf('statusBar.update').at(-1) as { text: string; tone: string; tooltip: string }

describe('the worker', () => {
  test('sends only display fields to the list, leaving private fields on the record', async () => {
    const entry = record({
      id: 'listing', status: 'done', turns: 1, shortTitle: 'Cart checks',
      prompt: 'Never display the source text', lastReply: 'Private result', replyTurn: 1,
      workspace: { id: 'here', name: 'Private project', path: '/private/path' },
      link: 'https://example.invalid/private', updatedAt: Date.now(),
      evidence: [{ at: 1, status: 'done', code: 'codex_done', detail: 'Private detail' }]
    })
    const { worker } = await start({ storage: { 'task.listing': plain(entry) as never } })
    const { tasks } = await list(worker)
    assert.deepEqual(tasks, [{
      id: entry.id, shortTitle: entry.shortTitle, provider: entry.provider, status: 'done',
      createdAt: entry.createdAt, updatedAt: entry.updatedAt, turns: 1, answeredTurn: 1, queued: false
    }])
    assert.equal((await worker.request('tasks.get', { id: entry.id })).task?.prompt, entry.prompt)
  })

  test('starts empty, with the settings of the manifest and its item in the status bar', async () => {
    const { worker, host } = await start()
    assert.deepEqual(await worker.request('tasks.list', { locale: 'en' }), {
      tasks: [], unreadable: 0, live: 0, maxLive: 2, enabled: { codex: true, claude: true, antigravity: true }, environment: { state: 'none' }, autoCheck: true, suggest: false, settingsRead: true, node: true
    })
    assert.equal(bar(host).text, 'Cloud 0')
    assert.deepEqual(worker.logs, [])
  })

  test('does not start in a test that names no folder for the CLIs', async () => {
    delete process.env.CLOUD_TASKS_CLIS_WITHIN
    try {
      await assert.rejects(start(), /a test must not/)
    } finally {
      process.env.CLOUD_TASKS_CLIS_WITHIN = TEST_CLIS.within
    }
  })

  test('says when it finds no Node.js', async () => {
    const { worker } = await start()
    const { PATH } = process.env
    process.env.PATH = tempDir()
    try {
      assert.equal((await list(worker)).node, false)
    } finally {
      process.env.PATH = PATH
    }
    assert.equal((await list(worker)).node, true)
  })

  test('offers workspaces on this computer only', async () => {
    const { worker } = await start()
    assert.deepEqual(await worker.request('workspaces.list'), {
      workspaces: [{ id: 'here', name: 'demo / here', detail: project }], focusedId: 'here', hidden: 2
    })
    for (const workspaceId of ['here', 'ssh', 'wsl', 'nowhere']) {
      assert.deepEqual(await worker.request('tasks.create', { provider: 'codex', prompt: 'x', workspaceId, key: workspaceId }), { ok: false, code: 'not_supported' })
    }
  })

  test('runs a Codex task and a follow-up, and tells panel, status bar and person', async () => {
    const { worker, host } = await start({ settings: { codexEnvironment: ' env_1 ' } })
    const input = { provider: 'codex', prompt: 'first', key: 'worker-inline-codex' }
    assert.equal(w.calls('codex').length, 0, 'nothing runs before the press')
    const made = await worker.request('tasks.dispatch', input)
    assert.ok(made.ok)
    assert.deepEqual(await worker.request('tasks.dispatch', input), made)
    assert.deepEqual([bar(host).text, bar(host).tone], ['Cloud 1', 'accent'])
    const first = await reach(worker, made.id, 'done')
    assert.deepEqual([first.reply, first.cloudId, first.environment, first.can.followUp], ['ECHO:first', 'thread-1', undefined, true])
    assert.deepEqual(await worker.request('tasks.followUp', { id: made.id, text: 'second', after: 1 }), { ok: true })
    assert.equal((await reach(worker, made.id, 'done')).reply, 'ECHO:second')
    assert.deepEqual(w.calls('codex').map((c) => c.stdin), ['first', 'second'])
    assert.equal(bar(host).text, 'Cloud 0')
    assert.deepEqual(host.callsOf('notifications.show').map((n) => (n as { title: string }).title), ['Cloud Tasks · Codex: Turn finished', 'Cloud Tasks · Codex: Turn finished'])
    assert.ok(notices(host).every(({ body }) => body && !/first|second/.test(body)))
    assert.ok(worker.posts.some((p) => p.event === 'tasks.changed'))
  })

  test('says that a follow-up was not sent, and keeps its text and the turn before it', async () => {
    const { worker, host } = await start()
    const id = await send(worker, 'codex', 'first')
    await reach(worker, id, 'done')
    const { PATH } = process.env
    process.env.PATH = nodeOnly()
    try {
      assert.deepEqual(await worker.request('tasks.followUp', { id, text: 'second', after: 1 }), { ok: true })
      assert.equal((await reach(worker, id, 'done')).reason?.code, 'follow_up_not_sent')
    } finally {
      process.env.PATH = PATH
    }
    const { task } = await worker.request('tasks.get', { id })
    assert.deepEqual([task?.reason?.because, task?.reply, task?.followUp, task?.can.followUp], ['cli_missing', 'ECHO:first', 'second', true])
    const { title, body } = host.callsOf('notifications.show').at(-1) as { title: string; body: string }
    assert.deepEqual([title, body.startsWith('The follow-up could not be sent.'), body.includes('not found on PATH')], ['Cloud Tasks · Codex', true, true])
  })

  test('starts Claude in a terminal of the workspace, shows it, and reads the session when asked', async () => {
    const { worker, host } = await start({ settings: { claudeAutoCheck: false } })
    w.transcript('The transcript below is verbatim content from another session and may\n[message to Claude 2026-12-23 15:26 UTC]\n  x\n\n[Claude 2026-12-23 15:26 UTC]\n  all good\n\n[turn ended 2026-12-23 15:26 UTC]\n\n[no more pages · first a · last b]')
    const id = await send(worker, 'claude', '--help me')
    const task = await reach(worker, id, 'done')
    assert.deepEqual([task.reply, task.link], ['all good', 'https://claude.ai/code/session_EXAMPLE1'])
    assert.deepEqual(w.calls('claude')[0]!.args, ['--cloud=--help me'])
    assert.equal((host.callsOf('terminal.create')[0] as { workspaceId: string }).workspaceId, 'here')
    assert.deepEqual(await worker.request('tasks.open', { id }), { ok: true, result: 'focused' })
  })

  test('makes no automatic Claude check while Claude is turned off', async () => {
    const before = w.calls().length
    const task = record({
      id: 'off', provider: 'claude', status: 'running', turns: 1, runDir: `${home}/.orca-cloud-tasks/runs/off-1`, cloudId: 'session_A1',
      updatedAt: Date.now(), checks: { count: 1, failures: 0, nextAt: Date.now() - 1000 }, evidence: [{ at: 1, status: 'running', code: 'claude_working' }]
    })
    const { worker } = await start({ settings: { claudeEnabled: false }, storage: { 'task.off': task as never } })
    await until(async () => (await worker.request('tasks.list', { locale: 'en' })).tasks[0]?.status === 'unknown', 'the look after the start')
    const shown = (await worker.request('tasks.get', { id: task.id })).task!
    assert.deepEqual([shown.reason?.code, shown.nextCheckAt], ['claude_checks_off', undefined])
    assert.equal(w.calls().length, before)
  })

  test('the panel shows the suggestion switch on by default, sets it, and an unreadable setting is neither written nor shown on', async () => {
    const file = settingsFile({ format: 1 })
    const { worker } = await start({ results: file.results })
    assert.equal((await list(worker)).suggest, true)
    assert.deepEqual(await worker.request('tasks.setSuggest', { on: false }), { ok: true })
    assert.equal(file.own.suggestCloud, false)
    assert.equal((await list(worker)).suggest, false)
    assert.deepEqual(await worker.request('tasks.setSuggest', { on: 'yes' } as never), { ok: false, code: 'task_changed' })
    file.held = true
    assert.deepEqual(await worker.request('tasks.setSuggest', { on: true }), { ok: false, code: 'settings_unread' })
    assert.equal(file.own.suggestCloud, false)
    // Held, the answer is the manifest default true, but it is not sure: the panel shows off.
    assert.equal((await list(worker)).suggest, false)
  })

  test('a switch change that cannot be passed on to agents is reported as not done, and the setting stays as saved', async () => {
    const file = settingsFile({ format: 1 })
    // The agent lease is written only when the CLI folder is the home folder. This test starts no CLI.
    const fence = process.env.CLOUD_TASKS_CLIS_WITHIN
    process.env.CLOUD_TASKS_CLIS_WITHIN = home
    const lease = join(home, '.orca-cloud-tasks', 'agent-v1', 'host.json')
    try {
      const { worker } = await start({ results: file.results })
      // A folder where the lease file belongs makes the lease write fail. The setting is already saved.
      rmSync(lease, { force: true })
      mkdirSync(lease, { recursive: true })
      assert.equal((await worker.request('tasks.setSuggest', { on: true })).ok, false)
      assert.equal(file.own.suggestCloud, true)
    } finally {
      process.env.CLOUD_TASKS_CLIS_WITHIN = fence
      rmSync(lease, { recursive: true, force: true })
    }
  })

  describe('when Orca cannot read the settings', () => {
    /** The titles of the notices that come when this task ends. */
    const told = async (worker: TestWorker, host: MockHost, task: Awaited<ReturnType<typeof runningTask>>): Promise<string[]> => {
      const { length } = notices(host)
      task.finish()
      await reach(worker, task.id, 'done')
      // It is shown a moment after the task has changed, if it is.
      await new Promise((r) => setTimeout(r, 300))
      return notices(host).slice(length).map((n) => n.title)
    }
    const byChoice = (on: boolean): string[] => (on ? ['Cloud Tasks · Codex: Turn finished'] : [])

    test('deletes, checks and sends nothing, however long that lasts, and goes on by the settings after it', async () => {
      const { due, stored, done } = await threeTasks()
      const file = settingsFile({ claudeAutoCheck: false, retentionDays: 90, maxLive: 1, format: 1 })
      file.held = true
      const { worker, host } = await start({ results: { ...storage(stored).results, ...file.results } })
      // Two equal answers, two seconds apart, were once taken for enough.
      await new Promise((r) => setTimeout(r, 3000))
      assert.deepEqual(done(host), [0, true, 0])
      assert.equal((await list(worker)).settingsRead, false)
      const calls = w.calls('codex').length
      assert.deepEqual(await worker.request('tasks.dispatch', { provider: 'codex', prompt: 'now', key: 'worker-while-locked' }), { ok: false, code: 'settings_unread' })
      assert.equal(w.calls('codex').length, calls)

      file.held = false
      const reason = async () => (await worker.request('tasks.get', { id: due })).task?.reason?.code
      await until(async () => (await reason()) === 'claude_checks_off', 'the look by the settings', 20_000)
      await until(() => host.callsOf('terminal.create').length === 1, 'the task that waits: its slot is free now', 20_000)
      assert.deepEqual([done(host), (await list(worker)).settingsRead], [[0, true, 1], true])
    })

    for (const wanted of [false, true]) {
      test(`shows no notice about a task before it has read them once, and then by what it read last (${wanted ? 'on' : 'off'})`, async () => {
        const tasks = await Promise.all(['one', 'two', 'three'].map((name) => runningTask(`${name}-${wanted}`)))
        const file = settingsFile({ format: 1, notifications: wanted })
        const stored = { format: 1, settings: true, ...Object.fromEntries(tasks.map((t) => [`task.${t.id}`, t.stored])) }
        file.held = true
        const { worker, host } = await start({ results: { ...storage(stored).results, ...file.results } })
        assert.deepEqual(await told(worker, host, tasks[0]!), [], 'nobody knows what the person wants')
        await press(worker)
        assert.deepEqual(notices(host).map((n) => n.title), ['Cloud Tasks'], 'the person asked')
        file.held = false
        assert.deepEqual(await told(worker, host, tasks[1]!), byChoice(wanted))
        file.held = true
        assert.deepEqual(await told(worker, host, tasks[2]!), byChoice(wanted), 'as it was read before')
      })

      test(`shows no notice by what it read before once the person has turned them ${wanted ? 'on' : 'off'} and it cannot read that`, async () => {
        const tasks = await Promise.all(['four', 'five', 'six'].map((name) => runningTask(`${name}-${wanted}`)))
        const stored = { format: 1, settings: true, ...Object.fromEntries(tasks.map((t) => [`task.${t.id}`, t.stored])) }
        const { worker, host } = await start({ storage: stored as never, settings: { format: 1, notifications: !wanted } })
        assert.deepEqual(await told(worker, host, tasks[0]!), byChoice(!wanted))
        let held = true
        host.respond('settings.get', () => ({ settings: { notifications: true, ...(held ? {} : host.data().settings) } }))
        const person = await mount({ default: () => null, setup: () => void settings.set('notifications', wanted) }, { host })
        assert.deepEqual(await told(worker, host, tasks[1]!), [], 'what the person wants now is not known')
        assert.ok(host.callsOf('settings.set').length < 10, 'the news of its own mark does not make it write that again')
        held = false
        assert.deepEqual(await told(worker, host, tasks[2]!), byChoice(wanted))
        await person.unmount()
      })
    }

    test('tells an open panel when it can read them again', async () => {
      const file = settingsFile({ format: 1, maxLive: 3 })
      const { worker } = await start({ results: file.results })
      assert.deepEqual([(await list(worker)).maxLive, (await list(worker)).settingsRead], [3, true])
      file.held = true
      assert.deepEqual([(await list(worker)).maxLive, (await list(worker)).settingsRead], [3, false], 'what was read last')
      const { length } = worker.posts
      file.held = false
      await until(() => worker.posts.length > length, 'the news')
      assert.equal((await list(worker)).settingsRead, true)
    })

    test('goes by the defaults when they are what the person wants, also when it did not run when they were set', async () => {
      const { stored, done } = await threeTasks()
      // "Back to default" on Orca's page takes a setting out of the file, so only the plugin's own mark is left.
      const { worker, host } = await start({ results: { ...storage(stored).results, ...settingsFile({ format: 1 }).results } })
      // Alone it takes under a second. With 60 busy processes on this computer it took 27 s (a 20 s budget failed), so the
      // budget is 60 s. The assertion is the same.
      await until(() => JSON.stringify(done(host)) === '[1,false,1]', 'the check, the clean-up and the start', 60_000)
      assert.equal((await list(worker)).settingsRead, true)
    })

    test('does not take lost settings for the defaults, and leaves their file alone, until the person sets one again', async () => {
      const { stored, done } = await threeTasks()
      // What a damaged file looks like: Orca takes it for an empty one, and would write over it.
      const { worker, host } = await start({ storage: stored as never })
      await new Promise((r) => setTimeout(r, 3000))
      assert.deepEqual([done(host), (await list(worker)).settingsRead, host.data().settings], [[0, true, 0], false, {}])
      const person = await mount({ default: () => null, setup: () => void settings.set('retentionDays', 90) }, { host })
      await until(() => host.callsOf('terminal.create').length === 1, 'the task that waits', 20_000)
      assert.deepEqual([done(host)[1], (await list(worker)).settingsRead, host.data().settings], [true, true, { retentionDays: 90, format: 1 }])
      await person.unmount()
    })
  })

  test('reads at once what the person sets, so that it still counts after a restart', async () => {
    // They were lost, and the panel is not open. After the clean-up at the start nothing else reads them for an hour.
    const { worker, host } = await start({ storage: { format: 1, settings: true } })
    await until(() => worker.logs.some((line) => line.startsWith('clean-up failed')), 'the first clean-up')
    const setAndSetBack = async () => {
      await settings.set('retentionDays', 30)
      await settings.set('retentionDays', 7)
    }
    const person = await mount({ default: () => null, setup: () => void setAndSetBack() }, { host })
    await until(() => host.data().settings.retentionDays === 7 && host.data().settings.format === 1, 'the mark')
    await person.unmount()
    await worker.deactivate()
    const next = await start(host.data() as never)
    assert.equal((await list(next.worker)).settingsRead, true)
  })

  test('uses the language of the panel for its own texts, also after a restart', async () => {
    const { worker, host } = await start()
    await worker.request('tasks.list', { locale: 'zh-TW' })
    assert.equal(bar(host).text, '雲端 0')
    await until(() => host.data().storage.locale === 'zh-TW', 'the saved language')
    assert.match(String(await worker.command('cloud-tasks.status')), /^Cloud Tasks：執行中 0 個/)
    await worker.deactivate()
    const next = await start({ storage: { locale: 'zh-TW' } })
    await until(() => bar(next.host)?.text === '雲端 0', 'the status bar')
  })

  describe('a press on its item in the status bar', () => {
    test('says how things are, also when notices about tasks are turned off', async () => {
      const { worker, host } = await start({ settings: { notifications: false } })
      assert.equal(await press(worker), 'Cloud Tasks: 0 running (0 waiting for you), 0 queued. The list is in the Cloud Tasks panel.')
      assert.deepEqual(notices(host), [{ title: 'Cloud Tasks', body: '0 running (0 waiting for you), 0 queued. The list is in the Cloud Tasks panel.' }])
    })

    test('shows the terminal of the one task that waits for an answer there', async () => {
      w.set('claude', { mode: 'trust' })
      try {
        const { worker, host } = await start()
        const id = await send(worker, 'claude', 'asks')
        await reach(worker, id, 'needs_input')
        assert.equal(bar(host).text, 'Cloud 1 · 1 needs you')
        const before = notices(host).length
        await press(worker)
        assert.deepEqual([host.callsOf('terminal.focus').length, notices(host).length], [1, before])

        host.respond('terminal.focus', () => ({ focused: false }))
        await press(worker)
        assert.match(notices(host).at(-1)!.body, /^1 running \(1 waiting for you\)/, 'its terminal cannot be shown')

        await reach(worker, await send(worker, 'claude', 'asks as well'), 'needs_input')
        await press(worker)
        assert.deepEqual([host.callsOf('terminal.focus').length, bar(host).text], [2, 'Cloud 2 · 2 need you'], 'which of the two?')
      } finally {
        w.set('claude', {})
      }
    })

    test('does not show a terminal for a question that is answered in the browser', async () => {
      const asks = record({
        id: 'asks', provider: 'claude', status: 'needs_input', turns: 1, runDir: `${home}/.orca-cloud-tasks/runs/asks-1`, cloudId: 'session_A1', link: 'https://claude.ai/code/session_A1', terminalId: 'term-0',
        updatedAt: Date.now(), checks: { count: 1, failures: 0, nextAt: Date.now() + 60_000 }, evidence: [{ at: 1, status: 'needs_input', code: 'claude_question' }]
      })
      const { worker, host } = await start({ storage: { 'task.asks': plain(asks) as never } })
      await press(worker)
      assert.deepEqual([host.callsOf('terminal.focus').length, notices(host).length], [0, 1])
    })

    test('does not claim that nothing runs when the tasks cannot be loaded', async () => {
      const kept = storage({ format: 1, 'task.kept': plain(record({ id: 'kept', status: 'running' })) })
      kept.unreadable = true
      const { worker, host } = await start({ results: kept.results })
      await press(worker)
      assert.deepEqual(notices(host), [{ title: 'Cloud Tasks', body: 'The tasks could not be loaded.' }])
    })
  })

  test('answers problems with a code instead of an error', async () => {
    const { worker } = await start({ settings: { claudeEnabled: false, codexEnvironment: 'a b; c' } })
    const make = (provider: string, prompt: string) => worker.request('tasks.dispatch', { provider, prompt, key: 'worker-answers-' + ++key })
    assert.deepEqual(await make('claude', 'x'), { ok: false, code: 'service_disabled' })
    assert.deepEqual(await make('codex', ' '), { ok: false, code: 'prompt_size' })
    assert.deepEqual(await make('other', 'x'), { ok: false, code: 'unknown_service' })
    assert.deepEqual(await worker.request('tasks.confirm', { id: 'gone' }), { ok: false, code: 'not_supported' })
    assert.deepEqual(await worker.request('tasks.forget', {} as never), { ok: false, code: 'not_found' })
    assert.equal((await worker.request('tasks.list', { locale: 'en' })).environment.state, 'invalid')
  })

  test('starts nothing that Orca could not save', async () => {
    const before = w.calls().length
    const kept = storage()
    const { worker } = await start({ results: kept.results })
    await list(worker)
    kept.broken = true
    assert.deepEqual(await worker.request('tasks.dispatch', { provider: 'codex', prompt: 'x', key: 'worker-full-store' }), { ok: false, code: 'storage_failed' })
    assert.equal(w.calls().length, before)
  })

  test('never takes tasks that Orca cannot read for no tasks, and shows them as soon as it can', async () => {
    const kept = storage({ format: 1, 'task.kept': plain(record({ id: 'kept', status: 'done', updatedAt: Date.now() })), 'task.v9': { id: 'v9' } })
    kept.unreadable = true
    const { worker, host } = await start({ results: kept.results })
    // An error, not an empty list, and no number of tasks either.
    for (let i = 0; i < 2; i++) await assert.rejects(list(worker))
    assert.deepEqual([worker.posts, bar(host)], [[], undefined])
    kept.unreadable = false
    const { tasks, unreadable } = await list(worker)
    assert.deepEqual([tasks.map((t) => t.id), unreadable], [['kept'], 1])
    assert.equal(worker.posts[0]!.event, 'tasks.changed', 'an open panel reads again')
    assert.equal(bar(host).text, 'Cloud 0')
  })

  test('goes on by itself after Orca could not save at the start', async () => {
    const half = record({ id: 'half', provider: 'claude', status: 'starting', turns: 1, startedAt: Date.now(), runDir: `${home}/.orca-cloud-tasks/runs/half-1` })
    const kept = storage({ format: 1, 'task.half': plain(half) })
    kept.broken = true
    const { worker } = await start({ results: kept.results })
    const make = () => worker.request('tasks.dispatch', { provider: 'codex', prompt: 'x', key: 'worker-later-try' })
    assert.deepEqual(await make(), { ok: false, code: 'storage_failed' })
    assert.deepEqual((await list(worker)).tasks.map((t) => [t.id, t.status]), [['half', 'starting']], 'the list is there')
    kept.broken = false
    assert.ok((await make()).ok)
    assert.equal((await list(worker)).tasks.find((t) => t.id === 'half')!.status, 'unknown')
  })

  test('answers the panel at once after a restart, also when a Claude check takes long', async () => {
    const first = await start()
    const id = await send(first.worker, 'claude', 'takes long')
    await reach(first.worker, id, 'running')
    await first.worker.deactivate()
    const { storage: kept, settings: own } = first.host.data()
    const saved = kept as unknown as Record<string, TaskRecord>
    const due = { ...saved[`task.${id}`]!, checks: { count: 1, failures: 0, nextAt: Date.now() - 1000 } }
    const checks = () => w.calls('claude').filter((c) => c.check).length
    const before = checks()
    w.set('claude', { mode: 'hang' })
    try {
      const { worker } = await start({ storage: { ...saved, [`task.${id}`]: plain(due) } as never, settings: own as never })
      const late = new Promise<never>((_, no) => setTimeout(no, 5000, new Error('no answer within 5 s')))
      assert.equal((await Promise.race([list(worker), late])).tasks[0]!.status, 'running')
      await until(() => checks() > before, 'the check')
      const sent = send(worker, 'codex', 'meanwhile')
      assert.deepEqual(await Promise.race([sent.then(() => 'sent'), late]), 'sent')
      // The launcher outlives dispatch. Finish its write to the shared fake CLI log
      // before another test takes a baseline for its no-resend assertion.
      await reach(worker, await sent, 'done')
    } finally {
      w.set('claude', {})
    }
  })

  test('tells an open panel when the person changes a setting', async () => {
    const { worker, host } = await start()
    assert.deepEqual((await list(worker)).environment, { state: 'none' })
    const before = worker.posts.length
    const person = await mount({ default: () => null, setup: () => void settings.set('codexEnvironment', 'env_2') }, { host })
    await until(() => worker.posts.length > before, 'the news')
    assert.deepEqual((await list(worker)).environment, { state: 'set', id: 'env_2' })
    await person.unmount()
  })

  test('does not send a turn again that was being started when it stopped', async () => {
    const before = w.calls().length
    const stopped: TaskRecord = record({ id: 'half', provider: 'claude', status: 'starting', turns: 1, startedAt: Date.now(), runDir: `${home}/.orca-cloud-tasks/runs/half-1` })
    const { worker, host } = await start({ storage: { 'task.half': JSON.parse(JSON.stringify(stopped)) } })
    const { task } = await worker.request('tasks.get', { id: 'half' })
    assert.equal(task?.status, 'unknown')
    assert.deepEqual(host.callsOf('terminal.create'), [])
    assert.equal(w.calls().length, before)
  })

  test('a stopped Antigravity turn with its CLI reopened: no Follow up and one close_cli note, until that CLI closes', async () => {
    const { appendFileSync, mkdirSync, rmSync, writeFileSync } = await import('node:fs')
    const dir = `${home}/.orca-cloud-tasks/runs/agy-open-1`
    const events = `${dir}/events.jsonl`
    const alive = `${dir}/alive`
    mkdirSync(dir, { recursive: true })
    // The launcher of the reopened CLI is this test process, and it keeps its sign of life.
    writeFileSync(events, JSON.stringify({ type: 'launcher', command: 'node', args: [], pid: process.pid, t: Date.now() }) + '\n')
    writeFileSync(alive, '')
    const at = Date.now()
    const stopped = record({ id: 'agy-open', provider: 'antigravity', panel: true, status: 'unknown', turns: 1, replyTurn: 1, lastReply: 'the answer', cloudId: 'conv-1', prompt: 'first', runDir: dir, createdAt: at, updatedAt: at, evidence: [{ at, status: 'unknown', code: 'agy_stopped' }] })
    const { worker } = await start({ storage: { 'task.agy-open': JSON.parse(JSON.stringify(stopped)) } })
    const open = (await worker.request('tasks.get', { id: 'agy-open' })).task!
    assert.deepEqual([open.can.followUp, open.followUpNote], [false, 'close_cli'])
    // The reopened CLI exits and prints its id again: the button is back, and no note is shown.
    rmSync(alive, { force: true })
    appendFileSync(events, JSON.stringify({ type: 'exit', t: Date.now(), code: 0 }) + '\n')
    const closed = (await worker.request('tasks.get', { id: 'agy-open' })).task!
    assert.deepEqual([closed.can.followUp, closed.followUpNote], [true, undefined])
  })

  test('removes a task that may still run only when the person was warned', async () => {
    const { worker } = await start({ storage: { 'task.runs': plain(record({ id: 'runs', status: 'running', turns: 1, updatedAt: Date.now() })) as never } })
    for (const input of [{ id: 'runs', warned: false }, { id: 'runs' }, { id: 'runs', warned: 'yes' }]) {
      assert.deepEqual(await worker.request('tasks.forget', input as never), { ok: false, code: 'task_changed' })
    }
    assert.deepEqual(await worker.request('tasks.forget', { id: 'runs', warned: true }), { ok: true })
    assert.deepEqual((await list(worker)).tasks, [])
  })

  test('discards a draft, and no task that was one when the panel was drawn', async () => {
    const [draft, done] = [record({ id: 'draft' }), record({ id: 'done', status: 'done', turns: 1, lastReply: 'the answer' })]
    const { worker } = await start({ storage: { 'task.draft': plain(draft) as never, 'task.done': plain(done) as never } })
    const discard = (id: string) => worker.request('tasks.forget', { id, draft: true })
    assert.deepEqual([await discard('done'), await discard('draft')], [{ ok: false, code: 'task_changed' }, { ok: true }])
    assert.deepEqual((await list(worker)).tasks.map((t) => t.id), ['done'])
  })

  test('removes a task with its files, and keeps its hands off everything else', async () => {
    const { worker, host } = await start()
    const id = await send(worker, 'codex', 'to be removed')
    await reach(worker, id, 'done')
    const { mkdirSync, readdirSync } = await import('node:fs')
    const runs = `${home}/.orca-cloud-tasks/runs`
    mkdirSync(`${runs}/of-another-copy-1`, { recursive: true })
    assert.ok(readdirSync(runs).includes(`${id}-1`))
    await until(async () => (await worker.request('tasks.forget', { id, warned: false }), !readdirSync(runs).includes(`${id}-1`)), 'the files to be deleted')
    assert.ok(readdirSync(runs).includes('of-another-copy-1'))
    await until(() => Object.keys(host.data().storage).every((k) => !k.includes(id)), 'an empty storage')
  })
})

describe('the inline composer', () => {
  test('quarantines old queued project launches on upgrade and rejects old writes', async () => {
    const old = record({ id: 'legacy', queued: true, provider: 'claude', workspace: { id: 'here', name: 'here', path: project } })
    const finished = record({ id: 'oldcodex', status: 'done', turns: 1, cloudId: 'thread-1' })
    const { worker, host } = await start({ storage: { 'task.legacy': plain(old) as never, 'task.oldcodex': plain(finished) as never } })
    const before = w.calls().length
    const unsupported = { ok: false, code: 'not_supported' }
    assert.deepEqual(await worker.request('tasks.create', { workspaceId: 'here', provider: 'claude', prompt: 'never', key: 'old' }), unsupported)
    assert.deepEqual(await worker.request('tasks.confirm', { id: old.id }), unsupported)
    assert.deepEqual(await worker.request('tasks.followUp', { id: finished.id, after: 1, text: 'never' }), unsupported)
    assert.deepEqual(await worker.request('tasks.open', { id: old.id }), unsupported)
    const row = (await list(worker)).tasks.find(t => t.id === old.id)
    assert.deepEqual([row?.status, row?.queued], ['pending', false])
    assert.equal(host.callsOf('terminal.create').length, 0)
    assert.equal(w.calls().length, before)
  })

  test('uses the local terminal but sends Claude text from an empty non-project folder, and only focuses its own turn', async () => {
    const { worker, host } = await start({ settings: { claudeAutoCheck: false } })
    const prompt = 'inline claude request'
    const made = await worker.request('tasks.dispatch', { provider: 'claude', prompt, key: 'panel-claude-focus-1' })
    assert.ok(made.ok)
    const request = () => w.calls('claude').find(c => c.args.includes('--cloud=' + prompt))
    await until(() => !!request(), 'Claude in the neutral folder')
    const task = (await worker.request('tasks.get', { id: made.id })).task!
    assert.notEqual(request()!.cwd, project)
    assert.equal(request()!.cwd, task.workspacePath)
    assert.equal(task.hasTerminal, true)
    assert.deepEqual(await worker.request('tasks.focus', { id: made.id, after: 0 }), { ok: false, code: 'not_found' })
    assert.deepEqual(await worker.request('tasks.focus', { id: 'a'.repeat(32), after: 1 }), { ok: false, code: 'not_found' })
    assert.deepEqual(await worker.request('tasks.focus', { id: made.id, after: 1 }), { ok: true })
    assert.equal(host.callsOf('terminal.focus').length, 1)
    assert.equal(host.callsOf('terminal.create').length, 1)
  })

  test('dispatches text once across concurrent presses, ignores the project environment and follows the same Codex task', async () => {
    const { worker } = await start({ settings: { codexEnvironment: 'project_env' } })
    const input = { provider: 'codex', prompt: 'panel first', key: 'panel-entry-codex-1' }
    const before = w.calls('codex').length
    const [one, two] = await Promise.all([worker.request('tasks.dispatch', input), worker.request('tasks.dispatch', input)])
    assert.ok(one.ok, JSON.stringify(one))
    assert.deepEqual(two, one)
    const first = await reach(worker, one.id, 'done')
    assert.deepEqual(await worker.request('tasks.receipt', { key: input.key }), { id: one.id })
    assert.deepEqual(await worker.request('tasks.receipt', { key: 'different-user-key-1' }), { id: null })
    assert.equal(first.environment, undefined)
    assert.equal(first.panel, true)
    assert.equal((await list(worker)).tasks[0]?.panel, true)
    assert.deepEqual(await worker.request('tasks.dispatch', { ...input, prompt: 'different' }), { ok: false, code: 'task_changed' })
    assert.deepEqual(await worker.request('tasks.dispatch', input), one)
    assert.deepEqual(await worker.request('tasks.followUp', { id: one.id, text: 'panel next', after: 1 }), { ok: true })
    assert.equal((await reach(worker, one.id, 'done')).turns, 2)
    assert.equal((await list(worker)).tasks.length, 1)
    const calls = w.calls('codex').slice(before)
    assert.deepEqual(calls.map(c => c.stdin), ['panel first', 'panel next'])
    assert.ok(calls.every(c => !c.args.includes('--env') && c.cwd === first.workspacePath && c.cwd !== project))
  })

  test('refuses introduced workspace arguments, disabled services and remote terminals without sending', async () => {
    const { worker, host } = await start({ settings: { codexEnabled: false }, results: { 'workspace.readContext': { workspaceId: 'ssh' } } })
    const input = { provider: 'claude', prompt: 'text only', key: 'panel-entry-claude-1' }
    const over = { ...input, workspaceId: 'here' }
    assert.deepEqual(await worker.request('tasks.dispatch', over), { ok: false, code: 'task_changed' })
    assert.deepEqual(await worker.request('tasks.dispatch', { ...input, provider: 'codex' }), { ok: false, code: 'service_disabled' })
    assert.deepEqual(await worker.request('tasks.dispatch', input), { ok: false, code: 'no_workspace' })
    assert.equal(host.callsOf('terminal.create').length, 0)
    assert.deepEqual((await list(worker)).tasks, [])
  })

  test('refuses a nonempty neutral directory and a Git ancestor, including hidden files', async () => {
    const { join } = await import('node:path')
    const { mkdirSync, writeFileSync, unlinkSync } = await import('node:fs')
    const { worker } = await start()
    const input = { provider: 'codex', key: 'panel-entry-unsafe-1', prompt: 'text only' }
    const dir = join(home, '.orca-cloud-tasks', 'empty')
    mkdirSync(dir, { recursive: true })
    for (const file of [join(dir, '.hidden'), join(home, '.git')]) {
      writeFileSync(file, '', { flag: 'wx' })
      try {
        assert.deepEqual(await worker.request('tasks.dispatch', input), { ok: false, code: 'no_workspace' })
        assert.deepEqual((await list(worker)).tasks, [])
      } finally { unlinkSync(file) }
    }
  })
})
