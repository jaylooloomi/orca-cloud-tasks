import './agent-runtime.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, realpathSync, rmSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { createHash } from 'node:crypto'
const { execute, pump, writeReason } = await import('./agent-command.mjs')
const { AgentFeed } = await import('../src/agent-feed.ts')
const { FakeProvider } = await import('../src/core/fakes.ts')
const { onceUnused } = await import('../src/providers/fixtures/kit.ts')

test('local caller, one launch, current answer only, scoped retrieval and disabled host', async t => {
  // On macOS the system temp path may begin with /var, a symlink to /private/var.
  const home = mkdtempSync(join(realpathSync(tmpdir()), 'agent-test-'))
  t.after(() => rmSync(home, { recursive: true, force: true }))
  const root = join(home, '.orca-cloud-tasks', 'agent-v1')
  mkdirSync(root, { recursive: true })
  const enabled = { codex: true, claude: true, antigravity: true }
  writeFileSync(join(root, 'panel-slots.json'), '0')
  function lease() {
    writeFileSync(join(root, 'host.json'), JSON.stringify({ version: 1, updatedAt: Date.now(),
      entry: fileURLToPath(new URL('./agent.mjs', import.meta.url)), enabled, maxLive: 1, autoCheck: true }))
  }
  lease()
  const codex = new FakeProvider('codex')
  codex.supportsFollowUp = true
  const plugin = fakeOrca('plugin', 'list').plugins[0]
  let instruction = '派到雲端 Codex\nprivate prompt'
  const options = { home, session: '01234567-89ab-4cde-1234-123456789012',
    providers: { codex, claude: new FakeProvider('claude'), antigravity: new FakeProvider('antigravity') },
    run: async (kind, _, id, ...args) => kind === 'bot' ? ownerComment('e' + (Number(args.at(-1).slice(1)) + 1), instruction)
      : kind === 'agent' ? { orcaSessionId: id.slice(16),
      places: [{ orcaSessionId: id.slice(16), worktreeId: 'folder:demo', hostId: 'local' }] } : { plugins: [plugin] } }
  const call = (cmd, args) => execute(cmd, { key: 'a'.repeat(32), ...args }, options)
  const request = { item: 7, event: 'e2', key: 'a'.repeat(32), provider: 'codex', prompt: 'private prompt' }
  writeFileSync(join(root, 'panel-slots.json'), '1')
  await assert.rejects(call('start', request), /busy/)
  assert.equal(readFileSync(join(root, 'agent-slots.json'), 'utf8'), '0')
  writeFileSync(join(root, 'panel-slots.json'), '0')
  await assert.rejects(execute('start', request, { ...options, run: (...args) => args[0] === 'plugin'
    ? { plugins: [{ ...plugin, name: 'Cloud Tasks', isDev: true }] } : options.run(...args) }), /plugin_unavailable/)
  assert.equal(codex.launched.length, 0)
  await assert.rejects(execute('start', request, { ...options, run: (...args) => args[0] === 'plugin'
    ? { plugins: [{ ...plugin, source: { ...plugin.source, url: 'https://example.invalid/other' } }] } : options.run(...args) }), /unverified_install/)
  await assert.rejects(call('start', { ...request, event: undefined }), /owner_instruction_required/)
  await assert.rejects(call('start', { ...request, prompt: 'changed' }), /instruction_mismatch/)
  for (const alter of [
    r => { r.events[0].actor = { kind: 'bot' } },
    r => { r.events[0].actor.person = 'teammate' },
    r => { r.events[0].data.answers = 'e1' },
    r => { r.events[0].data.plain = 'true' },
    r => { r.events[0].data.images = [{}] },
    r => { r.item.chat.id = 'other' },
    r => { r.events[0].at -= 700000 },
    r => { r.item.lastEventId = 'e3' }
  ]) {
    let checks = 0
    await assert.rejects(execute('start', request, { ...options, run: async (...args) => {
      const result = await options.run(...args)
      if (args[0] === 'bot' && ++checks === 2) alter(result)
      return result
    } }), /owner_instruction_required/)
    assert.equal(checks, 2)
    assert.equal(codex.launched.length, 0)
  }
  const [one, two] = await Promise.all([call('start', request), call('start', request)])
  const { id } = one
  assert.equal(id, two.id)
  assert.deepEqual(codex.launched, [id])
  assert.equal((await call('get', { id: id.slice(0, 8) })).id, id)
  assert.equal(readFileSync(join(root, 'agent-slots.json'), 'utf8'), '1')
  await assert.rejects(call('start', { ...request, key: 'b'.repeat(32) }), /instruction_already_used/)
  await assert.rejects(call('start', { ...request, key: 'b'.repeat(32), event: 'e9' }), /busy/)
  await assert.rejects(call('start', { ...request, prompt: 'changed' }))
  await assert.rejects(call('get', { id: '../invalid' }))
  await assert.rejects(execute('get', { id, key: request.key }, { ...options, session: options.session.replace('1234', '3333') }))
  codex.seen = { status: 'done', code: 'codex_done', patch: { cloudId: 'task_1234', lastReply: 'private answer' } }
  assert.equal((await call('get', { id })).status, 'starting')
  assert.equal((await call('wait', { id })).reply, 'private answer')
  await assert.rejects(call('get', { id, key: 'c'.repeat(32) }), /not_found/)
  instruction = '續問 Codex #' + id.slice(0, 8) + ' 1\nagain'
  const follow = { item: 7, event: 'e3', id, after: 1, prompt: 'again' }
  assert.equal((await call('follow-up', follow)).reply, undefined)
  assert.equal((await call('follow-up', follow)).turns, 2)
  assert.equal(codex.launched.length, 2)
  const row = JSON.parse(readFileSync(join(root, 'rows', id + '.json')))
  assert.equal(JSON.stringify(row).includes('private'), false)
  assert.equal(row.answeredTurn, undefined)
  plugin.needsReconsent = true
  await assert.rejects(call('get', { id }))
  plugin.needsReconsent = false
  enabled.codex = false
  lease()
  await assert.rejects(call('get', { id }))
  assert.equal(codex.launched.length, 2)
})

import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { readdirSync } from 'node:fs'

function sandbox(t) {
  const home = mkdtempSync(join(realpathSync(tmpdir()), 'ct-private-'))
  // Windows keeps the folder of a process for a moment after its end.
  t.after(() => onceUnused(() => rmSync(home, { recursive: true, force: true })))
  const root = join(home, '.orca-cloud-tasks', 'agent-v1')
  mkdirSync(root, { recursive: true })
  writeFileSync(join(root, 'panel-slots.json'), '0')
  const host = { version: 1, updatedAt: Date.now(), entry: fileURLToPath(new URL('./agent.mjs', import.meta.url)),
    enabled: { codex: true, claude: true, antigravity: true }, autoCheck: true, maxLive: 4 }
  const publish = () => writeFileSync(join(root, 'host.json'), JSON.stringify(host))
  publish()
  return { home, root, host, publish }
}
const session = '01234567-89ab-4cde-1234-123456789012'
function ownerComment(event, text) {
  return { item: { number: 7, chat: { id: session }, status: 'in_progress', lastEventId: event, assignee: { kind: 'bot' } },
    events: [{ id: event, kind: 'commented', actor: { kind: 'owner' }, at: Date.now(), data: { text, ...(event === 'e2' ? { plain: true } : {}) } }] }
}
function fakeOrca(kind, action, id, ...args) {
  if (kind === 'bot' && action === 'item' && id === 'show' && args[0] === '7' && args[1] === '--after') {
    const event = 'e' + (Number(args[2].slice(1)) + 1)
    return ownerComment(event, { e2: '派到雲端 Codex\njob', e3: '派到雲端 Claude\nsample',
      e4: '派到雲端 Antigravity\nsample', e5: '派到雲端 Claude\nfrom stdin', e6: '派到雲端 Antigravity\njob',
      e7: 'Send to cloud Codex\nsample', e8: '續問 Codex #SHORT_ID 1\nnext', e9: '派到雲端 Claude\njob' }[event])
  }
  if (kind === 'agent' && action === 'show' && id === 'orca_session_id:' + session)
    return { orcaSessionId: session, places: [{ orcaSessionId: session, hostId: 'local', worktreeId: 'demo::/tmp/demo' }] }
  if (kind === 'plugin' && action === 'list')
    return { plugins: [{ pluginKey: 'jaylooloomi.cloud-tasks', isDev: false, status: 'running', needsReconsent: false,
      source: { kind: 'git', url: 'https://github.com/jaylooloomi/orca-cloud-tasks.git', resolvedCommit: 'a'.repeat(40) } }] }
  if (kind === 'terminal' && action === 'create' && id === '--worktree' && args[0] === 'id:demo::/tmp/demo')
    return { terminal: { handle: 'mock-handle' } }
  throw new Error('unexpected call')
}
test('competing processes reserve just once, even after a lost response', async t => {
  const { home } = sandbox(t)
  const script = [
    "import './scripts/agent-runtime.mjs'",
    "import { appendFileSync } from 'node:fs'",
    "const { execute } = await import('./scripts/agent-command.mjs')",
    "const { FakeProvider } = await import('./src/core/fakes.ts')",
    'const session = ' + JSON.stringify(session),
    ownerComment.toString(), fakeOrca.toString(),
    "const codex = new FakeProvider('codex')",
    "codex.launch = async t => { appendFileSync(process.argv[1] + '/calls', t.id); return {} }",
    "const result = await execute('start', {item:7,event:'e2',provider:'codex',key:'a'.repeat(32),prompt:'job'}, {home:process.argv[1], session,run:fakeOrca,providers:{codex}})",
    'console.log(result.id)'
  ].join('\n')
  const run = async () => {
    const empty = mkdtempSync(join(home, 'empty-'))
    const { stdout } = await promisify(execFile)(process.execPath, ['--input-type=module', '-e', script, home],
      { cwd: fileURLToPath(new URL('../', import.meta.url)), timeout: 15000, windowsHide: true,
        env: { SystemRoot: process.env.SystemRoot, CLOUD_TASKS_CLIS_WITHIN: empty } })
    return stdout.trim()
  }
  const [a,b] = await Promise.all([run(),run()])
  assert.equal(a,b)
  assert.equal(await run(),a)
  assert.equal(readFileSync(join(home, 'calls'), 'utf8'),a)
})

test('a Codex task survives the exit of the Bot command that started it', async t => {
  const { home, root } = sandbox(t)
  const bin = join(home, 'bin')
  mkdirSync(bin)
  const prior = process.env.CLOUD_TASKS_CLIS_WITHIN
  process.env.CLOUD_TASKS_CLIS_WITHIN = bin
  t.after(() => {
    if (prior === undefined) delete process.env.CLOUD_TASKS_CLIS_WITHIN
    else process.env.CLOUD_TASKS_CLIS_WITHIN = prior
  })
  // Only our CLI is on PATH and the launcher also checks its real path.
  const windows = process.platform === 'win32'
  const fake = join(bin, windows ? 'fake.js' : 'codex')
  if (windows) writeFileSync(join(bin, 'codex.cmd'), '@node "%~dp0fake.js" %*\r\n')
  writeFileSync(fake, [
    '#!' + process.execPath,
    "if (require('node:fs').readFileSync(0, 'utf8').trim() !== 'job') process.exit(8)",
    "console.log(JSON.stringify({type:'thread.started',thread_id:'01234567-89ab-4cde'}))",
    "console.log(JSON.stringify({type:'turn.started'}))",
    "setTimeout(() => {",
    "  console.log(JSON.stringify({type:'item.completed',item:{type:'agent_message',text:'ANSWER',phase:'final_answer'}}))",
    "  console.log(JSON.stringify({type:'turn.completed',usage:{}}))",
    "}, 150)"
  ].join('\n'), { mode: 0o700 })
  // The actual caller is a short-lived process. Waiting inside it would mask the Windows failure.
  const script = [
    "import './scripts/agent-runtime.mjs'",
    "const { execute } = await import('./scripts/agent-command.mjs')",
    'const session = ' + JSON.stringify(session),
    ownerComment.toString(), fakeOrca.toString(),
    "const result = await execute('start', {item:7,event:'e2',provider:'codex',key:'a'.repeat(32),prompt:'job'},",
    "  {home:process.argv[1], session, run:fakeOrca})",
    'console.log(result.id)'
  ].join('\n')
  const { stdout } = await promisify(execFile)(process.execPath, ['--input-type=module', '-e', script, home], {
    cwd: fileURLToPath(new URL('../', import.meta.url)), timeout: 15000, windowsHide: true,
    env: { SystemRoot: process.env.SystemRoot, PATH: bin, CLOUD_TASKS_CLIS_WITHIN: bin }
  })
  const id = stdout.trim()
  const result = await execute('wait', {id, key:'a'.repeat(32), timeoutMs: 7000}, {home, session, run: fakeOrca})
  assert.equal(result.status, 'done')
  assert.equal(result.reply, 'ANSWER')
  const log = readFileSync(join(root, 'jobs', 'runs', id + '-1', 'events.jsonl'), 'utf8')
  assert.equal(log.trim().split('\n').map(line => JSON.parse(line)).filter(e => e.type === 'spawned').length, 1)
})

test('real terminal adapters prepare local launchers but the fake port never runs them', async t => {
  const { home, root, host, publish } = sandbox(t)
  const empty = mkdtempSync(join(home, 'isolated-'))
  const prior = process.env.CLOUD_TASKS_CLIS_WITHIN
  process.env.CLOUD_TASKS_CLIS_WITHIN = empty
  t.after(() => {
    if (prior === undefined) delete process.env.CLOUD_TASKS_CLIS_WITHIN
    else process.env.CLOUD_TASKS_CLIS_WITHIN = prior
  })
  const options = { home, session, run: fakeOrca }
  const start = { item: 7, event: 'e3', provider: 'claude', key: 'a'.repeat(32), prompt: 'sample' }
  host.updatedAt -= 61000
  publish()
  await assert.rejects(execute('start', start, options), /invalid_lease/)
  host.updatedAt = Date.now()
  publish()
  await assert.rejects(execute('start', start, { ...options, session: '' }), /no_session/)
  await assert.rejects(execute('start', start, { ...options, run: () => ({ orcaSessionId: session,
    places: [{ orcaSessionId: session, hostId: 'remote', worktreeId: 'folder:demo' }] }) }), /no_local_place/)
  for (const provider of ['claude','antigravity']) {
    const result = await execute('start', { ...start, provider, event: provider === 'claude' ? 'e3' : 'e4', key: (provider === 'claude' ? 'c' : 'a').repeat(32) }, options)
    assert.equal(result.terminal, 'mock-handle')
    const folder = join(root,'jobs','runs',result.id + '-1')
    const spec = JSON.parse(readFileSync(join(folder, 'run.json')))
    assert.equal(spec.cwd, join(root, 'jobs', 'empty'))
    assert.equal(spec.textOnly, true)
    assert.deepEqual(readdirSync(spec.cwd), [])
    assert.equal(spec.clis.within, empty)
    assert.match(readFileSync(join(folder, 'run.cjs'), 'utf8'), /delete process.env/)
    assert.ok(readFileSync(join(folder, 'run.cjs'), 'utf8').includes('const agentCwd = ' + JSON.stringify(spec.cwd)))
    assert.equal((await execute('wait', { id: result.id, key: (provider === 'claude' ? 'c' : 'a').repeat(32), timeoutMs: 0 }, options)).timedOut, true)
  }
})

import { spawnSync } from 'node:child_process'
test('stdin CLI, no ambient Orca or user home, mocked local CLI and no actual terminal', t => {
  const { home, root, host, publish } = sandbox(t)
  const bin = join(home, 'resources', 'bin')
  mkdirSync(bin, { recursive: true })
  host.cli = join(bin, process.platform === 'win32' ? 'orca.exe' : process.platform === 'darwin' ? 'orca' : 'orca-ide')
  writeFileSync(host.cli, 'intercepted')
  publish()
  const smoke = join(home, 'cloud-tasks-smoke', 'empty')
  mkdirSync(smoke, { recursive: true })
  const shim = join(home, 'fake-orca.mjs')
  writeFileSync(shim, [
    "import child from 'node:child_process'",
    "import { syncBuiltinESMExports } from 'node:module'",
    'const session = ' + JSON.stringify(session),
    ownerComment.toString(), fakeOrca.toString(),
    'child.execFile = (cmd, args, options, callback) => {',
    "  if (cmd !== " + JSON.stringify(host.cli) + " || args.slice(-3).join(' ') !== '--environment local --json') throw Error('wrong host')",
    '  const result = fakeOrca(...args.slice(0,-3))',
    '  callback(null, { stdout: JSON.stringify({ ok: true, result }) })',
    '}',
    "import { EventEmitter } from 'node:events'",
    "child.spawn = (exe, args, opts) => {",
    "  if (exe !== process.execPath || args[1] !== 'alone' || !opts.detached || Object.keys(opts.env).some(k => /^ORCA_/i.test(k))) throw Error('bad launch')",
    "  const fake = new EventEmitter(); fake.unref = () => {}; queueMicrotask(() => fake.emit('spawn')); return fake",
    "}",
    'syncBuiltinESMExports()'
  ].join('\n'))
  const agyCwd = mkdtempSync(join(home, 'agy-'))
  function invoke(cmd, input) {
    const empty = mkdtempSync(join(home, 'empty-'))
    const child = spawnSync(process.execPath, ['--import', pathToFileURL(shim).href, fileURLToPath(new URL('./agent.mjs', import.meta.url)), cmd], {
      cwd: input.provider === 'antigravity' ? agyCwd : home, windowsHide: true, timeout: 10000,
      input: JSON.stringify(input), encoding: 'utf8',
      env: { TMP: home, TEMP: home, TMPDIR: home, USERPROFILE: home, HOME: home, SystemRoot: process.env.SystemRoot, CLOUD_TASKS_CLIS_WITHIN: empty,
        ORCA_AGENT_SESSION_ID: session }
    })
    assert.equal(child.status, 0, child.stderr + child.stdout)
    return JSON.parse(child.stdout)
  }
  const task = invoke('start', { item: 7, event: 'e5', provider: 'claude', key: 'd'.repeat(32), prompt: 'from stdin', smoke: true })
  assert.equal(task.terminal, 'mock-handle')
  const spec = JSON.parse(readFileSync(join(root,'jobs','runs', task.id + '-1','run.json')))
  assert.equal(spec.cwd, smoke)
  assert.deepEqual(invoke('get', { id: task.id, key: 'd'.repeat(32) }), task)
  assert.equal(invoke('wait', { id: task.id, key: 'd'.repeat(32), timeoutMs: 0 }).timedOut, true)
  const settings = join(home, '.gemini', 'antigravity-cli')
  mkdirSync(settings, { recursive: true })
  const trust = paths => writeFileSync(join(settings, 'settings.json'), JSON.stringify({ trustedWorkspaces: paths }))
  trust([smoke])
  assert.throws(() => invoke('start', { item: 7, event: 'e6', provider: 'antigravity', key: 'f'.repeat(32), prompt: 'job', smoke: true }), /untrusted_directory/)
  trust([agyCwd])
  const agy = invoke('start', { item: 7, event: 'e6', provider: 'antigravity', key: 'f'.repeat(32), prompt: 'job', smoke: true })
  const agyDir = join(root, 'jobs', 'runs', agy.id + '-1')
  assert.equal(JSON.parse(readFileSync(join(agyDir, 'run.json'))).cwd, agyCwd)
  assert.deepEqual(JSON.parse(readFileSync(join(agyDir, 'settings.json'))).trustedWorkspaces, [agyCwd])
  assert.equal(invoke('get', { id: agy.id, key: 'f'.repeat(32) }).id, agy.id)
  const codex = invoke('start', { item: 7, event: 'e7', provider: 'codex', key: 'c'.repeat(32), prompt: 'sample', smoke: true })
  assert.equal(codex.status, 'starting')
  const dir = join(root, 'jobs', 'runs', codex.id + '-1')
  const first = JSON.parse(readFileSync(join(dir, 'run.json')))
  assert.equal(first.cwd, smoke)
  assert.equal(first.args.includes('--env'), false)
  const lines = entries => entries.map(x => JSON.stringify(x)).join('\n') + '\n'
  writeFileSync(join(dir, 'events.jsonl'), lines([{ type: 'launcher', command: 'fake' }, { type: 'exit', t: Date.now(), code: 0 }]))
  writeFileSync(join(dir, 'out.jsonl'), lines([
    { type: 'thread.started', thread_id: '01234567-89ab-4cde' },
    { type: 'turn.started' },
    { type: 'item.completed', item: { type: 'agent_message', text: 'ANSWER', phase: 'final_answer' } },
    { type: 'turn.completed', usage: {} }
  ]))
  assert.equal(invoke('wait', { id: codex.id, key: 'c'.repeat(32), timeoutMs: 0 }).reply, 'ANSWER')
  writeFileSync(shim, readFileSync(shim, 'utf8').replace('SHORT_ID', codex.id.slice(0, 8)))
  const next = invoke('follow-up', { item: 7, event: 'e8', id: codex.id, key: 'c'.repeat(32), after: 1, prompt: 'next' })
  assert.equal(next.reply, undefined)
  assert.equal(next.status, 'starting')
  const second = JSON.parse(readFileSync(join(root, 'jobs', 'runs', codex.id + '-2', 'run.json')))
  assert.equal(second.cwd, smoke)
  assert.equal(second.args.includes('01234567-89ab-4cde'), true)
  writeFileSync(join(smoke, '.hidden'), '')
  assert.throws(() => invoke('start', { item: 7, event: 'e9', provider: 'claude', key: 'e'.repeat(32), prompt: 'job', smoke: true }), /unsafe_directory/)
  assert.equal(readFileSync(join(root, 'private.json'), 'utf8').includes(session), false)
})

test('unverified new text can fill a single draft but cannot spend, overwrite or read a reply', async t => {
  const { home, root, host, publish } = sandbox(t)
  const options = { home, session, run: fakeOrca, providers: {} }
  const input = { provider: 'codex', prompt: 'review only', key: '7'.repeat(32) }
  const first = await execute('start', input, options)
  assert.deepEqual(first, { status: 'draft', submitted: false })
  const path = join(root, 'draft.json')
  const raw = readFileSync(path, 'utf8')
  const draft = JSON.parse(raw)
  assert.equal(draft.prompt, input.prompt)
  assert.equal(draft.provider, input.provider)
  assert.ok(!raw.includes(session) && !raw.includes(input.key))
  assert.deepEqual(await execute('draft', input, options), first)
  assert.equal(readFileSync(path, 'utf8'), raw)
  await assert.rejects(execute('draft', { ...input, key: '8'.repeat(32) }, options), /draft_pending/)
  await assert.rejects(execute('start', { ...input, prompt: 'changed text' }, options), /conflicting_retry/)
  await assert.rejects(execute('draft', { ...input, smoke: true }, options), /invalid_input/)
  await assert.rejects(execute('start', { ...input, smoke: true }, options))
  await assert.rejects(execute('draft', { ...input, workspaceId: 'another' }, options))
  await assert.rejects(execute('draft', { ...input, prompt: ' ' }, options), /invalid_prompt/)
  await assert.rejects(execute('get', { id: draft.id, key: input.key }, options), /not_found/)
  host.enabled.codex = false
  publish()
  await assert.rejects(execute('draft', input, options), /disabled/)
  assert.equal(readFileSync(path, 'utf8'), raw)
  assert.deepEqual(readdirSync(root).filter(k => /^(jobs|rows|private.json|agent-slots.json)$/.test(k)), [])
})

test('discard and expiry keep only an opaque receipt and cannot authorize a later retry', async t => {
  const { home, root } = sandbox(t)
  const { AgentDraftSlot } = await import('../src/agent-draft.ts')
  const slot = new AgentDraftSlot(home)
  const options = { home, session, run: fakeOrca, providers: {} }
  const file = join(root, 'draft.json')
  for (const action of ['expire', 'discard']) {
    const input = { provider: 'claude', prompt: 'private text', key: (action === 'expire' ? 'e' : 'd').repeat(32) }
    await execute('draft', input, options)
    const { id, createdAt } = JSON.parse(readFileSync(file, 'utf8'))
    assert.equal(slot.finish('f'.repeat(32)), false)
    assert.equal(slot.peek().prompt, input.prompt)
    if (action === 'expire') assert.equal(slot.peek(createdAt + 86400000), undefined)
    else assert.equal(slot.finish(id), true)
    assert.equal(slot.peek(), undefined)
    assert.ok(!readdirSync(root).includes('draft.json'))
    assert.equal(readFileSync(join(root, 'handled-' + id)).length, 0)
    await assert.rejects(execute('draft', input, options), /draft_closed/)
    await assert.rejects(execute('start', { ...input, item: 7, event: 'e3' }, options), /conflicting_retry/)
  }
  assert.ok(!readdirSync(root).includes('private.json'))
})

test('cloud_continue for Antigravity: one turn per request, a wrong turn is refused, an open CLI blocks it', async t => {
  const { home, root } = sandbox(t)
  const agy = new FakeProvider('antigravity')
  agy.supportsFollowUp = true
  agy.seen = { status: 'unknown', code: 'agy_stopped', patch: { cloudId: '01234567-89ab-4cde-8f01-23456789abcd', lastReply: 'ANSWER' } }
  const options = { home, session, run: fakeOrca, providers: { codex: new FakeProvider('codex'), claude: new FakeProvider('claude'), antigravity: agy } }
  const first = await execute('dispatch', { provider: 'antigravity', prompt: 'first', requestId: '1'.repeat(32), key: 'a'.repeat(32) }, options)
  const { id } = first
  assert.equal((await execute('wait', { id, key: 'a'.repeat(32), timeoutMs: 7000 }, options)).reply, 'ANSWER')
  assert.deepEqual(agy.sent, ['first'])

  const continued = { id, key: 'a'.repeat(32), after: 1, prompt: 'second', requestId: '2'.repeat(32) }
  // The CLI of this conversation is still open: nothing is sent, and the same request is not used up by the refusal.
  agy.busy = () => true
  await assert.rejects(execute('continue', continued, options), /cli_open/)
  assert.deepEqual(agy.sent, ['first'])
  agy.busy = () => false

  // A turn that is not the last one the person saw is refused.
  await assert.rejects(execute('continue', { ...continued, after: 2, requestId: '3'.repeat(32) }, options), /invalid_turn/)
  assert.deepEqual(agy.sent, ['first'])

  const sent = await execute('continue', continued, options)
  assert.equal(sent.turns, 2)
  assert.deepEqual(agy.sent, ['first', 'second'])
  // The same request again is the same turn: it is not sent a second time.
  const again = await execute('continue', continued, options)
  assert.equal(again.turns, 2)
  assert.deepEqual(agy.sent, ['first', 'second'])
})

// Also a base branch whose name is not passed on: the reason itself, not that the project changed.
for (const code of ['cli_missing', 'project_branch']) test(`a task refused before sending (${code}) says so in its result; an unclear one is not called unsent`, async t => {
  const { home, root, host, publish } = sandbox(t)
  const codex = new FakeProvider('codex')
  const options = { home, session, run: fakeOrca, providers: { codex, claude: new FakeProvider('claude'), antigravity: new FakeProvider('antigravity') } }
  const refusedKey = 'd'.repeat(32)
  const { id } = await execute('start', { item: 7, event: 'e2', provider: 'codex', key: refusedKey, prompt: 'job' }, options)
  codex.seen = { status: 'failed', code, patch: {} }
  const refused = await execute('wait', { id, key: refusedKey, timeoutMs: 0 }, options)
  assert.deepEqual([refused.reason, refused.sent], [code, false])
  assert.match(refused.action, /Nothing was sent/)
  const unclearKey = 'e'.repeat(32)
  const { id: other } = await execute('start', { item: 7, event: 'e7', provider: 'codex', key: unclearKey, prompt: 'sample' }, options)
  codex.seen = { status: 'unknown', code: 'launch_unclear', patch: {} }
  const unclear = await execute('wait', { id: other, key: unclearKey, timeoutMs: 0 }, options)
  assert.equal(unclear.reason, 'launch_unclear')
  assert.equal(unclear.sent, undefined)
  assert.equal(unclear.action, undefined)
})

test('cloud_wait on a Claude turn stopped by the account limit: failed, its words, no reply; an unreadable task recovers at its next check', async t => {
  const { home, root, host, publish } = sandbox(t)
  const claude = new FakeProvider('claude')
  const options = { home, session, run: fakeOrca, providers: { claude, codex: new FakeProvider('codex'), antigravity: new FakeProvider('antigravity') } }
  const key = 'c'.repeat(32)
  const LIMIT = "You've hit your 5-hour limit · resets 10:50pm (UTC)"
  const { id } = await execute('start', { item: 7, event: 'e3', provider: 'claude', key, prompt: 'sample' }, options)
  // What an unreadable page gives first: the task is unknown, and nothing says it has ended.
  claude.seen = { status: 'unknown', code: 'claude_unreadable' }
  const unreadable = await execute('wait', { id, key, timeoutMs: 0 }, options)
  assert.deepEqual([unreadable.status, unreadable.reason, unreadable.says, unreadable.reply], ['unknown', 'claude_unreadable', undefined, undefined])
  // The same task after the page reads as the limit row: failed, with the words and no answer.
  claude.seen = { status: 'failed', code: 'claude_stopped', detail: LIMIT, patch: {} }
  const stopped = await execute('wait', { id, key, timeoutMs: 0 }, options)
  assert.deepEqual([stopped.status, stopped.reason, stopped.says, stopped.reply], ['failed', 'claude_stopped', LIMIT, undefined])
  assert.equal(stopped.timedOut, undefined)
})

test('an unknown task writes its enumerated reason and its turn to reasons/, and no other status keeps one', async t => {
  const { writeReason } = await import('./agent-command.mjs')
  const { mkdtempSync: mk } = await import('node:fs')
  const reasons = mk(join(tmpdir(), 'reasons-'))
  t.after(() => rmSync(reasons, { recursive: true, force: true }))
  const file = join(reasons, 'a'.repeat(32) + '.json')
  const task = (status, code, turns = 2) => ({ id: 'a'.repeat(32), status, turns, updatedAt: 9, evidence: code ? [{ code, at: 1, status }] : [] })
  writeReason(reasons, task('unknown', 'agy_stopped'))
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')), { version: 2, turns: 2, updatedAt: 9, reason: 'agy_stopped' })
  writeReason(reasons, task('unknown', 'a sentence the person never saw'))
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')), { version: 2, turns: 2, updatedAt: 9 })
  writeReason(reasons, task('done', 'codex_done'))
  assert.equal(existsSync(file), false)
})

test('reasons with no row, or whose row is no longer unknown, are removed; an unknown row the record does not know gets a marker only', async t => {
  const { refreshReasons } = await import('./agent-command.mjs')
  const root = mkdtempSync(join(realpathSync(tmpdir()), 'ct-sweep-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  mkdirSync(join(root, 'rows'))
  const orphan = 'c'.repeat(32), kept = 'd'.repeat(32)
  writeFileSync(join(root, 'rows', kept + '.json'), JSON.stringify({ version: 1, id: kept, status: 'unknown', turns: 3, updatedAt: 7 }))
  mkdirSync(join(root, 'reasons'))
  writeFileSync(join(root, 'reasons', orphan + '.json'), JSON.stringify({ version: 2, turns: 1, updatedAt: 1, reason: 'agy_closed' }))
  refreshReasons(root, [])
  assert.equal(existsSync(join(root, 'reasons', orphan + '.json')), false)
  assert.deepEqual(JSON.parse(readFileSync(join(root, 'reasons', kept + '.json'), 'utf8')), { version: 2, turns: 3, updatedAt: 7 })
  refreshReasons(root, [{ id: kept, status: 'done', turns: 3, updatedAt: 8, provider: 'codex', evidence: [] }])
  assert.equal(existsSync(join(root, 'reasons', kept + '.json')), false)
})

test('a 1.3.0 row folder becomes the stopped answer after one refresh, with no service call', async t => {
  const { home, root } = sandbox(t)
  const agy = new FakeProvider('antigravity')
  agy.seen = { status: 'unknown', code: 'agy_stopped', patch: { lastReply: 'ANSWER' } }
  const options = { home, session, run: fakeOrca, providers: { codex: new FakeProvider('codex'), claude: new FakeProvider('claude'), antigravity: agy } }
  const key = 'd'.repeat(32)
  const { id } = await execute('dispatch', { provider: 'antigravity', prompt: 'first', requestId: '4'.repeat(32), key }, options)
  assert.equal((await execute('wait', { id, key, timeoutMs: 7000 }, options)).reply, 'ANSWER')
  // What 1.3.0 left behind: the row without any reason, and no reasons folder.
  rmSync(join(root, 'reasons'), { recursive: true, force: true })
  let calls = 0
  const observe = agy.observe.bind(agy)
  agy.observe = (...args) => { calls++; return observe(...args) }
  await pump({ home, installHash: 'b'.repeat(64), run: fakeOrca, now: Date.now() })
  assert.equal(calls, 0, 'the refresh makes no service call')
  const shown = new AgentFeed(home).rows(Date.now()).find(r => r.id === id)
  assert.equal(shown.status, 'unknown')
  assert.equal(shown.stoppedAnswer, true)
})

test('refreshReasons keeps the reason of a row that is still unknown, even when its rewrite fails', async t => {
  const { refreshReasons } = await import('./agent-command.mjs')
  const { linkSync } = await import('node:fs')
  const root = mkdtempSync(join(realpathSync(tmpdir()), 'ct-keep-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  mkdirSync(join(root, 'rows'))
  mkdirSync(join(root, 'reasons'))
  const task = { id: 'e'.repeat(32), provider: 'antigravity', status: 'unknown', turns: 1, updatedAt: 5, evidence: [{ code: 'agy_closed', at: 1, status: 'unknown' }] }
  // The row on disk differs from the record, so a rewrite is needed; the reason is current for the row.
  writeFileSync(join(root, 'rows', task.id + '.json'), JSON.stringify({ version: 1, id: task.id, status: 'unknown', turns: 1, updatedAt: 5, stale: true }))
  writeFileSync(join(root, 'reasons', task.id + '.json'), JSON.stringify({ version: 2, turns: 1, updatedAt: 5, reason: 'agy_closed' }))
  // Make the rewrite fail: the reason file has a second name, which the writer refuses.
  linkSync(join(root, 'reasons', task.id + '.json'), join(root, 'second.link'))
  refreshReasons(root, [task])
  assert.equal(existsSync(join(root, 'reasons', task.id + '.json')), true)
  // A row that cannot be read (it has a second name) keeps its reason too.
  const other = 'f'.repeat(32)
  writeFileSync(join(root, 'rows', other + '.json'), JSON.stringify({ version: 1, id: other, status: 'unknown', turns: 1, updatedAt: 5 }))
  writeFileSync(join(root, 'reasons', other + '.json'), JSON.stringify({ version: 2, turns: 1, updatedAt: 5, reason: 'agy_closed' }))
  linkSync(join(root, 'rows', other + '.json'), join(root, 'row.link'))
  refreshReasons(root, [])
  assert.equal(existsSync(join(root, 'reasons', other + '.json')), true)
})

test('a reason that cannot be written does not stop the row from being written', async t => {
  const { writeFeed } = await import('./agent-command.mjs')
  const { linkSync } = await import('node:fs')
  const root = mkdtempSync(join(realpathSync(tmpdir()), 'ct-feed-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const id = '9'.repeat(32)
  const task = { id, provider: 'codex', status: 'unknown', turns: 1, updatedAt: 3, evidence: [{ code: 'codex_outcome_unknown', at: 1, status: 'unknown' }] }
  const row = { version: 1, id, provider: 'codex', createdAt: 1, updatedAt: 3, status: 'unknown', queued: false, turns: 1 }
  mkdirSync(join(root, 'reasons'))
  writeFileSync(join(root, 'reasons', id + '.json'), '{}')
  linkSync(join(root, 'reasons', id + '.json'), join(root, 'second.link'))
  assert.deepEqual(writeFeed(root, task, row), { row: true, reason: false })
  assert.equal(JSON.parse(readFileSync(join(root, 'rows', id + '.json'), 'utf8')).status, 'unknown')
})

test('the feed and the helper read the same answer: whitespace and invisible characters are no answer', async () => {
  const { summary } = await import('./agent-command.mjs')
  const task = (lastReply) => ({ id: 'a'.repeat(32), provider: 'antigravity', createdAt: 1, updatedAt: 2, status: 'unknown',
    queued: false, turns: 1, replyTurn: 1, lastReply, evidence: [{ code: 'agy_stopped', at: 1, status: 'unknown' }] })
  assert.equal(summary(task('\u200b')).answeredTurn, undefined)
  assert.equal(summary(task(' \t ')).answeredTurn, undefined)
  assert.equal(summary(task('ok')).answeredTurn, 1)
})

test('the reason file of a Claude row gives the code the task ends with, the open question included', t => {
  const dir = mkdtempSync(join(tmpdir(), 'reason-question-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const id = '0'.repeat(31) + '5'
  const ask = { at: 1, status: 'needs_input', code: 'claude_question', detail: 'red or blue?' }
  const ended = (detail, code = 'claude_checks_off') => ({ at: 2, status: 'unknown', code, ...(detail === undefined ? {} : { detail }) })
  const reasonOf = evidence => {
    writeReason(dir, { id, status: 'unknown', turns: 1, updatedAt: 5, evidence })
    return JSON.parse(readFileSync(join(dir, id + '.json'), 'utf8')).reason
  }
  // The checks end on the question itself: its code and text, as the panel shows them.
  assert.equal(reasonOf([ask, ended('red or blue?', 'claude_question')]), 'claude_question')
  // The same rule as the panel: a reading that cannot be read, or checks that ended, after the question keep it.
  assert.equal(reasonOf([ask, ended('no access', 'claude_checks_over')]), 'claude_question')
  assert.equal(reasonOf([ask, ended('no access', 'claude_unreadable')]), 'claude_question')
  // A 1.3.0 record that ended on the question with checks off.
  assert.equal(reasonOf([ask, ended('red or blue?', 'claude_checks_off')]), 'claude_question')
  // Nothing was asked in this turn, and an answer after the question is not a question.
  assert.equal(reasonOf([ended(undefined)]), 'claude_checks_off')
  assert.equal(reasonOf([ask, { at: 3, status: 'running', code: 'claude_working' }, ended('no access', 'claude_unreadable')]), 'claude_unreadable')
})

test('a refusal that proves nothing was sent says so, for Claude as for Codex; an unclear end does not', async t => {
  const { home } = sandbox(t)
  for (const [provider, status, code, sent] of [['claude', 'failed', 'claude_not_started', false], ['codex', 'failed', 'codex_refused', false],
    ['claude', 'unknown', 'cli_no_session', undefined]]) {
    const service = new FakeProvider(provider)
    const options = { home, session, run: fakeOrca, providers: { codex: new FakeProvider('codex'), claude: new FakeProvider('claude'), antigravity: new FakeProvider('antigravity'), [provider]: service } }
    const key = createHash('md5').update(code).digest('hex')
    const { id } = await execute('dispatch', { provider, prompt: 'job', requestId: key, key }, options)
    service.seen = { status, code }
    const result = await execute('wait', { id, key, timeoutMs: 0 }, options)
    assert.deepEqual([result.reason, result.sent, typeof result.action], [code, sent, sent === false ? 'string' : 'undefined'])
  }
})

test('an item follow-up names the service of its task, in both languages, and nothing else in the check is looser', async t => {
  const cases = [
    { provider: 'antigravity', name: 'Antigravity', other: ['Codex', 'Claude', 'antigravity'], seen: { status: 'unknown', code: 'agy_stopped' } },
    { provider: 'codex', name: 'Codex', other: ['Antigravity', 'Claude', 'codex'], seen: { status: 'done', code: 'codex_done' } }
  ]
  for (const { provider, name, other, seen } of cases) for (const verb of ['續問', 'Follow up']) {
    const { home } = sandbox(t)
    const service = new FakeProvider(provider)
    service.supportsFollowUp = true
    let text = '派到雲端 ' + name + '\nfirst', alter = () => {}
    const run = async (...args) => {
      if (args[0] !== 'bot') return fakeOrca(...args)
      const shown = ownerComment('e' + (Number(args.at(-1).slice(1)) + 1), text)
      alter(shown)
      return shown
    }
    const options = { home, session, run, providers: { codex: new FakeProvider('codex'), claude: new FakeProvider('claude'), antigravity: new FakeProvider('antigravity'), [provider]: service } }
    const key = 'a'.repeat(32)
    const { id } = await execute('start', { item: 7, event: 'e2', provider, prompt: 'first', key }, options)
    service.seen = { ...seen, patch: { cloudId: '01234567-89ab-4cde-8f01-23456789abcd', lastReply: 'ANSWER' } }
    await execute('wait', { id, key, timeoutMs: 0 }, options)
    const follow = { item: 7, event: 'e3', id, after: 1, prompt: 'again', key }
    const line = (service, short = id.slice(0, 8), turn = 1, prompt = 'again') => verb + ' ' + service + ' #' + short + ' ' + turn + '\n' + prompt
    for (text of [...other.map(o => line(o)), line(name, '0'.repeat(8)), line(name, undefined, 2), line(name, undefined, 1, 'changed'), ' ' + line(name), verb + ' #' + id.slice(0, 8) + ' 1\nagain'])
      await assert.rejects(execute('follow-up', follow, options), /instruction_mismatch/, text)
    text = line(name)
    alter = shown => { shown.events[0].actor = { kind: 'bot' } }
    await assert.rejects(execute('follow-up', follow, options), /owner_instruction_required/)
    alter = () => {}
    assert.deepEqual(service.sent, ['first'])
    assert.equal((await execute('follow-up', follow, options)).turns, 2)
    assert.deepEqual(service.sent, ['first', 'again'])
  }
})
