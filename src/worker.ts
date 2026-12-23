// The plugin's worker: wires the core TaskService to Orca and answers the panel's requests.
// Everything that decides behaviour lives in src/core; this file only adapts Orca's API to it.
import { statSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import type { JsonValue, OrcaWorkerApi } from 'orca/worker'
import { clampMaxLive } from './core/scheduler'
import { liveCount } from './core/scheduler'
import { ServiceError, TaskService } from './core/service'
import { TaskStore, type KeyValue } from './core/store'
import { MAX_PROMPT_CHARS, type ProviderId } from './core/types'
import { CodexProvider } from './providers/codex'
import { TerminalProvider, type TerminalPort } from './providers/terminal'

const TICK_MS = 15_000

/** Thrown back to the panel with a stable code the UI can translate. */
function fail(err: unknown): never {
  if (err instanceof ServiceError) {
    throw Object.assign(new Error(err.message), { code: err.code })
  }
  throw err
}

export default function activate(orca: OrcaWorkerApi): void {
  const kv: KeyValue = {
    get: async (key) => (await orca.storage.get(key)) ?? null,
    set: (key, value) => orca.storage.set(key, value as JsonValue)
  }
  const store = new TaskStore(kv)
  const folderExists = (path: string): boolean => {
    try {
      return statSync(path).isDirectory()
    } catch {
      return false
    }
  }
  let timer: ReturnType<typeof setInterval> | undefined

  // Orca's own terminal runs the vendor CLIs; the worker only sends fixed commands (see launcher.ts).
  const terminal: TerminalPort = {
    create: async (input) => {
      const r = (await orca.host.call('terminal.create', input)) as { terminalId: string }
      return r.terminalId
    },
    read: async (terminalId, maxLines) => {
      try {
        const r = (await orca.host.call('terminal.read', { terminalId, maxLines })) as { lines: string[] }
        return r.lines
      } catch {
        return undefined
      }
    }
  }
  const launchDir = join(homedir(), '.orca-cloud-tasks', 'launch')

  const service = new TaskService({
    store,
    providers: {
      codex: new CodexProvider({ outputDir: join(homedir(), '.orca-cloud-tasks', 'runs') }),
      claude: new TerminalProvider({ id: 'claude', port: terminal, dir: launchDir }),
      antigravity: new TerminalProvider({ id: 'antigravity', port: terminal, dir: launchDir })
    },
    maxLive: async () => clampMaxLive(await orca.settings.get('maxLive')),
    folderExists,
    changed: () => {
      void orca.panels.post('tasks.changed', { count: store.list().length })
    },
    notify: (task, status) => {
      void (async () => {
        if ((await orca.settings.get('notifications')) === false) return
        const label = { done: 'finished', failed: 'failed', needs_input: 'needs your input' }[status]
        await orca.host.call('notifications.show', {
          title: `Cloud Tasks: ${task.provider} ${label}`,
          body: task.prompt.slice(0, 120)
        })
      })().catch(() => undefined)
    }
  })

  /** Re-reads live tasks every few seconds; stops when none is live, so the worker can idle. */
  const armTimer = (): void => {
    if (timer) return
    timer = setInterval(() => {
      void service.tick().then((live) => {
        if (live === 0 && timer) {
          clearInterval(timer)
          timer = undefined
        }
      })
    }, TICK_MS)
  }

  const ready = store
    .load()
    .then(() => service.reconcile())
    .then(() => {
      if (liveCount(service.list()) > 0) armTimer()
    })
  service.attach()

  orca.panels.handle('tasks.list', async () => {
    await ready
    return { tasks: service.list() as unknown as JsonValue[], maxLive: clampMaxLive(await orca.settings.get('maxLive')) }
  })

  orca.panels.handle('tasks.create', async (input) => {
    await ready
    const body = (input ?? {}) as Record<string, unknown>
    try {
      const workspaceId = body.provider === 'codex' ? undefined : await focusedWorkspaceId(orca)
      const task = await service.create({
        provider: body.provider as ProviderId,
        prompt: typeof body.prompt === 'string' ? body.prompt : '',
        cwd: typeof body.cwd === 'string' ? body.cwd.trim() : undefined,
        workspaceId,
        idempotencyKey: typeof body.key === 'string' ? body.key : `${Date.now()}`
      })
      return { task: task as unknown as JsonValue }
    } catch (err) {
      return fail(err)
    }
  })

  orca.panels.handle('tasks.confirm', async (input) => {
    await ready
    const id = idOf(input)
    try {
      armTimer()
      return { task: (await service.confirm(id)) as unknown as JsonValue }
    } catch (err) {
      return fail(err)
    }
  })

  orca.panels.handle('tasks.refresh', async (input) => {
    await ready
    try {
      const task = await service.observe(idOf(input))
      return { task: (task ?? null) as unknown as JsonValue }
    } catch (err) {
      return fail(err)
    }
  })

  orca.panels.handle('tasks.followUp', async (input) => {
    await ready
    const body = (input ?? {}) as Record<string, unknown>
    try {
      const text = typeof body.text === 'string' ? body.text.slice(0, MAX_PROMPT_CHARS + 1) : ''
      armTimer()
      return { task: (await service.followUp(idOf(input), text)) as unknown as JsonValue }
    } catch (err) {
      return fail(err)
    }
  })

  orca.panels.handle('tasks.forget', async (input) => {
    await ready
    try {
      return (await service.forget(idOf(input))) as unknown as JsonValue
    } catch (err) {
      return fail(err)
    }
  })

  orca.panels.handle('tasks.get', async (input) => {
    await ready
    return { task: (service.get(idOf(input)) ?? null) as unknown as JsonValue }
  })

}

function idOf(input: unknown): string {
  const id = (input as { id?: unknown } | null)?.id
  if (typeof id !== 'string' || id.length === 0 || id.length > 80) {
    throw Object.assign(new Error('missing task id'), { code: 'invalid_input' })
  }
  return id
}

/** The focused workspace, or undefined when none is focused (terminal providers need one). */
async function focusedWorkspaceId(orca: OrcaWorkerApi): Promise<string | undefined> {
  const context = (await orca.host.call('workspace.readContext')) as { workspaceId?: string } | null
  return context?.workspaceId
}
