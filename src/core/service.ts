// TaskService: the rules for creating, confirming, starting, observing and forgetting tasks.
// It has no Orca or Node imports, so every rule here is tested with fake providers.
import { canTransition, isLive, transition } from './state'
import { liveCount, nextQueued } from './scheduler'
import type { Provider } from './provider'
import type { TaskStore } from './store'
import { MAX_PROMPT_CHARS, PROVIDERS, type ProviderId, type TaskRecord, type TaskStatus } from './types'

export type ServiceErrorCode =
  | 'not_found'
  | 'invalid_input'
  | 'provider_unavailable'
  | 'not_supported'
  | 'not_done'
  | 'busy'

export class ServiceError extends Error {
  constructor(
    readonly code: ServiceErrorCode,
    message: string
  ) {
    super(message)
  }
}

export interface CreateInput {
  provider: ProviderId
  prompt: string
  idempotencyKey: string
  cwd?: string
  workspaceId?: string
}

export interface ServiceDeps {
  store: TaskStore
  providers: Partial<Record<ProviderId, Provider>>
  maxLive: () => number | Promise<number>
  now?: () => number
  newId?: () => string
  /** Returns false when a folder does not exist; the worker passes an fs check. */
  folderExists?: (path: string) => boolean
  /** Called for the three events worth a desktop notification. */
  notify?: (task: TaskRecord, status: 'done' | 'failed' | 'needs_input') => void
  /** Called after every stored change, so the panel can re-read. */
  changed?: () => void
}

const NOTIFY: ReadonlySet<TaskStatus> = new Set(['done', 'failed', 'needs_input'])

export class TaskService {
  private readonly now: () => number
  private readonly newId: () => string

  constructor(private readonly deps: ServiceDeps) {
    this.now = deps.now ?? Date.now
    this.newId = deps.newId ?? (() => globalThis.crypto.randomUUID())
  }

  get(id: string): TaskRecord | undefined {
    return this.deps.store.get(id)
  }

  list(): TaskRecord[] {
    return this.deps.store.list()
  }

  /** Stores a new pending task. The same idempotency key returns the existing task. */
  async create(input: CreateInput): Promise<TaskRecord> {
    const prompt = input.prompt.trim()
    if (prompt.length === 0 || prompt.length > MAX_PROMPT_CHARS) {
      throw new ServiceError('invalid_input', `prompt must be 1 to ${MAX_PROMPT_CHARS} characters`)
    }
    if (!(PROVIDERS as readonly string[]).includes(input.provider)) {
      throw new ServiceError('invalid_input', 'unknown provider')
    }
    if (!this.deps.providers[input.provider]) {
      throw new ServiceError('provider_unavailable', `${input.provider} is not available in this version`)
    }
    if (input.provider === 'codex') {
      if (!input.cwd || !this.deps.folderExists?.(input.cwd)) {
        throw new ServiceError('invalid_input', 'choose an existing folder for Codex')
      }
    } else if (!input.workspaceId) {
      throw new ServiceError('invalid_input', 'choose a workspace for this provider')
    }
    const key = input.idempotencyKey.slice(0, 80)
    return this.deps.store.mutate(() => {
      const existing = this.deps.store.list().find((t) => t.idempotencyKey === key)
      if (existing) return existing
      const at = this.now()
      const task: TaskRecord = {
        id: this.newId(),
        provider: input.provider,
        prompt,
        createdAt: at,
        updatedAt: at,
        status: 'pending',
        queued: false,
        idempotencyKey: key,
        cwd: input.cwd,
        workspaceId: input.workspaceId,
        turns: 0,
        evidence: [{ at, source: 'create', detail: 'waiting for the person to confirm' }]
      }
      this.deps.store.put(task)
      return task
    }).then((task) => {
      this.changed()
      return task
    })
  }

  /**
   * The person pressed Confirm. Pressing it twice starts the task once. A task over the limit is
   * queued and starts when a slot is free.
   */
  async confirm(id: string): Promise<TaskRecord> {
    const max = await this.deps.maxLive()
    const started = await this.deps.store.mutate(() => {
      const t = this.require(id)
      if (t.status !== 'pending' || t.queued) return false
      if (liveCount(this.deps.store.list()) >= max) {
        this.deps.store.put({ ...t, queued: true, updatedAt: this.now() })
        return false
      }
      this.deps.store.put(transition(t, 'starting', { source: 'confirm', detail: 'the person confirmed' }, this.now()))
      return true
    })
    this.changed()
    if (started) await this.startRun(id, this.require(id).prompt)
    await this.pump()
    return this.require(id)
  }

  /** Re-reads one task from its vendor signal and stores any change. */
  async observe(id: string): Promise<TaskRecord | undefined> {
    const before = this.get(id)
    if (!before || !(isLive(before.status) || before.status === 'unknown')) return before
    const provider = this.providerFor(before.provider)
    // A provider that cannot read its state leaves the task as it is; it never guesses.
    const observation = await provider.observe(before).catch(() => undefined)
    if (!observation) return this.get(id)
    await this.deps.store.mutate(() => {
      const cur = this.get(id)
      if (!cur) return
      const to = observation.status
      if (to !== cur.status) {
        if (!canTransition(cur.status, to)) return
        const next = transition(cur, to, { source: observation.source, detail: observation.detail }, this.now(), {
          ...observation.patch
        })
        this.deps.store.put(next)
        if (NOTIFY.has(to) && (to === 'done' || to === 'failed' || to === 'needs_input')) {
          this.deps.notify?.(next, to)
        }
      } else if (observation.patch) {
        this.deps.store.put({ ...cur, ...observation.patch, updatedAt: this.now() })
      }
    })
    this.changed()
    await this.pump()
    return this.get(id)
  }

  /** Observes every live or unknown task. Returns how many are still live. */
  async tick(): Promise<number> {
    for (const t of this.list()) {
      if (isLive(t.status) || t.status === 'unknown') await this.observe(t.id)
    }
    return liveCount(this.list())
  }

  /** A new Codex turn on a finished task. Only Codex supports this in v1. */
  async followUp(id: string, text: string): Promise<TaskRecord> {
    const trimmed = text.trim()
    if (trimmed.length === 0 || trimmed.length > MAX_PROMPT_CHARS) {
      throw new ServiceError('invalid_input', `follow-up must be 1 to ${MAX_PROMPT_CHARS} characters`)
    }
    const max = await this.deps.maxLive()
    await this.deps.store.mutate(() => {
      const t = this.require(id)
      const provider = this.providerFor(t.provider)
      if (!provider.supportsFollowUp) throw new ServiceError('not_supported', 'this provider has no follow-up')
      if (t.status !== 'done' || !t.cloudId) throw new ServiceError('not_done', 'follow-up needs a finished task')
      if (liveCount(this.deps.store.list()) >= max) throw new ServiceError('busy', 'all running slots are in use')
      this.deps.store.put(transition(t, 'running', { source: 'followUp', detail: 'the person sent a follow-up' }, this.now()))
    })
    this.changed()
    await this.startRun(id, trimmed)
    return this.require(id)
  }

  /**
   * Removes the local record only. The cloud task may keep running; the caller must say so.
   */
  async forget(id: string): Promise<{ removed: boolean; wasLive: boolean }> {
    const result = await this.deps.store.mutate(() => {
      const t = this.get(id)
      if (!t) return { removed: false, wasLive: false }
      this.deps.store.remove(id)
      return { removed: true, wasLive: isLive(t.status) }
    })
    this.changed()
    await this.pump()
    return result
  }

  /** After a restart: nothing that never got a launch is resent; live tasks are re-read. */
  async reconcile(): Promise<void> {
    await this.deps.store.mutate(() => {
      for (const t of this.list()) {
        if (t.status === 'starting' && !t.outputFile && !t.terminalId && !t.cloudId) {
          this.deps.store.put(
            transition(t, 'unknown', { source: 'restart', detail: 'stopped before launch; not resent' }, this.now())
          )
        }
      }
    })
    await this.tick()
    await this.pump()
    this.changed()
  }

  /** Subscribes to providers that report when a run ends. Returns a disposer. */
  attach(): () => void {
    const disposers: Array<() => void> = []
    for (const provider of Object.values(this.deps.providers)) {
      if (provider?.onSettled) disposers.push(provider.onSettled((id) => void this.observe(id)))
    }
    return () => disposers.forEach((d) => d())
  }

  /** Starts queued tasks while slots are free. */
  async pump(): Promise<void> {
    for (let guard = 0; guard < 50; guard++) {
      const max = await this.deps.maxLive()
      const next = await this.deps.store.mutate(() => {
        const q = nextQueued(this.deps.store.list(), max)
        if (!q) return undefined
        const s = transition(q, 'starting', { source: 'queue', detail: 'a slot is free' }, this.now())
        this.deps.store.put(s)
        return s
      })
      if (!next) break
      this.changed()
      await this.startRun(next.id, next.prompt)
    }
  }

  /** Persists what is needed for recovery first, then launches. Never called twice for one turn. */
  private async startRun(id: string, prompt: string): Promise<void> {
    const provider = this.providerFor(this.require(id).provider)
    await this.deps.store.mutate(() => {
      const t = this.require(id)
      const turns = t.turns + 1
      this.deps.store.put({ ...t, ...provider.prepare(t, turns), turns, updatedAt: this.now() })
    })
    try {
      const patch = await provider.launch(this.require(id), prompt)
      await this.deps.store.mutate(() => {
        const t = this.require(id)
        if (isLive(t.status)) this.deps.store.put({ ...t, ...patch, updatedAt: this.now() })
      })
    } catch (err) {
      const message = String((err as Error).message ?? err).slice(0, 500)
      await this.deps.store.mutate(() => {
        const t = this.require(id)
        if (!isLive(t.status)) return
        const to: TaskStatus = t.cloudId || t.turns > 1 ? 'unknown' : 'failed'
        this.deps.store.put(
          transition(t, to, { source: 'launch', detail: message }, this.now(), { error: message })
        )
        if (to === 'failed') this.deps.notify?.(this.require(id), 'failed')
      })
    }
    this.changed()
  }

  private require(id: string): TaskRecord {
    const t = this.get(id)
    if (!t) throw new ServiceError('not_found', 'no such task')
    return t
  }

  private providerFor(id: ProviderId): Provider {
    const p = this.deps.providers[id]
    if (!p) throw new ServiceError('provider_unavailable', `${id} is not available`)
    return p
  }

  private changed(): void {
    this.deps.changed?.()
  }
}
