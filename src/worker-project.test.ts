// The sidebar's project sends through the real worker and providers. Only terminals and vendor CLIs are
// doubles. Repositories are real Git repositories made in temporary folders.
import { assert, mockHost, mountWorker, test as anyTest, type MockHost, type TestWorker } from 'orca/testing'
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { delimiter, dirname, join } from 'node:path'
import { afterEach } from 'node:test'
import { limited } from './core/fakes'
import { factsOfEnvironment, factsOfRepo, withDigest, type ProjectPreview } from './core/project'
import { findGit } from './providers/git'
import { FakeTerminals, tempDir, TEST_CLIS, until, world } from './providers/fixtures/kit'
import * as main from './worker'

const test = limited(anyTest)
const w = world()
const home = tempDir('project-home-')
const GIT = findGit({ PATH: process.env.PATH ?? '' })
Object.assign(process.env, {
  CLOUD_TASKS_CLIS_WITHIN: TEST_CLIS.within,
  PATH: [w.env.PATH, ...(GIT ? [dirname(GIT)] : [])].join(delimiter),
  FAKE_DIR: w.dir,
  CLAUDE_CONFIG_DIR: w.env.CLAUDE_CONFIG_DIR,
  HOME: home,
  USERPROFILE: home
})
const terminals = new FakeTerminals(w.env)
const neutral = join(home, '.orca-cloud-tasks', 'empty')

function git(cwd: string, ...args: string[]): string {
  return execFileSync(GIT!, ['-c', 'core.autocrlf=false', '-c', 'user.name=test', '-c', 'user.email=test@example.com', ...args], { cwd, encoding: 'utf8', windowsHide: true }).trim()
}
/** A repository of the person's on `main`, with a GitHub origin, one commit that the remote also has. */
function repo(name: string): string {
  const dir = tempDir(name)
  git(dir, 'init', '-q', '-b', 'main')
  writeFileSync(join(dir, 'README.md'), 'text\n')
  git(dir, 'add', 'README.md')
  git(dir, 'commit', '-q', '-m', 'first')
  git(dir, 'remote', 'add', 'origin', 'https://github.com/owner/repo.git')
  git(dir, 'update-ref', 'refs/remotes/origin/main', 'HEAD')
  git(dir, 'branch', '-q', '--set-upstream-to=origin/main', 'main')
  return dir
}

const clean = repo('project-clean-')
const dirty = repo('project-dirty-')
writeFileSync(join(dirty, 'README.md'), 'changed\n')
const detached = repo('project-detached-')
git(detached, 'checkout', '-q', '--detach')
const folder = tempDir('project-folder-')

/** An id the way Orca makes it: a uuid, `::`, then the folder with slashes and spaces, over 80 characters. */
const REAL_ID = `01234567-89ab-4cde-8f01-23456789abcd::${clean.replace(/\\/g, '/')}/My Repo café`
const place = (id: string, path: string) => ({ id, kind: 'worktree', name: id, project: 'demo', path, branch: 'main', hostId: null })
const results: Record<string, unknown> = {
  'workspace.list': { workspaces: [place('here', folder), place('clean', clean), place('dirty', dirty), place('detached', detached), place(REAL_ID, clean)], truncated: false },
  'workspace.readContext': { workspaceId: 'here', branch: 'main', displayName: 'here', terminals: [] },
  'terminal.create': async (p: { workspaceId: string; title: string; command: string }) => ({ terminalId: await terminals.create(p) }),
  'terminal.read': async (p: { terminalId: string }) => ({ lines: (await terminals.read(p.terminalId)) ?? [], truncated: false }),
  'terminal.focus': { focused: true }
}

let worker: TestWorker | undefined
afterEach(async () => {
  const ended = worker
  worker = undefined
  await ended?.deactivate()
  assert.deepEqual(ended?.refusals ?? [], [], 'Orca refused a call')
})

async function start(settings: Record<string, unknown> = {}): Promise<{ worker: TestWorker; host: MockHost }> {
  const host = mockHost({ settings: { claudeAutoCheck: false, codexEnvironment: '', claudeEnvironment: '', ...settings }, results })
  worker = await mountWorker(main, { host })
  return { worker, host }
}

let counter = 0
const keyOf = () => 'project-test-key-' + ++counter

const previewOf = (on: TestWorker, provider: string, choice: unknown) => on.request('tasks.projectPreview', { provider, choice } as never)
async function shown(on: TestWorker, provider: string, choice: unknown): Promise<ProjectPreview> {
  const answer = await previewOf(on, provider, choice) as { ok: boolean; preview?: ProjectPreview }
  assert.equal(answer.ok, true, JSON.stringify(answer))
  return answer.preview!
}
const sendWith = (on: TestWorker, provider: string, prompt: string, key: string, choice: unknown, digest: string) =>
  on.request('tasks.dispatch', { provider, prompt, key, project: { choice, digest } } as never)

test('shows a saved Codex environment, and refuses an environment that is not the saved setting', async () => {
  const { worker: on } = await start({ codexEnvironment: 'env_saved1' })
  assert.deepEqual(await previewOf(on, 'codex', { kind: 'environment', provider: 'codex', environment: 'env_saved1' }),
    { ok: true, preview: withDigest(factsOfEnvironment('codex', 'env_saved1')) })
  assert.deepEqual(await previewOf(on, 'codex', { kind: 'environment', provider: 'codex', environment: 'env_other' }), { ok: false, code: 'settings_changed' })
})

test('shows a clean repository with its GitHub name, branch and commit, and refuses each state that could upload changes', async () => {
  const { worker: on } = await start()
  const answer = await previewOf(on, 'claude', { kind: 'repository', provider: 'claude', workspaceId: 'clean' })
  const commit = git(clean, 'rev-parse', '--short', 'HEAD')
  const facts = factsOfRepo('clean', { topLevel: true, branch: 'main', changes: 0, origin: 'https://github.com/owner/repo.git', commit, unpushed: 0 })
  assert.deepEqual(answer, { ok: true, preview: withDigest(facts) })
  assert.equal((answer as { preview: ProjectPreview }).preview.github, 'owner/repo')
  assert.deepEqual(await previewOf(on, 'claude', { kind: 'repository', provider: 'claude', workspaceId: 'dirty' }), { ok: false, code: 'uncommitted_changes' })
  assert.deepEqual(await previewOf(on, 'claude', { kind: 'repository', provider: 'claude', workspaceId: 'detached' }), { ok: false, code: 'detached_head' })
  assert.deepEqual(await previewOf(on, 'claude', { kind: 'repository', provider: 'claude', workspaceId: 'missing' }), { ok: false, code: 'no_workspace' })
})

test('offers no repository to Codex or Antigravity, and no environment to Antigravity', async () => {
  const { worker: on } = await start({ codexEnvironment: 'env_saved1' })
  assert.deepEqual(await previewOf(on, 'codex', { kind: 'repository', provider: 'claude', workspaceId: 'clean' }), { ok: false, code: 'project_not_supported' })
  assert.deepEqual(await previewOf(on, 'antigravity', { kind: 'environment', provider: 'codex', environment: 'env_saved1' }), { ok: false, code: 'project_not_supported' })
})

test('takes an Orca workspace id as it is made, and sends a repository with it', async () => {
  const { worker: on, host } = await start()
  const choice = { kind: 'repository', provider: 'claude', workspaceId: REAL_ID }
  const preview = await shown(on, 'claude', choice)
  assert.equal(preview.workspaceId, REAL_ID)
  assert.equal((await sendWith(on, 'claude', 'read the repo', keyOf(), choice, preview.digest) as { ok: boolean }).ok, true)
  await until(() => w.calls('claude').some((c) => c.cwd === clean), 'Claude started in the repository with the real id')
  assert.ok(host.callsOf('terminal.create').length > 0)
})

test('refuses a workspace id that is too long or holds a control character', async () => {
  const { worker: on } = await start()
  for (const bad of [`${REAL_ID}${'x'.repeat(1000)}`, 'clean\n', '']) {
    const answer = await previewOf(on, 'claude', { kind: 'repository', provider: 'claude', workspaceId: bad }) as { ok: boolean }
    assert.equal(answer.ok, false, JSON.stringify(bad.slice(0, 20)))
  }
})

test('refuses a choice whose shape the panel cannot make', async () => {
  const { worker: on } = await start({ codexEnvironment: 'env_saved1' })
  for (const bad of [{ kind: 'environment', provider: 'codex', environment: 'env_saved1', extra: 1 }, { kind: 'repository', provider: 'codex', workspaceId: 'clean' }, { kind: 'x' }]) {
    assert.equal((await previewOf(on, 'codex', bad) as { ok: boolean }).ok, false, JSON.stringify(bad))
  }
})

test('starts a Codex environment only for the digest that was shown, and a text-only task never carries one', async () => {
  const { worker: on, host } = await start({ codexEnvironment: 'env_saved1' })
  const choice = { kind: 'environment', provider: 'codex', environment: 'env_saved1' }
  const preview = await shown(on, 'codex', choice)
  const key = keyOf()
  assert.deepEqual(await sendWith(on, 'codex', 'with env', key, choice, 'f'.repeat(64)), { ok: false, code: 'project_changed' })
  assert.deepEqual(host.callsOf('terminal.create').length, 0)
  const made = await sendWith(on, 'codex', 'with env', key, choice, preview.digest) as { ok: boolean; id: string }
  assert.equal(made.ok, true)
  const stored = host.data().storage as Record<string, { project?: ProjectPreview; environment?: string; runDir?: string }>
  assert.equal(stored[`task.${made.id}`]!.project!.digest, preview.digest)
  assert.equal(stored[`task.${made.id}`]!.environment, 'env_saved1')
  await until(() => w.calls('codex').some((c) => c.stdin === 'with env'), 'the Codex CLI with the project')
  const call = w.calls('codex').find((c) => c.stdin === 'with env')!
  assert.equal(call.args[call.args.indexOf('--env') + 1], 'env_saved1', JSON.stringify(call.args))
  assert.equal(call.cwd, neutral, 'the Codex CLI starts in the empty folder, never a project')

  const text = await on.request('tasks.dispatch', { provider: 'codex', prompt: 'text only', key: keyOf() })
  assert.equal(text.ok, true)
  await until(() => w.calls('codex').some((c) => c.stdin === 'text only'), 'the text-only Codex turn')
  assert.equal(w.calls('codex').find((c) => c.stdin === 'text only')!.args.includes('--env'), false)
  assert.equal((host.data().storage as Record<string, { environment?: string }>)[`task.${(await on.request('tasks.dispatch', { provider: 'codex', prompt: 'after', key: keyOf() }) as { id: string }).id}`]?.environment, undefined)
})

test('starts Claude inside the confirmed repository, and passes a self-hosted environment as --environment', async () => {
  const { worker: on } = await start({ claudeEnvironment: 'ccpool_Saved-1' })
  const repoChoice = { kind: 'repository', provider: 'claude', workspaceId: 'clean' }
  const repoPreview = await shown(on, 'claude', repoChoice)
  assert.equal((await sendWith(on, 'claude', 'read the repo', keyOf(), repoChoice, repoPreview.digest) as { ok: boolean }).ok, true)
  await until(() => w.calls('claude').some((c) => c.cwd === clean), 'Claude started in the repository')
  const inRepo = w.calls('claude').find((c) => c.cwd === clean)!
  assert.ok(inRepo.args.some((a) => a.startsWith('--cloud=')))
  assert.equal(inRepo.args.includes('--environment'), false)

  const envChoice = { kind: 'environment', provider: 'claude', environment: 'ccpool_Saved-1' }
  const envPreview = await shown(on, 'claude', envChoice)
  assert.equal((await sendWith(on, 'claude', 'self-hosted', keyOf(), envChoice, envPreview.digest) as { ok: boolean }).ok, true)
  await until(() => w.calls('claude').some((c) => c.args.includes('--environment')), 'Claude with --environment')
  const withEnv = w.calls('claude').find((c) => c.args.includes('--environment'))!
  assert.equal(withEnv.args[withEnv.args.indexOf('--environment') + 1], 'ccpool_Saved-1')
  assert.equal(withEnv.cwd, neutral)
})

test('a repository that changed after it was shown is refused, and nothing is started', async () => {
  const { worker: on, host } = await start()
  const choice = { kind: 'repository', provider: 'claude', workspaceId: 'clean' }
  const preview = await shown(on, 'claude', choice)
  const before = host.callsOf('terminal.create').length
  assert.deepEqual(await sendWith(on, 'claude', 'moved on', keyOf(), choice, 'e'.repeat(64)), { ok: false, code: 'project_changed' })
  assert.equal(host.callsOf('terminal.create').length, before)
  assert.equal(preview.digest.length, 64)
})

test('an agent draft key can never carry a project, and one key cannot be sent with two different projects', async () => {
  const { worker: on } = await start({ codexEnvironment: 'env_saved1' })
  const choice = { kind: 'environment', provider: 'codex', environment: 'env_saved1' }
  const preview = await shown(on, 'codex', choice)
  assert.deepEqual(await sendWith(on, 'codex', 'from an agent', 'agent-' + 'a'.repeat(24), choice, preview.digest), { ok: false, code: 'task_changed' })
  const key = keyOf()
  assert.equal((await sendWith(on, 'codex', 'same text', key, choice, preview.digest) as { ok: boolean }).ok, true)
  assert.deepEqual(await on.request('tasks.dispatch', { provider: 'codex', prompt: 'same text', key }), { ok: false, code: 'task_changed' })
})

test('the stored run folder holds the environment the person confirmed, and nothing from a project that was not picked', async () => {
  const { worker: on, host } = await start({ codexEnvironment: 'env_saved1' })
  const choice = { kind: 'environment', provider: 'codex', environment: 'env_saved1' }
  const preview = await shown(on, 'codex', choice)
  const made = await sendWith(on, 'codex', 'record', keyOf(), choice, preview.digest) as { id: string }
  const stored = (host.data().storage as Record<string, { runDir?: string }>)[`task.${made.id}`]!
  await until(() => !!stored.runDir && existsSync(join(stored.runDir, 'run.json')), 'the run folder')
  const run = readFileSync(join(stored.runDir!, 'run.json'), 'utf8')
  assert.ok(run.includes('env_saved1'))
  assert.equal(run.includes(clean), false)
})
