// Reads what Git says about a folder, without changing anything in it. Git is started only from an absolute
// folder on PATH, never from the project, and from an empty folder. Only core.fsmonitor is turned off. A clean
// filter (filter.<name>.clean) that the repository's local configuration names can still run when `git status`
// compares files, so reading a project can run that program. This is not prevented.
import { execFile } from 'node:child_process'
import { realpathSync, statSync } from 'node:fs'
import { delimiter, isAbsolute, join, resolve } from 'node:path'
import type { GitState } from '../core/project'

const WINDOWS = process.platform === 'win32'
const TIMEOUT_MS = 20_000
const MAX_OUTPUT = 1024 * 1024
const SHA = /^[0-9a-f]{40}$/

export class GitError extends Error {
  constructor(readonly code: 'git_missing') {
    super(code)
  }
}

function isFile(path: string): boolean {
  try {
    return statSync(path).isFile()
  } catch {
    return false
  }
}

/** The first Git on PATH whose folder is absolute. Undefined when there is none. */
export function findGit(env: NodeJS.ProcessEnv = process.env): string | undefined {
  const names = WINDOWS ? ['git.exe'] : ['git']
  for (const raw of (env.PATH ?? env.Path ?? '').split(delimiter)) {
    const dir = raw.replace(/^"(.*)"$/, '$1')
    if (!isAbsolute(dir)) continue
    for (const name of names) {
      const found = join(dir, name)
      if (isFile(found)) return found
    }
  }
  return undefined
}

/** Variables that would send Git somewhere else. The folder is given on the command line. */
function cleanEnv(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const out: NodeJS.ProcessEnv = { ...env, GIT_OPTIONAL_LOCKS: '0', GIT_TERMINAL_PROMPT: '0' }
  for (const k of ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE', 'GIT_CEILING_DIRECTORIES']) delete out[k]
  return out
}

function run(git: string, args: string[], cwd: string, env: NodeJS.ProcessEnv): Promise<{ code: number; out: string }> {
  return new Promise((done) => {
    execFile(git, args, { cwd, env, windowsHide: true, timeout: TIMEOUT_MS, maxBuffer: MAX_OUTPUT, encoding: 'utf8' }, (err, out) => {
      const code = err ? (typeof (err as NodeJS.ErrnoException & { code?: unknown }).code === 'number' ? (err as unknown as { code: number }).code : 1) : 0
      done({ code, out: typeof out === 'string' ? out : '' })
    })
  })
}

function samePlace(a: string, b: string): boolean {
  try {
    const [x, y] = [realpathSync(a), realpathSync(b)]
    return WINDOWS ? x.toLowerCase() === y.toLowerCase() : x === y
  } catch {
    return false
  }
}

/** Facts of the repository that `dir` is. `neutral` is the folder Git starts in: an empty one of ours. */
export async function readRepo(dir: string, options: { neutral: string; env?: NodeJS.ProcessEnv }): Promise<GitState> {
  const env = cleanEnv(options.env ?? process.env)
  const git = findGit(env)
  if (!git) throw new GitError('git_missing')
  const go = (args: string[]) => run(git, ['-C', dir, '-c', 'core.fsmonitor=false', ...args], options.neutral, env)

  const top = await go(['rev-parse', '--show-toplevel'])
  if (top.code !== 0 || !samePlace(top.out.trim(), dir)) return { topLevel: false, changes: 0 }

  const [branch, head, status, origin] = await Promise.all([
    go(['symbolic-ref', '-q', '--short', 'HEAD']),
    go(['rev-parse', '-q', '--verify', 'HEAD']),
    go(['status', '--porcelain=v1', '--untracked-files=normal']),
    go(['remote', 'get-url', 'origin'])
  ])
  const state: GitState = {
    topLevel: true,
    changes: status.code === 0 ? status.out.split(/\r?\n/).filter((line) => line !== '').length : 1
  }
  if (branch.code === 0 && branch.out.trim() !== '') state.branch = branch.out.trim()
  if (head.code === 0 && SHA.test(head.out.trim())) {
    const short = await go(['rev-parse', '--short', 'HEAD'])
    if (short.code === 0) state.commit = short.out.trim()
  }
  if (origin.code === 0 && origin.out.trim() !== '') state.origin = origin.out.trim()
  if (state.branch !== undefined) {
    const upstream = await go(['rev-parse', '-q', '--verify', '--symbolic-full-name', '@{u}'])
    if (upstream.code === 0) {
      const ahead = await go(['rev-list', '--count', '@{u}..HEAD'])
      if (ahead.code === 0 && /^\d+$/.test(ahead.out.trim())) state.unpushed = Number(ahead.out.trim())
    }
  }
  return state
}
