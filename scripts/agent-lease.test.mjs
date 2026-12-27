// The host lease is read with a limit of 16384 bytes. A long PATH must never push it past that, because then
// every cloud tool refuses.
import './agent-runtime.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { delimiter, join } from 'node:path'
import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'

const { AgentFeed } = await import('../src/agent-feed.ts')
const { execute } = await import('./agent-command.mjs')

const policy = { enabled: { codex: true, claude: true, antigravity: true }, maxLive: 4, autoCheck: true }
const results = Array.from({ length: 200 }, (_, n) => n.toString(16).padStart(64, '0'))
const drive = process.platform === 'win32' ? 'C:\\' : '/'
// Folders whose names take three bytes a character.
const long = Array.from({ length: 50 }, (_, n) => drive + '資料夾'.repeat(60) + n)

function sandbox(t, path) {
  const home = mkdtempSync(join(realpathSync(tmpdir()), 'ct-lease-'))
  const saved = process.env.PATH
  t.after(() => { process.env.PATH = saved; rmSync(home, { recursive: true, force: true }) })
  process.env.PATH = path.join(delimiter)
  const lease = join(home, '.orca-cloud-tasks', 'agent-v1', 'host.json')
  return { home, lease, feed: new AgentFeed(home), read: () => JSON.parse(readFileSync(lease, 'utf8')),
    size: () => Buffer.byteLength(readFileSync(lease)) }
}

test('a long PATH with wide characters keeps the lease within its limit, with whole folders in order', t => {
  const { feed, read, size } = sandbox(t, long)
  feed.publish(policy)
  assert.ok(size() <= 16384, `${size()} bytes`)
  assert.ok(read().path.length > 0)
  assert.deepEqual(read().path, long.slice(0, read().path.length))
})

test('setResults stays within the limit and does not throw, however many results and folders there are', t => {
  const { feed, read, size } = sandbox(t, long)
  feed.publish(policy)
  feed.setResults(results.slice(0, 100))
  assert.ok(size() <= 16384, `${size()} bytes`)
  assert.deepEqual(read().results, results.slice(0, 100), 'results matter more than folders')
  feed.setResults([...results, ...results.map(r => 'f' + r.slice(1))])
  assert.ok(size() <= 16384, `${size()} bytes`)
  feed.publish({ ...policy, results: [...results, ...results] })
  assert.ok(size() <= 16384, `${size()} bytes`)
})

test('a drive-less folder is not published, and a lease that holds one is refused', { skip: process.platform !== 'win32' && 'a Windows path' }, async t => {
  const { home, lease, feed, read } = sandbox(t, ['\\proj', '/tools', 'C:\\ok', '\\\\server\\share\\bin'])
  feed.publish(policy)
  assert.deepEqual(read().path, ['C:\\ok', '\\\\server\\share\\bin'])
  writeFileSync(lease, JSON.stringify({ ...read(), entry: fileURLToPath(new URL('./agent.mjs', import.meta.url)), updatedAt: Date.now(), path: ['\\proj'] }))
  const orca = async kind => kind === 'agent'
    ? { orcaSessionId: session, places: [{ orcaSessionId: session, hostId: 'local', worktreeId: 'demo::/tmp/demo' }] }
    : { plugins: [{ pluginKey: 'jaylooloomi.cloud-tasks', isDev: false, status: 'running', needsReconsent: false,
      source: { kind: 'git', url: 'https://github.com/jaylooloomi/orca-cloud-tasks.git', resolvedCommit: 'a'.repeat(40) } }] }
  const session = '01234567-89ab-4cde-1234-123456789012'
  await assert.rejects(execute('capabilities', {}, { home, session, run: orca }), /invalid_lease|invalid_input/)
})
