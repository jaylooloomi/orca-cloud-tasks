import assert from 'node:assert/strict'
import { existsSync, mkdirSync, readdirSync, statSync, utimesSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, it } from 'node:test'
import { Checkouts } from './checkout'
import { github } from './fixtures/github-kit'
import { nodeOnly, tempDir } from './fixtures/kit'
import { GitHub, GitHubError } from './github'

function setUp() {
  const site = github(tempDir('home-'), nodeOnly())
  const env = { ...process.env, ...site.env }
  for (const key of ['Path', 'GH_TOKEN', 'GITHUB_TOKEN']) delete (env as NodeJS.ProcessEnv)[key]
  const options = () => ({ neutral, env })
  const neutral = tempDir('neutral-')
  const base = tempDir('base-')
  return { site, env, base, hub: new GitHub(options), checkouts: new Checkouts(base, options) }
}
const code = (want: string) => (err: unknown) => err instanceof GitHubError && err.code === want

describe('GitHub projects', () => {
  it('lists what the person can push to, and marks what is private', async () => {
    const { site, hub } = setUp()
    site.add('acme/shop', { private: true })
    site.add('acme/site')
    site.add('acme/old', { archived: true })
    site.add('other/lib', { push: false })
    assert.deepEqual(await hub.list(async () => { throw new Error('not needed') }), { source: 'gh', projects: [{ repository: 'acme/shop', private: true }, { repository: 'acme/site', private: false }], more: false })
  })

  it('without a signed-in GitHub CLI, lists the GitHub remotes of the workspaces', async () => {
    const { site, hub } = setUp()
    site.signOut()
    const folders = ['https://github.com/acme/shop.git', 'https://gitlab.com/acme/x.git', 'https://github.com/acme/shop', 'https://github.com/acme/api'].map((address) => {
      const dir = tempDir('ws-')
      site.git(dir, 'init', '-q')
      site.git(dir, 'config', 'remote.origin.url', address)
      return dir
    })
    assert.deepEqual(await hub.list(async () => [...folders, tempDir('plain-')]), { source: 'workspaces', projects: [{ repository: 'acme/api' }, { repository: 'acme/shop' }], more: false })
  })

  it('reads name, base branch, visibility and protection, and says why a project cannot be used', async () => {
    const { site, hub } = setUp()
    site.add('Acme/Shop', { branch: 'trunk', private: true, protected: true })
    site.add('acme/old', { archived: true })
    site.add('other/lib', { push: false })
    assert.deepEqual(await hub.facts('acme/shop'), { kind: 'github', provider: 'claude', repository: 'Acme/Shop', branch: 'trunk', visibility: 'private', guarded: true })
    await assert.rejects(hub.facts('acme/old'), code('project_archived'))
    await assert.rejects(hub.facts('other/lib'), code('project_read_only'))
    await assert.rejects(hub.facts('acme/none'), code('project_not_found'))
  })

  it('refuses a base branch whose name could be read as a command, with and without the GitHub CLI', async () => {
    const { site, hub, checkouts } = setUp()
    const names = ['main$(id)', 'main`id`', "main'x", 'main;id', 'main&id', '#x', '%PATH%', '功能$(id)', 'ma\u200Bin']
    names.forEach((branch, i) => site.add(`acme/r${i}`, { branch }))
    for (const i of names.keys()) await assert.rejects(hub.facts(`acme/r${i}`), code('project_branch'), names[i])
    site.signOut()
    for (const i of names.keys()) await assert.rejects(hub.facts(`acme/r${i}`), code('project_branch'), names[i])
    await assert.rejects(checkouts.prepare('acme/r0', names[0]!), code('project_branch'))
    assert.ok(!existsSync(checkouts.root))
  })

  // Real names of Git: made, read in both ways, asked for in an address, and fetched with the real Git.
  for (const [branch, address] of [['feat/#123', 'feat%2F%23123'], ['a+b', 'a%2Bb'], ['50%25', '50%2525'], ['user@host', 'user%40host'], ['功能/über', '%E5%8A%9F%E8%83%BD%2F%C3%BCber']] as const) it(`reads and prepares the base branch ${branch}`, async () => {
    const { site, hub, checkouts } = setUp()
    const last = site.add('acme/shop', { branch, protected: true }).commit('two.txt')
    const seen = await hub.facts('acme/shop')
    assert.deepEqual([seen.branch, seen.guarded], [branch, true])
    assert.ok(site.calls().includes(` repos/acme/shop/branches/${address} `), site.calls())
    site.signOut()
    assert.equal((await hub.facts('acme/shop')).branch, branch)
    const dir = await checkouts.prepare('acme/shop', branch)
    assert.deepEqual([site.git(dir, 'rev-parse', 'HEAD'), site.git(dir, 'rev-parse', '@{upstream}'), site.git(dir, 'symbolic-ref', 'HEAD'), site.git(dir, 'status', '--porcelain')], [last, last, `refs/heads/${branch}`, ''])
    assert.equal(site.git(dir, 'config', '--get', `branch.${branch}.remote`), 'origin')
  })

  it('without the GitHub CLI, asks Git and does not guess the visibility', async () => {
    const { site, hub } = setUp()
    site.add('acme/shop', { branch: 'trunk', private: true })
    site.signOut()
    assert.deepEqual(await hub.facts('acme/shop'), { kind: 'github', provider: 'claude', repository: 'acme/shop', branch: 'trunk', visibility: 'unknown' })
    await assert.rejects(hub.facts('acme/none'), GitHubError)
  })
})

describe('the folder that Claude starts in', () => {
  it('points at the repository and its branch, holds no file of it, and looks unchanged to Git', async () => {
    const { site, checkouts, base } = setUp()
    const repo = site.add('acme/shop', { branch: 'trunk' })
    const last = repo.commit('secret.txt')
    const dir = await checkouts.prepare('acme/shop', 'trunk')
    assert.equal(dir, join(base, 'github', 'acme__shop'))
    assert.deepEqual(readdirSync(dir), ['.git'])
    assert.equal(site.git(dir, 'config', 'remote.origin.url'), 'https://github.com/acme/shop.git')
    assert.deepEqual([site.git(dir, 'rev-parse', '--abbrev-ref', 'HEAD'), site.git(dir, 'rev-parse', 'HEAD'), site.git(dir, 'rev-parse', '@{upstream}')], ['trunk', last, last])
    assert.equal(site.git(dir, 'status', '--porcelain'), '')
    assert.equal(site.git(dir, 'rev-list', '--count', 'HEAD'), '1')
    assert.match(site.git(dir, 'rev-list', '--objects', '--missing=print', 'HEAD'), /^\?/m, 'the contents of the files were not fetched')
  })

  it('follows the repository in the same folder, because Claude asks once per folder', async () => {
    const { site, checkouts } = setUp()
    const repo = site.add('acme/shop')
    const dir = await checkouts.prepare('acme/shop', 'main')
    const next = repo.commit('two.txt')
    assert.equal(await checkouts.prepare('acme/shop', 'main'), dir)
    assert.deepEqual([site.git(dir, 'rev-parse', 'HEAD'), site.git(dir, 'status', '--porcelain')], [next, ''])
  })

  it('prepares one folder for one start at a time, also after one that failed', async () => {
    const { site, checkouts } = setUp()
    const repo = site.add('acme/shop')
    site.add('acme/api')
    const last = repo.commit('two.txt')
    const all = await Promise.allSettled(['main', 'main', 'nope', 'main', 'main'].map((branch) => checkouts.prepare('acme/shop', branch)).concat(checkouts.prepare('acme/api', 'main')))
    assert.deepEqual(all.map((r) => r.status), ['fulfilled', 'fulfilled', 'rejected', 'fulfilled', 'fulfilled', 'fulfilled'])
    const dir = checkouts.pathOf('acme/shop')
    assert.deepEqual([site.git(dir, 'rev-parse', 'HEAD'), site.git(dir, 'status', '--porcelain'), readdirSync(dir)], [last, '', ['.git']])
  })

  it('does not use a folder that holds anything else, a missing branch or a repository that is gone', async () => {
    const { site, checkouts } = setUp()
    site.add('acme/shop')
    await assert.rejects(checkouts.prepare('acme/shop', 'nope'), code('project_unreadable'))
    await assert.rejects(checkouts.prepare('acme/gone', 'main'), code('project_unreadable'))
    writeFileSync(join(checkouts.pathOf('acme/shop'), 'mine.txt'), 'x')
    await assert.rejects(checkouts.prepare('acme/shop', 'main'), code('project_unreadable'))
    assert.ok(existsSync(join(checkouts.pathOf('acme/shop'), 'mine.txt')))
    assert.throws(() => checkouts.pathOf('../../x'))
  })

  it('is deleted when no start needs it, and nothing else is', async () => {
    const { site, checkouts, base } = setUp()
    for (const name of ['acme/shop', 'acme/used']) site.add(name)
    const [shop, used] = [await checkouts.prepare('acme/shop', 'main'), await checkouts.prepare('acme/used', 'main')]
    const other = join(base, 'github', 'notes')
    mkdirSync(other)
    const later = Date.now() + 11 * 60_000
    checkouts.sweep(new Set([shop, used]), later)
    checkouts.sweep(new Set([used]))
    assert.ok(existsSync(shop), 'needed, or new')
    checkouts.sweep(new Set([used]), later)
    assert.deepEqual([existsSync(shop), existsSync(used), existsSync(other), statSync(site.site).isDirectory()], [false, true, true, true])
    // What a start that failed half-way has left is found too.
    const half = join(base, 'github', 'acme__half')
    mkdirSync(half)
    utimesSync(half, 1, 1)
    checkouts.sweep(new Set([used]))
    assert.ok(!existsSync(half))
  })
})
