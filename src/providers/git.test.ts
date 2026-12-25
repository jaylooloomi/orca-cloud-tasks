// Reading a repository's facts with the real Git on this computer. Each test makes its own repository in a
// temporary folder, so nothing of the person's is read or changed.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { delimiter, join } from 'node:path'
import { describe, it } from 'node:test'
import { findGit, readRepo } from './git'
import { tempDir } from './fixtures/kit'

const GIT = findGit()
const WINDOWS = process.platform === 'win32'

function git(cwd: string, ...args: string[]): string {
  return execFileSync(GIT!, ['-c', 'core.autocrlf=false', '-c', 'user.name=test', '-c', 'user.email=test@example.invalid', ...args], { cwd, encoding: 'utf8', windowsHide: true }).trim()
}

/** A repository on `main` with one commit. Its origin is GitHub, as the person's would be. */
function repo(origin = 'https://github.com/owner/repo.git'): string {
  const dir = tempDir('git-repo-')
  git(dir, 'init', '-q', '-b', 'main')
  writeFileSync(join(dir, 'README.md'), 'hello\n')
  git(dir, 'add', 'README.md')
  git(dir, 'commit', '-q', '-m', 'first')
  if (origin) git(dir, 'remote', 'add', 'origin', origin)
  return dir
}

/** Makes the current commit the one the remote has: an upstream for `main` that points at HEAD. */
function pushed(dir: string): void {
  git(dir, 'update-ref', 'refs/remotes/origin/main', 'HEAD')
  git(dir, 'branch', '-q', '--set-upstream-to=origin/main', 'main')
}

const neutral = () => tempDir('git-neutral-')
const reading = (dir: string, env?: NodeJS.ProcessEnv) => readRepo(dir, { neutral: neutral(), ...(env ? { env } : {}) })

describe('finding Git', () => {
  it('takes only an absolute folder from PATH, so a program in a relative folder is never started', () => {
    const real = tempDir('git-path-')
    const exe = join(real, WINDOWS ? 'git.exe' : 'git')
    writeFileSync(exe, '')
    const PATH = ['relative', '', '.', real].join(delimiter)
    assert.equal(findGit({ PATH }), exe)
    assert.equal(findGit({ PATH: ['relative', '.', ''].join(delimiter) }), undefined)
  })
})

describe('reading a repository', () => {
  it('reads branch, commit, origin and a clean state, and counts unpushed commits once an upstream exists', async () => {
    const dir = repo()
    assert.deepEqual(await reading(dir), {
      topLevel: true, branch: 'main', changes: 0, origin: 'https://github.com/owner/repo.git',
      commit: git(dir, 'rev-parse', '--short', 'HEAD')
    })
    pushed(dir)
    assert.equal((await reading(dir)).unpushed, 0)
    writeFileSync(join(dir, 'second.txt'), 'x')
    git(dir, 'add', 'second.txt')
    git(dir, 'commit', '-q', '-m', 'second')
    assert.equal((await reading(dir)).unpushed, 1)
  })

  it('counts changed and untracked entries, so a changed folder is not sent', async () => {
    const dir = repo()
    writeFileSync(join(dir, 'README.md'), 'changed\n')
    writeFileSync(join(dir, 'new.txt'), 'untracked\n')
    assert.equal((await reading(dir)).changes, 2)
  })

  it('says so when the folder is not the top of its repository, or not a repository at all', async () => {
    const dir = repo()
    const inside = join(dir, 'sub')
    mkdirSync(inside)
    assert.equal((await reading(inside)).topLevel, false)
    const plain = tempDir('git-plain-')
    assert.equal((await reading(plain)).topLevel, false)
  })

  it('reports a detached HEAD without a branch, and a repository with no commit', async () => {
    const dir = repo()
    git(dir, 'checkout', '-q', '--detach')
    assert.equal((await reading(dir)).branch, undefined)
    const empty = tempDir('git-empty-')
    git(empty, 'init', '-q', '-b', 'main')
    const state = await reading(empty)
    assert.equal(state.topLevel, true)
    assert.equal(state.commit, undefined)
  })

  it('reports no origin when there is none', async () => {
    const dir = repo('')
    assert.equal((await reading(dir)).origin, undefined)
  })

  it('does not run a program that the repository names in its configuration', async () => {
    const dir = repo()
    const marker = join(tempDir('git-marker-'), 'ran.txt')
    const hook = join(tempDir('git-hook-'), 'hook.cjs')
    writeFileSync(hook, `require('fs').writeFileSync(${JSON.stringify(marker)}, 'ran')\nprocess.stdout.write('')\n`)
    git(dir, 'config', 'core.fsmonitor', `"${process.execPath}" "${hook}"`)
    // Positive control: a plain status runs the program, so the test below means something.
    try { execFileSync(GIT!, ['-C', dir, 'status', '--porcelain'], { encoding: 'utf8', windowsHide: true }) } catch { /* not important */ }
    const control = existsSync(marker)
    if (existsSync(marker)) rmSync(marker)
    await reading(dir)
    assert.equal(existsSync(marker), false, control ? 'the reader must not run the configured program' : 'control: plain status did not run it')
    assert.equal(control, true, 'control: the git of this computer runs core.fsmonitor on plain status, so the test would prove something')
  })
})
