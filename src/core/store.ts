// TaskStore: the only writer of task records. Each task has its own storage key, mutations run one
// at a time, and a mutation whose write fails is rolled back, so memory never says more than disk.
import { plain, PROVIDERS, STATUSES, type TaskRecord } from './types'

/** The plugin's own storage (`orca.storage`) or a fake in tests. */
export interface KeyValue {
  get(key: string): Promise<unknown>
  set(key: string, value: unknown): Promise<void>
  delete(key: string): Promise<void>
  keys(): Promise<string[]>
}

const PREFIX = 'task.'
/** Marks a removed task whose files on this computer may still be there. */
const REMOVED = 'removed.'
export const MAX_STORED_TASKS = 200

export function isTaskRecord(value: unknown): value is TaskRecord {
  if (typeof value !== 'object' || value === null) return false
  const t = value as Record<string, unknown>
  const w = t.workspace as Record<string, unknown> | null | undefined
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
    typeof w === 'object' &&
    w !== null &&
    typeof w.id === 'string' &&
    typeof w.name === 'string' &&
    typeof w.path === 'string' &&
    Array.isArray(t.evidence)
  )
}

/** Orca could not save. What the mutation changed was undone. */
export class StorageError extends Error {}

export class TaskStore {
  private tasks = new Map<string, TaskRecord>()
  private gone = new Set<string>()
  private readonly touched = new Set<string>()
  private chain: Promise<unknown> = Promise.resolve()
  /** Records left alone on load because they did not match the shape. */
  droppedOnLoad = 0

  constructor(private readonly kv: KeyValue) {}

  async load(): Promise<void> {
    const all = await this.kv.keys()
    this.gone = new Set(all.filter((k) => k.startsWith(REMOVED)).map((k) => k.slice(REMOVED.length)))
    const keys = all.filter((k) => k.startsWith(PREFIX))
    const values = await Promise.all(keys.map((k) => this.kv.get(k)))
    this.tasks.clear()
    this.droppedOnLoad = 0
    values.forEach((value, i) => {
      if (isTaskRecord(value) && keys[i] === PREFIX + value.id) this.tasks.set(value.id, value)
      else this.droppedOnLoad += 1
    })
  }

  /** Newest first. */
  list(): TaskRecord[] {
    return [...this.tasks.values()].sort((a, b) => b.createdAt - a.createdAt)
  }

  get(id: string): TaskRecord | undefined {
    return this.tasks.get(id)
  }

  /** Runs fn after every earlier mutation has finished, then saves what it changed. */
  mutate<T>(fn: () => T | Promise<T>): Promise<T> {
    const run = this.chain.then(async () => {
      const before = { tasks: new Map(this.tasks), gone: new Set(this.gone) }
      this.touched.clear()
      try {
        const result = await fn()
        await this.save()
        return result
      } catch (err) {
        this.tasks = before.tasks
        this.gone = before.gone
        throw err
      }
    })
    // A failed mutation must not block the ones behind it.
    this.chain = run.catch(() => undefined)
    return run
  }

  /** Call only inside mutate(). */
  put(task: TaskRecord): void {
    this.tasks.set(task.id, task)
    this.touched.add(task.id)
    this.prune()
  }

  /** Call only inside mutate(). */
  remove(id: string): void {
    if (!this.tasks.delete(id)) return
    this.touched.add(id)
    this.gone.add(id)
  }

  /** Removed tasks whose files may still be there. */
  removed(): string[] {
    return [...this.gone]
  }

  /** The files of a removed task are deleted, so nothing is left to remember. */
  filesDeleted(id: string): Promise<void> {
    return this.mutate(async () => {
      await this.kv.delete(REMOVED + id)
      this.gone.delete(id)
    })
  }

  private async save(): Promise<void> {
    try {
      for (const id of this.touched) {
        const task = this.tasks.get(id)
        if (task) await this.kv.set(PREFIX + id, plain(task))
        else {
          // The mark comes first: a crash in between must not leave files that nobody knows of.
          await this.kv.set(REMOVED + id, true)
          await this.kv.delete(PREFIX + id)
        }
      }
    } catch (err) {
      throw new StorageError(String((err as Error)?.message ?? err))
    }
  }

  private prune(): void {
    if (this.tasks.size <= MAX_STORED_TASKS) return
    // Drop the oldest finished records first; never a live, queued or draft one.
    const finished = this.list()
      .filter((t) => t.status === 'done' || t.status === 'failed' || t.status === 'unknown')
      .reverse()
    for (const t of finished) {
      if (this.tasks.size <= MAX_STORED_TASKS) break
      this.remove(t.id)
    }
  }
}
