// Shared test doubles for the core: storage in memory, and a provider that starts nothing.
import assert from 'node:assert/strict'
import type { LookOptions, Observation, Provider } from './provider'
import type { KeyValue } from './store'
import type { ProviderId, TaskRecord, TaskWorkspace } from './types'

export const WORKSPACE: TaskWorkspace = { id: 'ws-1', name: 'demo', path: '/work/demo' }

export interface MemoryKv extends KeyValue {
  data: Map<string, unknown>
  /** A copy of everything after each write: what a crash at that moment would leave behind. */
  copies: Array<Map<string, unknown>>
  /** Makes the next writes fail. */
  broken: boolean
  /** Orca cannot read its file, because another program holds it: it answers as if nothing were there. */
  unreadable: boolean
}

/** Orca keeps all values of a plugin in one file and refuses to save beyond these sizes (1.4.320). */
const VALUE_BYTES = 256 * 1024
const FILE_BYTES = 5 * 1024 * 1024

export function memoryKv(initial: Iterable<[string, unknown]> = []): MemoryKv {
  const data = new Map(structuredClone([...initial]))
  const sizes = new Map<string, number>()
  const kv: MemoryKv = {
    data,
    copies: [],
    broken: false,
    unreadable: false,
    get: async (key) => (kv.unreadable ? null : structuredClone(data.get(key) ?? null)),
    keys: async () => (kv.unreadable ? [] : [...data.keys()]),
    set: async (key, value) => {
      if (kv.broken) throw new Error('disk full')
      if (kv.unreadable) throw new Error('storage file exists but could not be read')
      // As strict as Orca, which refuses a value with an undefined field.
      assert.deepEqual(value, JSON.parse(JSON.stringify(value)), 'not plain JSON')
      const size = Buffer.byteLength(JSON.stringify({ [key]: value }, null, 2))
      if (size > VALUE_BYTES) throw new Error('value exceeds the limit')
      if ([...sizes].reduce((sum, [k, n]) => (k === key ? sum : sum + n), size) > FILE_BYTES) throw new Error('storage exceeds the limit')
      sizes.set(key, size)
      data.set(key, structuredClone(value))
      kv.copies.push(new Map(data))
    },
    delete: async (key) => {
      if (kv.broken) throw new Error('disk full')
      // Orca deletes nothing then, and answers as if it had.
      if (kv.unreadable) return
      data.delete(key)
      sizes.delete(key)
      kv.copies.push(new Map(data))
    }
  }
  return kv
}

export function record(partial: Partial<TaskRecord> = {}): TaskRecord {
  return {
    id: 't1',
    provider: 'codex',
    prompt: 'hello',
    createdAt: 1,
    updatedAt: 1,
    status: 'pending',
    queued: false,
    idempotencyKey: 'k1',
    workspace: WORKSPACE,
    turns: 0,
    evidence: [],
    ...partial
  }
}

/** What the worker does with the stored tasks when it starts. */
export async function asAtStart(service: { reconcile(): Promise<void>; tick(): Promise<void> }): Promise<void> {
  await service.reconcile()
  await service.tick()
}

type Test = (name: string, run: () => unknown) => unknown

/** For the tests that only Orca's test runner can run. It has no time limit, so a test that hangs would have no name. */
export function limited(test: Test, seconds = 60): Test {
  return (name, run) => test(name, () => Promise.race([
    run(),
    new Promise((_, fail) => setTimeout(fail, seconds * 1000, new Error(`not finished after ${seconds} s`)).unref())
  ]))
}

export class FakeProvider implements Provider {
  supportsFollowUp = false
  launched: string[] = []
  sent: string[] = []
  manual: boolean[] = []
  /** Set to make launch() fail. */
  failLaunch: Error | undefined
  /** What withdraw() answers: true means that nothing was handed over. */
  unsent = true
  seen: Observation | undefined
  watch = false
  needs = false
  abandoned: string[] = []
  open?: Provider['open']

  constructor(readonly id: ProviderId = 'claude') {}

  prepare(task: TaskRecord, turn: number): Partial<TaskRecord> {
    return { runDir: `/runs/${task.id}-${turn}` }
  }
  async launch(task: TaskRecord, prompt: string): Promise<Partial<TaskRecord>> {
    if (this.failLaunch) throw this.failLaunch
    this.launched.push(task.id)
    this.sent.push(prompt)
    return { terminalId: `term-${task.id}` }
  }
  withdraw(): boolean {
    return this.unsent
  }
  abandon(task: TaskRecord): void {
    this.abandoned.push(task.id)
  }
  async observe(_task: TaskRecord, { manual }: LookOptions): Promise<Observation | undefined> {
    this.manual.push(manual)
    return this.seen
  }
  needsFiles(): boolean {
    return this.needs
  }
  watches(): boolean {
    return this.watch
  }
}
