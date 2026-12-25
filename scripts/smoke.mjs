// L2: `npm run smoke -- --live --provider codex|claude|antigravity [--follow-up] [--environment <id>]`
//
// Sends one small real task through the plugin's own code (live-task.mjs) and waits for its end. It USES
// QUOTA: one cloud task per run, one more turn with --follow-up (Codex), and a few small checks for Claude.
// `--task <cloud id> --answer <the 12 characters of its first reply>` instead goes on with a Codex task
// of an earlier run and sends only the follow-up. `--claude-profile <folder>` (Windows) names the Claude
// account to use, for people with several of them. Otherwise it is the one that is selected in Orca.
//
// Nothing else in this repository may start installed CLIs, and this does so only with --live. With
// CLOUD_TASKS_CLIS_WITHIN=<folder> it is a dry run that can start stand-ins from that folder only.
//
// It passes when the task has a cloud id, the reply holds "Linux" and the first 12 characters of the SHA-256
// of a random value from this run, and the status was right: `done` in the end for Codex and Claude. For
// Antigravity, whose CLI never says that a turn is finished: `running`, then `unknown`, and never `done`.
// The task text holds the value but not the answer, so neither an old reply nor an echo of it can pass.
//
// The plugin's code gets only the environment variables that Orca gives a plugin, so that nothing works
// here just because of a variable of this terminal.
//
// Claude and Antigravity need a terminal: run it inside a workspace that is open in Orca. This is
// not L3. It does not show that the panel works inside Orca.
//
// Exit code: 0 passed, 1 failed, 2 skipped (something it needs is missing).
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readdirSync, statSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { parseArgs } from 'node:util'
import { PROVIDERS } from '../src/core/types.ts'
import { checkSource, cliSource } from '../src/providers/clis.ts'
import { liveTask, short } from './live-task.mjs'
import { orca, OrcaTerminals } from './orca-terminals.mjs'

const { values } = parseArgs({
  options: {
    live: { type: 'boolean', default: false },
    provider: { type: 'string' },
    'follow-up': { type: 'boolean', default: false },
    environment: { type: 'string' },
    'claude-profile': { type: 'string' },
    task: { type: 'string' },
    answer: { type: 'string' }
  }
})
const provider = values.provider
const profile = values['claude-profile']
const clis = checkSource(cliSource())
const started = Date.now()
/** No full ids: this output gets copied into public files. */
const masked = (text) => text.replace(/\b([0-9a-f]{8})-[0-9a-f]{4}-[0-9a-f-]{18,}/gi, '$1…')
const say = (text) => console.log(`${String(Math.round((Date.now() - started) / 1000)).padStart(4)} s  ${masked(text)}`)
const git = (...args) => spawnSync('git', args, { encoding: 'utf8' }).stdout?.trim()

/** For the record. Installed CLIs may be started here and nowhere else. */
function version({ command, args }) {
  const { stdout } = spawnSync(command, [...args, '--version'], { encoding: 'utf8', timeout: 10_000, windowsHide: true })
  return `the CLI says: ${stdout?.trim().split(/\r?\n/)[0] || 'nothing about its version'}`
}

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

async function main() {
  likeAPlugin()
  if (!PROVIDERS.includes(provider)) return finish('SKIPPED', 2, `use --provider ${PROVIDERS.join('|')}`)
  if (clis === 'installed' && !values.live) return finish('SKIPPED', 2, 'this starts the real CLI and uses quota: add --live')
  if (values.task !== undefined && (provider !== 'codex' || !/^[0-9a-f]{12}$/.test(values.answer ?? ''))) {
    return finish('SKIPPED', 2, '--task needs --provider codex and --answer <the 12 characters of its first reply>')
  }
  // Its path is not printed: it holds the number of an account.
  if (profile !== undefined && !(provider === 'claude' && process.platform === 'win32' && statSync(profile, { throwIfNoEntry: false })?.isDirectory())) {
    return finish('SKIPPED', 2, '--claude-profile needs --provider claude, Windows, and a folder that exists')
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
  const port = new OrcaTerminals({ profile: profile && { folder: profile, note: join(base, 'profile.txt') } })
  if (provider === 'claude') console.log(`Claude account: the one ${profile ? 'that --claude-profile names' : 'that is selected in Orca'}`)

  try {
    const { proved, task } = await liveTask({
      provider, clis, base, project, port, say, profile,
      version: clis === 'installed' ? version : undefined,
      environment: values.environment,
      followUp: values['follow-up'],
      earlier: values.task === undefined ? undefined : { task: values.task, answer: values.answer }
    })
    finish('PASS', 0, `${proved.join(', ')}; cloud id ${short(task.cloudId)}`)
  } catch (err) {
    finish('FAIL', 1, String(err?.message ?? err))
  } finally {
    await port.closeAll()
    if (process.exitCode) {
      // They hold the full cloud id and what the CLI printed.
      console.log(`the files of this run stay in the temporary folder: ${basename(base)}`)
    } else {
      // Not rmSync: with letters like é in the path, Node 24.13 deletes nothing on Windows, or ends here.
      await rm(base, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 }).catch((err) =>
        console.log(`note: could not remove ${basename(base)} from the temporary folder (${err.code})`)
      )
    }
  }
}

await main()
