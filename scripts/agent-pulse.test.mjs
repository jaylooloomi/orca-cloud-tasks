// The background helper as the plugin starts it: a child process from an installed package folder
// (<home>/jaylooloomi.cloud-tasks/<treeHash>), with the environment agent-feed passes, against a stand-in
// Orca CLI. Seeding runs the same code in-process with fake providers; nothing starts a real task.
import assert from 'node:assert/strict'
import { execFile, spawnSync } from 'node:child_process'
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import test from 'node:test'
import { treeHash } from './mcp-server.mjs'

const { execute } = await import('./agent-command.mjs')
const { FakeProvider } = await import('../src/core/fakes.ts')

const repo = fileURLToPath(new URL('..', import.meta.url))
const WINDOWS = process.platform === 'win32'
const CLI_NAME = WINDOWS ? 'orca.exe' : 'orca-ide'
const SESSION = '01234567-89ab-4cde-1234-123456789012'
const HEX32 = 'a'.repeat(32)
const san = text => text.replace(/[^A-Za-z0-9]/g, '_')

// The stand-in CLI: logs its arguments, and answers with the file responses/<verb>-<noun>-<arg>.json, else <verb>-<noun>.json.
const STUB_SH = `#!/bin/sh
dir="$(dirname "$0")/.."
printf '%s\\n' "$*" >> "$dir/calls.log"
f="$dir/responses/$1-$2-$(printf '%s' "$3" | tr -c 'A-Za-z0-9' '_').json"
[ -f "$f" ] || f="$dir/responses/$1-$2.json"
if [ -f "$f" ]; then printf '{"ok":true,"result":'; cat "$f"; printf '}\\n'; else printf '{"ok":false}\\n'; fi
`
const STUB_CS = `using System; using System.IO; using System.Text; using System.Text.RegularExpressions;
class Stub {
  static int Main(string[] args) {
    string root = Path.GetFullPath(Path.Combine(Path.GetDirectoryName(System.Reflection.Assembly.GetExecutingAssembly().Location), ".."));
    File.AppendAllText(Path.Combine(root, "calls.log"), string.Join(" ", args) + "\\n", Encoding.UTF8);
    string key = args.Length > 1 ? args[0] + "-" + args[1] : "";
    string arg = args.Length > 2 ? Regex.Replace(args[2], "[^A-Za-z0-9]", "_") : "";
    string dir = Path.Combine(root, "responses");
    string file = Path.Combine(dir, key + "-" + arg + ".json");
    if (!File.Exists(file)) file = Path.Combine(dir, key + ".json");
    if (!File.Exists(file)) { Console.Out.Write("{\\"ok\\":false}\\n"); return 0; }
    Console.Out.Write("{\\"ok\\":true,\\"result\\":" + File.ReadAllText(file, Encoding.UTF8) + "}\\n");
    return 0;
  }
}
`

/** The package as the plugin installs it: <base>/jaylooloomi.cloud-tasks/<name>, where name is the tree hash by default. */
function install(t, name) {
  const base = mkdtempSync(join(realpathSync(tmpdir()), 'ct-helper-'))
  t.after(() => rmSync(base, { recursive: true, force: true }))
  const stage = join(base, 'stage')
  const keep = src => !/\.test\.(mjs|ts|tsx)$/.test(src)
  cpSync(join(repo, 'scripts'), join(stage, 'scripts'), { recursive: true, filter: keep })
  cpSync(join(repo, 'src'), join(stage, 'src'), { recursive: true, filter: keep })
  const hash = treeHash(stage)
  const root = join(base, 'jaylooloomi.cloud-tasks', name ?? hash)
  mkdirSync(dirname(root), { recursive: true })
  renameSync(stage, root)
  return { base, root, hash }
}

/** Writes the stand-in CLI and its responses; returns the path that the lease must name. */
function standIn(base, responses) {
  const resources = join(base, 'resources')
  mkdirSync(join(resources, 'bin'), { recursive: true })
  mkdirSync(join(resources, 'responses'), { recursive: true })
  for (const [key, value] of Object.entries(responses)) writeFileSync(join(resources, 'responses', key + '.json'), JSON.stringify(value))
  const file = join(resources, 'bin', CLI_NAME)
  if (WINDOWS) {
    const source = join(base, 'stub.cs')
    writeFileSync(source, STUB_CS)
    const csc = join(process.env.SystemRoot ?? 'C:\\Windows', 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe')
    const built = spawnSync(csc, ['/nologo', '/target:exe', '/out:' + file, source], { encoding: 'utf8' })
    assert.equal(built.status, 0, built.stdout + built.stderr)
  } else {
    writeFileSync(file, STUB_SH)
    chmodSync(file, 0o755)
  }
  return file
}

/** The responses one chat needs: where it is open, the plugin as installed, and an accepted send. */
function chat(session, place, hash) {
  const arg = 'orca_session_id:' + session
  return {
    [`agent-show-${san(arg)}`]: { orcaSessionId: session, kind: 'chat', places: [{ orcaSessionId: session, hostId: 'local', worktreeId: place, state: 'idle', agent: 'codex' }] },
    [`agent-send-${san(arg)}`]: { status: 'accepted', receipt: { orcaSessionId: session } },
    'plugin-list': { plugins: [{ pluginKey: 'jaylooloomi.cloud-tasks', isDev: false, status: 'running', needsReconsent: false,
      source: { kind: 'git', url: 'https://github.com/jaylooloomi/orca-cloud-tasks.git', resolvedCommit: 'a'.repeat(40), contentHash: hash } }] }
  }
}

/** The same answers, for the in-process seeding run. */
function inProcessRun(responses) {
  return async (group, verb, ...args) => {
    const value = responses[`${group}-${verb}-${san(args[0] ?? '')}`] ?? responses[`${group}-${verb}`]
    if (value === undefined) throw Error('no answer for ' + group + ' ' + verb)
    return JSON.parse(JSON.stringify(value))
  }
}

function lease(home, entry, cli) {
  mkdirSync(join(home, '.orca-cloud-tasks', 'agent-v1'), { recursive: true })
  if (!existsSync(join(home, '.orca-cloud-tasks', 'agent-v1', 'panel-slots.json'))) writeFileSync(join(home, '.orca-cloud-tasks', 'agent-v1', 'panel-slots.json'), '0')
  writeFileSync(join(home, '.orca-cloud-tasks', 'agent-v1', 'host.json'), JSON.stringify({ version: 1, updatedAt: Date.now(),
    entry, cli, enabled: { codex: true, claude: true, antigravity: true }, autoCheck: true, maxLive: 4 }))
}

/** Starts the helper the way src/agent-feed.ts does: its own node, filtered environment, cwd = agent-v1. */
function pulse(home, root) {
  const env = { ...process.env }
  for (const key in env) if (/^(ORCA_|GIT_|CLOUD_TASKS_CLIS_WITHIN$|NODE_OPTIONS$|NODE_PATH$|OLDPWD$|INIT_CWD$)/i.test(key)) delete env[key]
  Object.assign(env, { HOME: home, USERPROFILE: home })
  return new Promise(resolve => execFile(process.execPath, [join(root, 'scripts', 'agent.mjs'), '--delivery-pulse'],
    { env, cwd: join(home, '.orca-cloud-tasks', 'agent-v1'), windowsHide: true, timeout: 60000 },
    (error, stdout, stderr) => resolve({ code: error ? error.code : 0, stdout, stderr })))
}

const home$ = home => join(home, '.orca-cloud-tasks', 'agent-v1')
const database = home => JSON.parse(readFileSync(join(home$(home), 'private.json'), 'utf8'))
const writeDatabase = (home, db) => writeFileSync(join(home$(home), 'private.json'), JSON.stringify(db))
const calls = base => existsSync(join(base, 'resources', 'calls.log')) ? readFileSync(join(base, 'resources', 'calls.log'), 'utf8').trim().split('\n').filter(Boolean) : []

/** Seeds real rows in-process: one Codex task per chat, each answered as done. */
async function seed(t, chats, { done = true, seen } = {}) {
  const home = mkdtempSync(join(realpathSync(tmpdir()), 'ct-home-'))
  t.after(() => rmSync(home, { recursive: true, force: true }))
  const repoEntry = join(repo, 'scripts', 'agent.mjs')
  lease(home, repoEntry, join(home, 'unused'))
  const responses = {}
  const ids = []
  for (const [i, session] of chats.entries()) {
    const place = `demo::/tmp/demo${i}`
    Object.assign(responses, chat(session, place, 'f'.repeat(64)))
    const codex = new FakeProvider('codex')
    codex.seen = seen ?? (done ? { status: 'done', code: 'codex_done', patch: { lastReply: 'ANSWER ' + i } } : { status: 'running', code: 'codex_running' })
    const options = { home, session, run: inProcessRun(responses), providers: { codex, claude: new FakeProvider('claude'), antigravity: new FakeProvider('antigravity') } }
    const key = String(i + 1).padStart(32, 'b')
    const { id } = await execute('dispatch', { provider: 'codex', prompt: 'task ' + i, requestId: key, key }, options)
    ids.push(id)
    if (done) await execute('wait', { id, key, timeoutMs: 7000 }, options)
  }
  return { home, ids, responses }
}

test('the installed helper runs from its own folder and exits 0 when a finished row is due', async t => {
  const { home, responses } = await seed(t, [SESSION])
  const { base, root, hash } = install(t)
  const cli = standIn(base, { ...responses, ...chat(SESSION, 'demo::/tmp/demo0', hash) })
  lease(home, join(root, 'scripts', 'agent.mjs'), cli)
  const db = database(home)
  for (const d of Object.values(db.inbox)) d.notifyAt = Date.now() - 1000
  writeDatabase(home, db)
  const result = await pulse(home, root)
  assert.deepEqual([result.code, result.stdout], [0, ''], result.stderr)
  const sends = calls(base).filter(line => line.startsWith('agent send orca_session_id:' + SESSION))
  assert.equal(sends.length, 1, 'one wake notice to the chat')
  assert.match(sends[0], /Do not dispatch again/)
  assert.equal(calls(base).some(line => /^terminal /.test(line)), false, 'no task is started or opened')
  const second = await pulse(home, root)
  assert.equal(second.code, 0)
  assert.equal(calls(base).filter(line => line.startsWith('agent send')).length, 1, 'no second notice on the next pulse')
})

test('the helper refuses a folder whose name is not its own tree hash', async t => {
  const { root } = install(t, 'f'.repeat(64))
  const home = mkdtempSync(join(realpathSync(tmpdir()), 'ct-home-'))
  t.after(() => rmSync(home, { recursive: true, force: true }))
  lease(home, join(root, 'scripts', 'agent.mjs'), join(home, 'unused'))
  const result = await pulse(home, root)
  assert.equal(result.code, 1)
  assert.equal(JSON.parse(result.stdout).error, 'unverified_install', result.stdout)
})

const DAY = 86400000
/** What a computer with days of old rows looks like on the first run: each chat's last update is old, and no route is due. */
function age(home, days) {
  const db = database(home)
  for (const t of Object.values(db.kv)) if (t && typeof t === 'object' && t.id) { t.createdAt -= days * DAY; t.updatedAt -= days * DAY }
  for (const d of Object.values(db.inbox ?? {})) { d.updatedAt -= days * DAY; d.createdAt -= days * DAY }
  writeDatabase(home, db)
  return db
}

test('old unknown rows get their reason files on the first run, with no service call and no notice', async t => {
  const session = '11111111-89ab-4cde-1234-123456789012'
  const chats = [SESSION, session]
  const seeded = await seed(t, chats, { seen: { status: 'unknown', code: 'codex_outcome_unknown' } })
  const { home, ids } = seeded
  const before = database(home)
  age(home, 5)
  const aged = database(home)
  for (const route of Object.values(aged.routes ?? {})) delete route.pollAt
  writeDatabase(home, aged)
  const { base, root, hash } = install(t)
  const cli = standIn(base, { ...seeded.responses, ...chat(session, 'demo::/tmp/demo1', hash) })
  lease(home, join(root, 'scripts', 'agent.mjs'), cli)
  const result = await pulse(home, root)
  assert.deepEqual([result.code, result.stdout], [0, ''], result.stderr)
  for (const id of ids) assert.equal(JSON.parse(readFileSync(join(home$(home), 'reasons', id + '.json'), 'utf8')).reason, 'codex_outcome_unknown')
  assert.deepEqual(calls(base), [], 'no service and no chat is called for old rows')
  const after = database(home)
  assert.deepEqual(Object.keys(after.kv).sort(), Object.keys(before.kv).sort(), 'no row is deleted')
  for (const id of ids) assert.equal(after.kv['task.' + id].status, 'unknown')
})

test('a backlog of finished results wakes old chats one notice at a time, not in a burst', async t => {
  const sessions = ['11111111-89ab-4cde-1234-123456789012', '22222222-89ab-4cde-1234-123456789012', '33333333-89ab-4cde-1234-123456789012', '44444444-89ab-4cde-1234-123456789012']
  const seeded = await seed(t, sessions)
  const { home } = seeded
  const { base, root, hash } = install(t)
  let responses = {}
  sessions.forEach((s, i) => Object.assign(responses, chat(s, `demo::/tmp/demo${i}`, hash)))
  const cli = standIn(base, { ...seeded.responses, ...responses })
  lease(home, join(root, 'scripts', 'agent.mjs'), cli)
  const db = age(home, 5)
  for (const d of Object.values(db.inbox)) d.notifyAt = Date.now() - 1000
  writeDatabase(home, db)
  const sends = () => calls(base).filter(line => line.startsWith('agent send')).length
  assert.equal((await pulse(home, root)).code, 0)
  assert.equal(sends(), 1, 'the first pulse wakes one chat')
  assert.equal((await pulse(home, root)).code, 0)
  assert.equal(sends(), 1, 'the next pulse, right after, wakes no one else')
  // Time passes: the spacing and every notice due time move back together.
  const later = database(home)
  later.lastWake -= 16 * 60000
  for (const d of Object.values(later.inbox)) if (d.notifyAt > 0) d.notifyAt -= 16 * 60000
  writeDatabase(home, later)
  assert.equal((await pulse(home, root)).code, 0)
  assert.equal(sends(), 2, 'after the spacing, the next chat is woken')
  for (const d of Object.values(database(home).inbox)) assert.ok(d.accepted === undefined || d.accepted <= 1, 'no chat is woken twice yet')
})

test('a notice that the Orca CLI refuses is retried later, never at once, and the helper reports it', async t => {
  const seeded = await seed(t, [SESSION])
  const { home, ids } = seeded
  const { base, root, hash } = install(t)
  const responses = { ...seeded.responses, ...chat(SESSION, 'demo::/tmp/demo0', hash) }
  // The CLI refuses the send: no answer for it, so the stand-in reports ok false.
  delete responses[`agent-send-orca_session_id_${SESSION.replace(/[^A-Za-z0-9]/g, '_')}`]
  const cli = standIn(base, responses)
  lease(home, join(root, 'scripts', 'agent.mjs'), cli)
  const db = database(home)
  for (const d of Object.values(db.inbox)) d.notifyAt = Date.now() - 1000
  writeDatabase(home, db)
  const first = await pulse(home, root)
  assert.equal(first.code, 1)
  assert.equal(JSON.parse(first.stdout).error, 'orca_unavailable', first.stdout)
  assert.equal(calls(base).filter(line => line.startsWith('agent send')).length, 1)
  const second = await pulse(home, root)
  assert.equal(second.code, 0)
  assert.equal(calls(base).filter(line => line.startsWith('agent send')).length, 1, 'not retried at once')
  void ids
})

test('an unknown task older than a day is not checked again by the helper, and its row is kept', async t => {
  const seeded = await seed(t, [SESSION], { seen: { status: 'unknown', code: 'codex_outcome_unknown' } })
  const { home, ids } = seeded
  const { base, root, hash } = install(t)
  const cli = standIn(base, { ...seeded.responses, ...chat(SESSION, 'demo::/tmp/demo0', hash) })
  lease(home, join(root, 'scripts', 'agent.mjs'), cli)
  age(home, 3)
  const db = database(home)
  for (const route of Object.values(db.routes)) route.pollAt = Date.now() - 1000
  writeDatabase(home, db)
  const before = JSON.stringify(database(home).kv)
  const result = await pulse(home, root)
  assert.deepEqual([result.code, result.stdout], [0, ''], result.stderr)
  assert.deepEqual(calls(base), [], 'no check is started')
  const after = database(home)
  assert.equal(after.routes[ids[0]].pollAt, undefined, 'the automatic check stops')
  assert.equal(JSON.stringify(after.kv), before, 'the record is not changed')
})

test('a running task is checked once when it is due, a failing check is named, and the next check waits its turn', async t => {
  const seeded = await seed(t, [SESSION], { seen: { status: 'running', code: 'codex_running' } })
  const { home, ids } = seeded
  const { base, root, hash } = install(t)
  const cli = standIn(base, { ...seeded.responses, ...chat(SESSION, 'demo::/tmp/demo0', hash) })
  lease(home, join(root, 'scripts', 'agent.mjs'), cli)
  const db = database(home)
  db.routes[ids[0]].pollAt = Date.now() - 1000
  writeDatabase(home, db)
  const first = await pulse(home, root)
  assert.equal(first.code, 1, first.stdout)
  assert.equal(JSON.parse(first.stdout).error, 'poll_failed')
  const after = database(home)
  assert.ok(after.routes[ids[0]].pollAt > Date.now(), 'the next check is planned later, not at once')
  assert.equal(calls(base).some(line => /^terminal |^agent send /.test(line)), false, 'no chat is woken and no task is started')
})

test('a result stored under a day ago gets its notice; one stored over a day ago gets none, and nothing is removed', async t => {
  const sessions = ['11111111-89ab-4cde-1234-123456789012', '22222222-89ab-4cde-1234-123456789012']
  const seeded = await seed(t, sessions)
  const { home, ids } = seeded
  const { base, root, hash } = install(t)
  const responses = {}
  sessions.forEach((s, i) => Object.assign(responses, chat(s, `demo::/tmp/demo${i}`, hash)))
  lease(home, join(root, 'scripts', 'agent.mjs'), standIn(base, { ...seeded.responses, ...responses }))
  const db = database(home)
  const [recent, old] = ids.map(id => Object.values(db.inbox).find(d => d.taskId === id))
  recent.storedAt = Date.now() - (DAY - 60000)
  old.storedAt = Date.now() - (DAY + 60000)
  recent.notifyAt = old.notifyAt = Date.now() - 1000
  writeDatabase(home, db)
  assert.equal((await pulse(home, root)).code, 0)
  const after = database(home)
  assert.equal(after.inbox[recent.id].accepted, 1, 'the result stored 23 hours 59 minutes ago is announced')
  assert.equal(after.inbox[old.id].accepted, undefined, 'the result stored 24 hours 1 minute ago is not announced')
  assert.equal(after.inbox[old.id].notifyAt, null, 'it has no notice due')
  assert.equal(calls(base).filter(line => line.startsWith('agent send')).length, 1, 'one chat is woken, for the recent result only')
  assert.deepEqual(Object.keys(after.inbox).sort(), Object.keys(db.inbox).sort(), 'both inbox entries stay')
  assert.deepEqual(Object.keys(after.kv).sort(), Object.keys(db.kv).sort(), 'the rows stay')
  assert.equal(after.inbox[old.id].receipt, old.receipt, 'the receipt is unchanged')
})

test('a result with no stored time, as an older version left it, gets no notice and stays', async t => {
  const seeded = await seed(t, [SESSION])
  const { home, ids } = seeded
  const { base, root, hash } = install(t)
  lease(home, join(root, 'scripts', 'agent.mjs'), standIn(base, { ...seeded.responses, ...chat(SESSION, 'demo::/tmp/demo0', hash) }))
  const db = database(home)
  const row = Object.values(db.inbox).find(d => d.taskId === ids[0])
  delete row.storedAt
  row.notifyAt = Date.now() - 1000
  writeDatabase(home, db)
  assert.equal((await pulse(home, root)).code, 0)
  const after = database(home)
  assert.equal(calls(base).filter(line => line.startsWith('agent send')).length, 0, 'no chat is woken')
  assert.equal(after.inbox[row.id].notifyAt, null, 'no notice is due')
  assert.ok(after.inbox[row.id], 'the inbox entry stays')
  assert.deepEqual(Object.keys(after.kv).sort(), Object.keys(db.kv).sort(), 'the rows stay')
})

test('a task that finished days ago, stored on this computer just now, still gets its notice', async t => {
  const seeded = await seed(t, [SESSION])
  const { home } = seeded
  const { base, root, hash } = install(t)
  lease(home, join(root, 'scripts', 'agent.mjs'), standIn(base, { ...seeded.responses, ...chat(SESSION, 'demo::/tmp/demo0', hash) }))
  const db = age(home, 3)
  for (const d of Object.values(db.inbox)) d.notifyAt = Date.now() - 1000
  writeDatabase(home, db)
  assert.equal((await pulse(home, root)).code, 0)
  const after = database(home)
  for (const d of Object.values(after.inbox)) assert.equal(d.accepted, 1, 'the task is old, but it was stored here just now, so it is announced')
  assert.equal(calls(base).filter(line => line.startsWith('agent send')).length, 1)
})

test('a reminder that is more than a day overdue is not sent on the first run, even for a fresh result', async t => {
  const seeded = await seed(t, [SESSION])
  const { home, ids } = seeded
  const { base, root, hash } = install(t)
  lease(home, join(root, 'scripts', 'agent.mjs'), standIn(base, { ...seeded.responses, ...chat(SESSION, 'demo::/tmp/demo0', hash) }))
  const db = database(home)
  const row = Object.values(db.inbox).find(d => d.taskId === ids[0])
  row.accepted = 1
  row.notifyAt = Date.now() - 3 * DAY
  writeDatabase(home, db)
  assert.equal((await pulse(home, root)).code, 0)
  assert.equal(calls(base).filter(line => line.startsWith('agent send')).length, 0, 'the old reminder is not sent')
  assert.equal(database(home).inbox[row.id].notifyAt, null, 'no reminder is due')
  assert.ok(database(home).inbox[row.id], 'the inbox entry stays')
})
