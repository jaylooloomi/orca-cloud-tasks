// The work of the smoke test: sends one small task through the plugin's own service and provider, and
// checks what comes back. smoke.mjs runs it with real CLIs, the tests with stand-ins.
import { execFileSync } from 'node:child_process'
import { createHash, randomBytes } from 'node:crypto'
import { TaskService } from '../src/core/service.ts'
import { TaskStore } from '../src/core/store.ts'
import { AntigravityProvider } from '../src/providers/antigravity.ts'
import { ClaudeProvider } from '../src/providers/claude.ts'
import { ClaudeChecks } from '../src/providers/claude-check.ts'
import { CodexProvider } from '../src/providers/codex.ts'
import { RunFolders } from '../src/providers/runs.ts'
import { confirmedAtLaunch, previewProject } from '../src/project-send.ts'
import { readRepo } from '../src/providers/git.ts'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const MINUTE = 60_000

/**
 * A project send's folder, checked as the sidebar checks it. Only Claude takes a repository. The source reads
 * the same facts, and the launch re-checks them through the same function.
 */
async function checkRepository(path, provider, runs) {
  if (provider !== 'claude') throw new Error('only Claude takes a repository in a project send')
  const source = {
    saved: async () => '',
    workspace: async (id) => (id === 'smoke' ? { id, name: 'smoke', path } : undefined),
    read: (folder) => readRepo(folder, { neutral: runs.ensureNeutral() })
  }
  const answer = await previewProject(source, provider, { kind: 'repository', provider: 'claude', workspaceId: 'smoke' })
  if (!answer.ok) throw new Error(`the repository is refused: ${answer.code}`)
  return { source, preview: answer.preview }
}

/**
 * A read-only question about the repository: its version, and the commit it has here. The expected values come
 * from the checkout that was sent, read here, so the reply must come from the cloud's copy of this repository.
 */
function repositoryQuestion(path) {
  const value = randomBytes(16).toString('hex')
  const version = JSON.parse(readFileSync(join(path, 'package.json'), 'utf8')).version
  const commit = execFileSync('git', ['-C', path, 'rev-parse', '--short=12', 'HEAD'], { encoding: 'utf8' }).trim()
  return {
    text: `--version is the first word of this task and not an option. This is a read-only check: do not create, change, commit, push or open anything. Read the version field of package.json in this repository. Run \`git rev-parse --short=12 HEAD\` and \`uname -s\`, and run \`printf %s ${value} | sha256sum | cut -c1-12\`. Reply with exactly the four results, one per line, and nothing else.`,
    answer: createHash('sha256').update(value).digest('hex').slice(0, 12),
    extra: [version, commit]
  }
}

/** Ids are secret enough not to be shown in full: this gets copied into public files. */
export const short = (id) => (id ? `${id.slice(0, id.startsWith('session_') ? 12 : 8)}…` : 'none')

/** A task whose answer cannot be found in its own text. */
function question(more = '') {
  const value = randomBytes(16).toString('hex')
  return {
    // The first word looks like an option, to show that the text cannot become one.
    text: `--version is the first word of this task and not an option. Do not create or change files. Run \`uname -s\` and \`printf %s ${value} | sha256sum | cut -c1-12\`, then reply with nothing but the output of both commands.${more}`,
    answer: createHash('sha256').update(value).digest('hex').slice(0, 12)
  }
}

/**
 * Resolves to what was proved, and to the task. Throws when something is not as it should be.
 *
 * `earlier`: { task, answer } of a Codex task from another run, to send only a follow-up. `profile`: the
 * folder of the only Claude profile that may be used. `version`: gets a CLI and says which one it is.
 * `limit`, `step` and `person` are times: for a turn, for everything that follows it, and for a question
 * that only a person can answer.
 */
export async function liveTask(options) {
  const { provider, clis, base, project, port, say, environment, followUp = false, earlier, profile, version, env, now = Date.now, repository = false, first: given } = options
  const { limit = 15 * MINUTE, step = 2 * MINUTE, person = 3 * MINUTE, every = 2000 } = options
  const started = Date.now()
  // A local acceptance harness can pin the same pre-trusted empty directory as
  // the installed command. The public smoke command keeps its original default.
  const runs = options.runs ?? new RunFolders(base, clis)
  const workspace = { id: 'smoke', name: 'smoke', path: project }
  // A project send (`repository: true`): the folder is a Git checkout, and the facts are checked the way the
  // sidebar checks them, with the same code, before the task is created. The launch checks them again.
  const repo = repository ? await checkRepository(project, provider, runs) : undefined
  const saved = new Map()
  /** Every status that was ever saved. */
  const had = new Set()
  if (earlier) {
    const done = { provider, prompt: 'sent by an earlier run', status: 'done', queued: false, turns: 1, replyTurn: 1, evidence: [] }
    saved.set('task.earlier', { id: 'earlier', idempotencyKey: 'earlier', ...done, createdAt: started, updatedAt: started, workspace, cloudId: earlier.task })
  }
  const store = new TaskStore({
    get: async (k) => saved.get(k) ?? null,
    set: async (k, v) => {
      saved.set(k, v)
      if (k.startsWith('task.')) had.add(v.status)
    },
    delete: async (k) => void saved.delete(k),
    keys: async () => [...saved.keys()]
  })
  await store.load()
  const service = new TaskService({
    store,
    now,
    ...(repo ? { beforePanelLaunch: (task) => confirmedAtLaunch(repo.source, task) } : {}),
    providers: {
      codex: new CodexProvider({ runs, env, now }),
      claude: new ClaudeProvider({ runs, port, env, now, autoCheck: () => true, check: new ClaudeChecks(clis).run }),
      antigravity: new AntigravityProvider({ runs, port, env, now })
    },
    options: () => ({ maxLive: 1, enabled: { codex: true, claude: true, antigravity: true }, environment })
  })

  let id = 'earlier'
  let shown = ''
  const run = (task) => runs.read(task, now())
  /** Looks as often as the plugin does, and prints every new reason. `unknown` is the end, unless `goesOn`. */
  // Time that the CLI has waited for a person, over all its questions together (`person` is the budget).
  let asked = 0
  let askedSince
  async function until(what, ok, { time = limit, goesOn = false } = {}) {
    const end = Date.now() + time
    for (;;) {
      await service.tick()
      const task = service.get(id)
      const last = task.evidence.at(-1)
      const state = `${task.status}: ${last.code}${last.detail ? ` (${last.detail})` : ''}, cloud id ${short(task.cloudId)}`
      if (state !== shown) say((shown = state))
      if (ok(task, last)) return task
      if (task.status === 'needs_input') askedSince ??= Date.now()
      else if (askedSince !== undefined) {
        asked += Date.now() - askedSince
        askedSince = undefined
      }
      const waited = asked + (askedSince === undefined ? 0 : Date.now() - askedSince)
      if (waited > person) throw new Error(`${what} waits for a person: ${state}`)
      // A Claude session that could not be read once is read again, as in the plugin.
      const over = task.status === 'failed' || (task.status === 'unknown' && !goesOn && task.checks?.nextAt === undefined)
      if (over) throw new Error(`${what}: ${state}`)
      if (Date.now() > end) throw new Error(`${what}: no result in time (${state})`)
      await new Promise((r) => setTimeout(r, every))
    }
  }
  function expect(task, ...answers) {
    const missing = ['Linux', ...answers].filter((a) => !task.lastReply?.includes(a))
    if (missing.length > 0) throw new Error(`the reply lacks ${missing.join(' and ')}: ${JSON.stringify(task.lastReply?.slice(0, 300))}`)
    say(`the reply of turn ${task.replyTurn} holds Linux and ${answers.join(' and ')}, as computed here`)
  }
  const proved = []
  const prove = (what) => {
    proved.push(what)
    say(`proved: ${what}`)
  }

  let answer = earlier?.answer
  let task = service.get(id)
  if (!earlier) {
    // `first`: a text of the owner's own, with no answer to look for; its reply is shown, not checked.
    const first = given ?? (repo ? repositoryQuestion(project) : question())
    if (first.answer !== undefined && first.text.includes(first.answer)) throw new Error('the task text holds its own answer')
    ;({ id } = await service.create({
      provider, prompt: first.text, idempotencyKey: first.answer ?? randomBytes(8).toString('hex'), workspace,
      ...(repo ? { panel: true, project: repo.preview } : {})
    }))
    await service.confirm(id, { environment })
    const { launcher } = run(await until('the start', (t) => run(t).launcher !== undefined))
    // Before the first check, which would use the quota of that account.
    if (profile !== undefined && launcher.configDir !== profile) throw new Error('the task was started with another Claude profile than the one that was named')
    if (version) say(version(launcher))
    if (provider === 'antigravity') {
      // Its CLI never says that a turn is finished, so the plugin must not say it either. The task runs, then
      // it has stopped, and the reply can be read.
      await until('the first turn', (_, last) => last.code === 'agy_stopped')
      const end = Date.now() + step
      task = await until('the reply', (t) => t.lastReply?.includes(first.answer) || Date.now() > end, { goesOn: true })
    } else {
      task = await until('the first turn', (t) => t.status === 'done')
    }
    if (given) say(`reply: ${JSON.stringify(task.lastReply ?? '')}`)
    else expect(task, first.answer, ...(first.extra ?? []))
    answer = first.answer
    if (provider === 'antigravity' && !had.has('running')) throw new Error('the task was never seen running')
    prove(provider === 'antigravity' ? 'new task: running, stopped, answered' : 'new task')
  }

  if (followUp || earlier) {
    const second = question(' On a last line, repeat the 12 characters from your first reply in this conversation.')
    if (second.text.includes(answer)) throw new Error('the follow-up holds the first answer')
    await service.followUp(id, second.text, task.turns)
    const next = await until('the follow-up', (t) => t.status === 'done' && t.turns === 2)
    if (next.replyTurn !== 2 || next.cloudId !== task.cloudId) throw new Error('the follow-up did not stay in the same cloud task')
    expect(next, second.answer, answer)
    task = next
    prove('follow-up')
  }

  if (provider === 'antigravity') {
    const later = { time: step, goesOn: true }
    // The id that can be resumed is printed when the CLI ends. Reopening sends nothing.
    await port.exit(task.terminalId)
    await until('the conversation id', (t) => t.cloudId !== undefined, later)
    if ((await service.open(id)) !== 'resumed') throw new Error('the conversation was not reopened')
    task = await until('the reopened conversation', (t) => run(t).states.some((s) => s.conversation === t.cloudId), later)
    await port.exit(task.terminalId)
    task = await until('the end', (t) => run(t).exit !== undefined, later)
    prove('reopened')
    if (had.has('done')) throw new Error('the task was called done, and nothing can show that')
    prove('never "done"')
  }
  if (task.checks) say(`${task.checks.count} automatic checks`)
  say(`every status it had: ${[...had].join(', ')}`)
  if (!task.cloudId) throw new Error('no cloud id')
  return { proved, task }
}
