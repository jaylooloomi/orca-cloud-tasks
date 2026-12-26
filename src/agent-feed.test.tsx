import { assert, mockHost, mount, mountWorker, test } from 'orca/testing'
import { settings } from 'orca'
import { AgentFeed } from './agent-feed'
import { linkSync, symlinkSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { tempDir, until } from './providers/fixtures/kit'
import { record } from './core/fakes'
import * as main from './worker'
import * as panel from './panel'
import { publishSlots, slots } from './capacity'

test('unclaimed results outlive recent history, exposing only neutral fields in the mounted sidebar', async () => {
  const home = tempDir('delivery-')
  Object.assign(process.env, { HOME: home, USERPROFILE: home, CLOUD_TASKS_CLIS_WITHIN: home })
  const root = join(home, '.orca-cloud-tasks', 'agent-v1')
  mkdirSync(root, { recursive: true, mode: 0o700 })
  const id = 'b'.repeat(32)
  const date = Date.now() - 40 * 86400000
  writeFileSync(join(root, 'private.json'), 'inaccessible to the feed')
  const many = Array.from({ length: 150 }, (_, n) => ({
    id: n.toString(16).padStart(8, '0') + 'c'.repeat(24), provider: 'codex', turns: 1, createdAt: date,
    updatedAt: date, status: 'done', pendingDelivery: 1
  }))
  writeFileSync(join(root, 'delivery-index.json'), JSON.stringify({ version: 1, rows: [
    { id, provider: 'codex', turns: 2, createdAt: date, updatedAt: date, status: 'done',
      pendingDelivery: 2, reply: 'private answer', receipt: 'never expose', prompt: 'private prompt' }, ...many
  ] }))
  const host = mockHost({ settings: { format: 1 } })
  const worker = await mountWorker(main, { host })
  try {
    const rows = await worker.request('tasks.list', { locale: 'en' })
    assert.equal(rows.tasks[0]?.pendingDelivery, 2)
    const view = await mount(panel, { host })
    try {
      assert.ok(JSON.stringify(view.tree()).includes('Awaiting pickup'))
      assert.equal(rows.tasks.length, 151)
      assert.ok(JSON.stringify(view.tree()).includes('1 / 6'))
      await view.press({ type: 'Button', text: 'Next' })
      assert.ok(JSON.stringify(view.tree()).includes('2 / 6'))
      await view.press({ type: 'Button', text: 'Previous' })
      assert.ok(!/private|never expose/.test(JSON.stringify([rows.tasks, view.tree()])))
      assert.equal((await worker.request('tasks.get', { id })).task, null)
    } finally { await view.unmount() }
  } finally { await worker.deactivate() }
})

test('an agent reservation occupies a shared slot even before its public status arrives', async () => {
  const home = tempDir('capacity-')
  Object.assign(process.env, { HOME: home, USERPROFILE: home, CLOUD_TASKS_CLIS_WITHIN: home })
  assert.equal(homedir(), home)
  const host = mockHost({ settings: { format: 1, maxLive: 1 } })
  const worker = await mountWorker(main, { host })
  const root = join(home, '.orca-cloud-tasks', 'agent-v1')
  try {
    await worker.request('tasks.list', { locale: 'en' })
    await until(() => existsSync(join(root, 'host.json')), 'initial publication')
    publishSlots(root, 'agent', 1)
    const result = await worker.request('tasks.dispatch', { provider: 'codex', key: 'waiting-for-agent', prompt: 'text' })
    assert.ok(result.ok)
    const t = (await worker.request('tasks.get', { id: result.id })).task
    assert.deepEqual([t?.turns, t?.queued], [0, true])
    // Switching off must persist immediately, before the five-second scheduling tick.
    const person = await mount({ default: () => null, setup: () => void settings.set('codexEnabled', false) }, { host })
    try {
      await until(() => (host.data().storage['task.' + result.id] as { queued?: boolean })?.queued === false,
        'revoked while the agent still holds the slot', 3000)
    } finally { await person.unmount() }
    assert.equal(slots(root, 'panel'), 0)
    assert.equal(host.callsOf('terminal.create').length, 0)
    assert.ok(!existsSync(join(home, '.orca-cloud-tasks', 'runs')))
  } finally { await worker.deactivate() }
})

test('publishes a private lease and reads inert agent rows alongside local tasks', async () => {
  const home = tempDir('isolated-')
  Object.assign(process.env, { HOME: home, USERPROFILE: home, CLOUD_TASKS_CLIS_WITHIN: home })
  assert.equal(homedir(), home)
  const root = join(home, '.orca-cloud-tasks', 'agent-v1')
  const lease = join(root, 'host.json')
  const rows = join(root, 'rows')
  mkdirSync(rows, { recursive: true, mode: 0o700 })
  const id = '1234abcd'.repeat(4)
  const now = Date.now()
  const row = { version: 1, id, provider: 'codex', createdAt: now, updatedAt: now, status: 'running', queued: false, turns: 1 }
  const put = (patch: object) => writeFileSync(join(rows, id + '.json'), JSON.stringify({ ...row, ...patch }))
  put({})
  const other = 'b'.repeat(32)
  writeFileSync(join(rows, other + '.json'), JSON.stringify({ ...row, id: other,
    status: 'pending', queued: true, command: 'launch', prompt: 'private' }))
  const old = record({ id: 'old', status: 'done', turns: 1, updatedAt: now })
  const host = mockHost({ settings: { format: 1, maxLive: 3 }, storage: { 'task.old': old as never } })
  const worker = await mountWorker(main, { host })
  const list = () => worker.request('tasks.list', { locale: 'en' })
  const read = () => JSON.parse(readFileSync(lease, 'utf8'))
  try {
    await list()
    await until(() => existsSync(lease), 'host lease', 2000)
    const first = read()
    assert.deepEqual(first, { version: 1, entry: resolve('scripts/agent.mjs'), updatedAt: first.updatedAt,
      enabled: { codex: true, claude: true, antigravity: true }, maxLive: 3, autoCheck: true })
    assert.ok(first.updatedAt >= now)
    const view = await mount(panel, { host })
    try {
      const drawn = () => JSON.stringify(view.tree())
      assert.ok(view.find({ type: 'ListItem', text: 'Codex #1234abcd Running' }))
      assert.equal((await list()).tasks.length, 2)
      assert.equal((await list()).live, 1)
      assert.equal(host.callsOf('notifications.show').length, 0)
      assert.equal((await worker.request('tasks.get', { id })).task, null)
      const posts = worker.posts.length
      put({ status: 'needs_input', updatedAt: Date.now() })
      await until(async () => (await list()).tasks.some(t => t.status === 'needs_input'), 'agent refresh')
      assert.equal(worker.posts.length, posts + 1)
      // The kit records worker events but does not deliver them to a separately mounted panel.
      const event = worker.posts.at(-1)!
      assert.equal(event.event, 'tasks.changed')
      await view.post('tasks.changed', event.payload as { live: number })
      assert.ok(drawn().includes('Needs you'))
      assert.equal(host.callsOf('notifications.show').length, 1)
      await worker.command('cloud-tasks.status')
      assert.equal(host.callsOf('terminal.focus').length, 0)
      const person = await mount({ default: () => null, setup: () => void settings.set('claudeEnabled', false) }, { host })
      await until(() => read().enabled.claude === false, 'settings')
      await person.unmount()
      assert.equal(read().autoCheck, false)
      // The switch is on by default. Off leaves the 1.2.0 lease unchanged, so set it off first.
      const off = await mount({ default: () => null, setup: () => void settings.set('suggestCloud', false) }, { host })
      await off.unmount()
      await until(() => !('suggest' in read()), 'suggestion switch off')
      assert.equal('suggest' in read(), false)
      const switched = await mount({ default: () => null, setup: () => void settings.set('suggestCloud', true) }, { host })
      await until(() => read().suggest === true, 'suggestion switch')
      await switched.unmount()
      host.respond('settings.get', () => { throw new Error('locked') })
      await until(() => Object.values(read().enabled).every(v => v === false), 'fail closed', 16000)
      assert.equal('suggest' in read(), false, 'an unreadable switch is off')
      assert.equal(host.callsOf('notifications.show').length, 2)
      assert.equal(host.callsOf('terminal.create').length, 0)
    } finally { await view.unmount() }
  } finally { await worker.deactivate() }
  assert.equal(existsSync(lease), false)
})

test('only bounded, fresh, neutral rows survive malformed files and hard links', () => {
  const home = tempDir('feed-')
  const dir = join(home, '.orca-cloud-tasks', 'agent-v1', 'rows')
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  const now = Date.now()
  const put = (n: number, patch: object, padding = '') => {
    const id = n.toString(16).padStart(32, '0')
    const path = join(dir, id + '.json')
    writeFileSync(path, JSON.stringify({ version: 1, id, provider: 'claude', status: 'pending',
      createdAt: now - 40 * 86400000, updatedAt: now, queued: true, turns: 0, ...patch }) + padding)
    return path
  }
  put(1, {})
  put(2, { provider: 'antigravity', status: 'done', queued: false, turns: 1, answeredTurn: 1 })
  put(3, { id: 'a'.repeat(32) })
  put(4, { provider: 'private' })
  put(5, { status: 'private', queued: false })
  put(6, { updatedAt: now - 31 * 86400000 })
  put(7, { updatedAt: now + 61000 })
  put(8, { turns: 0.5 })
  put(9, { answeredTurn: 1 })
  put(10, { shortTitle: 'secret' })
  put(11, {}, ' '.repeat(2049))
  linkSync(put(12, {}), join(home, 'copy'))
  writeFileSync(put(13, {}), '{')
  const feed = new AgentFeed(home)
  assert.deepEqual(feed.rows(now).map(t => [t.shortTitle, t.status]), [
    ['Claude #00000000', 'pending'], ['Antigravity #00000000', 'unknown']
  ])
  for (let i = 14; i < 120; i++) put(i, { updatedAt: now + i })
  assert.equal(feed.rows(now).length, 100)
  assert.equal(feed.rows(now)[0].updatedAt, now + 119)
})

test('an unknown row gets its reason from reasons/, only for its own turn and update', () => {
  const home = tempDir('feed-reason-')
  const dir = join(home, '.orca-cloud-tasks', 'agent-v1', 'rows')
  const reasons = join(home, '.orca-cloud-tasks', 'agent-v1', 'reasons')
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  mkdirSync(reasons, { recursive: true, mode: 0o700 })
  const now = Date.now()
  const id = (n: number) => n.toString(16).padStart(32, '0')
  const row = (n: number, patch: object) => writeFileSync(join(dir, id(n) + '.json'), JSON.stringify({ version: 1, id: id(n),
    provider: 'antigravity', createdAt: now - 1000, updatedAt: now, status: 'unknown', queued: false, turns: 1, answeredTurn: 1, ...patch }))
  // Stopped with its answer read: the reason file says so, and nothing but the code is in it.
  row(1, {})
  writeFileSync(join(reasons, id(1) + '.json'), JSON.stringify({ version: 2, turns: 1, updatedAt: now, reason: 'agy_stopped' }))
  // A reason the feed does not list is dropped, not shown.
  row(2, { answeredTurn: undefined })
  writeFileSync(join(reasons, id(2) + '.json'), JSON.stringify({ version: 2, turns: 1, updatedAt: now, reason: 'a private sentence' }))
  // Written by 1.3.0: no reason file at all, and a file in the old place is never read.
  row(3, { answeredTurn: undefined })
  const feed = new AgentFeed(home)
  const shown = Object.fromEntries(feed.rows(now).map(t => [t.id.slice(-1), t]))
  assert.equal(shown['1']!.stoppedAnswer, true)
  assert.equal(shown['1']!.unknownKind, 'stopped_no_answer')
  assert.equal(shown['2']!.stoppedAnswer, undefined)
  assert.equal(shown['2']!.unknownKind, undefined)
  assert.equal(shown['3']!.stoppedAnswer, undefined)
  assert.equal('reason' in shown['1']!, false)
  assert.equal(JSON.stringify(feed.rows(now)).includes('private'), false)
})

test('a linked data directory cannot redirect the lease or status reader', () => {
  const home = tempDir('feed-')
  const outside = tempDir('outside-')
  symlinkSync(outside, join(home, '.orca-cloud-tasks'), process.platform === 'win32' ? 'junction' : 'dir')
  const feed = new AgentFeed(home)
  let refused = 0
  try { feed.rows() } catch { refused++ }
  try { feed.publish({ enabled: { codex: true, claude: true, antigravity: true }, maxLive: 2, autoCheck: true }) }
  catch { refused++ }
  assert.equal(refused, 2)
  assert.equal(existsSync(join(outside, 'agent-v1')), false)
})

test('the lease carries the suggestion switch only when it is on', () => {
  const home = tempDir('suggest-')
  Object.assign(process.env, { HOME: home, USERPROFILE: home, CLOUD_TASKS_CLIS_WITHIN: home })
  const lease = join(home, '.orca-cloud-tasks', 'agent-v1', 'host.json')
  const feed = new AgentFeed(home)
  const policy = { enabled: { codex: true, claude: true, antigravity: true }, maxLive: 2, autoCheck: true }
  const read = () => JSON.parse(readFileSync(lease, 'utf8'))
  try {
    feed.publish({ ...policy, suggest: true })
    assert.equal(read().suggest, true)
    feed.publish({ ...policy, suggest: false })
    assert.equal('suggest' in read(), false)
    feed.publish(policy)
    assert.equal('suggest' in read(), false)
    feed.publish({ ...policy, suggest: true })
    feed.setResults(['a receipt'])
    assert.equal(read().suggest, true, 'a receipt keeps the switch that the lease already holds')
  } finally { feed.stop() }
})
