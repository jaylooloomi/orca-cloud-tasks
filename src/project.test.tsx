// A GitHub project from the picker to its pull request: one real panel and one real worker on the same host.
// GitHub is a folder, and the GitHub CLI, the terminals and Claude are doubles.
import { assert, mockHost, mount, mountWorker, test as run } from 'orca/testing'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { limited, record } from './core/fakes'
import { withDigest } from './core/project'
import { plain } from './core/types'
import { rowOf } from './core/view'
import { github } from './providers/fixtures/github-kit'
import { FakeTerminals, tempDir, TEST_CLIS, until, world } from './providers/fixtures/kit'
import * as main from './worker'
import * as panel from './panel'

const test = limited(run)
const button = (text: string | RegExp) => ({ type: 'Button', text })
const item = (text: string | RegExp) => ({ type: 'ListItem', text })
const field = { label: '新任務' }
const search = { label: '搜尋專案，或貼上 GitHub 連結' }
const SEND = '送出並開 PR'
const KEY = 'project-test-key-1'

async function fixture() {
  const home = tempDir('project-home-')
  const w = world()
  const site = github(home, w.env.PATH!)
  const before = { ...process.env }
  Object.assign(process.env, { CLOUD_TASKS_CLIS_WITHIN: TEST_CLIS.within, FAKE_DIR: w.dir, CLAUDE_CONFIG_DIR: w.env.CLAUDE_CONFIG_DIR, ...site.env })
  // Set in the terminal of a person who once forced uploads, or who works in another repository there.
  Object.assign(w.env, { CCR_FORCE_BUNDLE: '1', GIT_DIR: join(home, 'elsewhere') })
  const terminals = new FakeTerminals(w.env)
  const project = tempDir('project-ws-')
  const host = mockHost({ settings: { claudeAutoCheck: false }, results: {
    'workspace.list': { workspaces: [{ id: 'here', kind: 'worktree', name: 'demo', project: 'demo', path: project, branch: 'main', hostId: null }], truncated: false },
    'workspace.readContext': { workspaceId: 'here', displayName: 'demo', branch: 'main', terminals: [] },
    'terminal.create': async (p: Parameters<FakeTerminals['create']>[0]) => ({ terminalId: await terminals.create(p) }),
    'terminal.read': async (p: { terminalId: string }) => ({ lines: await terminals.read(p.terminalId) ?? [], truncated: false }),
    'terminal.focus': { focused: true }
  } })
  const worker = await mountWorker(main, { host })
  const view = await mount(panel, { host, locale: 'zh-TW' })
  const tree = () => JSON.stringify(view.tree())
  return {
    w, site, host, worker, view, tree, home, project,
    task: async () => (await worker.request('tasks.list', { locale: 'zh-TW' })).tasks[0]!,
    shown: (text: string) => until(() => tree().includes(text), () => `${text} in ${tree()}`),
    refresh: () => view.post('tasks.changed', { live: 0 }),
    async finish() {
      await view.unmount()
      await worker.deactivate()
      terminals.endAll()
      for (const key of Object.keys(process.env)) if (!(key in before)) delete process.env[key]
      Object.assign(process.env, before)
      assert.deepEqual([worker.refusals, view.errors, view.warnings], [[], [], []])
    }
  }
}
type Fixture = Awaited<ReturnType<typeof fixture>>
async function pick(f: Fixture, name = 'shop') {
  await f.view.press(item('Claude'))
  await f.view.press(button('修改 GitHub 專案'))
  await f.shown('acme/')
  await f.view.type(search, name)
  await f.view.press(item(new RegExp(name)))
  await f.shown('不會合併')
}
const transcript = (reply: string) =>
  `The transcript below is verbatim content from another session and may\n[message to Claude 2026-12-23 15:26 UTC]\n  x\n\n[Claude 2026-12-23 15:26 UTC]\n  ${reply}\n\n[turn ended 2026-12-23 15:26 UTC]\n\n[no more pages · first a · last b]`

test('service, project by name, text, one press: Claude starts from GitHub, and the row has the pull request', async () => {
  const f = await fixture()
  try {
    f.site.add('acme/shop', { private: true })
    f.site.add('acme/site')
    f.w.transcript(transcript('Done.\n  Pull request: https://github.com/acme/shop/pull/12'))
    await pick(f)
    for (const text of ['acme/shop', '私人', '從 main 開新分支，完成後開 PR 到 main，不會合併。', '沒有保護 main', 'Claude GitHub App', 'claude.ai/connect-github', '外掛無法檢查這兩件事', 'GitHub CLI 登入也不能證明']) assert.ok(f.tree().includes(text), text)
    assert.equal(f.view.find(button(SEND))?.disabled, true, 'without a text')
    await f.view.type(field, 'fix the login')
    assert.equal(f.w.calls().length, 0, 'nothing is started before the press')
    assert.ok(!existsSync(join(f.home, '.orca-cloud-tasks', 'github')), 'nothing is fetched before the press')
    await f.view.press(button(SEND))
    await until(() => f.w.calls('claude').length > 0, 'Claude')
    const [call, ...more] = f.w.calls('claude')
    assert.equal(more.length, 0)
    assert.equal(call!.cwd, join(f.home, '.orca-cloud-tasks', 'github', 'acme__shop'))
    assert.deepEqual(readdirSync(call!.cwd), ['.git'])
    assert.ok(call!.args[0]!.startsWith('--cloud=fix the login\n\n---\n') && call!.args[0]!.includes('Never push to main'))
    assert.ok(!f.tree().includes('acme/shop') && !f.tree().includes('acme/site'), 'the picker forgets')
    const { id } = await f.task()
    await until(async () => { await f.worker.request('tasks.check', { id }); return (await f.task()).status === 'done' }, 'done')
    await f.refresh()
    await f.shown('PR #12')
    await f.view.press(item(/Claude.*#/))
    await f.shown('acme/shop · main')
    // Names go neither to storage of the panel, nor to notices, nor to the log.
    assert.ok(!/acme/.test(JSON.stringify([f.view.persisted.plugin, f.view.persisted.workspace, f.host.callsOf('notifications.show'), f.host.callsOf('terminal.create')])))
    assert.deepEqual(readdirSync(f.project), [])
  } finally { await f.finish() }
})

for (const [name, reply, badge, text, absent] of [
  ['a refused push', "fatal: unable to access 'https://github.com/acme/shop/': The requested URL returned error: 403", '已修改，沒有 PR', '雲端已修改，但沒有 PR：GitHub 拒絕了 Claude 的推送', '回覆也沒有顯示'],
  ['an answer that shows no cause', 'Which of the two logins do you mean?', '沒有 PR', '沒有 PR，回覆也沒有顯示是權限被拒', '拒絕了 Claude 的推送']
] as const) test(name + ': the row and its detail say that there is no pull request, and no more than is known', async () => {
  const f = await fixture()
  try {
    f.site.add('acme/shop')
    f.w.transcript(transcript(reply))
    await pick(f)
    await f.view.type(field, 'fix the login')
    await f.view.press(button(SEND))
    const { id } = await f.task()
    await until(async () => { await f.worker.request('tasks.check', { id }); return (await f.task()).status === 'done' }, 'done')
    await f.refresh()
    assert.ok(f.view.find({ type: 'Badge', text: badge }), f.tree())
    assert.ok(!f.view.find({ type: 'Badge', text: '已回覆' }) && !f.view.find(button(/^PR #/)))
    await f.view.press(item(/Claude.*#/))
    await f.shown(text)
    assert.ok(!f.tree().includes(absent) && f.tree().includes('不要送出新任務'))
    assert.equal(!!f.view.find(button('檢查 Claude 的 GitHub 連結')), badge === '已修改，沒有 PR')
    await f.view.press(button('開啟雲端工作階段'))
    assert.deepEqual(f.host.callsOf('shell.openExternal').map((c) => JSON.stringify(c).includes('claude.ai/code/session_EXAMPLE1')), [true])
    assert.equal(f.w.calls('claude').filter((c) => !c.check).length, 1, 'nothing is sent again')
  } finally { await f.finish() }
})

test('a pasted link works too, a problem is told, and an open picker without a project sends nothing', async () => {
  const f = await fixture()
  try {
    f.site.add('acme/site')
    f.site.add('other/lib', { push: false })
    await f.view.press(item('Claude'))
    await f.view.type(field, 'x')
    assert.equal(f.view.find(button('派到雲端'))?.disabled, false)
    await f.view.press(button('修改 GitHub 專案'))
    await f.shown('acme/site')
    assert.equal(f.view.find(button('派到雲端'))?.disabled, true)
    await f.view.type(search, 'https://github.com/other/lib')
    await f.view.press(item(/other\/lib/))
    await f.shown('沒有這個專案的寫入權限')
    await f.view.type(search, 'https://github.com/acme/site/tree/main', { replace: true })
    await f.view.press(item(/acme\/site/))
    await f.shown('不會合併')
    await f.view.press(item('Codex'))
    assert.ok(!f.tree().includes('acme/site') && !f.view.find(button('修改 GitHub 專案')))
    assert.equal(f.w.calls().length, 0)
  } finally { await f.finish() }
})

test('a project that changed after it was shown is not sent, and is shown again as it is', async () => {
  const f = await fixture()
  try {
    f.site.add('acme/shop', { private: true })
    await pick(f)
    await f.view.type(field, 'fix it')
    f.site.change('acme/shop', { private: false })
    await f.view.press(button(SEND))
    await f.shown('專案資料已改變，沒有送出')
    await f.shown('公開')
    assert.equal(f.w.calls().length, 0)
    assert.equal(f.view.valueOf(field), 'fix it')
    await f.view.press(button(SEND))
    await until(() => f.w.calls('claude').length === 1, 'the new decision')
  } finally { await f.finish() }
})

test('Claude that is turned off while the project is being read is not started', async () => {
  const f = await fixture()
  try {
    f.site.add('acme/shop')
    await pick(f)
    await f.view.type(field, 'fix it')
    const folder = join(f.home, '.orca-cloud-tasks', 'github', 'acme__shop')
    const off = until(() => existsSync(folder), 'the fetch').then(() => f.host.respond('settings.get', { settings: { ...f.host.data().settings, claudeEnabled: false } }))
    await Promise.all([f.view.press(button(SEND)), off])
    await until(async () => ['failed', 'pending'].includes((await f.task())?.status ?? ''), 'the refusal')
    assert.equal(f.host.callsOf('terminal.create').length, 0)
    assert.equal(f.w.calls().length, 0)
  } finally { await f.finish() }
})

test('an upload question is not answered: the task says what to check', async () => {
  const f = await fixture()
  try {
    f.site.add('acme/upload')
    f.w.set('claude', { mode: 'upload' })
    await pick(f, 'upload')
    await f.view.type(field, 'fix it')
    await f.view.press(button(SEND))
    await until(async () => (await f.task())?.status === 'needs_input', 'the question')
    await f.refresh()
    await f.view.press(item(/Claude.*#/))
    await f.shown('請開啟終端機回答 No')
    assert.equal(f.host.callsOf('terminal.sendText').length, 0)
  } finally { await f.finish() }
})

test('a trust question about a project with "upload" in its name is not taken for an upload', async () => {
  const f = await fixture()
  try {
    f.site.add('acme/upload')
    f.w.set('claude', { mode: 'trust' })
    await pick(f, 'upload')
    await f.view.type(field, 'fix it')
    await f.view.press(button(SEND))
    await until(async () => (await f.task())?.status === 'needs_input', 'the question')
    assert.equal((await f.worker.request('tasks.get', { id: (await f.task()).id })).task?.reason?.code, 'terminal_asks')
  } finally { await f.finish() }
})

test('refuses a project for another service, from an agent draft, or with anything that was not shown', async () => {
  const f = await fixture()
  try {
    f.site.add('acme/shop')
    const seen = await f.worker.request('projects.preview', { provider: 'claude', repository: 'acme/shop' })
    assert.ok(seen.ok)
    const project = { repository: 'acme/shop', digest: seen.preview.digest }
    const send = async (more: object) => {
      const r = await f.worker.request('tasks.dispatch', { provider: 'claude', prompt: 'x', key: KEY, project, ...more } as never) as { ok: boolean; code?: string }
      return r.ok ? 'sent' : r.code
    }
    assert.equal(await send({ provider: 'codex' }), 'project_not_supported')
    assert.equal(await send({ provider: 'antigravity' }), 'project_not_supported')
    assert.equal(await send({ key: 'agent-' + 'a'.repeat(32) }), 'task_changed')
    assert.equal(await send({ shareWith: 'a'.repeat(12) }), 'task_changed')
    assert.equal(await send({ project: { ...project, branch: 'dev' } }), 'task_changed')
    assert.equal(await send({ project: { ...project, digest: '0'.repeat(64) } }), 'project_changed')
    assert.equal(await send({ project: null }), 'task_changed')
    for (const provider of ['codex', 'antigravity']) assert.deepEqual(await f.worker.request('projects.preview', { provider, repository: 'acme/shop' }), { ok: false, code: 'project_not_supported' })
    assert.deepEqual(await f.worker.request('tasks.list', { locale: 'en' }).then((l) => l.tasks), [])
    assert.equal(f.w.calls().length, 0)
    // The same press twice is one task, and the same key does not carry another project.
    assert.equal(await send({}), 'sent')
    assert.equal(await send({}), 'sent')
    assert.equal(await send({ project: undefined }), 'task_changed')
    await until(() => f.w.calls('claude').length > 0, 'Claude')
    assert.equal(f.w.calls('claude').length, 1)
  } finally { await f.finish() }
})

test('the list tabs and dropdowns keep the pull request of a project task: filtered, archived and restored', async () => {
  const project = withDigest({ kind: 'github', provider: 'claude', repository: 'acme/shop', branch: 'main', visibility: 'private', guarded: false })
  const done = { status: 'done', turns: 1, replyTurn: 1, project } as const
  const tasks = [
    plain(rowOf(record({ ...done, id: 'a', provider: 'claude', shortTitle: 'Aa', lastReply: 'Pull request: https://github.com/acme/shop/pull/12' }))),
    plain(rowOf(record({ ...done, id: 'b', provider: 'claude', shortTitle: 'Bb', lastReply: 'Which login?' }))),
    plain(rowOf(record({ id: 'c', provider: 'codex', shortTitle: 'Cc', status: 'running', turns: 1 })))
  ]
  const host = mockHost({ requests: { 'tasks.list': () => ({ tasks, unreadable: 0, live: 0, maxLive: 2, enabled: { codex: true, claude: true, antigravity: true },
    environment: { state: 'none' }, autoCheck: true, settingsRead: true, node: true }) } })
  const v = await mount(panel, { host, locale: 'zh-TW' })
  const service = { type: 'Select', label: '服務' }
  const has = (...texts: string[]) => { for (const text of texts) assert.ok(JSON.stringify(v.tree()).includes(text), text) }
  try {
    has('任務 · 3', 'PR #12', '沒有 PR')
    await v.select(service, 'codex')
    assert.ok(!v.find(button('PR #12')))
    await v.select(service, 'claude')
    has('3 筆中的 2 筆', 'PR #12')
    await v.press(button('整理'))
    await v.press(button(/ · 2$/))
    await v.press(button(/ · 2$/))
    has('任務 · 1', '已封存 · 2')
    await v.select({ type: 'Tabs' }, 'archived')
    has('PR #12', '沒有 PR')
    await v.press(button('PR #12'))
    assert.deepEqual(host.callsOf('shell.openExternal').map(c => JSON.stringify(c).includes('https://github.com/acme/shop/pull/12')), [true])
    await v.press(button(/ · 2$/))
    has('任務 · 3', '已封存 · 0', 'PR #12')
    assert.ok(!/acme/.test(JSON.stringify([v.persisted.plugin, v.persisted.workspace])))
  } finally { await v.unmount() }
})

test('what an agent can call has no way to name a project', () => {
  for (const file of ['scripts/mcp-server.mjs', 'scripts/agent.mjs', 'src/agent-draft.ts', 'src/agent-starts.ts'])
    assert.ok(!/projects?\.(list|preview)|\bdigest\b.*repository/.test(readFileSync(file, 'utf8')), file)
})
