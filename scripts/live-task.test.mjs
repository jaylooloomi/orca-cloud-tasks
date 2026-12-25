// What the smoke test does with each service, through the plugin's own code, with stand-ins for the CLIs.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { writeFileSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { join } from 'node:path'
import { describe, it } from 'node:test'
import { FakeTerminals, tempDir, TEST_CLIS, until, world } from '../src/providers/fixtures/kit.ts'
import { liveTask } from './live-task.mjs'
import { PrivateRuns } from './agent-command.mjs'

/** Ends the CLI the way its stand-in understands it. What the real one needs is in orca-terminals.test.mjs. */
class Terminals extends FakeTerminals {
  constructor(w) {
    super(w.env)
    this.w = w
  }

  /** With `shows` set it answers only when that is on the screen. */
  async create(input) {
    const id = await super.create(input)
    if (this.shows) await until(() => this.opened.at(-1).rows.some((row) => row.startsWith(this.shows)), this.shows)
    return id
  }

  async exit(id) {
    const { child } = this.opened[Number(id.slice(5))]
    this.w.signal('quit')
    await until(() => child.exitCode !== null, 'the end of the CLI')
    await rm(join(this.w.dir, 'quit'))
  }
}

async function send(provider, setting, more = {}) {
  const w = world()
  w.set({ antigravity: 'agy' }[provider] ?? provider, setting)
  const clock = { ahead: 0 }
  const lines = []
  const say = (text) => {
    lines.push(text)
    // The first automatic check comes after a minute.
    if (text.includes('claude_created')) clock.ahead = 61_000
    if (text.includes('agy_working')) w.signal('seen')
  }
  const port = Object.assign(new Terminals(w), { shows: more.shows })
  const task = { provider, clis: TEST_CLIS, base: tempDir('home-'), project: tempDir('project-'), port, say, env: w.env }
  const result = liveTask({ ...task, now: () => Date.now() + clock.ahead, every: 50, limit: 15_000, ...more })
  const [{ proved, task: end } = {}, error] = await result.then((r) => [r], (err) => [undefined, err.message])
  return { w, lines, proved, end, error, output: lines.join('\n') }
}

describe('the live task', { concurrency: true }, () => {
  it('can check Antigravity using the installed command’s empty-directory guard', async () => {
    const project = tempDir('empty-')
    const runs = new PrivateRuns(tempDir('trusted-run-'), TEST_CLIS, project)
    const { proved, error, output } = await send('antigravity', { mode: 'solve', until: 'seen' }, { project, runs })
    assert.deepEqual([error, proved], [undefined, ['new task: running, stopped, answered', 'reopened', 'never "done"']], output)
  })
  it('passes for Codex, with a follow-up and the environment that was named', async () => {
    const { w, proved, error, output } = await send('codex', { mode: 'solve' }, { followUp: true, environment: 'env_1' })
    assert.deepEqual([error, proved], [undefined, ['new task', 'follow-up']], output)
    assert.deepEqual(w.calls('codex')[0].args.slice(-3), ['--env', 'env_1', '-'])
  })

  it('passes for Claude, with the end that the session itself reports', async () => {
    const { w, proved, end, error, output } = await send('claude', { mode: 'solve' })
    assert.deepEqual([error, proved, end?.status], [undefined, ['new task'], 'done'], output)
    assert.equal(w.calls('claude').filter((c) => c.check).length, 1)
  })

  it('passes for Antigravity when it ran, stopped and answered, although it is never called done', async () => {
    const { w, proved, end, error, output } = await send('antigravity', { mode: 'solve', until: 'seen' })
    assert.deepEqual([error, proved], [undefined, ['new task: running, stopped, answered', 'reopened', 'never "done"']], output)
    assert.deepEqual([end.status, end.evidence.at(-1).code], ['unknown', 'agy_stopped'])
    assert.match(output, /every status it had: .*running.*unknown/)
    assert.deepEqual(w.calls('agy').map((c) => c.args.at(-1).slice(0, 14)), ['-i=--version i', '--conversation'])
  })

  it('fails for Antigravity when nobody saw it running', async () => {
    const { error } = await send('antigravity', { mode: 'solve' }, { shows: '? for shortcuts' })
    assert.equal(error, 'the task was never seen running')
  })

  it('fails when the reply lacks the answer, whatever the service says about the end', async () => {
    for (const provider of ['codex', 'antigravity']) {
      const { error } = await send(provider, {}, { step: 1000 })
      assert.match(error, /the reply lacks Linux and [0-9a-f]{12}/, provider)
    }
  })

  it('does not wait long for a person: it answers no question', async () => {
    const started = Date.now()
    const { error, w } = await send('claude', { mode: 'trust' }, { person: 500 })
    assert.match(error, /waits for a person: .*Trust this folder\?/)
    assert.ok(Date.now() - started < 12_000)
    w.signal('go')
  })

  it('does not ask for the state of a session that another Claude profile started', async () => {
    const { error, w } = await send('claude', { mode: 'solve' }, { profile: '/the/one/that/was/named' })
    assert.match(error, /another Claude profile/)
    assert.equal(w.calls('claude').filter((c) => c.check).length, 0)
  })
})

describe('a project send, with the same checks as the sidebar', { concurrency: true }, () => {
  it('starts Claude in the checkout, and its reply holds the version and the commit of that checkout', async () => {
    const repo = tempDir('checkout-')
    const git = (...args) => execFileSync('git', ['-c', 'core.autocrlf=false', '-c', 'user.name=test', '-c', 'user.email=test@example.invalid', ...args], { cwd: repo, encoding: 'utf8' })
    git('init', '-q', '-b', 'main')
    writeFileSync(join(repo, 'package.json'), JSON.stringify({ version: '9.9.9' }))
    git('add', 'package.json')
    git('commit', '-q', '-m', 'first')
    git('remote', 'add', 'origin', 'https://github.com/owner/repo.git')
    git('update-ref', 'refs/remotes/origin/main', 'HEAD')
    git('branch', '-q', '--set-upstream-to=origin/main', 'main')
    const { w, proved, end, error, output } = await send('claude', { mode: 'solve' }, { repository: true, project: repo })
    assert.deepEqual([error, proved, end?.status], [undefined, ['new task'], 'done'], output)
    const started = w.calls('claude').find((c) => c.args.some((a) => a.startsWith('--cloud=')))
    assert.equal(started?.cwd, repo)
  })

  it('refuses a folder that is not a checkout before anything is sent', async () => {
    const plain = tempDir('plain-')
    const { w, error, output } = await send('claude', { mode: 'solve' }, { repository: true, project: plain })
    assert.match(error, /the repository is refused: not_repository/, output)
    assert.equal(w.calls('claude').length, 0)
  })
})
