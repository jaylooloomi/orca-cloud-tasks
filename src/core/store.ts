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
/** Marks a removed task whose record or files on this computer may still be there. */
const REMOVED = 'removed.'
// Only the random request key survives eviction. No title, task id or reply is needed.
const RECEIPT = 'receipt.'
/** Holds the version of the stored form. That it is there also proves that Orca could read its file. */
const FORMAT = 'format'
/** More than this in one panel is over what Orca draws (measured: 100 long ones fit, 150 do not). */
export const MAX_STORED_TASKS = 100
/** Orca keeps all values of a plugin in one file and saves nothing more once it would exceed 5 MiB. */
const MAX_STORED_BYTES = 4 * 1024 * 1024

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
    (t.panel === undefined || (t.panel === true && !t.environment)) &&
    (t.returnRoute === undefined || (t.panel === true && /^panel:agent-[a-f0-9]{32}$/.test(t.idempotencyKey) &&
      typeof t.returnRoute === 'string' && /^[a-f0-9]{64}$/.test(t.returnRoute))) &&
    typeof t.turns === 'number' &&
    typeof w === 'object' &&
    w !== null &&
    typeof w.id === 'string' &&
    typeof w.name === 'string' &&
    typeof w.path === 'string' &&
    Array.isArray(t.evidence) &&
    t.evidence.every(isEvidence)
  )
}

/** Its code can be one that only another version of this plugin knows. */
function isEvidence(value: unknown): boolean {
  if (typeof value !== 'object' || value === null) return false
  const e = value as Record<string, unknown>
  return typeof e.at === 'number' && typeof e.status === 'string' && typeof e.code === 'string' && (e.detail === undefined || typeof e.detail === 'string')
}

/** Orca could not save, or could not read what is stored. What a mutation changed was undone. */
export class StorageError extends Error {}

function storageError(err: unknown): StorageError {
  return new StorageError(String((err as Error)?.message ?? err))
}

/**
 * While Orca cannot read its file, it answers that nothing is stored, and refuses only to write. So an
 * answer without our own key in it is believed only after that key could be written.
 */
export async function storedKeys(kv: KeyValue): Promise<string[]> {
  const keys = await kv.keys()
  if (keys.includes(FORMAT)) return keys
  await kv.set(FORMAT, 1).catch((err: unknown) => {
    throw storageError(err)
  })
  const again = await kv.keys()
  if (!again.includes(FORMAT)) throw new StorageError('the stored tasks could not be read')
  return again
}

export class TaskStore {
  private tasks = new Map<string, TaskRecord>()
  private gone = new Set<string>()
  private retired = new Set<string>()
  private retiring = new Set<string>()
  private readonly touched = new Set<string>()
  private chain: Promise<unknown> = Promise.resolve()
  /** Records left alone on load because they did not match the shape. */
  droppedOnLoad = 0

  constructor(private readonly kv: KeyValue) {}

  /** Loads everything, or rejects and changes nothing. */
  async load(): Promise<void> {
    const keys = await storedKeys(this.kv)
    const gone = new Set(keys.filter((k) => k.startsWith(REMOVED)).map((k) => k.slice(REMOVED.length)))
    const ids = keys.filter((k) => k.startsWith(PREFIX)).map((k) => k.slice(PREFIX.length)).filter((id) => !gone.has(id))
    const values = await Promise.all(ids.map((id) => this.kv.get(PREFIX + id)))
    if (values.includes(null)) throw new StorageError('a stored task could not be read')
    this.gone = gone
    this.retired = new Set(keys.filter(k => k.startsWith(RECEIPT)).map(k => k.slice(RECEIPT.length)))
    this.tasks.clear()
    this.droppedOnLoad = 0
    values.forEach((value, i) => {
      if (isTaskRecord(value) && value.id === ids[i]) this.tasks.set(value.id, value)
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
      this.retiring.clear()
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
    this.prune(task.id)
  }

  /** True when there is too much even without the finished tasks: `put` has dropped what it may. */
  full(): boolean {
    let bytes = 0
    for (const task of this.tasks.values()) bytes += sizeOf(task)
    return this.tasks.size > MAX_STORED_TASKS || bytes > MAX_STORED_BYTES
  }

  /** Call only inside mutate(). */
  remove(id: string): void {
    const task = this.tasks.get(id)
    if (task?.panel && /^panel:[a-zA-Z0-9_-]{16,64}$/.test(task.idempotencyKey))
      this.retiring.add(task.idempotencyKey.slice(6))
    if (!this.tasks.delete(id)) return
    this.touched.add(id)
    this.gone.add(id)
  }

  retiredPanelKey(key: string): boolean {
    return key.startsWith('panel:') && this.retired.has(key.slice(6))
  }

  /** Removed tasks whose files may still be there. */
  removed(): string[] {
    return [...this.gone]
  }

  /** The files of a removed task are deleted. Its record can still be there after a crash, so the mark goes last. */
  filesDeleted(id: string): Promise<void> {
    return this.mutate(async () => {
      await this.kv.delete(PREFIX + id)
      // While Orca cannot read its file, it deletes nothing and answers as if it had.
      const keys = await this.kv.keys()
      if (!keys.includes(FORMAT) || keys.includes(PREFIX + id)) throw new StorageError('a removed task is still stored')
      await this.kv.delete(REMOVED + id)
      this.gone.delete(id)
    })
  }

  private async save(): Promise<void> {
    try {
      // Commit the rejection first so a crash between writes cannot re-enable a spent key.
      for (const key of this.retiring) {
        await this.kv.set(RECEIPT + key, true)
        this.retired.add(key)
      }
      for (const id of this.touched) {
        const task = this.tasks.get(id)
        if (task) await this.kv.set(PREFIX + id, plain(task))
        else {
          // The mark is the removal: a record that has one is not loaded. So a crash or an error after it
          // brings nothing back, and leaves no files that nobody knows of. filesDeleted() deletes the rest.
          await this.kv.set(REMOVED + id, true)
          await this.kv.delete(PREFIX + id).catch(() => undefined)
        }
      }
    } catch (err) {
      throw storageError(err)
    }
  }

  /**
   * Makes room with the tasks that ended first, except the one just saved. An unknown one stays: it may
   * still run, and this list is the only place that has its address.
   */
  private prune(keep: string): void {
    if (!this.full()) return
    const ended = this.list().filter((t) => t.id !== keep && (t.status === 'done' || t.status === 'failed')).sort((a, b) => b.updatedAt - a.updatedAt)
    while (ended.length > 0 && this.full()) this.remove(ended.pop()!.id)
  }
}

/** Records are replaced and never changed in place, so each one is measured once. */
const sizes = new WeakMap<TaskRecord, number>()

function sizeOf(task: TaskRecord): number {
  const known = sizes.get(task)
  if (known !== undefined) return known
  const size = new TextEncoder().encode(JSON.stringify(task, null, 2)).length
  sizes.set(task, size)
  return size
}
