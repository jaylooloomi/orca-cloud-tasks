// The helper's path from a dispatch to an acknowledgement, with the real plugin code, a lease written by the plugin
// (AgentFeed.publish) and the real launcher. Only the vendor CLI is a stand-in. The chat's PATH is the reduced one
// that the owner's Codex shell had; Orca's own PATH is in the lease, as it is in a real install.
import './agent-runtime.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { delimiter, join } from 'node:path'
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'

const { execute, pump } = await import('./agent-command.mjs')
const { AgentFeed } = await import('../src/agent-feed.ts')
const { world, nodeOnly, WINDOWS } = await import('../src/providers/fixtures/kit.ts')
const { serveStarts } = await import('../src/agent-starts.ts')

const session = '01234567-89ab-4cde-1234-123456789012'
const enabled = { codex: true, claude: true, antigravity: true }
// What a Codex chat's shell had on the owner's machine: one literal entry from a "$PATH:" setting, and no system folder.
const BROKEN_PATH = WINDOWS ? '$PATH:C:\\no-such-folder' : '$PATH:/no-such-folder'
const plugin = { pluginKey: 'jaylooloomi.cloud-tasks', isDev: false, status: 'running', needsReconsent: false,
  source: { kind: 'git', url: 'https://github.com/jaylooloomi/orca-cloud-tasks.git', resolvedCommit: 'a'.repeat(40) } }

function ownerComment(event, text) {
  return { item: { number: 7, chat: { id: session }, status: 'in_progress', lastEventId: event, assignee: { kind: 'bot' } },
    events: [{ id: event, kind: 'commented', actor: { kind: 'owner' }, at: Date.now(), data: { text, plain: true } }] }
}
const orca = async (kind, action, id, ...args) => {
  if (kind === 'bot') return ownerComment('e2', '派到雲端 Codex\njob')
  if (kind === 'agent') return { orcaSessionId: session, places: [{ orcaSessionId: session, hostId: 'local', worktreeId: 'demo::/tmp/demo' }] }
  if (kind === 'plugin') return { plugins: [plugin] }
  throw new Error('unexpected call ' + kind + ' ' + action + ' ' + String(id) + ' ' + args.join(' '))
}

// Runs the scenario with the given stand-in CLIs. Orca's PATH has the bin folder and Node; the chat's PATH does not.
async function scenario(t, clis) {
  const w = world(clis)
  const home = mkdtempSync(join(realpathSync(tmpdir()), 'ct-e2e-'))
  t.after(() => rmSync(home, { recursive: true, force: true }))
  const root = join(home, '.orca-cloud-tasks', 'agent-v1')
  mkdirSync(root, { recursive: true })
  writeFileSync(join(root, 'panel-slots.json'), '0')
  const saved = { PATH: process.env.PATH, HOME: process.env.HOME, USERPROFILE: process.env.USERPROFILE, CLIS: process.env.CLOUD_TASKS_CLIS_WITHIN }
  t.after(() => {
    for (const [k, v] of Object.entries({ PATH: saved.PATH, HOME: saved.HOME, USERPROFILE: saved.USERPROFILE })) {
      if (v === undefined) delete process.env[k]; else process.env[k] = v
    }
    if (saved.CLIS === undefined) delete process.env.CLOUD_TASKS_CLIS_WITHIN; else process.env.CLOUD_TASKS_CLIS_WITHIN = saved.CLIS
  })
  Object.assign(process.env, { HOME: home, USERPROFILE: home, CLOUD_TASKS_CLIS_WITHIN: w.dir })
  // Orca's own PATH, when the plugin publishes its lease.
  const orcaPath = [w.bin, nodeOnly(), ...(WINDOWS ? [join(process.env.SystemRoot, 'System32')] : ['/usr/bin', '/bin'])]
  process.env.PATH = orcaPath.join(delimiter)
  new AgentFeed(home).publish({ enabled, maxLive: 4, autoCheck: true })
  // As the running plugin does.
  t.after(serveStarts(root))
  // The chat's shell: the broken PATH, and nothing else that matters here.
  process.env.PATH = BROKEN_PATH
  const options = { home, session, run: orca }
  const key = 'a'.repeat(32)
  return { w, options, key, orcaPath }
}

async function finish(options, started, key) {
  let r = started
  const deadline = Date.now() + 60000
  while (['starting', 'running'].includes(r.status) && Date.now() < deadline) {
    r = await execute('wait', { id: started.id, key, timeoutMs: 8000 }, options)
  }
  return r
}

test('dispatch, wait, answer and ack from a chat whose PATH lacks the CLI, with Orca\'s PATH in the lease', { timeout: 120000 }, async t => {
  const { w, options, key } = await scenario(t, ['codex'])
  // A direct dispatch, as the MCP tool sends it: its answer is recorded for this chat's inbox.
  const started = await execute('dispatch', { provider: 'codex', prompt: 'job', requestId: 'f'.repeat(32), key }, options)
  const done = await finish(options, started, key)
  assert.equal(done.status, 'done', `${done.status} ${done.reason ?? ''}`)
  assert.equal(done.reason, 'codex_done')
  assert.match(done.reply, /ECHO:/)
  // The answer waits in the inbox until the chat reads it and acknowledges it with the private receipt.
  // The helper's background step records finished results in the inbox.
  await pump({ ...options, installHash: 'b'.repeat(64) })
  const [pending] = (await execute('inbox', {}, options)).pending
  assert.ok(pending, 'the answer waits in the inbox')
  const delivery = await execute('inbox', { id: pending.id }, options)
  assert.match(delivery.reply, /ECHO:/)
  const acked = await execute('ack', { id: delivery.id, receipt: delivery.receipt }, options)
  assert.ok(acked.acknowledged, 'the acknowledgement is accepted')
  assert.equal((await execute('inbox', {}, options)).pending.length, 0)
  // The CLI started with a PATH that has Node in it, because the CLI's own shims start it by name.
  const call = w.calls('codex').at(-1)
  assert.ok(call, 'the stand-in CLI was started')
  assert.ok(call.path.split(delimiter).includes(w.bin), 'the CLI gets Orca\'s folders on its PATH')
  assert.ok(call.path.split(delimiter).some(d => d === nodeOnly()), 'Node is on the CLI\'s PATH')
})

test('a dispatch refused before sending says so: sent false, not as a sent task', { timeout: 120000 }, async t => {
  // No CLI anywhere: the launch is refused before the text leaves this computer.
  const { options, key } = await scenario(t, [])
  const started = await execute('start', { item: 7, event: 'e2', provider: 'codex', key, prompt: 'job' }, options)
  const done = await finish(options, started, key)
  assert.equal(done.status, 'failed')
  assert.equal(done.reason, 'cli_missing')
  assert.equal(done.sent, false)
  assert.match(done.action, /Nothing was sent/)
})
