// L2 smoke test: `npm run smoke -- --provider codex`.
// Runs one small real cloud task through the same provider code the plugin uses (no Orca needed),
// from a new empty temporary folder. Pass = a cloud id, status done, and a reply that contains this
// run's random nonce and the output of `uname -s`. The nonce stops an old reply from passing.
// This is NOT L3: it does not prove the Orca panel works (that needs an approved plugin load).
// Costs quota: one cloud task per run. Never run it in a loop.
import { randomBytes } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'

const args = process.argv.slice(2)
const providerIndex = args.indexOf('--provider')
const provider = providerIndex >= 0 ? args[providerIndex + 1] : undefined

function say(status, text) {
  console.log(`${status.padEnd(8)} L2 ${provider ?? '(none)'}: ${text}`)
}

if (provider !== 'codex') {
  say('SKIPPED', 'only the codex provider has a live path in this version (claude and antigravity: see docs/verification-log.md)')
  process.exit(2)
}

const probe = spawnSync(process.platform === 'win32' ? 'codex.cmd' : 'codex', ['--version'], { shell: true, encoding: 'utf8' })
if (probe.status !== 0) {
  say('SKIPPED', 'codex CLI not found on PATH')
  process.exit(2)
}

const { TaskService } = await import('../src/core/service.ts')
const { TaskStore } = await import('../src/core/store.ts')
const { CodexProvider } = await import('../src/providers/codex.ts')

const nonce = randomBytes(6).toString('hex')
const cwd = mkdtempSync(join(tmpdir(), 'cloud-tasks-smoke-'))
const outputDir = mkdtempSync(join(tmpdir(), 'cloud-tasks-smoke-out-'))
const data = new Map()
const kv = {
  get: async (k) => data.get(k),
  set: async (k, v) => data.set(k, JSON.parse(JSON.stringify(v)))
}
const service = new TaskService({
  store: new TaskStore(kv),
  providers: { codex: new CodexProvider({ outputDir }) },
  maxLive: () => 1,
  folderExists: () => true
})

const prompt = `Reply with the output of \`uname -s\` and this exact random code: ${nonce}. Keep the code exactly as written.`

let exitCode = 1
try {
  const task = await service.create({ provider: 'codex', prompt, idempotencyKey: `smoke-${nonce}`, cwd })
  await service.confirm(task.id)
  const deadline = Date.now() + 10 * 60_000
  let current = service.get(task.id)
  while (current && !['done', 'failed', 'unknown'].includes(current.status) && Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 3000))
    await service.tick()
    current = service.get(task.id)
  }
  const cloudId = current?.cloudId ? `${current.cloudId.slice(0, 8)}…` : 'none'
  const reply = current?.lastReply ?? ''
  const replyOk = reply.includes(nonce) && /\bLinux\b/.test(reply)
  if (current?.status === 'done' && replyOk) {
    say('PASS', `status done, cloud id ${cloudId}, reply contains this run's nonce and Linux`)
    exitCode = 0
  } else {
    say('FAIL', `status ${current?.status ?? 'missing'}, cloud id ${cloudId}, nonce or Linux missing from reply; error: ${current?.error ?? '-'}`)
  }
} catch (err) {
  say('FAIL', String(err?.message ?? err))
} finally {
  // Windows keeps a folder locked while a process uses it as its working directory; a failed
  // cleanup must not hide the result above.
  for (const dir of [cwd, outputDir]) {
    try {
      rmSync(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 500 })
    } catch (err) {
      console.log(`note: could not remove ${dir}: ${err.code ?? err.message}`)
    }
  }
}
process.exit(exitCode)
