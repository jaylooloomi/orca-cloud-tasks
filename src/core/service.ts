// TaskService: the rules for creating, confirming, starting, observing and removing tasks.
// It has no Orca or Node imports, so every rule here is tested with fake providers.
import { canContinue, offersFollowUp } from './followup'
import { promptProblem, type PromptProblem } from './prompt'
import { taskLabel } from './view'
import { LaunchError, type Observation, type OpenResult, type Provider } from './provider'
import { since } from './schedule'
import { liveCount, nextQueued } from './scheduler'
import { canTransition, isLive, mayRun, presentable, transition, withReason, type Reason } from './state'
import { StorageError, type TaskStore } from './store'
import type { ProjectPreview } from './project'
import { PROVIDERS, type ProviderId, type ReasonCode, type TaskRecord, type TaskStatus, type TaskWorkspace } from './types'

export type ServiceErrorCode =
  | PromptProblem
  | 'not_found'
  | 'unknown_service'
  | 'service_disabled'
  | 'no_workspace'
  | 'bad_environment'
  | 'settings_changed'
  | 'not_supported'
  | 'not_done'
  | 'cli_open'
  | 'turn_changed'
  | 'task_changed'
  | 'busy'
  | 'too_many'
  | 'launch_unsaved'
  | 'git_missing'
  | 'project_not_supported'
  | 'project_not_found'
  | 'project_read_only'
  | 'project_archived'
  | 'project_branch'
  | 'project_unreadable'
  | 'project_changed'

/** Everything the panel can be told: the rules above, or that Orca or the worker itself had a problem. */
export type ErrorCode = ServiceErrorCode | 'storage_failed' | 'settings_unread' | 'internal'

export class ServiceError extends Error {
  constructor(readonly code: ServiceErrorCode) {
    super(code)
  }
}

export interface CreateInput {
  panel?: true
  returnRoute?: string
  provider: ProviderId
  prompt: string
  shortTitle?: string
  idempotencyKey: string
  workspace: TaskWorkspace | undefined
  /** Only from the sidebar, for the project that the person saw and sent. Never from an agent. */
  project?: ProjectPreview
}

/** The person's settings, read again each time they matter. */
export interface Options {
  maxLive: number
  enabled: Record<ProviderId, boolean>
  /** Codex environment: an id, undefined for none, or 'invalid' when the setting is not an id. */
  environment?: string
}
export const INVALID_ENVIRONMENT = 'invalid'

export interface ServiceDeps {
  /** Revalidate before every actual launch, including a queued start after a restart. */
  beforePanelLaunch?: (task: TaskRecord) => Promise<void>
  store: TaskStore
  providers: Record<ProviderId, Provider>
  /** `sure`: rejects when it is not certain that these are the person's. Then nothing is started. */
  options: (sure?: boolean) => Options | Promise<Options>
  now?: () => number
  newId?: () => string
  /** Tells the person about a task that ended or that nobody but them can go on with. */
  notify?: (task: TaskRecord) => void
  /** Deletes what a task left on this computer. False when some of it is still in use. */
  removeFiles?: (taskId: string) => boolean
  /** Called after stored changes, so the panel and the status bar can follow. */
  changed?: () => void
}

/** Looks come every few seconds. After a longer pause the computer has slept, or its clock was set. */
const PAUSE_MS = 60_000
/** Unknown tasks are looked at again at this pace, for a day. */
const UNKNOWN_EVERY_MS = 60_000
const UNKNOWN_FOR_MS = 24 * 60 * 60_000

/** An unknown task is worth a notice when the plugin cannot find out more and somebody has to look. */
const LOOK_YOURSELF: ReadonlySet<ReasonCode> = new Set<ReasonCode>([
  'launch_unclear',
  'files_unusable',
  'files_deleted',
  'cli_waits',
  'cli_no_session',
  'codex_ended_early',
  'codex_cut_off',
  'codex_outcome_unknown',
  'claude_turn_error',
  'claude_no_answer',
  'claude_checks_over',
  'agy_stopped',
  'agy_silent',
  'agy_error'
])

/** Each of these proves that the text did not leave this computer. */
export const NOT_SENT: ReadonlySet<ReasonCode> = new Set<ReasonCode>([
  'node_missing',
  'cli_missing',
  'cli_shim',
  'cli_start_failed',
  'folder_missing',
  'unsafe_path',
  'launch_failed',
  'project_changed',
  'project_branch',
  'project_unreadable',
  'launcher_silent',
  'codex_refused',
  'claude_not_started'
])

/** The finished turn before it stays as it was. */
// Codex: the finished turn before it stays as it was. Antigravity: the stopped one does, and it stays unknown.
const unsentFollowUp = (t: TaskRecord, { code, detail }: Reason): Observation => ({
  status: t.provider === 'antigravity' ? 'unknown' : 'done',
  code: 'follow_up_not_sent',
  because: code,
  detail
})

export class TaskService {
  private readonly now: () => number
  private readonly newId: () => string
  private readonly looking = new Map<string, Promise<Observation | undefined>>()
  private readonly lookedAt = new Map<string, number>()
  private readonly opening = new Map<string, Promise<OpenResult>>()
  /** What became of a start, when Orca could not save it. The next look tries again. */
  private readonly unsaved = new Map<string, () => Promise<void>>()
  private lastLook: number
  private awakeSince: number

  constructor(private readonly deps: ServiceDeps) {
    this.now = deps.now ?? Date.now
    this.newId = deps.newId ?? (() => globalThis.crypto.randomUUID())
    this.awakeSince = this.lastLook = this.now()
  }

  get(id: string): TaskRecord | undefined {
    return this.deps.store.get(id)
  }

  list(): TaskRecord[] {
    return this.deps.store.list()
  }

  /**
   * Stores a draft. The same key for the same task returns the one that exists: the answer to the first
   * request was lost. The person can have changed the text before they pressed again, and then it is another.
   */
  async create(input: CreateInput): Promise<TaskRecord> {
    if (!(PROVIDERS as readonly string[]).includes(input.provider)) throw new ServiceError('unknown_service')
    const prompt = input.prompt.trim()
    const problem = promptProblem(input.provider, prompt)
    if (problem) throw new ServiceError(problem)
    const shortTitle = taskLabel(input.shortTitle, prompt)
    const { workspace } = input
    if (!workspace) throw new ServiceError('no_workspace')
    const options = await this.deps.options()
    if (!options.enabled[input.provider]) throw new ServiceError('service_disabled')
    const idempotencyKey = input.idempotencyKey.slice(0, 80)
    const task = await this.deps.store.mutate(() => {
      if (input.panel) {
        if (this.deps.store.retiredPanelKey(idempotencyKey)) throw new ServiceError('task_changed')
        const prior = this.list().find(t => t.panel && t.idempotencyKey === idempotencyKey)
        if (prior) {
          if (prior.provider !== input.provider || prior.prompt !== prompt || prior.returnRoute !== input.returnRoute ||
              prior.project?.digest !== input.project?.digest)
            throw new ServiceError('task_changed')
          return prior
        }
      }
      const existing = this.list().find(
        (t) => t.panel === input.panel && t.idempotencyKey === idempotencyKey && t.provider === input.provider && t.prompt === prompt && t.workspace.id === workspace.id
      )
      if (existing) return existing
      const at = this.now()
      const draft: TaskRecord = {
        id: this.newId(),
        ...(input.panel ? { panel: true } : {}),
        ...(input.panel && input.returnRoute ? { returnRoute: input.returnRoute } : {}),
        provider: input.provider,
        prompt,
        ...(shortTitle ? { shortTitle } : {}),
        createdAt: at,
        updatedAt: at,
        status: 'pending',
        queued: false,
        idempotencyKey,
        workspace,
        ...(input.project ? { project: input.project } : {}),
        turns: 0,
        evidence: [{ at, status: 'pending', code: 'created' }]
      }
      this.deps.store.put(draft)
      if (this.deps.store.full()) throw new ServiceError('too_many')
      return draft
    })
    this.changed()
    return task
  }

  /**
   * The person pressed Confirm. Pressing it twice starts the task once. A task over the limit waits
   * in the queue and starts when a slot is free, with what was confirmed: `shown` is what the person saw.
   */
  async confirm(id: string, shown: { environment?: string; sidebarRetry?: boolean } = {}): Promise<TaskRecord> {
    // A second press does not need the settings. "Nothing was sent" would be wrong for it.
    const before = this.require(id)
    if (before.status !== 'pending' || before.queued) return before
    const options = await this.deps.options(true)
    const started = await this.deps.store.mutate(() => {
      let t = this.require(id)
      if (t.status !== 'pending' || t.queued) return undefined
      if (shown.sidebarRetry && t.queueRevoked) throw new ServiceError('task_changed')
      if (!options.enabled[t.provider]) throw new ServiceError('service_disabled')
      if (t.provider === 'codex' && !t.panel) {
        if (options.environment === INVALID_ENVIRONMENT) throw new ServiceError('bad_environment')
        if (options.environment !== shown.environment) throw new ServiceError('settings_changed')
        t = { ...t, environment: options.environment }
      }
      this.refuseWhenFull()
      if (liveCount(this.list()) >= options.maxLive) {
        this.deps.store.put({ ...t, queued: true, updatedAt: this.now() })
        return undefined
      }
      return this.beginTurn(t, { code: 'confirmed' })
    })
    this.changed()
    if (started) await this.launch(started, started.prompt)
    return this.require(id)
  }

  /**
   * A new turn on a finished task. `after` is the number of turns that the person saw. So a request that
   * is repeated, because its answer was lost, finds the turn that is there and starts no other.
   */
  async followUp(id: string, text: string, after: number): Promise<TaskRecord> {
    const prompt = text.trim()
    const isThere = (t: TaskRecord): boolean => t.turns === after + 1 && t.followUp === prompt
    if (isThere(this.require(id))) return this.require(id)
    const options = await this.deps.options(true)
    const started = await this.deps.store.mutate(() => {
      const t = this.require(id)
      const problem = promptProblem(t.provider, prompt)
      if (problem) throw new ServiceError(problem)
      if (!this.deps.providers[t.provider].supportsFollowUp) throw new ServiceError('not_supported')
      if (isThere(t)) return undefined
      if (t.turns !== after) throw new ServiceError('turn_changed')
      // A second CLI beside an open one would be a second start of the same conversation. Nothing is sent then.
      if (this.busy(t)) throw new ServiceError('cli_open')
      if (!canContinue(t)) throw new ServiceError('not_done')
      if (t.panel && !offersFollowUp(t)) throw new ServiceError('not_done')
      if (!options.enabled[t.provider]) throw new ServiceError('service_disabled')
      if (liveCount(this.list()) >= options.maxLive) throw new ServiceError('busy')
      this.refuseWhenFull()
      return this.beginTurn(t, { code: 'follow_up' }, prompt)
    })
    this.changed()
    if (started) await this.launch(started, prompt)
    return this.require(id)
  }

  /** True while the CLI of this task's conversation may still be open. Never closes or types into it. */
  busy(t: TaskRecord): boolean {
    return this.deps.providers[t.provider].busy?.(t) === true
  }

  /**
   * Why a stopped task has no follow-up button, in words the panel can say: the CLI is still open, or no id was
   * printed when it closed. Undefined when there is nothing to say.
   */
  followUpNote(t: TaskRecord): 'close_cli' | 'no_id' | undefined {
    // Only a stopped turn, or an unsent follow-up of one: a running or waiting CLI is working, and the owner must not be told to close it.
    const code = t.evidence.at(-1)?.code
    if (t.provider !== 'antigravity' || t.status !== 'unknown' || (code !== 'agy_stopped' && code !== 'follow_up_not_sent')) return undefined
    // A reopened CLI counts first: it is still open even when the id is on record.
    if (this.busy(t)) return 'close_cli'
    if (canContinue(t)) return undefined
    return 'no_id'
  }

  /** The person asked to look now. Returns what was seen, also when it changes nothing. */
  async check(id: string): Promise<{ task: TaskRecord; seen?: Reason }> {
    const t = this.require(id)
    if (t.status === 'pending') return { task: t }
    const seen = await this.observe(id, true)
    return { task: this.require(id), ...(seen ? { seen: presentable(seen) } : {}) }
  }

  /** Reads one task from its vendor signal and stores any change. */
  async observe(id: string, manual = false): Promise<Observation | undefined> {
    // A press joins the look that is running. Only when that brought nothing does it start its own.
    for (let busy = this.looking.get(id); busy; busy = this.looking.get(id)) {
      const seen = await busy
      if (seen || !manual) return seen
    }
    const look = this.look(id, manual).finally(() => this.looking.delete(id))
    this.looking.set(id, look)
    return look
  }

  private async look(id: string, manual: boolean): Promise<Observation | undefined> {
    const before = this.get(id)
    if (!before || before.status === 'pending') return undefined
    this.noticePause()
    this.lookedAt.set(id, this.now())
    /** The record as it is now, unless a follow-up has started: what is seen belongs to an older turn then. */
    const current = (): TaskRecord | undefined => {
      const cur = this.get(id)
      return cur && cur.runDir === before.runDir && cur.status !== 'pending' ? cur : undefined
    }
    const save = async (patch: Partial<TaskRecord>): Promise<void> => {
      await this.deps.store.mutate(() => {
        const cur = current()
        if (!cur) throw new Error('the task has changed')
        this.deps.store.put({ ...cur, ...patch })
      })
      this.changed()
    }
    const found = await this.deps.providers[before.provider].observe(before, { manual, awakeSince: this.awakeSince, save }).catch((err: unknown) => {
      if (err instanceof StorageError) throw err
      // A provider that cannot read its state leaves the task as it is; it never guesses.
      return undefined
    })
    if (!found) return undefined
    const seen = before.turns > 1 && found.status === 'failed' && NOT_SENT.has(found.code) ? unsentFollowUp(before, found) : found
    const stored = await this.deps.store.mutate(() => {
      const cur = current()
      if (!cur) return undefined
      const patch = { ...seen.patch, ...(seen.patch?.lastReply !== undefined ? { replyTurn: cur.turns } : {}) }
      const reason = cur.evidence.at(-1)
      const last = reason?.code
      if (seen.aside || (seen.status !== cur.status && !canTransition(cur.status, seen.status, seen.code))) {
        const facts = whateverTheStatus(patch)
        if (!differs(cur, facts)) return undefined
        const next = { ...cur, ...facts }
        this.deps.store.put(next)
        return { next, news: false }
      }
      if (seen.status !== cur.status) {
        const next = transition(cur, seen.status, seen, this.now(), patch)
        this.deps.store.put(next)
        // A question that was told when it began is not told again when the checks end on it.
        const told = cur.status === 'needs_input' && seen.code === 'claude_question' && presentable(seen).detail === reason?.detail
        return { next, news: !told }
      }
      // One question can follow another: what is shown is the one that waits now.
      const asksElse = seen.status === 'needs_input' && seen.detail !== undefined && presentable(seen).detail !== reason?.detail
      const sameReason = last === seen.code && !asksElse
      if (sameReason && !differs(cur, patch)) return undefined
      const next = { ...(sameReason ? cur : withReason(cur, cur.status, seen, this.now())), ...patch }
      this.deps.store.put(next)
      // In a terminal the person sees the next question. In the cloud nobody does.
      const asksAgain = asksElse && seen.code === 'claude_question' && reason?.detail !== undefined
      // Unknown until now, but looked at again by the plugin. From now on somebody has to look.
      const found = seen.status === 'unknown' && seen.code === 'claude_question' && last !== 'claude_question'
      return { next, news: asksAgain || found || (LOOK_YOURSELF.has(seen.code) && last !== undefined && !LOOK_YOURSELF.has(last)) }
    })
    if (!stored) return seen
    if (stored.news) this.announce(stored.next)
    this.changed()
    return seen
  }

  /** Looks at every task whose state can still change by itself. Then waiting ones start in free slots. */
  async tick(): Promise<void> {
    this.noticePause()
    for (const [id, save] of [...this.unsaved]) await this.settle(id, save)
    const now = this.now()
    const due = this.list().filter((t) => {
      // One that is being looked at can take minutes (a Claude check). Nobody waits for it.
      if (t.status === 'pending' || this.looking.has(t.id)) return false
      if (this.isFollowed(t)) return true
      return t.status === 'unknown' && now - t.updatedAt < UNKNOWN_FOR_MS && since(this.lookedAt.get(t.id) ?? 0, now) >= UNKNOWN_EVERY_MS
    })
    await Promise.all(due.map((t) => this.observe(t.id)))
    await this.pump()
  }

  private noticePause(): void {
    const now = this.now()
    if (since(this.lastLook, now) > PAUSE_MS) this.awakeSince = now
    this.lastLook = now
  }

  /** Shows the task's terminal, or resumes its conversation in a new one. Two windows that ask at once get the same. */
  open(id: string): Promise<OpenResult> {
    const opening = this.opening.get(id) ?? this.openOnce(id).finally(() => this.opening.delete(id))
    this.opening.set(id, opening)
    return opening
  }

  private async openOnce(id: string): Promise<OpenResult> {
    // Without what could not be saved before, the record names an older terminal.
    const unsaved = this.unsaved.get(id)
    if (unsaved) await this.settle(id, unsaved)
    const t = this.require(id)
    const provider = this.deps.providers[t.provider]
    if (!provider.open) return 'nothing'
    const { result, patch } = await provider.open(t)
    if (patch) {
      const save = async (): Promise<void> => {
        await this.deps.store.mutate(() => {
          const cur = this.get(id)
          if (cur) this.deps.store.put({ ...cur, ...patch })
        })
        this.changed()
      }
      // The terminal is there, whether Orca can save that now or at the next look.
      await this.settle(id, save).catch(() => undefined)
    }
    return result
  }

  /**
   * Removes the local record and files only. The cloud task may keep running, and `warned` means that the
   * person has read so. `draft`: they discard a draft, and were asked nothing. What the panel shows can be
   * older than the task: that draft can have been sent since, and have its answer.
   */
  async forget(id: string, { warned = false, draft = false }: { warned?: boolean; draft?: boolean } = {}): Promise<void> {
    const gone = await this.deps.store.mutate(() => {
      const t = this.get(id)
      if (!t) return undefined
      if (draft ? t.status !== 'pending' || t.queued : !warned && mayRun(t.status)) throw new ServiceError('task_changed')
      this.deps.store.remove(id)
      return t
    })
    if (gone) {
      const provider = this.deps.providers[gone.provider]
      if (!provider.withdraw(gone)) provider.abandon?.(gone)
    }
    this.changed()
    // The task is removed. What cannot be deleted now goes with the next clean-up.
    await this.cleanRemoved().catch(() => undefined)
  }

  /**
   * Deletes the files of removed tasks, and of tasks that ended before `olderThan`; those keep their
   * entry in the list. What is still in use, or still needed to ask how a task went, stays until the next time.
   */
  async cleanUp(olderThan: number): Promise<void> {
    await this.cleanRemoved()
    for (const { id } of this.list()) {
      const t = this.get(id)
      if (!t || t.runDir === undefined || t.status === 'pending' || this.isFollowed(t) || t.updatedAt >= olderThan) continue
      if (this.deps.providers[t.provider].needsFiles?.(t)) continue
      if (!this.deps.removeFiles?.(id)) continue
      await this.deps.store.mutate(() => {
        const cur = this.get(id)
        // A follow-up may have made a new folder in the meantime.
        if (cur && cur.runDir === t.runDir) this.deps.store.put({ ...cur, runDir: undefined })
      })
    }
  }

  private async cleanRemoved(): Promise<void> {
    for (const id of this.deps.store.removed()) {
      if (this.deps.removeFiles?.(id)) await this.deps.store.filesDeleted(id)
    }
  }

  /**
   * After a restart, before anything else. A turn that was being started is not started again: its text is
   * taken back and it becomes unknown. If the launcher did take the text before, the next look finds its records.
   */
  async reconcile({ panelOnly = false }: { panelOnly?: boolean } = {}): Promise<void> {
    await this.deps.store.mutate(() => {
      for (const t of this.list()) {
        if (panelOnly && !t.panel && t.status === 'pending' && t.queued) {
          this.deps.store.put({ ...t, queued: false, updatedAt: this.now() })
          continue
        }
        if (t.status !== 'starting') continue
        const unsent = this.deps.providers[t.provider].withdraw(t)
        const found: Observation =
          unsent && t.turns > 1 ? unsentFollowUp(t, { code: 'restart_unsent' }) : { status: 'unknown', code: unsent ? 'restart_unsent' : 'restart_unconfirmed' }
        this.deps.store.put(transition(t, found.status, found, this.now()))
      }
    })
    this.changed()
  }

  // A failed write rolls the store back. Keep the affected ids until a later write succeeds,
  // even if the person has already re-enabled the provider by then.
  private readonly revoked = new Set<string>()

  async revokeQueued(providers: readonly ProviderId[]): Promise<void> {
    const cleared = await this.deps.store.mutate(() => {
      const ids: string[] = []
      for (const t of this.list()) {
        if (t.status !== 'pending' || !t.queued || !(providers.includes(t.provider) || this.revoked.has(t.id))) continue
        this.revoked.add(t.id)
        this.deps.store.put({ ...t, queued: false, ...(t.panel ? { queueRevoked: true as const } : {}), updatedAt: this.now() })
        ids.push(t.id)
      }
      return ids
    })
    for (const id of cleared) this.revoked.delete(id)
    if (cleared.length) this.changed()
  }

  /** Revocation is independent of capacity and queue order. */
  private async pump(): Promise<void> {
    for (let guard = 0; guard < 50; guard++) {
      if (!this.list().some((t) => t.queued)) return
      const options = await this.deps.options(true)
      const disabled = PROVIDERS.filter(p => !options.enabled[p])
      if (disabled.length || this.revoked.size) await this.revokeQueued(disabled)
      const next = await this.deps.store.mutate(() => {
        const q = nextQueued(this.list(), options.maxLive)
        if (!q || !options.enabled[q.provider] || this.revoked.has(q.id)) return undefined
        return this.beginTurn(q, { code: 'slot_free' })
      })
      if (!next) return
      this.changed()
      await this.launch(next, next.prompt)
    }
  }

  /** Its state can change by itself, and the plugin finds out. */
  private isFollowed(t: TaskRecord): boolean {
    return isLive(t.status) || this.deps.providers[t.provider].watches?.(t) === true
  }

  /**
   * Marks the next turn as starting, together with everything a restart needs to recognise it. One
   * write: a crash can never leave the new turn pointing at the files of the previous one.
   */
  private beginTurn(t: TaskRecord, reason: Reason, followUp?: string): TaskRecord {
    const turn = t.turns + 1
    const next = transition(t, 'starting', reason, this.now(), {
      ...this.deps.providers[t.provider].prepare(t, turn),
      turns: turn,
      followUp,
      startedAt: this.now(),
      terminalId: undefined,
      checks: undefined
    })
    this.deps.store.put(next)
    return next
  }

  /** Runs once per turn, only after beginTurn() was saved. */
  private async launch(task: TaskRecord, prompt: string): Promise<void> {
    const provider = this.deps.providers[task.provider]
    let started: Partial<TaskRecord> = {}
    let ended: Observation | undefined
    let unsent = false
    try {
      if (task.panel) {
        try {
          if (!this.deps.beforePanelLaunch) throw Error('No panel host')
          await this.deps.beforePanelLaunch(task)
        } catch (err) {
          const code = err instanceof ServiceError && (err.code === 'project_changed' || err.code === 'project_branch' || err.code === 'project_unreadable') ? err.code : 'launch_failed'
          throw new LaunchError({ code }, true)
        }
      }
      started = await provider.launch(task, prompt)
    } catch (err) {
      const reason: Reason =
        err instanceof LaunchError ? err.reason : { code: 'launch_failed', detail: String((err as Error)?.message ?? err) }
      unsent = provider.withdraw(task) || (err instanceof LaunchError && err.nothingStarted)
      if (!unsent) ended = { status: 'unknown', code: 'launch_unclear', detail: reason.detail }
      else ended = task.turns > 1 ? unsentFollowUp(task, reason) : { status: 'failed', ...reason }
    }
    const save = async (): Promise<void> => {
      const next = await this.deps.store.mutate(() => {
        const cur = this.get(task.id)
        if (!cur || cur.runDir !== task.runDir) return undefined
        if (ended ? cur.status !== 'starting' : !differs(cur, started)) return undefined
        const saved = ended ? transition(cur, ended.status, ended, this.now()) : { ...cur, ...started }
        this.deps.store.put(saved)
        return saved
      })
      if (next && ended) this.announce(next)
      this.changed()
    }
    await this.settle(task.id, save).catch((err: unknown) => {
      // "Nothing was started" is what the person reads when Orca could not save. Here that has to be proven.
      throw unsent ? err : new ServiceError('launch_unsaved')
    })
  }

  private async settle(id: string, save: () => Promise<void>): Promise<void> {
    this.unsaved.delete(id)
    await save().catch((err: unknown) => {
      this.unsaved.set(id, save)
      throw err
    })
  }

  /** Nothing starts whose result could not be stored: unknown tasks are not dropped to make room. */
  private refuseWhenFull(): void {
    if (this.deps.store.full()) throw new ServiceError('too_many')
  }

  private announce(task: TaskRecord): void {
    const { status } = task
    const code = task.evidence.at(-1)!.code
    // An open question is something the person has to look at, as the checks have ended.
    const look = status === 'unknown' && (LOOK_YOURSELF.has(code) || code === 'claude_question')
    if (look || status === 'done' || status === 'failed' || status === 'needs_input') this.deps.notify?.(task)
  }

  private require(id: string): TaskRecord {
    const t = this.get(id)
    if (!t) throw new ServiceError('not_found')
    return t
  }

  private changed(): void {
    this.deps.changed?.()
  }
}

/** Where the cloud task can be found, and what a look at it has cost, is true whatever its status is. */
function whateverTheStatus({ cloudId, link, checks }: Partial<TaskRecord>): Partial<TaskRecord> {
  return { ...(cloudId !== undefined ? { cloudId } : {}), ...(link !== undefined ? { link } : {}), ...(checks !== undefined ? { checks } : {}) }
}

function differs(task: TaskRecord, patch: Partial<TaskRecord>): boolean {
  return Object.entries(patch).some(([k, v]) => JSON.stringify(task[k as keyof TaskRecord]) !== JSON.stringify(v))
}
