// L2: `npm run smoke -- --live --provider codex|claude|antigravity [--follow-up] [--environment <id>]`
//
// Sends one small real task through the plugin's own code and waits for its end. It USES QUOTA: one
// cloud task per run, one more turn with --follow-up (Codex), and a few small checks for Claude.
// `--task <cloud id> --answer <the 12 characters of its first reply>` instead goes on with a Codex task
// of an earlier run and sends only the follow-up.
//
// Nothing else in this repository may start installed CLIs, and this does so only with --live. With
// CLOUD_TASKS_CLIS_WITHIN=<folder> it is a dry run that can start stand-ins from that folder only.
//
// It passes when the task has a cloud id, reached `done`, and the reply holds "Linux" and the first 12
// characters of the SHA-256 of a random value from this run. The task text holds the value but not
// the answer, so neither an old reply nor an echo of the text can pass.
//
// The plugin's code gets only the environment variables that Orca gives a plugin, so that nothing works
// here just because of a variable of this terminal.
//
// Claude and Antigravity need a terminal: run it inside a workspace that is open in Orca. This is
// not L3. It does not show that the panel works inside Orca.
//
// Exit code: 0 passed, 1 failed, 2 skipped (something it needs is missing).
import { spawnSync } from 'node:child_process'
import { createHash, randomBytes } from 'node:crypto'
import { mkdirSync, mkdtempSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { parseArgs } from 'node:util'
import { TaskService } from '../src/core/service.ts'
import { TaskStore } from '../src/core/store.ts'
import { PROVIDERS } from '../src/core/types.ts'
import { AntigravityProvider } from '../src/providers/antigravity.ts'
import { ClaudeProvider } from '../src/providers/claude.ts'
import { ClaudeChecks } from '../src/providers/claude-check.ts'
import { checkSource, cliSource } from '../src/providers/clis.ts'
import { CodexProvider } from '../src/providers/codex.ts'
import { readRun, RunFolders } from '../src/providers/runs.ts'
import { orca, OrcaTerminals } from './orca-terminals.mjs'

const { values } = parseArgs({
  options: {
    live: { type: 'boolean', default: false },
    provider: { type: 'string' },
    'follow-up': { type: 'boolean', default: false },
    environment: { type: 'string' },
    task: { type: 'string' },
    answer: { type: 'string' }
  }
})
const provider = values.provider
const clis = checkSource(cliSource())
const DEADLINE_MS = 15 * 60_000
const started = Date.now()
/** No full ids: this output gets copied into public files. */
const masked = (text) => text.replace(/\b([0-9a-f]{8})-[0-9a-f]{4}-[0-9a-f-]{18,}/gi, '$1…')
const say = (text) => console.log(`${String(Math.round((Date.now() - started) / 1000)).padStart(4)} s  ${masked(text)}`)
const short = (id) => (id ? `${id.slice(0, id.startsWith('session_') ? 12 : 8)}…` : 'none')
const git = (...args) => spawnSync('git', args, { encoding: 'utf8' }).stdout?.trim()

/** What Orca 1.4.320 passes on to a plugin's worker, and what it adds. No proxy, no CODEX_HOME. */
const PASSED_ON = `PATH HOME USERPROFILE USER LOGNAME USERNAME LANG LC_ALL LC_CTYPE TZ TMPDIR TEMP TMP XDG_RUNTIME_DIR
  DBUS_SESSION_BUS_ADDRESS SSH_AUTH_SOCK SYSTEMROOT SYSTEMDRIVE WINDIR COMSPEC PATHEXT PROCESSOR_ARCHITECTURE
  NUMBER_OF_PROCESSORS APPDATA LOCALAPPDATA PROGRAMDATA ORCA_USER_DATA_PATH NODE_EXTRA_CA_CERTS NODE_USE_SYSTEM_CA
  SSL_CERT_FILE SSL_CERT_DIR GIT_SSL_CAINFO GIT_SSL_CAPATH CURL_CA_BUNDLE REQUESTS_CA_BUNDLE`.split(/\s+/)
function likeAPlugin() {
  for (const name of Object.keys(process.env)) if (!PASSED_ON.includes(name.toUpperCase())) delete process.env[name]
  Object.assign(process.env, { GIT_TERMINAL_PROMPT: '0', ELECTRON_RUN_AS_NODE: '1' })
}

function finish(status, code, text) {
  console.log(`${clis === 'installed' ? 'L2' : 'DRY RUN'} ${provider ?? '-'}: ${status} (${masked(text)})`)
  process.exitCode = code
}

/** A task whose answer cannot be found in its own text. */
function question(more = '') {
  const value = randomBytes(16).toString('hex')
  return {
    // The first word looks like an option, to show that the text cannot become one.
    text: `--version is the first word of this task and not an option. Do not create or change files. Run \`uname -s\` and \`printf %s ${value} | sha256sum | cut -c1-12\`, then reply with nothing but the output of both commands.${more}`,
    answer: createHash('sha256').update(value).digest('hex').slice(0, 12)
  }
}

async function main() {
  likeAPlugin()
  if (!PROVIDERS.includes(provider)) return finish('SKIPPED', 2, `use --provider ${PROVIDERS.join('|')}`)
  if (clis === 'installed' && !values.live) return finish('SKIPPED', 2, 'this starts the real CLI and uses quota: add --live')
  if (values.task !== undefined && (provider !== 'codex' || !/^[0-9a-f]{12}$/.test(values.answer ?? ''))) {
    return finish('SKIPPED', 2, '--task needs --provider codex and --answer <the 12 characters of its first reply>')
  }
  if (provider !== 'codex' && !(await orca('status').then(() => true, () => false))) {
    return finish('SKIPPED', 2, 'needs a running Orca for the terminal')
  }
  const commit = git('rev-parse', '--short=12', 'HEAD')
  const changes = commit ? (git('status', '--porcelain') ? ' with local changes' : ', clean tree') : 'unknown'
  console.log(`commit ${commit ?? ''}${changes}; ${new Date().toISOString().slice(0, 16)}Z; ${process.platform}, node ${process.version}, environment of a plugin`)

  // Always the same empty folder, so that Claude asks only once whether it is trusted. This script
  // does not answer that question.
  const project = join(tmpdir(), 'cloud-tasks-smoke', 'empty')
  mkdirSync(project, { recursive: true })
  if (readdirSync(project).length > 0) return finish('FAIL', 1, `${project} is not empty`)
  const base = mkdtempSync(join(tmpdir(), 'cloud-tasks-smoke-run-'))
  const runs = new RunFolders(base, clis)
  const port = new OrcaTerminals()
  const workspace = { id: 'smoke', name: 'smoke', path: project }
  const saved = new Map()
  if (values.task !== undefined) {
    const done = { provider, prompt: 'sent by an earlier run', status: 'done', queued: false, turns: 1, replyTurn: 1, evidence: [] }
    saved.set('task.earlier', { id: 'earlier', idempotencyKey: 'earlier', ...done, createdAt: started, updatedAt: started, workspace, cloudId: values.task })
  }
  const store = new TaskStore({
    get: async (k) => saved.get(k) ?? null,
    set: async (k, v) => void saved.set(k, v),
    delete: async (k) => void saved.delete(k),
    keys: async () => [...saved.keys()]
  })
  await store.load()
  const service = new TaskService({
    store,
    providers: {
      codex: new CodexProvider({ runs }),
      claude: new ClaudeProvider({ runs, port, autoCheck: () => true, check: new ClaudeChecks(clis).run }),
      antigravity: new AntigravityProvider({ runs, port })
    },
    options: () => ({ maxLive: 1, enabled: { codex: true, claude: true, antigravity: true }, environment: values.environment })
  })

  let shown = ''
  /** Looks as often as the plugin does, and prints every new reason. */
  async function until(what, id, ok) {
    while (Date.now() - started < DEADLINE_MS) {
      await service.tick()
      const task = service.get(id)
      const last = task.evidence.at(-1)
      const now = `${task.status}: ${last.code}${last.detail ? ` (${last.detail})` : ''}, cloud id ${short(task.cloudId)}`
      if (now !== shown) say((shown = now))
      if (ok(task)) return task
      // A Claude session that could not be read once is read again, as in the plugin.
      const over = task.status === 'failed' || (task.status === 'unknown' && task.checks?.nextAt === undefined)
      if (over) throw new Error(`${what}: ${now}`)
      await new Promise((r) => setTimeout(r, 2000))
    }
    throw new Error(`${what}: no result in time`)
  }
  function expect(task, ...answers) {
    const missing = ['Linux', ...answers].filter((a) => !task.lastReply?.includes(a))
    if (missing.length > 0) throw new Error(`the reply lacks ${missing.join(' and ')}: ${JSON.stringify(task.lastReply?.slice(0, 300))}`)
    say(`the reply of turn ${task.replyTurn} holds Linux and ${answers.join(' and ')}, as computed here`)
  }

  try {
    const proved = []
    let id = 'earlier'
    let answer = values.answer
    let task = service.get(id)
    if (!task) {
      const first = question()
      if (first.text.includes(first.answer)) throw new Error('the task text holds its own answer')
      ;({ id } = await service.create({ provider, prompt: first.text, idempotencyKey: first.answer, workspace }))
      await service.confirm(id)
      task = await until('the first turn', id, (t) => t.status === 'done')
      expect(task, first.answer)
      answer = first.answer
      proved.push('new task')
    }

    if (values['follow-up'] || values.task !== undefined) {
      const second = question(' On a last line, repeat the 12 characters from your first reply in this conversation.')
      if (second.text.includes(answer)) throw new Error('the follow-up holds the first answer')
      await service.followUp(id, second.text, task.turns)
      const next = await until('the follow-up', id, (t) => t.status === 'done' && t.turns === 2)
      if (next.replyTurn !== 2 || next.cloudId !== task.cloudId) throw new Error('the follow-up did not stay in the same cloud task')
      expect(next, second.answer, answer)
      task = next
      proved.push('follow-up')
    }

    if (provider === 'antigravity') {
      // The id that can be resumed is printed when the CLI ends. Reopening sends nothing.
      await port.type(task.terminalId, '/exit')
      task = await until('the conversation id', id, (t) => t.cloudId !== undefined)
      if ((await service.open(id)) !== 'resumed') throw new Error('the conversation was not reopened')
      task = await until('the reopened conversation', id, (t) => readRun(t.runDir, Date.now()).states.some((s) => s.conversation === t.cloudId))
      if (task.status !== 'done') throw new Error(`reopening changed the status to ${task.status}`)
      await port.type(task.terminalId, '/exit')
      await until('the end', id, (t) => readRun(t.runDir, Date.now()).exit !== undefined)
      proved.push('reopen')
    }
    if (task.checks) say(`${task.checks.count} automatic checks`)
    if (!task.cloudId) throw new Error('no cloud id')
    finish('PASS', 0, `${proved.join(', ')}; cloud id ${short(task.cloudId)}`)
  } catch (err) {
    finish('FAIL', 1, String(err?.message ?? err))
  } finally {
    await port.closeAll()
    if (process.exitCode) {
      // They hold the full cloud id and what the CLI printed.
      console.log(`the files of this run stay in the temporary folder: ${basename(base)}`)
    } else {
      try {
        rmSync(base, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 })
      } catch (err) {
        console.log(`note: could not remove ${basename(base)} from the temporary folder (${err.code})`)
      }
    }
  }
}

await main()
