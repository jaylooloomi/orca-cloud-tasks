// One real panel and one real worker on the same host. Only terminals and vendor CLIs are doubles.
import { assert, mockHost, mount, mountWorker, test as run } from 'orca/testing'
import { mkdirSync, writeFileSync, readdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { delimiter, dirname, join } from 'node:path'
import { SERVICE_NAMES } from './i18n'
import { limited } from './core/fakes'
import { findGit } from './providers/git'
import { FakeTerminals, tempDir, TEST_CLIS, until, world } from './providers/fixtures/kit'
import * as main from './worker'
import * as panel from './panel'

const test = limited(run)
const button = (text: string) => ({ type: 'Button', text })
const row = { type: 'ListItem', text: /^(?!(?:Codex|Claude|Antigravity)$).+/ }
const field = { label: '新任務' }

async function fixture(feed = false) {
  const home = tempDir('composer-home-')
  const project = tempDir('composer-project-')
  mkdirSync(join(project, '.git'))
  Object.assign(process.env, { HOME: home, USERPROFILE: home, CLOUD_TASKS_CLIS_WITHIN: feed ? home : TEST_CLIS.within })
  assert.equal(homedir(), home)
  const w = world()
  // Git is found after the stand-ins, as on a computer where it is installed; the project check runs it.
  const git = findGit({ PATH: process.env.PATH ?? '' })
  Object.assign(process.env, { PATH: [w.env.PATH, ...(git ? [dirname(git)] : [])].join(delimiter), FAKE_DIR: w.dir, CLAUDE_CONFIG_DIR: w.env.CLAUDE_CONFIG_DIR })
  const terminals = new FakeTerminals(w.env)
  const id = '1234abcd'.repeat(4)
  if (feed) {
    const rows = join(home, '.orca-cloud-tasks', 'agent-v1', 'rows')
    mkdirSync(rows, { recursive: true })
    const now = Date.now()
    writeFileSync(join(rows, id + '.json'), JSON.stringify({ version: 1, id, provider: 'codex', status: 'done',
      queued: false, turns: 1, answeredTurn: 1, createdAt: now, updatedAt: now }))
  }
  const host = mockHost({ settings: { claudeAutoCheck: false, codexEnvironment: 'private_env' }, results: {
    'workspace.list': { workspaces: [{ id: 'here', kind: 'worktree', name: 'demo', project: 'demo', path: project, branch: 'main', hostId: null }], truncated: false },
    'workspace.readContext': { workspaceId: 'here', displayName: 'demo', branch: 'main', terminals: [] },
    'terminal.create': async (p: Parameters<FakeTerminals['create']>[0]) => ({ terminalId: await terminals.create(p) }),
    'terminal.read': async (p: { terminalId: string }) => ({ lines: await terminals.read(p.terminalId) ?? [], truncated: false }),
    'terminal.focus': { focused: true }
  } })
  const worker = await mountWorker(main, { host })
  const view = await mount(panel, { host, locale: 'zh-TW' })
  const list = async () => (await worker.request('tasks.list', { locale: 'zh-TW' })).tasks
  const tree = () => JSON.stringify(view.tree())
  async function submit(provider: 'codex' | 'claude' | 'antigravity', text: string) {
    await view.press({ type: 'ListItem', text: SERVICE_NAMES[provider] })
    await view.type(field, text)
    assert.equal(w.calls().length, 0)
    const presses = await Promise.allSettled([view.press(button('派到雲端')), view.press(button('派到雲端'))])
    assert.equal(presses[0]!.status, 'fulfilled')
    if (presses[1]!.status === 'rejected') assert.match(String(presses[1].reason), /disabled/i)
    assert.equal(view.valueOf(field), '', tree())
    assert.ok(view.find(button('派到雲端'))?.disabled)
    const tasks = await list()
    assert.equal(tasks.length, 1)
    assert.equal(tasks[0]!.panel, true)
    return tasks[0]!.id
  }
  async function finish() {
    await view.unmount()
    await worker.deactivate()
    terminals.endAll()
    assert.deepEqual(worker.refusals, [])
  }
  return { host, worker, view, list, tree, submit, finish, w, terminals, project, id }
}

for (const provider of ['claude', 'antigravity'] as const) {
  test(provider + ' opens in the selected workspace but executes outside its Git checkout', async () => {
    const f = await fixture()
    try {
      const text = 'confidential ' + provider
      const cli = provider === 'claude' ? 'claude' : 'agy'
      const id = await f.submit(provider, text)
      await until(() => f.w.calls(cli).length > 0, cli)
      const detail = (await f.worker.request('tasks.get', { id })).task!
      assert.equal(f.terminals.opened.length, 1)
      assert.equal(f.terminals.opened[0]!.workspaceId, 'here')
      const [call] = f.w.calls(cli)
      assert.ok(call!.args.includes((provider === 'claude' ? '--cloud=' : '-i=') + text))
      assert.notEqual(call!.cwd, f.project)
      assert.equal(call!.cwd, detail.workspacePath)
      assert.deepEqual(readdirSync(call!.cwd), [])
      await f.view.press(row)
      assert.ok(!f.tree().includes(text))
      await f.view.press(button('開啟原終端機'))
      assert.equal(f.host.callsOf('terminal.focus').length, 1)
      assert.equal(f.terminals.opened.length, 1)
      assert.equal(f.w.calls(cli).filter(c => !c.check).length, 1)
    } finally { await f.finish() }
  })
}

test('Codex redraws each actual turn and never reuses a previous answer while waiting', async () => {
  const f = await fixture()
  try {
    const id = await f.submit('codex', 'private-first')
    async function complete(turn: number) {
      await until(async () => {
        await f.worker.request('tasks.check', { id })
        const [task] = await f.list()
        return task?.status === 'done' && task.turns === turn
      }, 'turn ' + turn)
      // Orca testing records posts but does not automatically deliver them to a separate mount.
      const event = f.worker.posts.filter(p => p.event === 'tasks.changed').at(-1)!
      await f.view.post('tasks.changed', event.payload as { live: number })
    }
    await complete(1)
    assert.ok(!f.tree().includes('private-first'))
    await f.view.press(row)
    assert.ok(f.tree().includes('ECHO:private-first'))
    f.w.set('codex', { mode: 'wait' })
    await f.view.press(button('續問這筆'))
    await f.view.type({ label: '續問內容' }, 'private-next')
    await f.view.press(button('續問 Codex'))
    await until(() => f.w.calls('codex').length === 2, 'follow-up')
    await f.view.press(row)
    assert.ok(!f.tree().includes('ECHO:private-first'))
    assert.equal(f.view.find(button('續問這筆')), null)
    assert.equal((await f.list())[0]!.turns, 2)
    f.w.signal('go')
    await complete(2)
    assert.ok(f.tree().includes('ECHO:private-next'), f.tree())
    assert.ok(!f.tree().includes('private-first'))
    await f.view.press(row)
    assert.ok(!f.tree().includes('private-next'))
    assert.deepEqual((await f.list()).map(t => t.id), [id])
    const calls = f.w.calls('codex')
    assert.deepEqual(calls.map(c => c.stdin), ['private-first', 'private-next'])
    assert.ok(calls[1]!.args.includes('thread-1'))
    assert.ok(calls.every(c => !c.args.includes('--env') && c.cwd !== f.project))
    // The shared mock also includes private worker storage under persisted.storage.
    const publicData = JSON.stringify([await f.list(), f.view.persisted.plugin, f.view.persisted.workspace, f.host.callsOf('notifications.show'), f.worker.posts])
    assert.ok(!/private-first|private-next/.test(publicData), publicData)
  } finally { f.w.signal('go'); await f.finish() }
})

test('a completed agent row cannot become a panel follow-up', async () => {
  const f = await fixture(true)
  try {
    assert.match(f.view.find(row)!.text, /Codex\s*#1234abcd/)
    await f.view.press(row)
    assert.ok(f.tree().includes('請回原對話'))
    assert.equal(f.view.find(button('續問這筆')), null)
    assert.equal((await f.worker.request('tasks.get', { id: f.id })).task, null)
    assert.equal((await f.worker.request('tasks.followUp', { id: f.id, after: 1, text: 'never' })).ok, false)
    assert.equal((await f.worker.request('tasks.check', { id: f.id })).ok, false)
    assert.equal((await f.worker.request('tasks.focus', { id: f.id, after: 1 })).ok, false)
    assert.equal((await f.worker.request('tasks.open', { id: f.id })).ok, false)
    assert.equal(f.terminals.opened.length, 0)
    assert.deepEqual(f.w.calls(), [])
  } finally { await f.finish() }
})

test('a project is sent only after the person picks it, and the saved environment is sent with --env', async () => {
  const f = await fixture()
  try {
    await f.view.press({ type: 'ListItem', text: SERVICE_NAMES.codex })
    assert.equal(f.view.find(button('附上專案送出'))?.disabled, false, f.tree())
    await f.view.press(button('附上專案送出'))
    await f.view.press(button('已存的環境: private_env'))
    await f.view.type(field, 'with the saved environment')
    await f.view.press(button('附上此項目送出'))
    await until(() => f.w.calls('codex').length > 0, 'the Codex CLI')
    const [call] = f.w.calls('codex')
    assert.equal(call!.args[call!.args.indexOf('--env') + 1], 'private_env', JSON.stringify(call!.args))
    assert.notEqual(call!.cwd, f.project, 'a project send still starts Codex in the empty folder')
    assert.equal((await f.list()).length, 1)
  } finally { f.w.signal('go'); await f.finish() }
})

test('Claude refuses a folder that is not a Git checkout, and sends nothing while the pick is unchecked', async () => {
  const f = await fixture()
  try {
    await f.view.press({ type: 'ListItem', text: SERVICE_NAMES.claude })
    await f.view.press(button('附上專案送出'))
    await f.view.type(field, 'text that must not go anywhere')
    await f.view.press(button('儲存庫: demo'))
    await new Promise((r) => setTimeout(r, 1500))
    assert.ok(f.tree().includes('此資料夾不是 Git 儲存庫的最上層。'), f.tree())
    assert.ok(f.view.find(button('派到雲端'))?.disabled, 'the text send stays disabled until a checked pick is made')
    assert.deepEqual(await f.list(), [])
    assert.deepEqual(f.w.calls(), [])
  } finally { f.w.signal('go'); await f.finish() }
})
