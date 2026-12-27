// A chat that ends every process of its command, as Antigravity's command tool does with a Windows job object,
// while the CLI is still at work. See scripts/fixtures/chat-world.mjs. CT_PLUGIN_SOURCE names another export of the
// plugin to install. Of the 10 tests 1.3.4 fails six, those that need the plugin to start the run (the test that ends
// the stand-in app then times out: its launcher ended with the command), and passes four.
import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { delimiter, join } from 'node:path'
import { CAN_RUN, chatCall, chatWorld, mcpServer, WINDOWS } from './fixtures/chat-world.mjs'

const source = process.env.CT_PLUGIN_SOURCE || undefined
const skip = !WINDOWS ? 'job objects are Windows' : !CAN_RUN && 'no compiler for the stand-in programs'
const prompt = 'Reply with the code word.'
const requestId = 'b'.repeat(32)
const sleep = ms => new Promise(r => setTimeout(r, ms))

async function until(w, what, found) {
  for (const end = Date.now() + 60000; !found(); await sleep(100)) if (Date.now() >= end) assert.fail('timed out waiting for ' + what + w.said())
}

async function setUp(t, options, server) {
  const w = await chatWorld({ source, clis: { codex: 'volta' }, agent: 'antigravity', ...options })
  const mcp = await mcpServer(w, server)
  t.after(async () => {
    writeFileSync(join(w.dir, 'release'), '')
    mcp.close()
    await w.close()
  })
  return { w, mcp }
}

async function finish(w, call, started) {
  writeFileSync(join(w.dir, 'release'), '')
  let done = started
  for (const end = Date.now() + 60000; ['starting', 'running'].includes(done.status) && Date.now() < end;) {
    done = await call('cloud_wait', { id: started.id, timeoutMs: 5000 })
  }
  assert.equal(done.status, 'done', JSON.stringify(done) + w.said())
  assert.equal(done.reply, `The code word is ${w.codeword}.`)
  assert.deepEqual(await call('cloud_ack', done.delivery), { acknowledged: true })
  assert.deepEqual(await call('cloud_inbox', {}), { pending: [] })
  assert.equal(w.calls('codex').length, 1, 'exactly one send')
  assert.equal(w.calls('codex')[0].stdin, prompt)
}

test('the chat\'s command is ended with all it started while the CLI runs: the answer still arrives', { skip, timeout: 180000 }, async t => {
  const { w, mcp } = await setUp(t, { gated: true })
  const call = (name, args) => chatCall(w, mcp, name, args, { job: true })
  const started = await call('cloud_dispatch', { provider: 'codex', prompt, requestId })
  assert.ok(started.id, JSON.stringify(started))
  // The job of the dispatch command has been closed by now.
  await until(w, 'the CLI to have the text: ' + JSON.stringify(started), () => w.calls('codex').length)
  await finish(w, call, started)
})

// Antigravity's MCP server is in no job (measured), and lives apart from the chat's commands.
test('the MCP tools start it themselves: the plugin is not asked, and the server\'s end does not cut the run off', { skip, timeout: 180000 }, async t => {
  const { w, mcp } = await setUp(t, { gated: true, starts: false }, { session: true })
  const started = await mcp.call('cloud_dispatch', { provider: 'codex', prompt, requestId })
  assert.ok(started.id, JSON.stringify(started))
  await until(w, 'the CLI to have the text: ' + JSON.stringify(started), () => w.calls('codex').length)
  mcp.close()
  await mcp.ended
  const next = await mcpServer(w, { session: true })
  t.after(() => next.close())
  await finish(w, (name, args) => next.call(name, args), started)
  assert.equal(existsSync(join(w.home, '.orca-cloud-tasks', 'agent-v1', 'starts')), false)
})

test('follow-ups by command go to the cloud task that the first turn made', { skip, timeout: 180000 }, async t => {
  const { w, mcp } = await setUp(t, {})
  const call = (name, args) => chatCall(w, mcp, name, args, { job: true })
  let task = await call('cloud_dispatch', { provider: 'codex', prompt, requestId })
  for (const turn of [1, 2, 3]) {
    if (turn > 1) task = await call('cloud_continue', { id: task.id, after: turn - 1, prompt, requestId: String(turn).repeat(32) })
    for (const end = Date.now() + 60000; ['starting', 'running'].includes(task.status) && Date.now() < end;) {
      task = await call('cloud_wait', { id: task.id, timeoutMs: 5000 })
    }
    assert.deepEqual([task.status, task.turns], ['done', turn], JSON.stringify(task))
  }
  assert.deepEqual(w.calls('codex').map(c => c.args.slice(0, 3).join(' ')), ['exec --cloud --json', 'exec resume --cloud', 'exec resume --cloud'])
  assert.ok(w.calls('codex').slice(1).every(c => c.args.includes('thread-standin-1')))
})

// The plugin follows up only a task whose earlier runs are on record. Nothing of the plugin removes them.
test('a follow-up by command after the first run folder is gone: not sent, said in words, and the MCP tools still can', { skip, timeout: 180000 }, async t => {
  const { w, mcp } = await setUp(t, {})
  const command = (name, args) => chatCall(w, mcp, name, args, { job: true })
  let task = await command('cloud_dispatch', { provider: 'codex', prompt, requestId })
  const done = async how => {
    for (const end = Date.now() + 60000; ['starting', 'running'].includes(task.status) && Date.now() < end;) {
      task = await how('cloud_wait', { id: task.id, timeoutMs: 5000 })
    }
    assert.equal(task.status, 'done', JSON.stringify(task))
  }
  await done(command)
  rmSync(join(w.home, '.orca-cloud-tasks', 'agent-v1', 'jobs', 'runs', task.id + '-1'), { recursive: true })
  const more = { id: task.id, after: 1, prompt, requestId: '2'.repeat(32) }
  const refused = await command('cloud_continue', more)
  assert.deepEqual([refused.sent, refused.reason, refused.status, refused.turns], [false, 'first_turn_record_missing', 'done', 1], JSON.stringify(refused))
  assert.match(refused.action, /^Nothing was sent\..*first turn.*Start a new task.*沒有送出任何內容。.*第一輪.*新任務/)
  assert.equal(w.calls('codex').length, 1)
  // Nothing was spent: the same follow-up goes through the MCP server, which has the chat's session.
  const tools = await mcpServer(w, { session: true })
  t.after(() => tools.close())
  task = await tools.call('cloud_continue', more)
  await done((name, args) => tools.call(name, args))
  assert.equal(task.turns, 2, JSON.stringify(task))
  assert.deepEqual(w.calls('codex')[1].args.slice(0, 2), ['exec', 'resume'])
})

test('a plugin that starts nothing: the task is withdrawn and reported as not sent', { skip, timeout: 180000 }, async t => {
  const { w, mcp } = await setUp(t, { starts: false })
  const result = await chatCall(w, mcp, 'cloud_dispatch', { provider: 'codex', prompt, requestId }, { job: true })
  assert.deepEqual([result.status, result.reason, result.sent], ['failed', 'launch_failed', false], JSON.stringify(result))
  const dir = join(w.home, '.orca-cloud-tasks', 'agent-v1', 'jobs', 'runs', result.id + '-1')
  assert.equal(existsSync(join(dir, 'prompt.txt')), false, 'the text was taken back')
  assert.equal(w.calls('codex').length, 0)
})

test('a launcher that vanishes without an end: the run was cut off, and nothing is sent again', { skip, timeout: 180000 }, async t => {
  const { w, mcp } = await setUp(t, { gated: true }, { session: true })
  const started = await mcp.call('cloud_dispatch', { provider: 'codex', prompt, requestId })
  await until(w, 'the CLI to have the text: ' + JSON.stringify(started), () => w.calls('codex').length)
  const events = join(w.home, '.orca-cloud-tasks', 'agent-v1', 'jobs', 'runs', started.id + '-1', 'events.jsonl')
  process.kill(JSON.parse(readFileSync(events, 'utf8').split('\n')[0]).pid)
  const result = await mcp.call('cloud_wait', { id: started.id, timeoutMs: 5000 })
  assert.deepEqual([result.status, result.reason], ['unknown', 'codex_cut_off'], JSON.stringify(result))
  assert.match(result.action, /cut off.*may or may not have received/)
  assert.equal(result.sent, undefined)
  assert.equal(w.calls('codex').length, 1)
})

for (const agent of ['codex', 'claude']) {
  test(`a ${agent} chat keeps the direct start: the plugin is not asked`, { skip, timeout: 180000 }, async t => {
    const { w, mcp } = await setUp(t, { agent, starts: false })
    const call = (name, args) => chatCall(w, mcp, name, args)
    const started = await call('cloud_dispatch', { provider: 'codex', prompt, requestId })
    await finish(w, call, started)
    assert.equal(existsSync(join(w.home, '.orca-cloud-tasks', 'agent-v1', 'starts')), false)
  })
}

test('an Antigravity chat cannot choose the program: its own PATH is not used by the plugin', { skip, timeout: 180000 }, async t => {
  const { w, mcp } = await setUp(t, { clis: { codex: 'npm' }, chatCodex: 'slate-otter-2046' })
  const call = (name, args) => chatCall(w, mcp, name, args, { path: [w.chatBin, w.node].join(delimiter) })
  await finish(w, call, await call('cloud_dispatch', { provider: 'codex', prompt, requestId }))
})

test('the app that started the run is ended: the run goes on (a stand-in app, not Orca)', { skip, timeout: 180000 }, async t => {
  const { w, mcp } = await setUp(t, { gated: true })
  const started = await chatCall(w, mcp, 'cloud_dispatch', { provider: 'codex', prompt, requestId }, { job: true })
  await until(w, 'the CLI to have the text', () => w.calls('codex').length)
  await w.endApp()
  writeFileSync(join(w.dir, 'release'), '')
  const events = join(w.home, '.orca-cloud-tasks', 'agent-v1', 'jobs', 'runs', started.id + '-1', 'events.jsonl')
  await until(w, 'the end of Codex', () => readFileSync(events, 'utf8').includes('"type":"exit"'))
})
