// TaskStore: the only writer of task records. Mutations run one at a time and are saved after
// each one, so a crash never leaves a half-written list behind.
import { STATUSES, PROVIDERS, type TaskRecord } from './types'

/** The plugin's own storage (`orca.storage`) or a fake in tests. */
export interface KeyValue {
  get(key: string): Promise<unknown>
  set(key: string, value: unknown): Promise<void>
}

const STORAGE_KEY = 'tasks.v1'
export const MAX_STORED_TASKS = 200

export function isTaskRecord(value: unknown): value is TaskRecord {
  if (typeof value !== 'object' || value === null) return false
  const t = value as Record<string, unknown>
  return (
    typeof t.id === 'string' &&
    (PROVIDERS as readonly unknown[]).includes(t.provider) &&
    (STATUSES as readonly unknown[]).includes(t.status) &&
    typeof t.prompt === 'string' &&
    typeof t.createdAt === 'number' &&
    typeof t.updatedAt === 'number' &&
    typeof t.queued === 'boolean' &&
    typeof t.idempotencyKey === 'string' &&
    typeof t.turns === 'number' &&
    Array.isArray(t.evidence)
  )
}

export class TaskStore {
  private tasks = new Map<string, TaskRecord>()
  private chain: Promise<unknown> = Promise.resolve()
  /** Records dropped on load because they did not match the shape. */
  droppedOnLoad = 0

  constructor(private readonly kv: KeyValue) {}

  async load(): Promise<void> {
    const raw = await this.kv.get(STORAGE_KEY)
    const list = Array.isArray(raw) ? raw : []
    this.tasks.clear()
    for (const item of list) {
      if (isTaskRecord(item)) this.tasks.set(item.id, item)
      else this.droppedOnLoad += 1
    }
  }

  list(): TaskRecord[] {
    return [...this.tasks.values()].sort((a, b) => b.createdAt - a.createdAt)
  }

  get(id: string): TaskRecord | undefined {
    return this.tasks.get(id)
  }

  /** Runs fn after every earlier mutation has finished; saves when fn resolves. */
  mutate<T>(fn: () => T | Promise<T>): Promise<T> {
    const run = this.chain.then(async () => {
      const result = await fn()
      await this.save()
      return result
    })
    // A failed mutation must not block the ones behind it.
    this.chain = run.catch(() => undefined)
    return run
  }

  /** Call only inside mutate(). */
  put(task: TaskRecord): void {
    this.tasks.set(task.id, task)
    this.prune()
  }

  /** Call only inside mutate(). */
  remove(id: string): boolean {
    return this.tasks.delete(id)
  }

  private prune(): void {
    if (this.tasks.size <= MAX_STORED_TASKS) return
    // Drop the oldest finished records first; never drop a live or queued one.
    const finished = this.list()
      .filter((t) => t.status === 'done' || t.status === 'failed' || t.status === 'unknown')
      .reverse()
    for (const t of finished) {
      if (this.tasks.size <= MAX_STORED_TASKS) break
      this.tasks.delete(t.id)
    }
  }

  private async save(): Promise<void> {
    await this.kv.set(STORAGE_KEY, this.list())
  }
}
