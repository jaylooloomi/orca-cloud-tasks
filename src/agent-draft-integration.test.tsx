// Exercise the file handoff through the actual panel, worker, TaskService and Codex launcher.
// Only Orca's host and the CLI are doubles. No dispatch handler is stubbed.
import { assert, mockHost, mount, mountWorker, test as run, type MockHostOptions } from 'orca/testing'
import { cpSync, existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { delimiter, join } from 'node:path'
import { limited } from './core/fakes'
import { readResult } from './agent-result'
import { tempDir, until, world } from './providers/fixtures/kit'
import * as main from './worker'
import * as panel from './panel'

const test = limited(run)
const field = { label: 'New task' }
const codex = { type: 'ListItem', text: 'Codex' }
const send = { type: 'Button', text: 'Send to cloud' }
const discard = { type: 'Button', text: 'Discard draft' }
const source = 'synthetic task'
const edited = 'edited synthetic instruction'
const id = 'ab123456'.repeat(4)
const key = 'agent-' + id

function fixture(returnRoute?: string) {
  const home = tempDir('draft-home-')
  Object.assign(process.env, { HOME: home, USERPROFILE: home, CLOUD_TASKS_CLIS_WITHIN: home })
  assert.equal(homedir(), home)
  const w = world(['codex'])
  // The feed is enabled in tests only when the CLI fence equals home.
  const bin = join(home, 'bin')
  cpSync(w.bin, bin, { recursive: true })
  Object.assign(process.env, {
    PATH: [bin, ...w.env.PATH!.split(delimiter).slice(1)].join(delimiter),
    FAKE_DIR: w.dir, CLAUDE_CONFIG_DIR: w.env.CLAUDE_CONFIG_DIR
  })
  const root = join(home, '.orca-cloud-tasks', 'agent-v1')
  mkdirSync(root, { recursive: true, mode: 0o700 })
  const file = join(root, 'draft.json')
  const draft = { id, provider: 'codex', prompt: source }
  writeFileSync(file, JSON.stringify({ version: 1, createdAt: Date.now(), ...draft, returnRoute }), { mode: 0o600 })
  return { file, w, draft }
}

async function open(storage: MockHostOptions['storage'] = {}) {
  const host = mockHost({ storage, settings: { format: 1, codexEnabled: true } })
  const worker = await mountWorker(main, { host })
  const list = () => worker.request('tasks.list', { locale: 'en' })
  const view = await mount(panel, { host, locale: 'en' })
  const tree = () => JSON.stringify(view.tree())
  const privateFieldsStayPrivate = async () => {
    // The kit also exposes worker storage through persisted.storage. Only panel atoms are public here.
    const output = JSON.stringify([await list(), worker.posts, host.callsOf('notifications.show'),
      view.persisted.plugin, view.persisted.workspace])
    for (const text of [source, edited]) assert.ok(!output.includes(text), 'draft text escaped the editor or private task')
  }
  async function close() {
    try { await view.unmount() } finally { await worker.deactivate() }
    assert.deepEqual(worker.refusals, [])
    return structuredClone(host.data().storage) as MockHostOptions['storage']
  }
  return { worker, view, list, tree, close, privateFieldsStayPrivate }
}

test('only an explicit shared draft can return its first reply, including after restart', async () => {
  const route = 'adcb017c'.repeat(8)
  const { w } = fixture(route)
  const first = await open()
  let data: MockHostOptions['storage']
  try {
    assert.ok(first.tree().includes('shared with chat #adcb017c'))
    assert.ok(!first.tree().includes(route))
    await first.view.press({ type: 'ListItem', text: 'Antigravity' })
    assert.ok(first.tree().includes('Only status is shared'))
    await first.view.press({ type: 'ListItem', text: 'Claude' })
    assert.ok(first.tree().includes('Only a verified first reply'))
    await first.view.press(codex)
    const old = { key, provider: 'codex', prompt: source }
    for (const input of [old, { ...old, shareWith: 'a'.repeat(12) },
      { ...old, key: 'manual-key-test-00', shareWith: route.slice(0, 12) }]) {
      assert.deepEqual(await first.worker.request('tasks.dispatch', input), { ok: false, code: 'task_changed' })
    }
    assert.deepEqual(w.calls(), [])
    assert.equal(readResult(homedir(), route), undefined)
    await first.view.type(field, edited, { replace: true })
    await first.view.press(send)
    const task = (await first.list()).tasks[0]!
    assert.ok(!JSON.stringify(task).includes(route))
    await until(() => readResult(homedir(), route)?.status === 'done', 'the automatic first shared answer', 25000)
    assert.deepEqual(readResult(homedir(), route), { provider: 'codex', status: 'done', reply: 'ECHO:' + edited })
    await first.privateFieldsStayPrivate()
  } finally { data = await first.close() }
  const next = await open(data)
  try {
    assert.equal(readResult(homedir(), route)?.reply, 'ECHO:' + edited)
    const task = (await next.list()).tasks[0]!
    const result = await next.worker.request('tasks.followUp', { id: task.id, after: 1, text: 'new turn' })
    assert.ok(result.ok)
    assert.equal(readResult(homedir(), route), undefined)
    await until(async () => {
      await next.worker.request('tasks.check', { id: task.id })
      return (await next.list()).tasks[0]?.status === 'done'
    }, 'the private follow-up')
    assert.equal(readResult(homedir(), route), undefined)
  } finally { await next.close() }
})

for (const action of ['send', 'discard']) {
  test('agent handoff: ' + action + ' only on a panel press, including after restart', async () => {
    const { file, w, draft } = fixture()
    const first = await open()
    let storage: MockHostOptions['storage']
    let taskId: string | undefined
    try {
      const { view, worker, list, tree } = first
      assert.deepEqual((await list()).tasks, [])
      assert.equal(view.valueOf(field), source, 'the idle composer should load the file without a press')
      assert.equal(view.find(codex)?.props.current, true)
      assert.deepEqual(await worker.request('tasks.agentDraft', { id }), { draft })
      assert.deepEqual(await worker.request('tasks.agentDraft', { id: 'b'.repeat(32) }), { draft: null })
      assert.equal((await worker.request('tasks.receipt', { key })).id, null)
      assert.ok(existsSync(file))
      await first.privateFieldsStayPrivate()
      assert.deepEqual(w.calls(), [])
      if (action === 'discard') {
        await view.press(discard)
        assert.deepEqual((await list()).tasks, [])
        assert.equal((await worker.request('tasks.receipt', { key })).id, null)
        assert.deepEqual(w.calls(), [])
      } else {
        await view.type(field, edited, { replace: true })
        assert.deepEqual((await list()).tasks, [])
        assert.deepEqual(w.calls(), [])
        await first.privateFieldsStayPrivate()
        const presses = await Promise.allSettled([view.press(send), view.press(send)])
        assert.equal(presses[0]!.status, 'fulfilled')
        if (presses[1]!.status === 'rejected') assert.match(String(presses[1].reason), /disabled/i)
        const tasks = (await list()).tasks
        assert.equal(tasks.length, 1)
        assert.equal(tasks[0]!.panel, true)
        taskId = tasks[0]!.id
        assert.equal((await worker.request('tasks.receipt', { key })).id, taskId)
        const task = { id: taskId }
        await until(async () => {
          await worker.request('tasks.check', task)
          return (await worker.request('tasks.get', task)).task?.status === 'done'
        }, 'the edited Codex answer')
        // Separate mounts record worker posts without automatically delivering them.
        const event = worker.posts.filter(p => p.event === 'tasks.changed').at(-1)!
        await view.post('tasks.changed', event.payload as { live: number })
        assert.ok(!tree().includes(edited))
        await view.press({ type: 'ListItem', text: /#/ })
        assert.ok(tree().includes('ECHO:' + edited))
        assert.deepEqual(w.calls('codex').map(c => c.stdin), [edited])
      }
      assert.equal(view.valueOf(field), '')
      assert.ok(!existsSync(file))
      assert.deepEqual(await worker.request('tasks.agentDraft', { id }), { draft: null })
      await first.privateFieldsStayPrivate()
    } finally { storage = await first.close() }

    const next = await open(storage)
    try {
      assert.equal(next.view.valueOf(field), '')
      assert.deepEqual((await next.list()).tasks.map(t => t.id), taskId ? [taskId] : [])
      assert.equal((await next.worker.request('tasks.receipt', { key })).id, taskId ?? null)
      if (taskId) {
        const saved = (await next.worker.request('tasks.get', { id: taskId })).task
        assert.equal(saved?.turns, 1)
        assert.equal(saved?.reply, 'ECHO:' + edited)
      }
      assert.deepEqual(w.calls('codex').map(c => c.stdin), taskId ? [edited] : [])
      await next.privateFieldsStayPrivate()
    } finally { await next.close() }
  })
}
