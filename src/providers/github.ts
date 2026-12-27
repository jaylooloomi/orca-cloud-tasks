// Reads which GitHub repositories the person has, and what one of them is, with their own GitHub CLI or Git.
// Only reading. Names go to the panel that asked and are neither logged nor kept here.
import { execFile } from 'node:child_process'
import { statSync } from 'node:fs'
import { delimiter, isAbsolute, join } from 'node:path'
import { isBranch, repositoryOf, type ProjectFacts, type ProjectOffer } from '../core/project'

const WINDOWS = process.platform === 'win32'
const PAGES = [1, 2, 3]
const PER_PAGE = 100
const MAX_OUTPUT = 4 * 1024 * 1024

export type GitHubProblem = 'git_missing' | 'project_not_found' | 'project_read_only' | 'project_archived' | 'project_branch' | 'project_unreadable'

export class GitHubError extends Error {
  constructor(readonly code: GitHubProblem) {
    super(code)
  }
}

/** A program in an absolute folder on PATH. A relative entry means the current folder, which can be a project. */
export function findProgram(name: string, env: NodeJS.ProcessEnv = process.env): string | undefined {
  for (const raw of (env.PATH ?? env.Path ?? '').split(delimiter)) {
    const dir = raw.replace(/^"(.*)"$/, '$1')
    if (!isAbsolute(dir)) continue
    const found = join(dir, WINDOWS ? `${name}.exe` : name)
    try {
      if (statSync(found).isFile()) return found
    } catch {
      // Not in this folder.
    }
  }
  return undefined
}

export interface Ran {
  code: number
  out: string
  err: string
}

export interface ProgramOptions {
  /** The empty folder that programs start in. */
  neutral: string
  env?: NodeJS.ProcessEnv
}

/** Neither program may ask anything, and nothing in the environment may send it to another repository or host. */
function quietEnv(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const out: NodeJS.ProcessEnv = {
    ...env, LC_ALL: 'C', GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'never', GIT_OPTIONAL_LOCKS: '0',
    GH_PROMPT_DISABLED: '1', GH_NO_UPDATE_NOTIFIER: '1', NO_COLOR: '1'
  }
  for (const key of ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE', 'GIT_OBJECT_DIRECTORY', 'GH_HOST', 'GH_REPO', 'GH_DEBUG', 'CLICOLOR_FORCE']) delete out[key]
  return out
}

export function runProgram(file: string, args: readonly string[], options: ProgramOptions, timeout = 20_000): Promise<Ran> {
  return new Promise((done) => {
    const how = { cwd: options.neutral, env: quietEnv(options.env ?? process.env), windowsHide: true, timeout, maxBuffer: MAX_OUTPUT, encoding: 'utf8' as const }
    execFile(file, [...args], how, (err, out, errors) => {
      const code = (err as { code?: unknown } | null)?.code
      done({ code: err ? (typeof code === 'number' ? code : 1) : 0, out, err: errors })
    })
  })
}

export const addressOf = (repository: string): string => `https://github.com/${repository}.git`

/** Git options that take the credentials of the signed-in GitHub CLI for this call only. */
export function withGh(gh: string | undefined): string[] {
  return gh === undefined ? [] : ['-c', 'credential.helper=', '-c', `credential.helper=!'${gh.replace(/\\/g, '/').replace(/'/g, `'\\''`)}' auth git-credential`]
}

function json(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    return undefined
  }
}

export class GitHub {
  constructor(private readonly options: () => ProgramOptions) {}

  private env(): NodeJS.ProcessEnv {
    return this.options().env ?? process.env
  }

  private api(gh: string, path: string, jq: string): Promise<Ran> {
    return runProgram(gh, ['api', '--hostname', 'github.com', path, '--jq', jq], this.options())
  }

  /** The GitHub CLI when it is installed and signed in to github.com. */
  async signedIn(): Promise<string | undefined> {
    const gh = findProgram('gh', this.env())
    if (gh === undefined) return undefined
    // Never `auth status`: its text holds account names. Only the exit code counts here.
    const { code } = await runProgram(gh, ['api', '--hostname', 'github.com', 'user', '--silent'], this.options())
    return code === 0 ? gh : undefined
  }

  /**
   * Repositories that the person may push to, the last changed first. Without the GitHub CLI, the GitHub
   * addresses of `folders`, which are read from Git's configuration only.
   */
  async list(folders: () => Promise<readonly string[]>): Promise<{ source: 'gh' | 'workspaces'; projects: ProjectOffer[]; more: boolean }> {
    const gh = findProgram('gh', this.env())
    if (gh !== undefined) {
      const jq = '{n: length, r: [.[] | select((.permissions.push == true) and (.archived | not)) | [.full_name, .private]]}'
      const pages = await Promise.all(PAGES.map((page) => this.api(gh, `user/repos?per_page=${PER_PAGE}&sort=pushed&page=${page}`, jq)))
      if (pages[0]!.code === 0) {
        const read = pages.map((p) => (p.code === 0 ? (json(p.out) as { n?: unknown; r?: unknown } | undefined) : undefined))
        const projects = new Map<string, ProjectOffer>()
        for (const row of read.flatMap((p) => (Array.isArray(p?.r) ? (p.r as unknown[]) : []))) {
          const [name, hidden] = Array.isArray(row) ? (row as unknown[]) : []
          if (typeof name === 'string' && repositoryOf(name) === name) projects.set(name, { repository: name, ...(typeof hidden === 'boolean' ? { private: hidden } : {}) })
        }
        return { source: 'gh', projects: [...projects.values()], more: read.some((p) => p === undefined) || read.at(-1)?.n === PER_PAGE }
      }
    }
    const git = findProgram('git', this.env())
    const found = new Set<string>()
    if (git !== undefined) {
      const left = [...await folders()]
      const next = async (): Promise<void> => {
        for (let dir = left.shift(); dir !== undefined; dir = left.shift()) {
          const { code, out } = await runProgram(git, ['-C', dir, 'config', '--get', 'remote.origin.url'], this.options())
          const repository = code === 0 ? repositoryOf(out) : undefined
          if (repository) found.add(repository)
        }
      }
      await Promise.all([next(), next(), next(), next()])
    }
    return { source: 'workspaces', projects: [...found].sort((a, b) => a.localeCompare(b)).map((repository) => ({ repository })), more: false }
  }

  /** What GitHub says about one repository now. Throws the first reason why no change can be sent to it. */
  async facts(repository: string): Promise<ProjectFacts> {
    if (repositoryOf(repository) !== repository) throw new GitHubError('project_not_found')
    if (findProgram('git', this.env()) === undefined) throw new GitHubError('git_missing')
    const gh = findProgram('gh', this.env())
    if (gh !== undefined) {
      const seen = await this.api(gh, `repos/${repository}`, '{name: .full_name, branch: .default_branch, private, archived, push: .permissions.push}')
      if (seen.code === 0) {
        const r = json(seen.out) as { name?: unknown; branch?: unknown; private?: unknown; archived?: unknown; push?: unknown } | undefined
        if (typeof r?.name !== 'string' || repositoryOf(r.name) !== r.name || typeof r.branch !== 'string' || typeof r.private !== 'boolean') throw new GitHubError('project_unreadable')
        if (r.archived === true) throw new GitHubError('project_archived')
        if (r.push === false) throw new GitHubError('project_read_only')
        if (!isBranch(r.branch)) throw new GitHubError('project_branch')
        const rule = await this.api(gh, `repos/${r.name}/branches/${encodeURIComponent(r.branch)}`, '.protected')
        const guarded = rule.code === 0 ? json(rule.out) : undefined
        return {
          kind: 'github', provider: 'claude', repository: r.name, branch: r.branch, visibility: r.private ? 'private' : 'public',
          ...(typeof guarded === 'boolean' ? { guarded } : {})
        }
      }
      if (/HTTP 404/.test(seen.err)) throw new GitHubError('project_not_found')
      // Signed out: Git may still have access. Anything else is a problem that Git would have too.
      if (!/HTTP 401|gh auth login/.test(seen.err)) throw new GitHubError('project_unreadable')
    }
    const git = findProgram('git', this.env())!
    const seen = await runProgram(git, ['ls-remote', '--symref', addressOf(repository), 'HEAD'], this.options())
    if (seen.code !== 0) throw new GitHubError(/not found|authentication|could not read username|prompts disabled|denied/i.test(seen.err) ? 'project_not_found' : 'project_unreadable')
    const branch = /^ref: refs\/heads\/(.+)\tHEAD$/m.exec(seen.out)?.[1]
    if (branch === undefined) throw new GitHubError('project_unreadable')
    if (!isBranch(branch)) throw new GitHubError('project_branch')
    return { kind: 'github', provider: 'claude', repository, branch, visibility: 'unknown' }
  }
}
