// The whole route of a Codex chat whose shell has a broken PATH: the manifest's MCP server answers with one
// command, and that command, unchanged, runs run.mjs in the chat's shell. See scripts/fixtures/chat-world.mjs.
// CT_PLUGIN_SOURCE names another export of the plugin to install, to see the same route fail there.
import test from 'node:test'
import assert from 'node:assert/strict'
import { delimiter, join } from 'node:path'
import { readFileSync } from 'node:fs'
import { CAN_RUN, chatCall, chatWorld, mcpServer, WINDOWS } from './fixtures/chat-world.mjs'

const source = process.env.CT_PLUGIN_SOURCE || undefined
const skip = !CAN_RUN && 'no compiler for the stand-in Orca CLI'
const prompt = 'Reply with the code word.'
const requestId = 'a'.repeat(32)

async function setUp(t, options) {
  const w = await chatWorld({ source, ...options })
  const mcp = await mcpServer(w)
  t.after(async () => { mcp.close(); await w.close() })
  return { w, mcp }
}

async function settle(w, mcp, started, options, going = ['pending', 'starting', 'running']) {
  let r = started
  const end = Date.now() + 90000
  while (going.includes(r.status) && Date.now() < end) r = await chatCall(w, mcp, 'cloud_wait', { id: started.id, timeoutMs: 5000 }, options)
  return r
}

async function fullRoute(t, clis, options) {
  const { w, mcp } = await setUp(t, { clis })
  const started = await chatCall(w, mcp, 'cloud_dispatch', { provider: 'codex', prompt, requestId }, options)
  assert.ok(started.id, JSON.stringify(started))
  const done = await settle(w, mcp, started, options)
  assert.equal(done.status, 'done', JSON.stringify(done) + w.said())
  assert.equal(done.reply, `The code word is ${w.codeword}.`)
  assert.ok(done.delivery?.receipt, 'the result carries its delivery')
  assert.deepEqual(await chatCall(w, mcp, 'cloud_ack', done.delivery, options), { acknowledged: true })
  assert.deepEqual(await chatCall(w, mcp, 'cloud_inbox', {}, options), { pending: [] })
  const calls = w.calls('codex')
  assert.equal(calls.length, 1, 'exactly one send')
  assert.equal(calls[0].stdin, prompt)
  assert.ok(calls[0].path.split(delimiter).includes(w.node), 'Node is on the CLI\'s PATH')
}

test('broken chat PATH, Codex as a Volta shim: dispatch, wait, answer and ack', { skip, timeout: 180000 }, t =>
  fullRoute(t, { codex: 'volta' }))

test('broken chat PATH, Codex as an npm shim: dispatch, wait, answer and ack', { skip, timeout: 180000 }, t =>
  fullRoute(t, { codex: 'npm' }))

test('the same without APPDATA and LOCALAPPDATA in the chat\'s shell', { skip: skip || (!WINDOWS && 'Windows variables'), timeout: 180000 }, t =>
  fullRoute(t, { codex: 'volta' }, { without: ['APPDATA', 'LOCALAPPDATA', 'HOMEDRIVE', 'HOMEPATH'] }))

test('a chat whose own PATH works keeps its own CLI', { skip, timeout: 180000 }, async t => {
  const { w, mcp } = await setUp(t, { clis: { codex: 'npm' }, chatCodex: 'slate-otter-2046' })
  const options = { path: [w.chatBin, w.node].join(delimiter) }
  const started = await chatCall(w, mcp, 'cloud_dispatch', { provider: 'codex', prompt, requestId }, options)
  const done = await settle(w, mcp, started, options)
  assert.equal(done.reply, 'The code word is slate-otter-2046.', JSON.stringify(done))
  assert.equal(w.calls('codex').length, 1)
})

test('a CLI that is nowhere: refused, and the result says that nothing was sent', { skip, timeout: 180000 }, async t => {
  const { w, mcp } = await setUp(t, { clis: {} })
  const started = await chatCall(w, mcp, 'cloud_dispatch', { provider: 'codex', prompt, requestId })
  const done = await settle(w, mcp, started)
  assert.deepEqual([done.status, done.reason, done.sent], ['failed', 'cli_missing', false], JSON.stringify(done))
  assert.match(done.action, /Nothing was sent/)
  assert.equal(w.calls().length, 0)
})

test('broken chat PATH: Claude is launched once in its terminal', { skip, timeout: 180000 }, async t => {
  const { w, mcp } = await setUp(t, { clis: { claude: 'npm' } })
  const started = await chatCall(w, mcp, 'cloud_dispatch', { provider: 'claude', prompt, requestId })
  const seen = await settle(w, mcp, started, undefined, ['pending', 'starting'])
  assert.equal(seen.reason, 'claude_created', JSON.stringify(seen))
  const starts = w.calls('claude').filter(c => !c.check)
  assert.equal(starts.length, 1)
  assert.deepEqual(starts[0].args, ['--cloud=' + prompt])
})

test('broken chat PATH: Antigravity is launched once in its terminal', { skip, timeout: 180000 }, async t => {
  const { w, mcp } = await setUp(t, { clis: { agy: 'npm' } })
  const started = await chatCall(w, mcp, 'cloud_dispatch', { provider: 'antigravity', prompt, requestId })
  const seen = await settle(w, mcp, started, undefined, ['pending', 'starting'])
  assert.ok(['running', 'unknown'].includes(seen.status), JSON.stringify(seen))
  assert.equal(w.calls('agy').length, 1)
  assert.equal(JSON.parse(readFileSync(join(w.dir, 'agy-settings.json'), 'utf8')).statusLine.type, 'command')
})
