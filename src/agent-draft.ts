import { lstatSync, unlinkSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { directory, read } from './agent-files'
import { isRoute } from './agent-result'
import { promptProblem } from './core/prompt'
import { PROVIDERS, type ProviderId } from './core/types'

export type AgentDraft = { id: string; provider: ProviderId; prompt: string; returnRoute?: string }
const valid = (id: unknown): id is string => typeof id === 'string' && /^[a-f0-9]{32}$/.test(id)
const MAX_AGE = 24 * 60 * 60 * 1000

/** One local suggestion. No credentials, replies, workspace selection or execution authority. */
export class AgentDraftSlot {
  private readonly root: string
  private readonly file: string

  constructor(home: string) {
    this.root = join(home, '.orca-cloud-tasks', 'agent-v1')
    this.file = join(this.root, 'draft.json')
  }

  private available(): boolean {
    return directory(dirname(this.root), false) && directory(this.root, false)
  }

  private marker(id: string): string {
    if (!valid(id)) throw Error('Invalid draft id')
    return join(this.root, 'handled-' + id)
  }

  handled(id: string): boolean {
    return this.available() && !!lstatSync(this.marker(id), { throwIfNoEntry: false })
  }

  owns(id: string): boolean {
    return this.handled(id) || this.load()?.id === id
  }

  waiting(id: string, route: string): boolean {
    try {
      const pending = this.load()
      return !!pending && pending.id === id && pending.returnRoute === route && !this.handled(id) &&
        pending.createdAt <= Date.now() && Date.now() - pending.createdAt < MAX_AGE
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') return false
      throw err
    }
  }

  private load(): (AgentDraft & { createdAt: number }) | undefined {
    if (!this.available() || !lstatSync(this.file, { throwIfNoEntry: false })) return
    const data = JSON.parse(read(this.file, 65536))
    if (!data || data.version !== 1 || !valid(data.id) || !PROVIDERS.includes(data.provider) ||
        !Number.isSafeInteger(data.createdAt) || data.createdAt <= 0 ||
        typeof data.prompt !== 'string' || data.prompt !== data.prompt.trim() ||
        promptProblem(data.provider, data.prompt) ||
        (data.returnRoute !== undefined && !isRoute(data.returnRoute)) ||
        Object.keys(data).some(k => !['id','provider','prompt','createdAt','version','returnRoute'].includes(k))) {
      throw Error('Invalid agent draft')
    }
    return data
  }

  /** The installed command holds command.lock. Only the worker removes a suggestion. */
  stage(input: AgentDraft): 'draft' | 'draft_pending' | 'draft_closed' | 'conflicting_retry' {
    if (!this.available() || !valid(input.id) || !PROVIDERS.includes(input.provider) ||
        (input.returnRoute !== undefined && !isRoute(input.returnRoute)) ||
        promptProblem(input.provider, input.prompt)) throw Error('Invalid draft')
    const pending = this.load()
    if (this.handled(input.id)) return 'draft_closed'
    if (pending) {
      if (pending.id !== input.id) return 'draft_pending'
      if (pending.createdAt > Date.now() || Date.now() - pending.createdAt >= MAX_AGE) return 'draft_closed'
      return pending.provider === input.provider && pending.prompt === input.prompt &&
        pending.returnRoute === input.returnRoute ? 'draft' : 'conflicting_retry'
    }
    writeFileSync(this.file, JSON.stringify({ version: 1, id: input.id, provider: input.provider,
      prompt: input.prompt, returnRoute: input.returnRoute, createdAt: Date.now() }), { flag: 'wx', mode: 0o600 })
    return 'draft'
  }

  peek(now = Date.now()): AgentDraft | undefined {
    const value = this.load()
    if (!value) return
    const { id, provider, prompt, createdAt } = value
    if (now < createdAt || now - createdAt >= MAX_AGE || this.handled(id)) {
      this.finish(id)
      return
    }
    return { id, provider, prompt, ...(value.returnRoute ? { returnRoute: value.returnRoute } : {}) }
  }

  finish(id: string): boolean {
    if (!valid(id) || this.load()?.id !== id) return false
    // Persist the opaque receipt before unlinking. A lost response cannot re-stage the draft.
    if (!this.handled(id)) writeFileSync(this.marker(id), '', { flag: 'wx', mode: 0o600 })
    unlinkSync(this.file)
    return true
  }
}
