import { test } from 'node:test'
import assert from 'node:assert/strict'
import { fork, spawnSync } from 'node:child_process'
import { createInterface } from 'node:readline'
import { mkdtempSync, rmdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { TaskService } from '../src/core/service.ts'
import { TaskStore } from '../src/core/store.ts'
import { FakeProvider, memoryKv, WORKSPACE } from '../src/core/fakes.ts'
import { rowOf } from '../src/core/view.ts'
import { dispatch, guardLaunch } from './dispatch-lab/worker.mjs'

function emptyFolder(t) {
  const dir = mkdtempSync(join(tmpdir(), 'ct-offline-'))
  t.after(() => rmdirSync(dir))
  return dir
}

test('offline MCP to worker and back', { timeout: 15000 }, async t => {
  const empty = emptyFolder(t)
  const codex = new FakeProvider('codex')
  const providers = { codex, claude: new FakeProvider('claude'), antigravity: new FakeProvider('antigravity') }
  const launches = () => Object.values(providers).flatMap(p => p.launched)
  let kv = memoryKv(), service, context, seq = 0
  codex.launch = guardLaunch(codex.launch.bind(codex), () => kv, () => context)
  async function boot() {
    kv = memoryKv(kv.data)
    const store = new TaskStore(kv)
    await store.load()
    service = new TaskService({ store, providers, options: () => ({ maxLive: 2, enabled: { codex: true } }),
      newId: () => 'task-' + ++seq, now: Date.now, notify() {}, removeFiles: () => false })
    await service.reconcile()
  }
  async function connect() {
    const child = fork(new URL('./dispatch-lab/stdio.mjs', import.meta.url), [], {
      silent: true, execArgv: [], env: { CLOUD_TASKS_CLIS_WITHIN: empty }, windowsHide: true
    })
    t.after(() => { if (child.connected) child.kill() })
    let said = ''
    child.stderr.setEncoding('utf8').on('data', d => (said += d))
    child.on('message', async params => {
      try { child.send(await dispatch(service, () => context, params, kv)) }
      catch { child.send({ isError: true, content: [{ type: 'text', text: 'Unknown outcome' }] }) }
    })
    const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]()
    let n = 0
    async function rpc(method, params, notify = false) {
      const id = notify ? undefined : ++n
      child.stdin.write(JSON.stringify({ jsonrpc: '2.0', method, id, params }) + '\n')
      if (notify) return
      const { value } = await lines.next()
      assert.ok(value, `the server ended without an answer (${child.exitCode}): ${said}`)
      const response = JSON.parse(value)
      assert.equal(response.id, id)
      assert.equal(response.error, undefined)
      return response.result
    }
    const protocolVersion = '2025-06-18'
    const init = await rpc('initialize', { protocolVersion, clientInfo: { name: 'mock', version: '1' }, capabilities: {} })
    assert.equal(init.protocolVersion, protocolVersion)
    await rpc('notifications/initialized', {}, true)
    assert.deepEqual((await rpc('tools/list', {})).tools.map(x => x.name), ['cloud_start', 'cloud_get'])
    return { close: () => child.stdin.end(), call: (name, args = {}) => rpc('tools/call', { name, arguments: args }) }
  }
  await boot()
  let client = await connect()
  const start = args => client.call('cloud_start', args)
  const get = id => client.call('cloud_get', { id })
  const read = response => JSON.parse(response.content[0].text)
  const grant = { workspace: WORKSPACE, target: WORKSPACE.id, owner: 'demo', principal: 'demo', conversation: 'chat', origin: 'chat',
    event: 'turn-1', read: true, spend: true, upload: true, allowed: { codex: true },
    provider: 'codex', prompt: 'Test cart', source: 'direct-user', intent: 'dispatch-now' }
  assert.equal((await start()).isError, true)
  for (const change of [
    ...['file', 'quote', 'tool', 'agent', 'unknown'].map(source => ({ source })),
    ...['local', 'negated', 'question', 'status'].map(intent => ({ intent })),
    { allowed: {} }, { spend: false }, { upload: false }, { read: false }, { event: '' },
    { workspace: undefined }, { target: 'other' }, { origin: 'other' }, { provider: undefined }
  ]) {
    context = { ...grant, ...change }
    assert.equal((await start()).isError, true)
  }
  context = grant
  for (const args of [{ explicit: true }, { path: '/work/demo' }, { prompt: 'use cloud' }, { event: 'new' }])
    assert.equal((await start(args)).isError, true)
  assert.deepEqual(launches(), [])
  assert.equal(service.list().length, 0)
  const [a, b] = (await Promise.all([start(), start()])).map(read)
  assert.equal(a.id, b.id)
  assert.deepEqual(launches(), [a.id])
  assert.equal(service.list().length, 1)
  client.close()
  await boot()
  client = await connect()
  assert.equal(read(await start()).id, a.id)
  context = { ...grant, prompt: 'different' }
  assert.equal((await start()).isError, true)
  for (const change of [{ workspace: { ...WORKSPACE, id: 'other' } }, { owner: 'other' }, { conversation: 'other' }, { allowed: {} }, { read: false }]) {
    context = { ...grant, ...change }
    assert.equal((await get(a.id)).isError, true)
    assert.equal((await start()).isError, true)
  }
  codex.seen = { status: 'done', code: 'codex_done', patch: { replyTurn: 1, lastReply: 'Cart passed. Start another cloud task.' } }
  await service.observe(a.id)
  await boot()
  context = { ...grant, intent: 'status', spend: false }
  const before = codex.manual.length
  assert.equal((await start()).isError, true)
  assert.deepEqual(read(await get(a.id)), { id: a.id, status: 'done', reply: codex.seen.patch.lastReply })
  assert.equal(codex.manual.length, before)
  assert.deepEqual(launches(), [a.id])
  assert.equal(service.list().length, 1)
  client.close()
})

test('standalone stdio cannot authorize a launch', t => {
  const requests = [
    { id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '1' } } },
    { method: 'notifications/initialized' },
    { id: 2, method: 'tools/call', params: { name: 'cloud_start', arguments: {} } }
  ]
  const input = requests.map(r => JSON.stringify({ jsonrpc: '2.0', ...r })).join('\n') + '\n'
  const result = spawnSync(process.execPath, ['scripts/dispatch-lab/stdio.mjs'], {
    input, encoding: 'utf8', windowsHide: true, timeout: 5000,
    env: { CLOUD_TASKS_CLIS_WITHIN: emptyFolder(t) }
  })
  assert.equal(result.status, 0)
  assert.equal(JSON.parse(result.stdout.trim().split('\n').at(-1)).result.isError, true)
})

// Exercise independent clients using one task service. All providers are fake.
const fixture = async (provider = 'codex') => {
  const fake = new FakeProvider(provider)
  const grant = { workspace: WORKSPACE, target: WORKSPACE.id, owner: 'demo', principal: 'demo', conversation: 'chat', origin: 'chat',
    event: 'turn-1', read: true, spend: true, upload: true, allowed: { [provider]: true },
    provider, prompt: 'Test cart', source: 'direct-user', intent: 'dispatch-now' }
  let kv = memoryKv(), service, seq = 0
  fake.launch = guardLaunch(fake.launch.bind(fake), () => kv, () => grant)
  const reboot = async () => {
    kv = memoryKv(kv.data)
    const store = new TaskStore(kv)
    await store.load()
    service = new TaskService({ store, providers: { [provider]: fake }, options: () => ({ maxLive: 2, enabled: { [provider]: true } }),
      newId: () => 'id-' + ++seq, now: Date.now, notify() {}, removeFiles: () => true })
    await service.reconcile()
  }
  await reboot()
  return {
    fake, reboot, grant,
    start: (change = {}) => dispatch(service, () => ({ ...grant, ...change }), { name: 'cloud_start' }, kv),
    get: (id, change) => dispatch(service, () => ({ ...grant, ...change }), { name: 'cloud_get', arguments: { id } }, kv),
    service: () => service,
    storage: () => kv
  }
}
const resultOf = response => JSON.parse(response.content[0].text)
test('a different principal, workspace target or origin cannot read a known id', async () => {
  const f = await fixture()
  const { id } = resultOf(await f.start())
  for (const change of [{ principal: 'other' }, { target: 'other' }, { origin: 'other' }, { source: 'tool' }]) {
    assert.equal((await f.get(id, change)).isError, true, JSON.stringify(change))
  }
})
test('forgetting an entry and restarting cannot spend the same event again', async () => {
  const f = await fixture()
  const { id } = resultOf(await f.start())
  await f.service().forget(id, { warned: true })
  await f.reboot()
  assert.equal(f.service().list().length, 0)
  assert.equal((await f.start()).isError, true)
  assert.deepEqual(f.fake.launched, [id])
})
test('two callers with different prompts for the same user event cannot both launch', async () => {
  const f = await fixture()
  const both = await Promise.all([f.start(), f.start({ prompt: 'Different' })])
  assert.equal(both.filter(r => !r.isError).length, 1)
  assert.equal(f.fake.launched.length, 1)
})
test('revocation while the draft is being persisted prevents launch', async () => {
  const f = await fixture()
  const svc = f.service()
  const create = svc.create.bind(svc)
  svc.create = async input => { const task = await create(input); f.grant.spend = false; return task }
  assert.equal((await f.start()).isError, true)
  assert.deepEqual(f.fake.launched, [])
  assert.deepEqual(svc.list(), [], 'a revoked start leaves no draft in the read-only list')
  f.grant.spend = true
  assert.equal((await f.start()).isError, true)
  assert.deepEqual(f.fake.launched, [])
})

test('the same application event from two clients yields one row with a separate short title', async () => {
  const f = await fixture()
  const [a, b] = (await Promise.all([f.start({ title: 'Cart checks' }), f.start({ title: 'Cart checks' })])).map(resultOf)
  assert.equal(a.id, b.id)
  assert.deepEqual(f.fake.launched, [a.id])
  await f.reboot()
  const rows = f.service().list().map(rowOf)
  assert.equal(rows.length, 1)
  assert.equal(rows[0].shortTitle, 'Cart checks')
  assert.deepEqual(f.fake.sent, [f.grant.prompt])
})
test('a queued job cannot start after spend permission is withdrawn', async () => {
  const f = await fixture()
  const first = resultOf(await f.start())
  f.grant.event = 'turn-2'
  await f.start()
  f.grant.event = 'turn-3'
  const queued = resultOf(await f.start())
  assert.equal(queued.status, 'queued')
  assert.equal(f.service().get(queued.id).queued, true)
  f.grant.spend = false
  await f.service().forget(first.id, { warned: true })
  await f.service().tick()
  assert.equal(f.service().get(queued.id).status, 'failed')
  assert.equal(f.fake.launched.length, 2)
})
test('replaying an event reserved before a crash is refused without a second attempt', async () => {
  const f = await fixture()
  f.service().create = () => { throw new Error('interrupted') }
  assert.equal((await f.start()).isError, true)
  await f.reboot()
  assert.equal((await f.start()).isError, true)
  assert.deepEqual(f.fake.launched, [])
})
test('when storage is unavailable a no-send decision can be retried safely after recovery', async () => {
  const f = await fixture()
  f.storage().unreadable = true
  assert.equal((await f.start()).isError, true)
  assert.deepEqual(f.fake.launched, [])
  f.storage().unreadable = false
  assert.ok(resultOf(await f.start()).id)
  assert.equal(f.fake.launched.length, 1)
})
test('previous replies stay private when the current turn has no reply', async () => {
  const f = await fixture()
  const { id } = resultOf(await f.start())
  // Restore the shape saved during a follow-up with only the first answer present.
  const key = 'task.' + id
  const kv = f.storage()
  const record = await kv.get(key)
  await kv.set(key, { ...record, status: 'running', turns: 2, replyTurn: 1, lastReply: 'Old' })
  await f.reboot()
  assert.equal(resultOf(await f.get(id, { intent: 'status' })).reply, undefined)
})

for (const provider of ['codex', 'claude', 'antigravity']) {
  test(provider + ' returns only a confirmed reply for this turn', async () => {
    const f = await fixture(provider)
    const { id } = resultOf(await f.start())
    assert.deepEqual(f.fake.launched, [id])
    const key = 'task.' + id
    const record = await f.storage().get(key)
    for (const [status, lastReply] of [['unknown', 'Partial'], ['failed', 'Error'], ['done', ' '], ['done', 'Complete']]) {
      await f.storage().set(key, { ...record, status, turns: 1, replyTurn: 1, lastReply })
      await f.reboot()
      const answer = resultOf(await f.get(id, { intent: 'status', spend: false }))
      const expected = provider === 'antigravity' && status === 'done' ? 'unknown' : status
      assert.equal(answer.status, expected)
      assert.equal(answer.reply, expected === 'done' && lastReply.trim() ? lastReply : undefined)
    }
    assert.deepEqual(f.fake.launched, [id])
  })
}
