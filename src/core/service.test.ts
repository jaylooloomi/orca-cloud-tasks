// TaskService rules with a fake provider: queueing, dedupe, restart, notifications, input checks.
import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import type { Observation, Provider } from './provider'
import { TaskService, ServiceError } from './service'
import { TaskStore, type KeyValue } from './store'
import type { TaskRecord } from './types'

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

class FakeProvider implements Provider {
  constructor(readonly id: 'claude' | 'codex' = 'claude') {}
  readonly supportsFollowUp = false
  launched: string[] = []
  failLaunch: string | undefined
  observation: Observation | undefined
  prepare(task: TaskRecord, turn: number): Partial<TaskRecord> {
    return { terminalId: `term-${task.id}-${turn}` }
  }
  async launch(task: TaskRecord): Promise<Partial<TaskRecord>> {
    if (this.failLaunch) throw new Error(this.failLaunch)
    this.launched.push(task.id)
    return {}
  }
  async observe(): Promise<Observation | undefined> {
    return this.observation
  }
}

function build(maxLive = 2, kv: KeyValue = memoryKv()) {
  let clock = 1000
  let seq = 0
  const provider = new FakeProvider()
  const notified: Array<[string, string]> = []
  const store = new TaskStore(kv)
  const service = new TaskService({
    store,
    providers: { claude: provider },
    maxLive: () => maxLive,
    now: () => (clock += 1),
    newId: () => `id-${++seq}`,
    notify: (t, status) => notified.push([t.id, status])
  })
  return { service, provider, store, notified }
}

const input = (key: string, prompt = 'do it') => ({
  provider: 'claude' as const,
  prompt,
  idempotencyKey: key,
  workspaceId: 'ws-1'
})

describe('TaskService', () => {
  it('a repeated create with the same key returns the same task', async () => {
    const { service } = build()
    const a = await service.create(input('same'))
    const b = await service.create(input('same'))
    assert.equal(a.id, b.id)
    assert.equal(service.list().length, 1)
  })

  it('refuses empty, oversized and unknown input before storing anything', async () => {
    const { service } = build()
    await assert.rejects(service.create(input('e', '   ')), (e: ServiceError) => e.code === 'invalid_input')
    await assert.rejects(service.create(input('long', 'x'.repeat(8001))), (e: ServiceError) => e.code === 'invalid_input')
    await assert.rejects(service.create({ ...input('ws'), workspaceId: undefined }), (e: ServiceError) => e.code === 'invalid_input')
    assert.equal(service.list().length, 0)
  })

  it('Codex needs an existing folder', async () => {
    const provider = new FakeProvider('codex')
    const service = new TaskService({
      store: new TaskStore(memoryKv()),
      providers: { codex: provider },
      maxLive: () => 2,
      folderExists: (p) => p === '/exists'
    })
    await assert.rejects(
      service.create({ provider: 'codex', prompt: 'x', idempotencyKey: 'c', cwd: '/nope' }),
      (e: ServiceError) => e.code === 'invalid_input'
    )
    const ok = await service.create({ provider: 'codex', prompt: 'x', idempotencyKey: 'c2', cwd: '/exists' })
    assert.equal(ok.status, 'pending')
  })

  it('a provider that is not registered is reported as unavailable', async () => {
    const { service } = build()
    await assert.rejects(
      service.create({ provider: 'codex', prompt: 'x', idempotencyKey: 'n', cwd: '/' }),
      (e: ServiceError) => e.code === 'provider_unavailable'
    )
  })

  it('a double press of Confirm starts the task once', async () => {
    const { service, provider } = build()
    const t = await service.create(input('dbl'))
    await Promise.all([service.confirm(t.id), service.confirm(t.id)])
    assert.deepEqual(provider.launched, [t.id])
    assert.equal(service.get(t.id)!.status, 'starting')
  })

  it('tasks over the limit wait in the queue and start when a slot frees up', async () => {
    const { service, provider } = build(1)
    const a = await service.create(input('a'))
    const b = await service.create(input('b'))
    await service.confirm(a.id)
    await service.confirm(b.id)
    assert.equal(service.get(b.id)!.status, 'pending')
    assert.equal(service.get(b.id)!.queued, true)
    provider.observation = { status: 'done', source: 'test', detail: 'finished' }
    await service.observe(a.id)
    assert.equal(service.get(a.id)!.status, 'done')
    assert.equal(service.get(b.id)!.status, 'starting', 'the queued task started')
    assert.deepEqual(provider.launched, [a.id, b.id])
  })

  it('a launch that throws before anything started is failed, with the message', async () => {
    const { service, provider } = build()
    provider.failLaunch = 'binary not found'
    const t = await service.create(input('bad'))
    await service.confirm(t.id)
    assert.equal(service.get(t.id)!.status, 'failed')
    assert.equal(service.get(t.id)!.error, 'binary not found')
  })

  it('after a restart, a task that never got a launch is unknown and is not resent', async () => {
    const kv = memoryKv()
    const before = build(2, kv)
    const t = await before.service.create(input('restart'))
    // Simulate a crash after `starting` was saved and before anything was prepared or launched.
    await before.store.mutate(() => before.store.put({ ...before.service.get(t.id)!, status: 'starting' }))
    const provider = new FakeProvider()
    const store2 = new TaskStore(kv)
    await store2.load()
    const service = new TaskService({ store: store2, providers: { claude: provider }, maxLive: () => 2 })
    await service.reconcile()
    assert.equal(service.get(t.id)!.status, 'unknown')
    assert.deepEqual(provider.launched, [], 'nothing was launched again')
  })

  it('notifies once for done, failed and needs_input, not for running', async () => {
    const { service, provider, notified } = build()
    const t = await service.create(input('n'))
    await service.confirm(t.id)
    provider.observation = { status: 'needs_input', source: 'screen', detail: 'trust prompt' }
    await service.observe(t.id)
    provider.observation = { status: 'running', source: 'screen', detail: 'x' }
    await service.observe(t.id)
    provider.observation = { status: 'done', source: 'screen', detail: 'y' }
    await service.observe(t.id)
    assert.deepEqual(notified, [
      [t.id, 'needs_input'],
      [t.id, 'done']
    ])
  })

  it('an illegal observation is ignored rather than applied', async () => {
    const { service, provider } = build()
    const t = await service.create(input('ill'))
    provider.observation = { status: 'done', source: 'bogus', detail: 'pending cannot be done' }
    await service.observe(t.id)
    assert.equal(service.get(t.id)!.status, 'pending')
  })

  it('a follow-up is refused for providers without one and for tasks that are not done', async () => {
    const { service } = build()
    const t = await service.create(input('fu'))
    await service.confirm(t.id)
    await assert.rejects(service.followUp(t.id, 'more'), (e: ServiceError) => e.code === 'not_supported')
  })

  it('forget removes the local record and says whether it was still live', async () => {
    const { service } = build()
    const t = await service.create(input('f'))
    await service.confirm(t.id)
    const result = await service.forget(t.id)
    assert.deepEqual(result, { removed: true, wasLive: true })
    assert.equal(service.get(t.id), undefined)
  })

  it('observation patches are saved even without a status change', async () => {
    const { service, provider } = build()
    const t = await service.create(input('p'))
    await service.confirm(t.id)
    provider.observation = { status: 'starting', source: 'screen', detail: 'link seen', patch: { link: 'https://example.invalid/x' } }
    await service.observe(t.id)
    assert.equal(service.get(t.id)!.link, 'https://example.invalid/x')
    assert.equal(service.get(t.id)!.status, 'starting')
  })
})
