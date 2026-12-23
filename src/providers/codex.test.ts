// Codex provider through the real TaskService, with a fake `codex` CLI (no network, no account).
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, describe, it } from 'node:test'
import { fileURLToPath } from 'node:url'
import { TaskService } from '../core/service'
import { TaskStore, type KeyValue } from '../core/store'
import type { TaskRecord, TaskStatus } from '../core/types'
import { CodexProvider, resumeArgs, startArgs, type CodexLaunch } from './codex'

const FAKE = fileURLToPath(new URL('./fixtures/fake-codex.mjs', import.meta.url))
const FAKE_LAUNCH: CodexLaunch = { command: process.execPath, prefixArgs: [FAKE], shell: false }
const TERMINAL: ReadonlySet<TaskStatus> = new Set(['done', 'failed', 'unknown'])

const dirs: string[] = []
function tempDir(prefix: string): string {
  const d = mkdtempSync(join(tmpdir(), prefix))
  dirs.push(d)
  return d
}
after(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true })
})

function memoryKv(): KeyValue {
  const data = new Map<string, unknown>()
  return {
    async get(k) {
      return data.get(k)
    },
    async set(k, v) {
      data.set(k, JSON.parse(JSON.stringify(v)))
    }
  }
}

function setup(mode: string, kv: KeyValue = memoryKv(), outputDir = tempDir('cts-out-')) {
  const env = { ...process.env, FAKE_CODEX_MODE: mode }
  const provider = new CodexProvider({ launch: FAKE_LAUNCH, outputDir, env })
  const store = new TaskStore(kv)
  const service = new TaskService({
    store,
    providers: { codex: provider },
    maxLive: () => 2,
    folderExists: () => true
  })
  return { provider, store, service, outputDir, kv }
}

async function until(check: () => Promise<boolean>, what: string, ms = 20000): Promise<void> {
  const end = Date.now() + ms
  while (Date.now() < end) {
    if (await check()) return
    await new Promise((r) => setTimeout(r, 50))
  }
  throw new Error(`timed out waiting for ${what}`)
}

async function runToEnd(mode: string, prompt: string): Promise<{ task: TaskRecord; service: TaskService }> {
  const { service } = setup(mode)
  const created = await service.create({ provider: 'codex', prompt, idempotencyKey: `k-${mode}`, cwd: tempDir('cts-cwd-') })
  await service.confirm(created.id)
  await until(async () => {
    await service.tick()
    return TERMINAL.has(service.get(created.id)!.status)
  }, `${mode} to settle`)
  return { task: service.get(created.id)!, service }
}

describe('codex argument builders', () => {
  it('uses constants for a start and validates the id for a resume', () => {
    assert.deepEqual(startArgs(), ['exec', '--cloud', '--json', '--skip-git-repo-check', '-'])
    assert.deepEqual(resumeArgs('abc-123'), ['exec', 'resume', '--cloud', '--json', 'abc-123', '-'])
    assert.throws(() => resumeArgs('x; rm -rf /'), /unexpected shape/)
    assert.throws(() => resumeArgs(''), /unexpected shape/)
  })
})

describe('codex through TaskService', () => {
  it('passes special characters through stdin unchanged and reports done', async () => {
    const prompt = 'quote " tick ` dollar $(date) pct %PATH% newline\nline2 你好 back\\slash'
    const { task } = await runToEnd('ok', prompt)
    assert.equal(task.status, 'done')
    assert.equal(task.cloudId, 'fake-thread-1')
    assert.equal(task.lastReply, `ECHO:${prompt}`)
    assert.equal(task.error, undefined)
  })

  it('skips lines that are not JSON and still finishes', async () => {
    const { task } = await runToEnd('invalid-json', 'hi')
    assert.equal(task.status, 'done')
  })

  it('a run that ends before a cloud id is failed, with the stderr text', async () => {
    const { task } = await runToEnd('no-thread-exit1', 'hi')
    assert.equal(task.status, 'failed')
    assert.match(task.error ?? '', /auth required/)
  })

  it('an outcome reported as unknown is unknown and is not retried', async () => {
    const { task, service } = await runToEnd('outcome-unknown', 'hi')
    assert.equal(task.status, 'unknown')
    const again = await service.confirm(task.id)
    assert.equal(again.status, 'unknown', 'confirm does nothing to a task that is not pending')
  })

  it('a cloud id with no completion event is unknown, never done', async () => {
    const { task } = await runToEnd('thread-then-crash', 'hi')
    assert.equal(task.status, 'unknown')
    assert.equal(task.cloudId, 'fake-thread-1')
  })

  it('a restarted worker re-reads a running task, then reports unknown when it ends unfinished', async () => {
    const kv = memoryKv()
    const first = setup('hang', kv)
    const created = await first.service.create({ provider: 'codex', prompt: 'long', idempotencyKey: 'h1', cwd: tempDir('cts-cwd-') })
    await first.service.confirm(created.id)
    await until(async () => (await first.service.tick(), first.service.get(created.id)!.cloudId === 'fake-thread-1'), 'thread id')
    const pid = first.service.get(created.id)!.pid
    assert.ok(pid, 'the run has a process id')

    // Simulate a worker restart: a new provider and service over the same stored records.
    const second = setup('hang', kv, first.outputDir)
    await second.store.load()
    await second.service.reconcile()
    assert.equal(second.service.get(created.id)!.status, 'running', 'a live run is re-read, not resent')

    // Stop the fake process without completion: it must not become done.
    process.kill(pid!, 'SIGKILL')
    await until(async () => (await second.service.tick(), TERMINAL.has(second.service.get(created.id)!.status)), 'unknown')
    assert.equal(second.service.get(created.id)!.status, 'unknown')
  })

  it('a follow-up is a new turn on the same cloud task', async () => {
    const { service, task } = await runToEnd('ok', 'first')
    assert.equal(task.status, 'done')
    const next = await service.followUp(task.id, 'second question')
    assert.equal(next.status, 'running')
    await until(async () => (await service.tick(), service.get(task.id)!.status === 'done' && service.get(task.id)!.turns === 2), 'follow-up done')
    assert.equal(service.get(task.id)!.cloudId, 'fake-thread-1')
    assert.equal(service.get(task.id)!.lastReply, 'ECHO:second question')
  })

  it('two confirms start one run', async () => {
    const { service, provider } = setup('ok')
    let launches = 0
    const original = provider.launch.bind(provider)
    provider.launch = async (t, p) => {
      launches += 1
      return original(t, p)
    }
    const created = await service.create({ provider: 'codex', prompt: 'once', idempotencyKey: 'dup', cwd: tempDir('cts-cwd-') })
    await Promise.all([service.confirm(created.id), service.confirm(created.id)])
    await until(async () => (await service.tick(), TERMINAL.has(service.get(created.id)!.status)), 'settled')
    assert.equal(launches, 1)
  })
})
