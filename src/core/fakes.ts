// Shared test doubles for the core: storage in memory, and a provider that starts nothing.
import assert from 'node:assert/strict'
import type { Observation, Provider } from './provider'
import type { KeyValue } from './store'
import type { ProviderId, TaskRecord, TaskWorkspace } from './types'

export const WORKSPACE: TaskWorkspace = { id: 'ws-1', name: 'demo', path: '/work/demo' }

export interface MemoryKv extends KeyValue {
  data: Map<string, unknown>
  /** A copy of everything after each write: what a crash at that moment would leave behind. */
  copies: Array<Map<string, unknown>>
  /** Makes the next writes fail. */
  broken: boolean
}

export function memoryKv(initial: Iterable<[string, unknown]> = []): MemoryKv {
  const data = new Map(structuredClone([...initial]))
  const kv: MemoryKv = {
    data,
    copies: [],
    broken: false,
    get: async (key) => structuredClone(data.get(key) ?? null),
    keys: async () => [...data.keys()],
    set: async (key, value) => {
      if (kv.broken) throw new Error('disk full')
      // As strict as Orca, which refuses a value with an undefined field.
      assert.deepEqual(value, JSON.parse(JSON.stringify(value)), 'not plain JSON')
      data.set(key, structuredClone(value))
      kv.copies.push(structuredClone(data))
    },
    delete: async (key) => {
      if (kv.broken) throw new Error('disk full')
      data.delete(key)
      kv.copies.push(structuredClone(data))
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
  async observe(_task: TaskRecord, options: { manual: boolean }): Promise<Observation | undefined> {
    this.manual.push(options.manual)
    return this.seen
  }
  watchFinished(): boolean {
    return this.watch
  }
}
