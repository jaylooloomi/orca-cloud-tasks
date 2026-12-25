import './agent-runtime.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
const { execute } = await import('./agent-command.mjs')
const { FakeProvider } = await import('../src/core/fakes.ts')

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
  const options = { home, session: '01234567-89ab-4cde-1234-123456789012',
    providers: { codex, claude: new FakeProvider('claude'), antigravity: new FakeProvider('antigravity') },
    run: async (kind, _, id) => kind === 'agent' ? { orcaSessionId: id.slice(16),
      places: [{ orcaSessionId: id.slice(16), worktreeId: 'folder:demo', hostId: 'local' }] } : { plugins: [plugin] } }
  const call = (cmd, args) => execute(cmd, args, options)
  const request = { key: 'a'.repeat(32), provider: 'codex', prompt: 'private prompt' }
  writeFileSync(join(root, 'panel-slots.json'), '1')
  await assert.rejects(call('start', request), /busy/)
  assert.equal(readFileSync(join(root, 'agent-slots.json'), 'utf8'), '0')
  writeFileSync(join(root, 'panel-slots.json'), '0')
  await assert.rejects(execute('start', request, { ...options, run: (...args) => args[0] === 'plugin'
    ? { plugins: [{ ...plugin, name: 'Cloud Tasks', isDev: true }] } : options.run(...args) }), /plugin_unavailable/)
  assert.equal(codex.launched.length, 0)
  await assert.rejects(execute('start', request, { ...options, run: (...args) => args[0] === 'plugin'
    ? { plugins: [{ ...plugin, source: { ...plugin.source, url: 'https://example.invalid/other' } }] } : options.run(...args) }), /unverified_install/)
  const [one, two] = await Promise.all([call('start', request), call('start', request)])
  const { id } = one
  assert.equal(id, two.id)
  assert.deepEqual(codex.launched, [id])
  assert.equal((await call('get', { id: id.slice(0, 8) })).id, id)
  assert.equal(readFileSync(join(root, 'agent-slots.json'), 'utf8'), '1')
  await assert.rejects(call('start', { ...request, key: 'b'.repeat(32) }), /busy/)
  await assert.rejects(call('start', { ...request, prompt: 'changed' }))
  await assert.rejects(call('get', { id: '../invalid' }))
  await assert.rejects(execute('get', { id }, { ...options, session: options.session.replace('1234', '3333') }))
  codex.seen = { status: 'done', code: 'codex_done', patch: { cloudId: 'task_1234', lastReply: 'private answer' } }
  assert.equal((await call('get', { id })).status, 'starting')
  assert.equal((await call('wait', { id })).reply, 'private answer')
  const follow = { id, after: 1, prompt: 'again' }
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
  t.after(() => rmSync(home, { recursive: true, force: true }))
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
function fakeOrca(kind, action, id, ...args) {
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
    fakeOrca.toString(),
    "const codex = new FakeProvider('codex')",
    "codex.launch = async t => { appendFileSync(process.argv[1] + '/calls', t.id); return {} }",
    "const result = await execute('start', {provider:'codex',key:'a'.repeat(32),prompt:'job'}, {home:process.argv[1], session,run:fakeOrca,providers:{codex}})",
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
  const start = { provider: 'claude', key: 'a'.repeat(32), prompt: 'sample' }
  host.updatedAt -= 61000
  publish()
  await assert.rejects(execute('start', start, options), /invalid_lease/)
  host.updatedAt = Date.now()
  publish()
  await assert.rejects(execute('start', start, { ...options, session: '' }), /no_session/)
  await assert.rejects(execute('start', start, { ...options, run: () => ({ orcaSessionId: session,
    places: [{ orcaSessionId: session, hostId: 'remote', worktreeId: 'folder:demo' }] }) }), /no_local_place/)
  for (const provider of ['claude','antigravity']) {
    const result = await execute('start', { ...start, provider, key: provider.repeat(4) }, options)
    assert.equal(result.terminal, 'mock-handle')
    const folder = join(root,'jobs','runs',result.id + '-1')
    const spec = JSON.parse(readFileSync(join(folder, 'run.json')))
    assert.equal(spec.cwd, join(root, 'jobs', 'empty'))
    assert.equal(spec.textOnly, true)
    assert.deepEqual(readdirSync(spec.cwd), [])
    assert.equal(spec.clis.within, empty)
    assert.match(readFileSync(join(folder, 'run.cjs'), 'utf8'), /delete process.env/)
    assert.ok(readFileSync(join(folder, 'run.cjs'), 'utf8').includes('const agentCwd = ' + JSON.stringify(spec.cwd)))
    assert.equal((await execute('wait', { id: result.id, timeoutMs: 0 }, options)).timedOut, true)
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
    fakeOrca.toString(),
    'child.execFile = (cmd, args, options, callback) => {',
    "  if (cmd !== " + JSON.stringify(host.cli) + " || args.slice(-3).join(' ') !== '--environment local --json') throw Error('wrong host')",
    '  const result = fakeOrca(...args.slice(0,-3))',
    '  callback(null, { stdout: JSON.stringify({ ok: true, result }) })',
    '}',
    "import { EventEmitter } from 'node:events'",
    "child.spawn = (exe, args, opts) => {",
    "  if (exe !== process.execPath || args[1] !== 'detach' || Object.keys(opts.env).some(k => /^ORCA_/i.test(k))) throw Error('bad launch')",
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
  const task = invoke('start', { provider: 'claude', key: 'd'.repeat(32), prompt: 'from stdin', smoke: true })
  assert.equal(task.terminal, 'mock-handle')
  const spec = JSON.parse(readFileSync(join(root,'jobs','runs', task.id + '-1','run.json')))
  assert.equal(spec.cwd, smoke)
  assert.deepEqual(invoke('get', { id: task.id }), task)
  assert.equal(invoke('wait', { id: task.id, timeoutMs: 0 }).timedOut, true)
  const settings = join(home, '.gemini', 'antigravity-cli')
  mkdirSync(settings, { recursive: true })
  const trust = paths => writeFileSync(join(settings, 'settings.json'), JSON.stringify({ trustedWorkspaces: paths }))
  trust([smoke])
  assert.throws(() => invoke('start', { provider: 'antigravity', key: 'f'.repeat(32), prompt: 'job', smoke: true }), /untrusted_directory/)
  trust([agyCwd])
  const agy = invoke('start', { provider: 'antigravity', key: 'f'.repeat(32), prompt: 'job', smoke: true })
  const agyDir = join(root, 'jobs', 'runs', agy.id + '-1')
  assert.equal(JSON.parse(readFileSync(join(agyDir, 'run.json'))).cwd, agyCwd)
  assert.deepEqual(JSON.parse(readFileSync(join(agyDir, 'settings.json'))).trustedWorkspaces, [agyCwd])
  assert.equal(invoke('get', { id: agy.id }).id, agy.id)
  const codex = invoke('start', { provider: 'codex', key: 'c'.repeat(32), prompt: 'sample', smoke: true })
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
  assert.equal(invoke('wait', { id: codex.id, timeoutMs: 0 }).reply, 'ANSWER')
  const next = invoke('follow-up', { id: codex.id, after: 1, prompt: 'next' })
  assert.equal(next.reply, undefined)
  assert.equal(next.status, 'starting')
  const second = JSON.parse(readFileSync(join(root, 'jobs', 'runs', codex.id + '-2', 'run.json')))
  assert.equal(second.cwd, smoke)
  assert.equal(second.args.includes('01234567-89ab-4cde'), true)
  writeFileSync(join(smoke, '.hidden'), '')
  assert.throws(() => invoke('start', { provider: 'claude', key: 'e'.repeat(32), prompt: 'job', smoke: true }), /unsafe_directory/)
  assert.equal(readFileSync(join(root, 'private.json'), 'utf8').includes(session), false)
})
