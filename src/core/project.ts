// Sending a project on purpose. A sidebar task can use one saved cloud environment, or one local Git
// repository that Claude then reads from GitHub or uploads. The rules here decide what may be sent, and the
// digest is the proof that the person confirmed exactly the facts that are sent. Reading the repository is
// in providers/git.ts. Nothing here starts a process.
import { createHash } from 'node:crypto'
import { isSafeCloudId } from './codex-jsonl'

export type ProjectService = 'codex' | 'claude'

/** What the person picked in the sidebar. Nothing is picked for them. */
export type ProjectChoice =
  | { kind: 'environment'; provider: ProjectService; environment: string }
  | { kind: 'repository'; provider: 'claude'; workspaceId: string }

/** The facts that are shown and checked. `unpushed` is undefined when the branch has no upstream. */
export interface ProjectFacts {
  kind: 'environment' | 'repository'
  provider: ProjectService
  environment?: string
  workspaceId?: string
  /** owner/name of a GitHub origin. Undefined without one: Claude then uploads the repository instead. */
  github?: string
  branch?: string
  commit?: string
  unpushed?: number
}

/** Facts plus their digest. A send must bring the same digest, or the facts have changed since they were shown. */
export interface ProjectPreview extends ProjectFacts {
  digest: string
}

/** What Git said about a folder. Read without changing anything. */
export interface GitState {
  topLevel: boolean
  /** Undefined when HEAD is detached. */
  branch?: string
  /** Changed or untracked entries. Claude may upload some of them, so a changed folder is never sent. */
  changes: number
  origin?: string
  commit?: string
  unpushed?: number
}

export type ProjectProblem = 'bad_environment' | 'not_repository' | 'no_commit' | 'detached_head' | 'uncommitted_changes'

const CLAUDE_ENVIRONMENT = /^ccpool_[A-Za-z0-9_-]{1,120}$/
const GITHUB = /^(?:https:\/\/github\.com\/|ssh:\/\/git@github\.com\/|git@github\.com:)([A-Za-z0-9_.-]{1,100})\/([A-Za-z0-9_.-]{1,100}?)(?:\.git)?\/?$/

/** Codex takes its own environment ids. Claude takes only self-hosted ones (`ccpool_`); its CLI refuses `env_`. */
export function environmentProblem(provider: ProjectService, id: string): ProjectProblem | undefined {
  const ok = provider === 'codex' ? id !== '' && isSafeCloudId(id) : CLAUDE_ENVIRONMENT.test(id)
  return ok ? undefined : 'bad_environment'
}

/** owner/name of a GitHub address. Anything else, and anything with credentials in it, is not shown. */
export function githubOf(origin: string | undefined): string | undefined {
  const m = origin === undefined ? null : GITHUB.exec(origin.trim())
  if (!m) return undefined
  const [owner, repo] = [m[1]!, m[2]!]
  if (owner === '.' || owner === '..' || repo === '.' || repo === '..') return undefined
  return `${owner}/${repo}`
}

/** The first reason why this folder may not be sent. Undefined when it may. */
export function repoProblem(state: GitState): ProjectProblem | undefined {
  if (!state.topLevel) return 'not_repository'
  if (!state.commit) return 'no_commit'
  if (!state.branch) return 'detached_head'
  if (state.changes > 0) return 'uncommitted_changes'
  return undefined
}

export function factsOfEnvironment(provider: ProjectService, environment: string): ProjectFacts {
  return { kind: 'environment', provider, environment }
}

export function factsOfRepo(workspaceId: string, state: GitState): ProjectFacts {
  return {
    kind: 'repository',
    provider: 'claude',
    workspaceId,
    github: githubOf(state.origin),
    branch: state.branch,
    commit: state.commit,
    unpushed: state.unpushed
  }
}

/** Fields in a fixed order, without undefined values and without any digest already there. */
export function digestOf(facts: ProjectFacts | ProjectPreview): string {
  const rest: Record<string, unknown> = { ...(facts as unknown as Record<string, unknown>) }
  delete rest.digest
  const fields = Object.keys(rest).filter((k) => rest[k] !== undefined).sort().map((k) => [k, rest[k]])
  return createHash('sha256').update(JSON.stringify(fields)).digest('hex')
}

export function withDigest(facts: ProjectFacts): ProjectPreview {
  return { ...facts, digest: digestOf(facts) }
}

/** Orca's workspace ids look like `<uuid>::<path>`, so a path's slashes, spaces and non-ASCII letters are normal. It is only matched exactly against the list. */
export function isWorkspaceId(id: string): boolean {
  return id.length >= 1 && id.length <= 1024 && !/[\u0000-\u001f\u007f]/.test(id)
}

/** The choice from the panel, checked in shape. Anything else is refused before it is used. */
export function parseChoice(input: unknown): ProjectChoice | undefined {
  if (typeof input !== 'object' || input === null) return undefined
  const c = input as Record<string, unknown>
  const allowed = (keys: string[]) => Object.keys(c).every((k) => keys.includes(k))
  if (c.kind === 'environment' && allowed(['kind', 'provider', 'environment']) &&
      (c.provider === 'codex' || c.provider === 'claude') && typeof c.environment === 'string' &&
      c.environment.length <= 160) return { kind: 'environment', provider: c.provider, environment: c.environment }
  if (c.kind === 'repository' && allowed(['kind', 'provider', 'workspaceId']) && c.provider === 'claude' &&
      typeof c.workspaceId === 'string' && isWorkspaceId(c.workspaceId)) {
    return { kind: 'repository', provider: 'claude', workspaceId: c.workspaceId }
  }
  return undefined
}
