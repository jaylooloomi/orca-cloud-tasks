// GitHub without a network: bare repositories in the test folder that Git takes for github.com, and a stand-in for gh.
import { execFileSync } from 'node:child_process'
import { copyFileSync, existsSync, linkSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { delimiter, dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { findProgram } from '../github'
import { tempDir, WINDOWS } from './kit'

const FAKE_GH = fileURLToPath(new URL('./fake-gh.cjs', import.meta.url))
/** Git Bash has the inner git.exe on PATH, which needs more folders there. Programs that are started otherwise find this one. */
const REAL_GIT = ((found) => {
  const outer = found && join(dirname(found), '..', '..', 'cmd', 'git.exe')
  return WINDOWS && outer && existsSync(outer) ? outer : found
})(findProgram('git'))

export interface Repo {
  name: string
  branch: string
  private: boolean
  archived: boolean
  push: boolean
  protected: boolean
}

export function github(home: string, path: string) {
  if (REAL_GIT === undefined) throw new Error('these tests need Git')
  const site = tempDir('github-')
  const state = join(site, 'gh.json')
  const config = join(home, '.gitconfig')
  // Every address of github.com is a folder here, so nothing can reach the real one.
  writeFileSync(config, `[url "${site.replace(/\\/g, '/')}/"]\n\tinsteadOf = https://github.com/\n`)
  const bin = join(site, 'bin')
  mkdirSync(bin)
  if (WINDOWS) {
    try { linkSync(process.execPath, join(bin, 'gh.exe')) } catch { copyFileSync(process.execPath, join(bin, 'gh.exe')) }
  } else writeFileSync(join(bin, 'gh'), `#!/bin/sh\nFAKE_GH_RUNS=gh exec '${process.execPath}' -r '${FAKE_GH}' "$@"\n`, { mode: 0o755 })
  const env: NodeJS.ProcessEnv = {
    HOME: home, USERPROFILE: home, GIT_CONFIG_GLOBAL: config, GIT_CONFIG_NOSYSTEM: '1', FAKE_GH: state, GH_CONFIG_DIR: join(home, 'gh'),
    PATH: [bin, path, dirname(REAL_GIT)].join(delimiter), ...(WINDOWS ? { NODE_OPTIONS: `--require "${FAKE_GH.replace(/\\/g, '/')}"` } : {})
  }
  const all: { env: NodeJS.ProcessEnv } = { env: { ...process.env, ...env } }
  delete all.env.NODE_OPTIONS
  delete all.env.Path
  const git = (cwd: string, ...args: string[]): string =>
    execFileSync(REAL_GIT, ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', '-c', 'protocol.file.allow=always', ...args], { cwd, env: all.env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim()
  let signedIn = true
  const repos: Repo[] = []
  const save = (): void => writeFileSync(state, JSON.stringify({ signedIn, repos }))
  save()
  return {
    site, env, git,
    /** Makes a repository with one file. */
    add(name: string, more: Partial<Repo> = {}): Repo & { dir: string; work: string; commit(file: string): string } {
      const repo: Repo = { name, branch: 'main', private: false, archived: false, push: true, protected: false, ...more }
      const dir = join(site, `${name}.git`)
      const work = tempDir('work-')
      mkdirSync(dir, { recursive: true })
      git(dir, 'init', '-q', '--bare', '-b', repo.branch)
      git(dir, 'config', 'uploadpack.allowFilter', 'true')
      git(work, 'init', '-q', '-b', repo.branch)
      const commit = (file: string): string => {
        writeFileSync(join(work, file), `the text of ${file}\n`)
        git(work, 'add', '.')
        git(work, 'commit', '-qm', file)
        git(work, 'push', '-q', dir, repo.branch)
        return git(work, 'rev-parse', 'HEAD')
      }
      commit('README.md')
      repos.push(repo)
      save()
      return { ...repo, dir, work, commit }
    },
    change(name: string, more: Partial<Repo>): void {
      Object.assign(repos.find((r) => r.name === name)!, more)
      save()
    },
    signOut(): void {
      signedIn = false
      save()
    },
    calls: (): string => { try { return readFileSync(`${state}.calls`, 'utf8') } catch { return '' } }
  }
}
