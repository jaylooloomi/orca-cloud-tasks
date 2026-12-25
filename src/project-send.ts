// The sidebar's project sends, as the worker checks them. The panel passes the choice it showed and the digest
// of the facts that it showed. Nothing is picked here for the person. A send happens only when the facts are
// the same as they were shown, and the same check runs again before a launch.
import { GitError } from './providers/git'
import {
  environmentProblem,
  factsOfEnvironment,
  factsOfRepo,
  repoProblem,
  withDigest,
  type GitState,
  type ProjectChoice,
  type ProjectPreview,
  type ProjectService
} from './core/project'
import { ServiceError, type ServiceErrorCode } from './core/service'
import type { TaskRecord, TaskWorkspace } from './core/types'

/** Where the facts come from: the person's settings, their local workspaces, and Git. */
export interface ProjectSource {
  /** The environment id that the person saved for this service. Empty when there is none. */
  saved(provider: ProjectService): Promise<string>
  /** A local workspace that the person may pick. */
  workspace(id: string): Promise<TaskWorkspace | undefined>
  /** What Git says about the folder. Changes nothing. */
  read(path: string): Promise<GitState>
}

export type ProjectAnswer = { ok: true; preview: ProjectPreview; workspace?: TaskWorkspace } | { ok: false; code: ServiceErrorCode }

/** The setting that holds the saved environment of each service. */
export const SAVED_SETTING: Record<ProjectService, string> = { codex: 'codexEnvironment', claude: 'claudeEnvironment' }

export function savedIn(values: Record<string, unknown>, provider: ProjectService): string {
  const value = values[SAVED_SETTING[provider]]
  return typeof value === 'string' ? value.trim() : ''
}

/** The facts for one choice, or the first reason why it may not be sent. */
export async function previewProject(source: ProjectSource, provider: string, choice: ProjectChoice): Promise<ProjectAnswer> {
  if (choice.kind === 'environment') {
    if (choice.provider !== provider || (provider !== 'codex' && provider !== 'claude')) return { ok: false, code: 'project_not_supported' }
    // Only what is saved in the settings can be sent. The panel offers nothing else.
    if ((await source.saved(provider)) !== choice.environment) return { ok: false, code: 'settings_changed' }
    const problem = environmentProblem(provider, choice.environment)
    if (problem) return { ok: false, code: problem }
    return { ok: true, preview: withDigest(factsOfEnvironment(provider, choice.environment)) }
  }
  // A repository is read by Claude, from GitHub or by upload. The other services have no such choice.
  if (provider !== 'claude') return { ok: false, code: 'project_not_supported' }
  const workspace = await source.workspace(choice.workspaceId)
  if (!workspace) return { ok: false, code: 'no_workspace' }
  let state: GitState
  try {
    state = await source.read(workspace.path)
  } catch (err) {
    if (err instanceof GitError) return { ok: false, code: 'git_missing' }
    throw err
  }
  const problem = repoProblem(state)
  if (problem) return { ok: false, code: problem }
  return { ok: true, preview: withDigest(factsOfRepo(workspace.id, state)), workspace }
}

/** The choice that a stored project came from. */
export function choiceOf(task: TaskRecord): ProjectChoice | undefined {
  const project = task.project
  if (!project) return undefined
  if (project.kind === 'environment') return project.environment === undefined ? undefined : { kind: 'environment', provider: project.provider, environment: project.environment }
  return project.workspaceId === undefined ? undefined : { kind: 'repository', provider: 'claude', workspaceId: project.workspaceId }
}

/**
 * Before a launch: the facts must still be the ones that were confirmed, in the same place. Otherwise
 * nothing is started, and the task says that the project changed.
 */
export async function confirmedAtLaunch(source: ProjectSource, task: TaskRecord): Promise<void> {
  const project = task.project
  if (!project) return
  const choice = choiceOf(task)
  if (!choice || project.provider !== task.provider) throw new ServiceError('project_changed')
  const answer = await previewProject(source, task.provider, choice).catch(() => undefined)
  if (!answer?.ok || answer.preview.digest !== project.digest) throw new ServiceError('project_changed')
  if (answer.workspace !== undefined && answer.workspace.path !== task.workspace.path) throw new ServiceError('project_changed')
}
