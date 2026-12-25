// Exercise the file handoff through the actual panel, worker, TaskService and Codex launcher.
// Only Orca's host and the CLI are doubles. No dispatch handler is stubbed.
import { assert, mockHost, mount, mountWorker, test as run, type MockHostOptions } from 'orca/testing'
import { cpSync, existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { delimiter, join } from 'node:path'
import { limited } from './core/fakes'
import { tempDir, until, world } from './providers/fixtures/kit'
import * as main from './worker'
import * as panel from './panel'

const test = limited(run)
const field = { label: 'New task' }
const codex = { type: 'Button', text: 'Codex' }
const send = { type: 'Button', text: 'Send to cloud' }
const discard = { type: 'Button', text: 'Discard draft' }
const source = 'synthetic task'
const edited = 'edited synthetic instruction'
const id = 'ab123456'.repeat(4)
const key = 'agent-' + id

function fixture() {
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
  writeFileSync(file, JSON.stringify({ version: 1, createdAt: Date.now(), ...draft }), { mode: 0o600 })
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
      assert.equal(view.find(codex)?.props.icon, 'check')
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
        await view.press({ type: 'ListItem' })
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
