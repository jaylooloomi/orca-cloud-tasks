// The folder that Claude is started in for a project task. `claude --cloud` takes the repository and the branch
// from the Git folder it starts in, so this makes the smallest one that is true: one commit, its list of files
// and no file at all. It is never the person's own folder, and it is deleted later, when no start needs it any more (sweep).
import { chmodSync, lstatSync, mkdirSync, readdirSync, rmdirSync, unlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { isBranch, repositoryOf } from '../core/project'
import { addressOf, findProgram, GitHubError, runProgram, withGh, type ProgramOptions } from './github'

const FETCH_MS = 90_000
/** Another copy of the plugin, such as a development load, can use the same folder. So a new one is left alone. */
const KEEP_MS = 10 * 60_000
const PRIVATE_DIR = { recursive: true, mode: 0o700 } as const

export class Checkouts {
  readonly root: string
  /** The last start for each folder. Git refuses two changes of one folder at a time. */
  private readonly last = new Map<string, Promise<unknown>>()

  constructor(base: string, private readonly options: () => ProgramOptions) {
    this.root = join(base, 'github')
  }

  /** Always the same folder for a repository: Claude asks once per folder whether the person trusts it. */
  pathOf(repository: string): string {
    if (repositoryOf(repository) !== repository) throw new Error('unexpected repository name')
    return join(this.root, repository.replace('/', '__'))
  }

  /** Makes the folder or brings it up to date. Whatever goes wrong, nothing has been sent. */
  prepare(repository: string, branch: string, gh?: string): Promise<string> {
    // Names that differ only in case are one folder on Windows and macOS.
    const key = repository.toLowerCase()
    const mine = (this.last.get(key) ?? Promise.resolve()).catch(() => undefined).then(() => this.make(repository, branch, gh))
    this.last.set(key, mine)
    const over = (): void => { if (this.last.get(key) === mine) this.last.delete(key) }
    mine.then(over, over)
    return mine
  }

  private async make(repository: string, branch: string, gh?: string): Promise<string> {
    const git = findProgram('git', this.options().env ?? process.env)
    if (git === undefined) throw new GitHubError('git_missing')
    if (!isBranch(branch)) throw new GitHubError('project_branch')
    const dir = this.pathOf(repository)
    for (const folder of [this.root, dir]) {
      mkdirSync(folder, PRIVATE_DIR)
      if (!lstatSync(folder).isDirectory()) throw new GitHubError('project_unreadable')
    }
    if (readdirSync(dir).some((name) => name !== '.git')) throw new GitHubError('project_unreadable')
    // Neither the person's hooks nor their templates belong in this folder.
    const go = async (args: string[], timeout?: number): Promise<string> => {
      const { code, out } = await runProgram(git, ['-C', dir, '-c', `core.hooksPath=${this.options().neutral}`, '-c', 'core.fsmonitor=false', ...args], this.options(), timeout)
      if (code !== 0) throw new GitHubError('project_unreadable')
      return out.trim()
    }
    const [here, there] = [`refs/heads/${branch}`, `refs/remotes/origin/${branch}`]
    await go(['init', '-q', '--template='])
    for (const [key, value] of [
      ['remote.origin.url', addressOf(repository)], ['remote.origin.fetch', `+${here}:${there}`],
      [`branch.${branch}.remote`, 'origin'], [`branch.${branch}.merge`, here],
      ['core.sparseCheckout', 'true'], ['gc.auto', '0'], ['maintenance.auto', 'false']
    ] as const) await go(['config', key, value])
    await go([...withGh(gh), 'fetch', '-q', '--depth', '1', '--no-tags', '--filter=blob:none', 'origin', `+${here}:${there}`], FETCH_MS)
    await go(['symbolic-ref', 'HEAD', here])
    await go(['update-ref', here, there])
    mkdirSync(join(dir, '.git', 'info'), { recursive: true })
    writeFileSync(join(dir, '.git', 'info', 'sparse-checkout'), '/.no-file-is-checked-out\n')
    // The index lists the files as "not checked out", so Git calls the folder unchanged.
    await go(['read-tree', '--reset', '-u', 'HEAD'])
    if ((await go(['rev-parse', here])) !== (await go(['rev-parse', there])) || readdirSync(dir).length !== 1) throw new GitHubError('project_unreadable')
    return dir
  }

  /** Deletes the folders that no start needs. One that is in use stays until the next time. */
  sweep(needed: ReadonlySet<string>, now: number = Date.now()): void {
    let names: string[]
    try {
      if (!lstatSync(this.root).isDirectory()) return
      names = readdirSync(this.root)
    } catch {
      return
    }
    for (const name of names) {
      const dir = join(this.root, name)
      if (needed.has(dir) || !/^[A-Za-z0-9][A-Za-z0-9_-]*__[A-Za-z0-9_.-]+$/.test(name)) continue
      try {
        const info = lstatSync(join(dir, '.git', 'info', 'sparse-checkout'), { throwIfNoEntry: false }) ?? lstatSync(dir)
        if (now - info.mtimeMs >= KEEP_MS) remove(dir)
      } catch {
        // Windows keeps a folder that a program is in.
      }
    }
  }
}

/** Not rmSync: see deleteFolder in runs.ts. Links are removed, never followed. Git's objects are read-only files. */
function remove(path: string): void {
  if (!lstatSync(path).isDirectory()) {
    if (process.platform === 'win32') chmodSync(path, 0o600)
    unlinkSync(path)
    return
  }
  for (const name of readdirSync(path)) remove(join(path, name))
  rmdirSync(path)
}
