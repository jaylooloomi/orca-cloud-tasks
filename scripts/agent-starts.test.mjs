// What the plugin starts for a start request, against records that the command itself wrote. The launch is
// captured: nothing runs here.
import './agent-runtime.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { isAbsolute, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createHash } from 'node:crypto'

const { execute, executeTool } = await import('./agent-command.mjs')
const { requestStart, startRequested, agentLauncher, textHash } = await import('../src/agent-starts.ts')
const { CodexProvider, startArgs, resumeArgs } = await import('../src/providers/codex.ts')
const { RunFolders } = await import('../src/providers/runs.ts')
const { cliSource } = await import('../src/providers/clis.ts')

const session = '01234567-89ab-4cde-1234-123456789012'
const worktree = 'demo::/tmp/demo'
const prompt = 'Reply with the code word.'
const shown = (over = {}) => ({ orcaSessionId: session, kind: 'chat', state: 'working',
  places: [{ orcaSessionId: session, hostId: 'local', worktreeId: worktree, agent: 'antigravity', ...over }] })
const orca = async (kind, action) => {
  if (kind === 'agent') return shown()
  if (kind === 'mcp') return { servers: [{ pluginKey: 'jaylooloomi.cloud-tasks', agentsOff: [], enabledForNewWorkspaces: true, disabledWorkspaceCount: 0 }] }
  if (kind === 'plugin') return { plugins: [{ pluginKey: 'jaylooloomi.cloud-tasks', isDev: false, status: 'running', needsReconsent: false,
    source: { kind: 'git', contentHash: 'b'.repeat(64), url: 'https://github.com/jaylooloomi/orca-cloud-tasks.git', resolvedCommit: 'a'.repeat(40) } }] }
  if (kind === 'bot') return { item: { number: 7, chat: { id: session }, status: 'in_progress', lastEventId: 'e2', assignee: { kind: 'bot' } },
    events: [{ id: 'e2', kind: 'commented', actor: { kind: 'owner' }, at: Date.now(), data: { text: '派到雲端 Codex\n' + prompt, plain: true } }] }
  throw new Error('unexpected ' + kind + ' ' + action)
}

function sandbox(t) {
  const home = mkdtempSync(join(realpathSync(tmpdir()), 'ct-starts-'))
  const root = join(home, '.orca-cloud-tasks', 'agent-v1')
  mkdirSync(root, { recursive: true })
  writeFileSync(join(root, 'panel-slots.json'), '0')
  writeFileSync(join(root, 'host.json'), JSON.stringify({ version: 1, updatedAt: Date.now(), maxLive: 4, autoCheck: true,
    entry: fileURLToPath(new URL('./agent.mjs', import.meta.url)), enabled: { codex: true, claude: true, antigravity: true } }))
  const prior = process.env.CLOUD_TASKS_CLIS_WITHIN
  process.env.CLOUD_TASKS_CLIS_WITHIN = home
  t.after(() => {
    if (prior === undefined) delete process.env.CLOUD_TASKS_CLIS_WITHIN
    else process.env.CLOUD_TASKS_CLIS_WITHIN = prior
    rmSync(home, { recursive: true, force: true })
  })
  return { home, root }
}

/** A direct dispatch as the command records it, waiting for the plugin. */
async function dispatched(t) {
  const { home, root } = sandbox(t)
  const runs = new RunFolders(join(root, 'jobs'), cliSource())
  const task = await execute('dispatch', { provider: 'codex', prompt, requestId: 'c'.repeat(32), key: 'a'.repeat(32) },
    { home, session, run: orca, providers: { codex: new CodexProvider({ runs, start: async () => true }) } })
  assert.equal(task.status, 'starting')
  const spawned = []
  const starter = {
    enabled: () => true,
    show: async () => shown(),
    spawn: (...call) => { spawned.push(call); return { on() {}, unref() {} } }
  }
  const dir = join(root, 'jobs', 'runs', task.id + '-1')
  const ask = (body = { version: 1, id: task.id, turn: 1 }, name = `${body.id}-${body.turn}.json`) => {
    mkdirSync(join(root, 'starts'), { recursive: true })
    writeFileSync(join(root, 'starts', name), JSON.stringify(body))
  }
  const change = edit => {
    const path = join(root, 'private.json')
    const db = JSON.parse(readFileSync(path, 'utf8'))
    edit(db, db.kv['task.' + task.id], Object.values(db.requests).find(r => r.id === task.id))
    writeFileSync(path, JSON.stringify(db))
  }
  return { home, root, id: task.id, dir, spawned, starter, ask, change }
}

async function nothingStarts(w) {
  await startRequested(w.root, w.starter)
  assert.equal(w.spawned.length, 0, 'nothing was started')
  assert.equal(existsSync(w.dir), false, 'no run folder was made')
  assert.deepEqual(readdirSync(join(w.root, 'starts')), [], 'the request is removed')
}

test('a genuine request: the plugin builds the run and starts its own Node, once', async t => {
  const w = await dispatched(t)
  w.ask()
  await startRequested(w.root, w.starter)
  assert.equal(w.spawned.length, 1)
  const [node, args, options] = w.spawned[0]
  assert.ok(isAbsolute(node))
  assert.deepEqual(args, [join(w.dir, 'run.cjs'), 'detach'])
  assert.equal(Object.keys(options.env).some(k => /^(ORCA_|GIT_|NODE_OPTIONS$|CODEX_HOME$)/i.test(k)), false)
  const spec = JSON.parse(readFileSync(join(w.dir, 'run.json'), 'utf8'))
  assert.deepEqual([spec.cli, spec.args, spec.cwd], ['codex', startArgs(), join(w.root, 'jobs', 'empty')])
  assert.equal(readFileSync(join(w.dir, 'run.cjs'), 'utf8'), agentLauncher(spec.cwd))
  assert.equal(readFileSync(join(w.dir, 'prompt.txt'), 'utf8'), prompt)
  // Nothing of the environment is on disk: the launcher has the PATH as its own.
  assert.equal(spec.hostPath, undefined)
  assert.equal(spec.env, undefined)
  // Replayed: the folder is there.
  w.ask()
  await startRequested(w.root, w.starter)
  assert.equal(w.spawned.length, 1, 'a request is started once')
})

test('a request that brings a program, a PATH, arguments or a script is refused', async t => {
  for (const extra of [{ node: process.execPath }, { env: { PATH: 'C:\\evil' } }, { args: ['exec'] }, { run: '../x' }, { install: 'x' }]) {
    const w = await dispatched(t)
    w.ask({ version: 1, id: w.id, turn: 1, ...extra })
    await nothingStarts(w)
  }
})

test('a request for no stored task, another turn or another file name is refused', async t => {
  const w = await dispatched(t)
  for (const body of [{ version: 1, id: 'f'.repeat(32), turn: 1 }, { version: 1, id: w.id, turn: 2 }, { version: 2, id: w.id, turn: 1 }]) {
    w.ask(body)
    await nothingStarts(w)
  }
  w.ask({ version: 1, id: w.id, turn: 1 }, 'other.json')
  await nothingStarts(w)
})

test('run files that are there already are never run', async t => {
  const w = await dispatched(t)
  mkdirSync(w.dir, { recursive: true })
  writeFileSync(join(w.dir, 'run.cjs'), 'throw Error("planted")')
  writeFileSync(join(w.dir, 'run.json'), '{"cli":"codex"}')
  w.ask()
  await startRequested(w.root, w.starter)
  assert.equal(w.spawned.length, 0)
  assert.equal(readFileSync(join(w.dir, 'run.cjs'), 'utf8'), 'throw Error("planted")')
  assert.deepEqual(readdirSync(w.dir).sort(), ['run.cjs', 'run.json'])
})

test('a withdrawn task is not started, and no text is left in its folder', async t => {
  const w = await dispatched(t)
  const runs = new RunFolders(join(w.root, 'jobs'), cliSource())
  assert.equal(runs.withdraw({ id: w.id, runDir: w.dir }), true)
  w.ask()
  await startRequested(w.root, w.starter)
  assert.equal(w.spawned.length, 0)
  assert.deepEqual(readdirSync(w.dir), ['taken'])
})

test('a stored task that does not fit is refused', async t => {
  const changes = {
    'another provider': (db, task) => { task.provider = 'claude' },
    'another turn': (db, task) => { task.turns = 2 },
    'not starting': (db, task) => { task.status = 'unknown' },
    'changed text': (db, task) => { task.prompt = 'Something else.' },
    'another folder': (db, task) => { task.runDir = join(tmpdir(), 'elsewhere') },
    'a sidebar task': (db, task) => { task.panel = true },
    'not a direct dispatch': (db, task, receipt) => { receipt.direct = false },
    'no time on the receipt': (db, task, receipt) => { delete receipt.at },
    'no receipt': db => { db.requests = {} },
    'another owner': (db, task) => { db.owners[task.id] = 'e'.repeat(64) }
  }
  for (const [name, edit] of Object.entries(changes)) {
    const w = await dispatched(t)
    w.change(edit)
    w.ask()
    await t.test(name, () => nothingStarts(w))
  }
})

/** The stored task made into its second turn, after a first run that named `cloud` and ended with `code`. */
function secondTurn(w, { cloud = 'thread-first', named = cloud, code = 0 } = {}) {
  const first = join(w.root, 'jobs', 'runs', w.id + '-1')
  mkdirSync(first, { recursive: true })
  writeFileSync(join(first, 'events.jsonl'), JSON.stringify({ t: Date.now(), type: 'exit', code }) + '\n')
  writeFileSync(join(first, 'out.jsonl'), JSON.stringify({ type: 'thread.started', thread_id: named }) + '\n')
  const next = join(w.root, 'jobs', 'runs', w.id + '-2')
  w.change((db, task, receipt) => {
    Object.assign(task, { turns: 2, followUp: 'And now?', cloudId: cloud, runDir: next })
    db.routes[task.id].turn = 2
    db.requests.second = { ...receipt, turn: 2, text: textHash('And now?') }
  })
  w.dir = next
  w.ask({ version: 1, id: w.id, turn: 2 })
}

test('a first turn that names a cloud task already is refused', async t => {
  const w = await dispatched(t)
  w.change((db, task) => { task.cloudId = 'thread-of-another-task' })
  w.ask()
  await nothingStarts(w)
})

test('a follow-up goes to the cloud task that the first run of this task named', async t => {
  const w = await dispatched(t)
  secondTurn(w)
  await startRequested(w.root, w.starter)
  assert.equal(w.spawned.length, 1)
  assert.deepEqual(JSON.parse(readFileSync(join(w.dir, 'run.json'), 'utf8')).args, resumeArgs('thread-first'))
  assert.equal(readFileSync(join(w.dir, 'prompt.txt'), 'utf8'), 'And now?')
})

test('a follow-up to any other cloud task is refused', async t => {
  const cases = {
    'another id than the first run named': w => secondTurn(w, { cloud: 'thread-other', named: 'thread-first' }),
    'no id': w => { secondTurn(w); w.change((db, task) => { delete task.cloudId }) },
    'an earlier run that did not end well': w => secondTurn(w, { code: 1 }),
    'no earlier run': w => { secondTurn(w); rmSync(join(w.root, 'jobs', 'runs', w.id + '-1'), { recursive: true }) },
    'an id that another stored task holds': w => {
      secondTurn(w)
      w.change(db => { db.kv['task.' + 'd'.repeat(32)] = { id: 'd'.repeat(32), cloudId: 'thread-first' } })
    }
  }
  for (const [name, arrange] of Object.entries(cases)) {
    const w = await dispatched(t)
    arrange(w)
    await t.test(name, () => nothingStarts(w))
  }
})

test('what is changed while Orca is asked is not started', async t => {
  // Each change leaves a record that would pass by itself, so only the comparison with what was checked refuses it.
  const owner = createHash('sha256').update(JSON.stringify([session, 'demo::/tmp/other'])).digest('hex')
  const changes = {
    'the owner': (db, task) => { db.owners[task.id] = task.workspace.id = db.routes[task.id].owner = owner },
    'the provider': (db, task) => { task.provider = db.routes[task.id].provider = 'claude' },
    'the turn': (db, task) => { task.turns = 2 },
    'the text': (db, task, receipt) => { task.prompt = 'Something else.'; receipt.text = textHash(task.prompt) },
    'the cloud id': (db, task) => { task.cloudId = 'thread-of-another-task' },
    'the direct flag': (db, task, receipt) => { receipt.direct = false },
    'the status': (db, task) => { task.status = 'running' }
  }
  for (const [name, edit] of Object.entries(changes)) {
    const w = await dispatched(t)
    w.starter.show = async () => { w.change(edit); return shown() }
    w.ask()
    await t.test(name, () => nothingStarts(w))
  }
  const w = await dispatched(t)
  secondTurn(w)
  w.starter.show = async () => {
    writeFileSync(join(w.root, 'jobs', 'runs', w.id + '-1', 'out.jsonl'), JSON.stringify({ type: 'thread.started', thread_id: 'thread-other' }) + '\n')
    w.change((db, task) => { task.cloudId = 'thread-other' })
    return shown()
  }
  await t.test('the cloud id of a follow-up, with its record', () => nothingStarts(w))
})

test('an old dispatch is refused', async t => {
  const w = await dispatched(t)
  w.starter.now = () => Date.now() + 31_000
  w.ask()
  await nothingStarts(w)
})

test('only a chat that Orca says is an Antigravity chat on this computer, with Codex enabled', async t => {
  const answers = {
    'a Codex chat': shown({ agent: 'codex' }),
    'a Claude chat': shown({ agent: 'claude' }),
    'another workspace': shown({ worktreeId: 'demo::/tmp/other' }),
    'another computer': shown({ hostId: 'ssh:box' }),
    'no such chat': undefined
  }
  for (const [name, answer] of Object.entries(answers)) {
    const w = await dispatched(t)
    w.starter.show = async () => answer
    w.ask()
    await t.test(name, () => nothingStarts(w))
  }
  const w = await dispatched(t)
  w.starter.enabled = () => false
  w.ask()
  await t.test('Codex switched off', () => nothingStarts(w))
})

test('the request on disk holds the task id and turn, and nothing of the environment', async t => {
  const { root } = sandbox(t)
  const file = join(root, 'starts', 'b'.repeat(32) + '-1.json')
  const asked = requestStart(root, { id: 'b'.repeat(32), turns: 1, runDir: join(root, 'none') }, 500)
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')), { version: 1, id: 'b'.repeat(32), turn: 1 })
  assert.equal(await asked, false)
  assert.equal(existsSync(file), false, 'an unclaimed request is removed')
})

test('a send that an Antigravity chat\'s command cannot keep alive is refused before anything is sent', async t => {
  const { home } = sandbox(t)
  const result = await execute('start', { item: 7, event: 'e2', provider: 'codex', key: 'a'.repeat(32), prompt }, { home, session, run: orca })
  assert.deepEqual([result.status, result.reason, result.sent], ['failed', 'launch_failed', false], JSON.stringify(result))
})

test('a script that a command runs is not taken for the MCP server, though it passes `tool` too', async t => {
  const { home } = sandbox(t)
  const result = await executeTool('start', { item: 7, event: 'e2', provider: 'codex', prompt },
    { home, session, run: orca, tool: { installHash: 'b'.repeat(64) } })
  assert.deepEqual([result.status, result.reason, result.sent], ['failed', 'launch_failed', false], JSON.stringify(result))
})
