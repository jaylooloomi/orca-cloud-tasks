// The plugin's worker: connects the TaskService to Orca and answers the panel. The rules are in
// src/core; this file only adapts Orca's API to them.
import { AgentFeed } from './agent-feed'
import { serveStarts } from './agent-starts'
import { AgentDraftSlot } from './agent-draft'
import { publishResults } from './agent-result'
import { isLive } from './core/state'
import { homedir } from 'node:os'
import { join } from 'node:path'
import type { JsonValue, OrcaWorkerApi } from 'orca/worker'
import { isSafeCloudId } from './core/codex-jsonl'
import { parseSent, repositoryOf, type ProjectPreview } from './core/project'
import { withDigest } from './core/project-digest'
import { clampMaxLive, liveCount } from './core/scheduler'
import { INVALID_ENVIRONMENT, ServiceError, TaskService, type ErrorCode, type Options } from './core/service'
import { Settings, SettingsError, type Values } from './core/settings'
import { StorageError, TaskStore, type KeyValue } from './core/store'
import { plain, type ProviderId, type TaskWorkspace } from './core/types'
import { NOT_SENT } from './core/unknown'
import { detailOf, rowOf, type TaskRow } from './core/view'
import { langOf, statusText, ui, worker as text, type Lang } from './i18n'
import type { Answer, WorkspaceRow } from './protocol'
import { AntigravityProvider } from './providers/antigravity'
import { ClaudeProvider } from './providers/claude'
import { ClaudeChecks } from './providers/claude-check'
import { cliSource } from './providers/clis'
import { Checkouts } from './providers/checkout'
import { CodexProvider } from './providers/codex'
import { GitHub, GitHubError } from './providers/github'
import { RunFolders } from './providers/runs'
import { interruptByEscape } from './providers/stop'
import { hasNode, type TerminalPort } from './providers/terminal'

const TICK_MS = 5_000
const CLEAN_UP_MS = 60 * 60_000
const DAY_MS = 24 * 60 * 60_000
const STATUS_ITEM = 'tasks'
const LOCALE_KEY = 'locale'

let stop: (() => void) | undefined

export function deactivate(): void {
  stop?.()
  stop = undefined
}

/** Does the work for the first caller only. When it fails, the next caller tries again. */
function once(work: () => Promise<void>): () => Promise<void> {
  let done: Promise<void> | undefined
  return () =>
    (done ??= work().catch((err: unknown) => {
      done = undefined
      throw err
    }))
}

export default function activate(orca: OrcaWorkerApi): void {
  const problems = new Map<string, string>()
  /** For work nobody waits for. An unhandled rejection would end the worker. A lasting problem is logged once. */
  const background = (what: string, work: Promise<unknown>): void => {
    work.then(
      () => problems.delete(what),
      (err: unknown) => {
        const line = `${what} failed: ${String((err as Error)?.message ?? err)}`
        if (problems.get(what) !== line) orca.log(line)
        problems.set(what, line)
      }
    )
  }
  const storage: KeyValue = {
    get: (key) => orca.storage.get(key),
    set: (key, value) => orca.storage.set(key, value as JsonValue),
    delete: (key) => orca.storage.delete(key),
    keys: () => orca.storage.keys()
  }
  const store = new TaskStore(storage)
  const settings = new Settings({ get: () => orca.settings.get(), set: (key, value) => orca.settings.set(key, value) }, storage)
  const personal = async (sure = false): Promise<Values> => (sure ? settings.sure() : (await settings.known()).values)
  const port: TerminalPort = {
    create: async (input) => (await orca.host.call('terminal.create', input)).terminalId,
    read: (terminalId, maxLines) =>
      orca.host.call('terminal.read', { terminalId, maxLines }).then((r) => r.lines, () => undefined),
    focus: (terminalId) => orca.host.call('terminal.focus', { terminalId }).then((r) => r.focused, () => false),
    send: (terminalId, text) => orca.host.call('terminal.sendText', { terminalId, text }).then((r) => r.accepted, () => false)
  }
  let lang: Lang = 'en'
  const clis = cliSource()
  const runs = new RunFolders(join(homedir(), '.orca-cloud-tasks'), clis)
  const claudeChecks = new ClaudeChecks(clis)

  // Stand-in hosts must never use the desktop's agent files. Only the isolated
  // worker test explicitly puts its mock home inside the CLI fence.
  // A failing helper is logged once for each kind of failure, and nothing is logged while it works.
  let helperFailure: string | undefined
  const helper = (kind: string | undefined): void => {
    if (kind === helperFailure) return
    helperFailure = kind
    if (kind !== undefined) orca.log(`Cloud Tasks background helper stopped: ${kind}`)
  }
  const feed = clis === 'installed' || clis.within === homedir() ? new AgentFeed(homedir(), helper) : undefined
  const drafts = feed && new AgentDraftSlot(homedir())
  let lastDraft: string | undefined
  let dispatchingDraft = false
  const pendingDraft = () => {
    try {
      const draft = drafts?.peek()
      if (!draft) return
      const key = 'panel:agent-' + draft.id
      if (store.retiredPanelKey(key) || service.list().some(t => t.panel && t.idempotencyKey === key && (t.turns > 0 || t.queued || t.queueRevoked))) {
        drafts?.finish(draft.id)
        return
      }
      return draft
    } catch { return undefined }
  }
  let external: TaskRow[] = []
  let stopped = false
  let generation = 0
  let initialized = false
  const activeAgentCount = () => external.filter(t => isLive(t.status)).length
  const shared = new Set<string>()
  let resultsAllowed = false
  let codexAllowed = false
  const syncResults = (): string[] => {
    if (!feed || stopped || !resultsAllowed) return []
    try { return publishResults(homedir(), service.list(), shared) }
    catch { orca.log('Chat result sync unavailable'); return [] }
  }
  const syncFeed = async () => {
    if (!feed || stopped) return
    const revision = ++generation
    const values = await settings.sure().catch(() => undefined)
    if (stopped || revision !== generation) return
    const policy = optionsOf(values ?? {})
    const valid = values && ['codexEnabled', 'claudeEnabled', 'antigravityEnabled', 'claudeAutoCheck']
      .every(key => !(key in values) || typeof values[key] === 'boolean') &&
      (!('maxLive' in values) || values.maxLive === policy.maxLive)
    const enabled = valid ? policy.enabled : { codex: false, claude: false, antigravity: false }
    resultsAllowed = !!valid
    codexAllowed = enabled.codex
    feed.publish({ enabled, maxLive: policy.maxLive, autoCheck: !!valid && checksBySelf(values), results: syncResults() }, liveCount(service.list()))
    const rows = feed.rows(Date.now(), !!valid && clis === 'installed').filter(row => !service.get(row.id))
    const previous = new Map(external.map(row => [row.id, row]))
    const nextDraft = pendingDraft()?.id
    const different = lastDraft !== nextDraft || JSON.stringify(rows) !== JSON.stringify(external)
    lastDraft = nextDraft
    external = rows
    if (different) changed()
    if (initialized && different && values && values.notifications !== false) {
      const updates = rows.filter(row => {
        const old = previous.get(row.id)
        return old && old.provider === row.provider && old.createdAt === row.createdAt &&
          old.status !== row.status && row.updatedAt >= old.updatedAt &&
          ['needs_input', 'done', 'unknown', 'failed'].includes(row.status)
      })
      // At most one notification per scan, and none on initial discovery.
      const first = updates[0]
      if (first) background('agent notice', orca.host.call('notifications.show', {
        title: 'Cloud Tasks', body: updates.length === 1
          ? first.shortTitle + ' · ' + statusText(lang, first.status, false, first.stoppedAnswer)
          : counts().summary
      }))
    }
    initialized = true
  }

  /** The panel reads again, and the status bar follows. */
  const changed = (): void => {
    if (feed && initialized) {
      try { feed.setResults(syncResults()) }
      catch { orca.log('Chat result update unavailable') }
      try { feed.setPanelLive(liveCount(service.list())) }
      catch { orca.log('Cannot synchronize panel capacity') }
    }
    orca.panels.post('tasks.changed', { live: liveCount(service.list()) + activeAgentCount() })
    showCount()
  }
  const programs = () => ({ neutral: runs.ensureNeutral(), env: process.env })
  const github = new GitHub(programs)
  const checkouts = new Checkouts(runs.base, programs)
  /** What GitHub says now about a repository that the person picked, or why it cannot be used. */
  const projectNow = async (repository: string): Promise<ProjectPreview> => {
    try {
      return withDigest(await github.facts(repository))
    } catch (err) {
      throw err instanceof GitHubError ? new ServiceError(err.code) : err
    }
  }
  const service = new TaskService({
    store,
    beforePanelLaunch: async (task) => {
      // First, because it takes seconds: what the person switches off meanwhile is seen below.
      if (task.project) {
        const { repository, branch, digest } = task.project
        if (task.provider !== 'claude' || task.workspace.path !== checkouts.pathOf(repository)) throw new ServiceError('task_changed')
        // Read again: it can have waited in the queue. Another repository or branch than the person saw is not used.
        const refused = (err: unknown): never => {
          const code = err instanceof ServiceError || err instanceof GitHubError ? err.code : undefined
          throw new ServiceError(code === 'project_branch' ? code : 'project_unreadable')
        }
        const now = await projectNow(repository).catch(refused)
        if (now.digest !== digest) throw new ServiceError('project_changed')
        await checkouts.prepare(repository, branch, await github.signedIn()).catch(refused)
      }
      if (task.provider !== 'codex') {
        const { rows } = await localWorkspaces(orca)
        if (!rows.some(w => w.id === task.workspace.id)) throw new ServiceError('no_workspace')
      }
      const values = await personal(true)
      if (feed) {
        const live = liveCount(service.list())
        feed.setPanelLive(live)
        if (feed.agentLive() + live > optionsOf(values).maxLive) throw new ServiceError('busy')
      }
      if (stopped || !optionsOf(values).enabled[task.provider] || task.environment) throw new ServiceError('task_changed')
      if (!task.project && task.workspace.path !== runs.panelDirectory()) throw new ServiceError('task_changed')
    },
    providers: {
      codex: new CodexProvider({ runs }),
      claude: new ClaudeProvider({ runs, port, autoCheck: async (sure) => checksBySelf(await personal(sure)), check: claudeChecks.run, log: (line) => orca.log(line) }),
      antigravity: new AntigravityProvider({ runs, port })
    },
    options: async (sure) => {
      const options = optionsOf(await personal(sure))
      if (feed && sure) {
        try { options.maxLive = Math.max(0, options.maxLive - feed.agentLive()) }
        catch { throw new ServiceError('busy') }
      }
      return options
    },
    removeFiles: (id) => runs.removeTask(id),
    changed,
    notify: (task) => {
      // Before the settings have been read once, nobody knows whether the person wants any.
      const wanted = settings.read().then((s) => s !== undefined && s.notifications !== false)
      background('notification', wanted.then((yes) => (yes ? orca.host.call('notifications.show', text.notice(lang, task)) : undefined)))
    }
  })

  const counts = () => {
    const tasks = service.list()
    const waiting = tasks.filter((t) => t.status === 'needs_input')
    const live = liveCount(tasks) + activeAgentCount()
    const waitingCount = waiting.length + external.filter(t => t.status === 'needs_input').length
    return { live, waiting, waitingCount, summary: text.summary(lang, live, waitingCount, [...tasks, ...external].filter((t) => t.queued).length) }
  }
  let shown = ''
  /** The status bar item. Having one also makes Orca keep this worker running while it is enabled. */
  const showCount = (): void => {
    const { live, waitingCount, summary } = counts()
    const update = {
      id: STATUS_ITEM,
      text: text.bar(lang, live, waitingCount),
      tone: waitingCount > 0 ? ('warning' as const) : live > 0 ? ('accent' as const) : ('neutral' as const),
      tooltip: text.named(lang, summary)
    }
    if (shown === JSON.stringify(update)) return
    const sent = shown = JSON.stringify(update)
    // One that Orca refused is not on the screen, so the next look sends it again.
    background('status bar', orca.host.call('statusBar.update', update).catch((err: unknown) => {
      if (shown === sent) shown = ''
      throw err
    }))
  }
  /**
   * A press on that item. Orca shows the returned text in its settings only. So this shows the terminal of
   * the one task that waits for an answer there, or tells in a notice how things are.
   */
  orca.commands.register('cloud-tasks.status', async () => {
    let body: string
    try {
      await listed()
      const { waiting, waitingCount, summary } = counts()
      body = summary
      const [task, ...more] = waiting
      const inTerminal = waitingCount === 1 && task !== undefined && more.length === 0 && task.link === undefined
      if (inTerminal && task.panel && task.terminalId && await port.focus(task.terminalId)) return text.named(lang, body)
    } catch {
      body = ui(lang, 'loadFailed')
    }
    await orca.host.call('notifications.show', { title: 'Cloud Tasks', body })
    return text.named(lang, body)
  })

  const cleanUp = async (): Promise<void> => {
    const { retentionDays: days } = await personal(true)
    await service.cleanUp(Date.now() - (typeof days === 'number' && days >= 1 ? days : 7) * DAY_MS)
  }

  const loaded = once(async () => {
    await store.load()
    lang = langOf(await orca.storage.get(LOCALE_KEY))
    if (store.droppedOnLoad > 0) orca.log(`${store.droppedOnLoad} stored records were not readable and were left alone`)
    changed()
  })
  /** Needed before anything is changed or started: it settles what the worker before this one was starting. */
  const ready = once(async () => {
    await loaded()
    await syncFeed().catch(() => orca.log('Agent status unavailable'))
    await service.reconcile({ panelOnly: true })
  })
  /** The list can be shown also while Orca cannot save. */
  const listed = (): Promise<void> => ready().catch(loaded)

  /** The panel was told that the settings cannot be read. It asks again only when it hears of something. */
  let toldUnread = false
  const tellWhenRead = async (): Promise<void> => {
    if (!toldUnread || !(await settings.known()).sure) return
    toldUnread = false
    changed()
  }
  /** The Git folders of project tasks go when no start can need them and they are ten minutes old. */
  const sweep = (): void => checkouts.sweep(new Set(service.list()
    .filter((t) => t.project && !t.cloudId && (t.status === 'pending' || isLive(t.status))).map((t) => t.workspace.path)))
  // Not awaited by the panel: a look can take minutes, when several Claude checks are due.
  const look = (): void => background('look', ready().then(showCount).then(tellWhenRead).then(() => service.tick()).then(sweep))
  const clean = (): void => background('clean-up', ready().then(cleanUp))
  look()
  clean()
  orca.settings.onDidChange(({ key }) => {
    // Reading can write the mark. To read again for that would never end while the mark does not come back.
    if (!settings.changed(key)) return
    resultsAllowed = false
    codexAllowed = false
    // The event has only a key. A quick off/on may already read as enabled, so invalidate
    // the previous queue grant for that provider on either edge, without waiting for a slot.
    const provider = (['codex', 'claude', 'antigravity'] as const).find(p => key === p + 'Enabled')
    if (provider) background('revoke queue', loaded().then(() => service.revokeQueued([provider])))
    // Read at once: Orca can be closed before anything else asks, and then the news is forgotten.
    if (feed) background('lease', syncFeed())
    background('settings', loaded().then(() => settings.read()).then(changed))
  })
  const stopStarts = feed && serveStarts(join(homedir(), '.orca-cloud-tasks', 'agent-v1'), { enabled: () => codexAllowed })
  const pulse = feed && setInterval(() => background('lease', syncFeed()), 10_000)
  const ticker = setInterval(look, TICK_MS)
  const cleaner = setInterval(clean, CLEAN_UP_MS)
  stop = () => {
    stopped = true
    if (pulse) clearInterval(pulse)
    feed?.stop()
    stopStarts?.()
    clearInterval(ticker)
    clearInterval(cleaner)
    claudeChecks.stop()
  }

  /** Orca passes only its own error codes to a panel, so failures are part of the answer. */
  const answer = async <T extends object>(what: string, work: () => Promise<T>): Promise<Answer<T>> => {
    try {
      await ready()
      return { ok: true, ...(await work()) }
    } catch (err) {
      const code: ErrorCode =
        err instanceof ServiceError ? err.code : err instanceof StorageError ? 'storage_failed' : err instanceof SettingsError ? 'settings_unread' : 'internal'
      if (!(err instanceof ServiceError)) orca.log(`${what} failed: ${String((err as Error)?.message ?? err)}`)
      return { ok: false, code }
    }
  }

  orca.panels.handle('tasks.list', async (input) => {
    await listed()
    const wanted = langOf(input?.locale)
    if (wanted !== lang) {
      lang = wanted
      background('language', orca.storage.set(LOCALE_KEY, wanted))
      showCount()
    }
    const { values, sure } = await settings.known()
    toldUnread = !sure
    const o = optionsOf(values)
    const environment = o.environment === INVALID_ENVIRONMENT ? undefined : o.environment
    const tasks = service.list()
    const draftId = sure && store.droppedOnLoad === 0 ? pendingDraft()?.id : undefined
    return {
      ...(draftId ? { draftId } : {}),
      tasks: plain([...tasks.map(rowOf), ...external]),
      unreadable: store.droppedOnLoad,
      live: liveCount(tasks) + activeAgentCount(),
      maxLive: o.maxLive,
      enabled: o.enabled,
      environment: o.environment === INVALID_ENVIRONMENT ? { state: 'invalid' as const } : environment ? { state: 'set' as const, id: environment } : { state: 'none' as const },
      autoCheck: checksBySelf(values),
      settingsRead: sure,
      node: hasNode()
    }
  })
  orca.panels.handle('tasks.get', async (input) => {
    await listed()
    const task = service.get(idOf(input))
    const { environment } = optionsOf(await personal())
    if (!task) return { task: null }
    const detail = detailOf(task, environment === INVALID_ENVIRONMENT ? undefined : environment)
    if (task.panel && task.queueRevoked && task.status === 'pending' && !task.queued) detail.canRestore = true
    const note = service.followUpNote(task)
    if (note) detail.followUpNote = note
    // While its CLI may still be open, no follow-up is offered: the service would refuse it (cli_open).
    if (note === 'close_cli') detail.can = { ...detail.can, followUp: false }
    if (task.panel && task.turns === 1 && task.status === 'failed' && detail.reason &&
        NOT_SENT.has(detail.reason.code)) detail.canRestore = true
    return { task: plain(detail) }

  })
  orca.panels.handle('workspaces.list', async () => {
    const { rows, hidden } = await localWorkspaces(orca)
    const focused = await orca.host.call('workspace.readContext').catch(() => null)
    const focusedId = focused?.workspaceId !== undefined && rows.some((w) => w.id === focused.workspaceId) ? focused.workspaceId : null
    return { workspaces: rows.map(({ id, name, detail }) => ({ id, name, detail })), focusedId, hidden }
  })
  orca.panels.handle('tasks.agentDraft', async input => {
    await ready()
    const draft = pendingDraft()
    if (!draft || input?.id !== draft.id || !(await settings.known()).sure) return { draft: null }
    const { returnRoute, ...fields } = draft
    return { draft: returnRoute ? { ...fields, shareWith: returnRoute.slice(0, 12) } : fields }
  })
  orca.panels.handle('tasks.discardDraft', input => answer('discard draft', async () => {
    if (dispatchingDraft || !drafts?.finish(input?.id)) throw new ServiceError('task_changed')
    changed()
    return {}
  }))
  // Both only read. Asked for by the open picker, never by an agent: agents do not reach panel requests.
  const mayPick = async (provider: unknown): Promise<void> => {
    if (provider !== 'claude') throw new ServiceError('project_not_supported')
    if (!optionsOf(await personal(true)).enabled.claude) throw new ServiceError('service_disabled')
  }
  orca.panels.handle('projects.list', () => answer('project list', async () => {
    await mayPick('claude')
    return plain(await github.list(async () => (await localWorkspaces(orca)).rows.map((w) => w.path)))
  }))
  orca.panels.handle('projects.preview', (input) => answer('project preview', async () => {
    await mayPick(input?.provider)
    const repository = repositoryOf(typeof input?.repository === 'string' ? input.repository : undefined)
    if (!repository) throw new ServiceError('project_not_found')
    return { preview: plain(await projectNow(repository)) }
  }))
  orca.panels.handle('tasks.receipt', async input => {
    await listed()
    const id = typeof input?.key === 'string' && /^[a-zA-Z0-9_-]{16,64}$/.test(input.key)
      ? service.list().find(t => t.panel && t.idempotencyKey === 'panel:' + input.key && (t.queued || t.turns > 0))?.id
      : undefined
    return { id: id ?? null }
  })
  orca.panels.handle('tasks.dispatch', (input) =>
    answer('dispatch', async () => {
      if (!input || typeof input.key !== 'string' || !/^[a-zA-Z0-9_-]{16,64}$/.test(input.key) ||
          Object.keys(input).some(k => !['provider', 'prompt', 'key', 'shareWith', 'project'].includes(k))) throw new ServiceError('task_changed')
      const sent = input.project === undefined ? undefined : parseSent(input.project)
      // Only the person picks a project. An agent's draft never carries one, whatever the request says.
      if (input.project !== undefined && (!sent || input.key.startsWith('agent-') || input.shareWith !== undefined)) throw new ServiceError('task_changed')
      const key = 'panel:' + input.key
      const prompt = typeof input.prompt === 'string' ? input.prompt.trim() : ''
      const existing = service.list().find(t => t.panel && t.idempotencyKey === key)
      if (existing && (existing.provider !== input.provider || existing.prompt !== prompt || existing.project?.digest !== sent?.digest)) throw new ServiceError('task_changed')
      if (existing && (existing.status !== 'pending' || existing.queued)) return { id: existing.id }
      const provider = input.provider as ProviderId
      if (!Object.hasOwn(optionsOf({}).enabled, provider)) throw new ServiceError('unknown_service')
      const values = await personal(true)
      if (!optionsOf(values).enabled[provider]) throw new ServiceError('service_disabled')
      let project: ProjectPreview | undefined
      if (sent) {
        if (provider !== 'claude') throw new ServiceError('project_not_supported')
        project = await projectNow(sent.repository)
        if (project.digest !== sent.digest) throw new ServiceError('project_changed')
      }
      // Only the host of an interactive terminal needs to be a workspace. Its project is never the CLI's cwd.
      let id = 'cloud-tasks-text'
      if (provider !== 'codex') {
        const { rows } = await localWorkspaces(orca)
        const here = existing?.workspace.id ?? (await orca.host.call('workspace.readContext').catch(() => null))?.workspaceId
        if (!here || !rows.some(w => w.id === here)) throw new ServiceError('no_workspace')
        id = here
      }
      let path: string
      try { path = runs.panelDirectory() } catch { throw new ServiceError('no_workspace') }
      const draftId = input.key.startsWith('agent-') ? input.key.slice(6) : undefined
      const source = draftId ? pendingDraft() : undefined
      const returnRoute = source?.returnRoute
      // A stale panel that did not show sharing cannot opt in. Never route from caller input.
      if (input.shareWith !== returnRoute?.slice(0, 12)) throw new ServiceError('task_changed')
      if (draftId !== undefined) {
        if (dispatchingDraft || !draftId || source?.id !== draftId) throw new ServiceError('task_changed')
        dispatchingDraft = true
      }
      try {
        const task = await service.create({ panel: true, provider, prompt, returnRoute, idempotencyKey: key, workspace: { id, name: 'Cloud Tasks', path: project ? checkouts.pathOf(project.repository) : path }, ...(project ? { project } : {}) })
        await service.confirm(task.id, { sidebarRetry: true })
        if (draftId) {
          // An accepted task is authoritative even if local cleanup needs a later retry.
          try { drafts?.finish(draftId) } catch { orca.log('Agent draft cleanup pending') }
          changed()
        }
        return { id: task.id }
      } finally {
        if (draftId) dispatchingDraft = false
      }
    })
  )
  // A panel from a previous build can still be open during an upgrade. It must not submit a project.
  orca.panels.handle('tasks.create', async () => ({ ok: false as const, code: 'not_supported' as const }))
  orca.panels.handle('tasks.confirm', async () => ({ ok: false as const, code: 'not_supported' as const }))
  orca.panels.handle('tasks.check', (input) => answer('check', async () => ({ seen: (await service.check(idOf(input))).seen ?? null })))
  orca.panels.handle('tasks.followUp', (input) =>
    answer('follow-up', async () => {
      const id = idOf(input)
      if (!service.get(id)?.panel) throw new ServiceError('not_supported')
      await service.followUp(id, typeof input?.text === 'string' ? input.text : '', Number(input?.after))
      return {}
    })
  )
  orca.panels.handle('tasks.open', input => answer('open', async () => {
    const id = idOf(input)
    if (!service.get(id)?.panel) throw new ServiceError('not_supported')
    return { result: await service.open(id) }
  }))
  orca.panels.handle('tasks.focus', input => answer('focus', async () => {
    const task = service.get(idOf(input))
    if (!task?.panel || !task.terminalId || task.turns !== input.after ||
        !await port.focus(task.terminalId)) throw new ServiceError('not_found')
    return {}
  }))
  // Only Esc in the task's own Antigravity terminal. Every other way to stop is the owner's, on the service's page.
  orca.panels.handle('tasks.stop', input => answer('stop', async () => {
    const task = service.get(idOf(input))
    if (!task?.panel) throw new ServiceError('not_supported')
    if (task.turns !== Number(input?.after)) throw new ServiceError('task_changed')
    return { sent: await interruptByEscape(port, task, task.turns) }
  }))
  orca.panels.handle('tasks.forget', (input) =>
    answer('remove', async () => (await service.forget(idOf(input), { warned: input?.warned === true, draft: input?.draft === true }), {}))
  )
}

function optionsOf(s: Values): Options {
  const environment = typeof s.codexEnvironment === 'string' ? s.codexEnvironment.trim() : ''
  return {
    maxLive: clampMaxLive(s.maxLive),
    enabled: { codex: s.codexEnabled !== false, claude: s.claudeEnabled !== false, antigravity: s.antigravityEnabled !== false },
    environment: environment === '' ? undefined : isSafeCloudId(environment) ? environment : INVALID_ENVIRONMENT
  }
}

/** Claude checks without being asked. A service that is turned off uses no quota either. */
function checksBySelf(s: Values): boolean {
  return s.claudeAutoCheck !== false && s.claudeEnabled !== false
}

function idOf(input: { id?: unknown } | undefined): string {
  if (typeof input?.id !== 'string') throw new ServiceError('not_found')
  return input.id
}

type LocalWorkspace = WorkspaceRow & TaskWorkspace

/** Tasks start on this computer, so workspaces on SSH hosts and inside WSL are left out and counted. */
async function localWorkspaces(orca: OrcaWorkerApi): Promise<{ rows: LocalWorkspace[]; hidden: number }> {
  const { workspaces } = await orca.host.call('workspace.list')
  const local = workspaces.filter((w) => (w.hostId === null || w.hostId === 'local') && !/^[\\/]{2}wsl(\.localhost|\$)[\\/]/i.test(w.path))
  return {
    rows: local.map((w) => ({
      id: w.id,
      name: w.project && w.project !== w.name ? `${w.project} / ${w.name}` : w.name,
      detail: w.path,
      path: w.path
    })),
    hidden: workspaces.length - local.length
  }
}
