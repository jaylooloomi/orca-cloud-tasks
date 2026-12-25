import './agent-runtime.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { contribution } from './pin-mcp.mjs'
import { handler, callTool, tools, treeHash } from './mcp-server.mjs'

const { FakeProvider } = await import('../src/core/fakes.ts')
const { executeTool, Refusal } = await import('./agent-command.mjs')
const manifest = JSON.parse(readFileSync(new URL('../orca-plugin.json', import.meta.url)))
const key = 'jaylooloomi.cloud-tasks'
const sha = 'd'.repeat(64)
const session = '01234567-89ab-4cde-1234-123456789012'
const init = { jsonrpc: '2.0', method: 'initialize', id: 1, params: { protocolVersion: '2025-06-18' } }
const ready = { jsonrpc: '2.0', method: 'notifications/initialized' }
const list = { jsonrpc: '2.0', method: 'tools/list', id: 2 }
const request = (name, args) => ({ jsonrpc: '2.0', method: 'tools/call', id: 3, params: { name, arguments: args } })
const decode = result => JSON.parse(result.content[0].text)
const start = { item: 7, event: 'e2', provider: 'codex', prompt: 'private test' }

function sandbox(t) {
  const home = mkdtempSync(join(realpathSync(tmpdir()), 'ct-mcp-'))
  t.after(() => rmSync(home, { recursive: true, force: true }))
  const root = join(home, '.orca-cloud-tasks', 'agent-v1')
  mkdirSync(root, { recursive: true })
  writeFileSync(join(root, 'panel-slots.json'), '0')
  return { home, root }
}

test('manifest starts the pinned server from an unrelated cwd, missing session cannot send, modified script cannot load', t => {
  const { home, root } = sandbox(t)
  assert.deepEqual(manifest.contributes.mcpServers, [contribution()])
  const folder = join(home, 'plugins', key, sha, 'scripts')
  mkdirSync(folder, { recursive: true })
  const module = join(folder, 'mcp-server.mjs')
  copyFileSync(new URL('mcp-server.mjs', import.meta.url), module)
  writeFileSync(join(root, 'host.json'), JSON.stringify({ entry: join(folder, 'agent.mjs') }))
  const exec = () => spawnSync(process.execPath, manifest.contributes.mcpServers[0].args, {
    input: [init, ready, list, request('cloud_start', start)].map(m => JSON.stringify(m)).join('\n') + '\n',
    env: { HOME: home, USERPROFILE: home, SystemRoot: process.env.SystemRoot, PATH: '' },
    cwd: home, timeout: 15000, encoding: 'utf8', windowsHide: true
  })
  const out = exec()
  assert.equal(out.status, 0, out.stderr)
  const responses = out.stdout.trim().split('\n').map(line => JSON.parse(line))
  assert.deepEqual(responses.map(r => r.id), [1, 2, 3])
  assert.equal(responses[0].result.protocolVersion, '2025-06-18')
  assert.match(responses[0].result.instructions, /cloud_dispatch/)
  assert.doesNotMatch(responses[0].result.instructions, /never submit it/)
  assert.deepEqual(responses[1].result.tools, tools)
  assert.equal(tools.length, 9)
  assert.ok(tools.some(t => t.name === 'cloud_result'))
  assert.equal(decode(responses[2].result).error, 'missing_orca_context')
  const skill = spawnSync(process.execPath, [
    fileURLToPath(new URL('../skills/orca-cloud-tasks/scripts/run.mjs', import.meta.url)), 'cloud_capabilities'
  ], { input: '{}', env: { HOME: home, USERPROFILE: home, SystemRoot: process.env.SystemRoot, PATH: '' },
    cwd: home, timeout: 15000, encoding: 'utf8', windowsHide: true })
  assert.equal(skill.status, 1)
  assert.equal(JSON.parse(skill.stdout).error, 'missing_orca_context')
  const before = treeHash(folder)
  writeFileSync(module, 'console.log("modified")')
  assert.notEqual(treeHash(folder), before)
  const changed = exec()
  assert.equal(changed.status, 1)
  assert.equal(changed.stdout, '')
})

test('MCP requires initialization and rejects invalid arguments before calling the local command', async () => {
  let calls = 0
  const handle = handler(async () => { calls++; return {} })
  assert.equal((await handle(list)).error.code, -32002)
  await handle(init)
  assert.equal((await handle(request('cloud_draft', {}))).error.code, -32002)
  await handle(ready)
  assert.equal((await handle(request('other', {}))).error.code, -32602)
  for (const input of [null, [], {}, { ...start, event: undefined }, { ...start, item: 0 },
    { ...start, smoke: true }, { ...start, key: 'x' }, { ...start, provider: '../' },
    { ...start, path: 'repo' }, { ...start, session }, { ...start, prompt: 'a'.repeat(8001) }]) {
    assert.equal((await handle(request('cloud_start', input))).result.isError, true)
  }
  const noId = request('cloud_start', start)
  delete noId.id
  assert.equal(await handle(noId), undefined)
  assert.equal(calls, 0)
})

test('only the official community mirror with the expected author, catalog and commit can serve the installed plugin', async t => {
  const e = fixture(t)
  const mirror = { kind: 'marketplace', url: 'https://github.com/stablyai/orca-community-mirror.git',
    authorRepository: 'https://github.com/jaylooloomi/orca-cloud-tasks', contentHash: sha,
    resolvedCommit: 'b'.repeat(40), marketplace: {
      reference: 'https://github.com/stablyai/orca-community-plugins.git', resolvedCommit: 'c'.repeat(40)
    } }
  e.plugin.source = mirror
  assert.equal(decode(await e.call('cloud_capabilities', {})).available, true)
  for (const invalid of [
    { kind: 'git' }, { authorRepository: undefined }, { authorRepository: mirror.authorRepository + '-other' },
    { marketplace: { ...mirror.marketplace, reference: 'https://example.org/orca-community-plugins.git' } },
    { marketplace: { ...mirror.marketplace, resolvedCommit: null } },
    { path: 'another-plugin' }, { url: mirror.url + '/another' }
  ]) {
    e.plugin.source = { ...mirror, ...invalid }
    assert.equal((await e.call('cloud_start', start)).isError, true)
  }
  assert.equal(e.codex.launched.length, 0)
})

function fixture(t) {
  const { root, home } = sandbox(t)
  const lease = { version: 1, updatedAt: Date.now(), maxLive: 1, autoCheck: true,
    entry: fileURLToPath(new URL('agent.mjs', import.meta.url)),
    enabled: { codex: true, claude: true, antigravity: true } }
  const publish = () => writeFileSync(join(root, 'host.json'), JSON.stringify(lease))
  publish()
  const server = { pluginKey: key, agentsOff: [], enabledForNewWorkspaces: true, disabledWorkspaceCount: 0 }
  const plugin = { pluginKey: key, isDev: false, status: 'running', needsReconsent: false,
    source: { kind: 'git', url: 'https://github.com/jaylooloomi/orca-cloud-tasks', resolvedCommit: 'a'.repeat(40), contentHash: sha } }
  const comment = { id: 'e2', kind: 'commented', at: Date.now(), actor: { kind: 'owner' },
    data: { text: 'Send to cloud Codex\nprivate test', plain: true } }
  const env = { root, home, server, plugin, lease, comment, publish, session, place: 'folder:demo', checks: 0 }
  const codex = env.codex = new FakeProvider('codex')
  codex.supportsFollowUp = true
  const run = async (kind, action, id) => {
    if (kind === 'mcp') { env.checks++; return { servers: [server] } }
    if (kind === 'plugin') return { plugins: [plugin] }
    if (kind === 'agent') return { orcaSessionId: id.slice(16),
      places: [{ orcaSessionId: id.slice(16), hostId: 'local', worktreeId: env.place, agent: 'codex' }] }
    if (kind === 'bot') return { item: { number: 7, chat: { id: session }, status: 'in_progress',
      assignee: { kind: 'bot' }, lastEventId: comment.id }, events: [comment] }
    throw Error('unexpected host call')
  }
  env.call = async (name, args) => callTool(name, args, (cmd, input) => executeTool(cmd, input, {
    home, session: env.session, run, tool: { installHash: sha }, providers: { codex }
  }).catch(err => {
    if (err instanceof Refusal) return { error: err.message }
    throw err
  }))
  return env
}

test('capabilities and drafts consume no quota, reveal no session or key and cannot be promoted by omitting fields', async t => {
  const e = fixture(t)
  const info = await e.call('cloud_capabilities', {})
  assert.deepEqual(decode(info).providers, ['codex', 'claude', 'antigravity'])
  assert.ok(!JSON.stringify(info).includes(session))
  const task = { provider: 'codex', prompt: start.prompt }
  const draft = await e.call('cloud_draft', task)
  assert.deepEqual(decode(draft), { status: 'draft', submitted: false })
  assert.deepEqual(await e.call('cloud_draft', task), draft)
  assert.equal(JSON.parse(readFileSync(join(e.root, 'draft.json'))).prompt, start.prompt)
  assert.equal((await e.call('cloud_start', task)).isError, true)
  assert.equal(e.codex.launched.length, 0)
  assert.equal(existsSync(join(e.root, 'private.json')), false)
})

test('chat tracking requires review and permits only the first answer in the same workspace and conversation', async t => {
  const e = fixture(t)
  const task = { provider: 'codex', prompt: start.prompt, returnToChat: true }
  for (const bad of ['true', 1, null, {}]) {
    assert.equal((await e.call('cloud_draft', { ...task, returnToChat: bad })).isError, true)
  }
  const ticket = decode(await e.call('cloud_draft', task))
  assert.equal(ticket.submitted, false)
  assert.match(ticket.id, /^[a-f0-9]{32}$/)
  const input = { id: ticket.id, timeoutMs: 0 }
  const result = async () => decode(await e.call('cloud_result', input))
  assert.equal((await result()).status, 'draft')
  assert.equal((await e.call('cloud_result', { ...input, session })).isError, true)
  assert.equal((await e.call('cloud_draft', { provider: 'codex', prompt: start.prompt })).isError, true)
  const { publishResults: publish } = await import('../src/agent-result.ts')
  const owned = new Set()
  const publishResults = (home, tasks) => {
    e.lease.results = publish(home, tasks, owned)
    e.publish()
  }
  const { returnRoute } = JSON.parse(readFileSync(join(e.root, 'draft.json')))
  const row = { panel: true, idempotencyKey: 'panel:agent-' + ticket.id, returnRoute,
    provider: 'codex', status: 'done', prompt: 'private', updatedAt: Date.now(),
    turns: 1, replyTurn: 1, lastReply: 'the first answer' }
  const waiting = e.call('cloud_result', { id: ticket.id, timeoutMs: 250 })
  await new Promise(resolve => setTimeout(resolve, 60))
  publishResults(e.home, [row])
  assert.equal(decode(await waiting).reply, row.lastReply)
  assert.deepEqual(await result(), { provider: 'codex', status: 'done', reply: row.lastReply })
  e.lease.enabled.codex = false
  e.publish()
  assert.equal((await e.call('cloud_result', input)).isError, true)
  e.lease.enabled.codex = true
  e.publish()
  e.session = 'a'.repeat(36)
  assert.equal((await e.call('cloud_result', input)).isError, true)
  e.session = session
  e.place = 'folder:unrelated'
  assert.equal((await e.call('cloud_result', input)).isError, true)
  e.place = 'folder:demo'
  e.server.agentsOff.push('codex')
  assert.equal((await e.call('cloud_result', input)).isError, true)
  e.server.agentsOff = []
  publish(e.home, [], new Set())
  assert.equal((await result()).reply, row.lastReply)
  publishResults(e.home, [{ ...row, provider: 'claude', lastReply: 'private browser conversation' }])
  assert.deepEqual(await result(), { provider: 'claude', status: 'done' })
  publishResults(e.home, [{ ...row, provider: 'claude', originalTurn: true }])
  assert.equal((await result()).reply, row.lastReply)
  e.lease.enabled.claude = false
  e.publish()
  assert.equal((await e.call('cloud_result', input)).isError, true)
  e.lease.enabled.claude = true
  publishResults(e.home, [{ ...row, provider: 'antigravity' }])
  assert.deepEqual(await result(), { provider: 'antigravity', status: 'unknown' })
  publishResults(e.home, [{ ...row, turns: 2, replyTurn: 2, lastReply: 'private follow-up' }])
  assert.equal((await result()).reply, undefined)
  publishResults(e.home, [{ ...row, updatedAt: Date.now() - 86400001 }])
  assert.equal((await result()).reply, undefined)
  publishResults(e.home, [row])
  publishResults(e.home, [])
  assert.equal((await result()).reply, undefined)
  const revoked = e.call('cloud_result', { id: ticket.id, timeoutMs: 250 })
  await new Promise(resolve => setTimeout(resolve, 60))
  e.lease.enabled.codex = false
  publishResults(e.home, [row])
  assert.equal((await revoked).isError, true)
  e.lease.enabled.codex = true
  e.lease.enabled.claude = false
  publishResults(e.home, [])
  const switched = e.call('cloud_result', { id: ticket.id, timeoutMs: 250 })
  await new Promise(resolve => setTimeout(resolve, 60))
  e.lease.enabled.claude = true
  publishResults(e.home, [{ ...row, provider: 'claude', originalTurn: true }])
  rmSync(join(e.root, 'draft.json'))
  assert.equal(decode(await switched).reply, row.lastReply)
  assert.equal(e.codex.launched.length, 0)
})

test('direct agent tool sends without an item or draft, deduplicates retries and binds a follow-up to this turn', async t => {
  const e = fixture(t)
  const args = { provider: 'codex', prompt: 'generate a checklist', requestId: 'a'.repeat(32) }
  e.comment.data = {}
  for (const bad of [{ ...args, item: 7 }, { ...args, event: 'e2' }, { ...args, requestId: 'short' },
    { ...args, smoke: true }, { ...args, session }, { ...args, key: 'a'.repeat(32) }])
    assert.equal((await e.call('cloud_dispatch', bad)).isError, true)
  e.server.agentsOff.push('codex')
  assert.equal((await e.call('cloud_dispatch', args)).isError, true)
  e.server.agentsOff = []
  e.lease.enabled.codex = false
  e.publish()
  assert.equal((await e.call('cloud_dispatch', args)).isError, true)
  e.lease.enabled.codex = true
  e.publish()
  assert.equal(e.codex.launched.length, 0)
  const dispatch = () => e.call('cloud_dispatch', args)
  const [a, b] = await Promise.all([dispatch(), dispatch()])
  const { id } = decode(a)
  assert.match(id, /^[a-f0-9]{32}$/)
  assert.equal(decode(b).id, id)
  assert.equal(existsSync(join(e.root, 'draft.json')), false)
  assert.equal((await e.call('cloud_dispatch', { ...args, prompt: 'changed' })).isError, true)
  assert.equal(e.codex.launched.length, 1)
  e.codex.seen = { status: 'done', code: 'codex_done', patch: { cloudId: 'task_1234', lastReply: 'first' } }
  assert.equal(decode(await e.call('cloud_wait', { id })).reply, 'first')
  const more = { id, after: 1, prompt: 'next', requestId: 'b'.repeat(32) }
  e.place = 'folder:elsewhere'
  assert.equal((await e.call('cloud_continue', more)).isError, true)
  e.place = 'folder:demo'
  assert.equal((await e.call('cloud_continue', { ...more, requestId: args.requestId })).isError, true)
  assert.equal(decode(await e.call('cloud_continue', more)).turns, 2)
  assert.equal(decode(await e.call('cloud_continue', more)).reply, undefined)
  assert.equal(e.codex.launched.length, 2)
  e.codex.seen = { status: 'done', code: 'codex_done', patch: { cloudId: 'task_1234', lastReply: 'second' } }
  assert.equal(decode(await e.call('cloud_wait', { id })).reply, 'second')
  assert.deepEqual(decode(await dispatch()), { error: 'turn_changed' })
  assert.equal(decode(await e.call('cloud_continue', more)).reply, 'second')
  const last = { ...more, after: 2, prompt: 'last', requestId: 'c'.repeat(32) }
  assert.equal(decode(await e.call('cloud_continue', last)).turns, 3)
  assert.deepEqual(decode(await e.call('cloud_continue', more)), { error: 'turn_changed' })
  assert.equal(e.codex.launched.length, 3)
})

test('owner grants survive reconnection without duplicate launches, replies are scoped to this session, workspace and turn', async t => {
  const e = fixture(t)
  const results = await Promise.all([e.call('cloud_start', start), e.call('cloud_start', start)])
  const { id } = decode(results[0])
  assert.match(id, /^[a-f0-9]{32}$/)
  assert.equal(decode(results[1]).id, id)
  assert.equal(e.codex.launched.length, 1)
  assert.equal(decode(await e.call('cloud_get', { id: id.slice(0, 8) })).id, id)
  const key = JSON.parse(readFileSync(join(e.root, 'private.json'))).toolKeys[id]
  assert.ok(key && !JSON.stringify(results).includes(key))
  e.codex.seen = { status: 'done', code: 'codex_done', patch: { cloudId: 'task_1234', lastReply: 'current answer' } }
  assert.equal(decode(await e.call('cloud_wait', { id })).reply, 'current answer')
  e.place = 'folder:elsewhere'
  assert.equal((await e.call('cloud_get', { id })).isError, true)
  e.place = 'folder:demo'
  e.session = session.replace('1234', '2222')
  assert.equal((await e.call('cloud_get', { id })).isError, true)
  e.session = session
  e.comment.id = 'e3'
  e.comment.data.text = 'Follow up Codex #' + id.slice(0, 8) + ' 1\nnext'
  assert.equal((await e.call('cloud_continue', { id, after: 1, prompt: 'next', requestId: 'd'.repeat(32) })).isError, true)
  const follow = { id, item: 7, event: 'e3', after: 1, prompt: 'next' }
  const reply = decode(await e.call('cloud_follow_up', follow))
  assert.equal(reply.turns, 2)
  assert.equal(reply.reply, undefined)
  assert.equal(decode(await e.call('cloud_follow_up', follow)).id, id)
  assert.equal(e.codex.launched.length, 2)
  assert.equal((await e.call('cloud_start', { ...start, event: 'e3' })).isError, true)
})

test('no dispatch on invalid grants, scope changes, stale installation or pending consent', async t => {
  for (const change of [
    e => { e.comment.actor.kind = 'bot' }, e => { e.comment.data.answers = 'yes' },
    e => { e.comment.at -= 700000 }, e => { e.comment.data.text += '!' },
    e => { e.server.agentsOff = ['codex'] }, e => { e.server.pluginKey = 'another' },
    e => { e.server.enabledForNewWorkspaces = false }, e => { e.server.disabledWorkspaceCount = 1 },
    e => { e.plugin.source.contentHash = 'b'.repeat(64) }, e => { e.plugin.needsReconsent = true },
    e => { e.lease.enabled.codex = false; e.publish() },
    e => { Object.defineProperty(e.server, 'agentsOff', { get: () => e.checks === 1 ? [] : ['codex'] }) }
  ]) {
    const e = fixture(t)
    change(e)
    assert.equal((await e.call('cloud_start', start)).isError, true)
    assert.equal(e.codex.launched.length, 0)
    assert.equal(existsSync(join(e.root, 'draft.json')), false)
  }
})
