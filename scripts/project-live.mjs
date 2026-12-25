// L2 for a project send: `node --import tsx scripts/project-live.mjs --live`
//
// Sends ONE read-only task to Claude about a fresh clone of the public repository on GitHub, from a
// new temporary folder. It uses quota, and it needs Orca running with a workspace open, for the terminal.
// The clone holds only what is on GitHub: no local folder is uploaded, and nothing is changed or pushed.
// The checks are the sidebar's (src/project-send.ts), and the launch checks them again.
//
// It passes when the task has a cloud id, the reply holds "Linux", the version of package.json and the
// commit of this clone, and the first 12 characters of the SHA-256 of a random value from this run.
//
// If Claude asks a question (for example, whether to upload the repository), the run waits for the person
// and then stops: this script never answers. Exit code: 0 passed, 1 failed, 2 skipped.
import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { parseArgs } from 'node:util'
import { checkSource, cliSource } from '../src/providers/clis.ts'
import { liveTask, short } from './live-task.mjs'
import { orca, OrcaTerminals } from './orca-terminals.mjs'

const REPOSITORY = 'https://github.com/jaylooloomi/orca-cloud-tasks.git'
const { values } = parseArgs({
  options: {
    live: { type: 'boolean', default: false },
    'wait-for-owner': { type: 'boolean', default: false },
    folder: { type: 'string' }
  }
})
// With --wait-for-owner, the person answers the CLI's questions in its terminal: up to 25 minutes of questions in
// total, then the run keeps watching. The script never answers, types into or focuses the terminal.
const OWNER_WAIT = { person: 25 * 60_000, limit: 40 * 60_000, title: 'Cloud Tasks project test' }
const clis = checkSource(cliSource())
const started = Date.now()
const masked = (text) => text.replace(/\b([0-9a-f]{8})-[0-9a-f]{4}-[0-9a-f-]{18,}/gi, '$1…')
const say = (text) => console.log(`${String(Math.round((Date.now() - started) / 1000)).padStart(4)} s  ${masked(text)}`)

/** What Orca 1.4.320 passes on to a plugin's worker. As in smoke.mjs. */
const PASSED_ON = `PATH HOME USERPROFILE USER LOGNAME USERNAME LANG LC_ALL LC_CTYPE TZ TMPDIR TEMP TMP XDG_RUNTIME_DIR
  DBUS_SESSION_BUS_ADDRESS SSH_AUTH_SOCK SYSTEMROOT SYSTEMDRIVE WINDIR COMSPEC PATHEXT PROCESSOR_ARCHITECTURE
  NUMBER_OF_PROCESSORS APPDATA LOCALAPPDATA PROGRAMDATA ORCA_USER_DATA_PATH NODE_EXTRA_CA_CERTS NODE_USE_SYSTEM_CA
  SSL_CERT_FILE SSL_CERT_DIR GIT_SSL_CAINFO GIT_SSL_CAPATH CURL_CA_BUNDLE REQUESTS_CA_BUNDLE`.split(/\s+/)

function finish(status, code, text) {
  console.log(`${clis === 'installed' ? 'L2 project' : 'DRY RUN project'} claude: ${status} (${masked(text)})`)
  process.exitCode = code
}

async function main() {
  for (const name of Object.keys(process.env)) if (!PASSED_ON.includes(name.toUpperCase())) delete process.env[name]
  Object.assign(process.env, { GIT_TERMINAL_PROMPT: '0', ELECTRON_RUN_AS_NODE: '1' })
  if (clis === 'installed' && !values.live) return finish('SKIPPED', 2, 'this starts the real CLI and uses quota: add --live')
  if (!(await orca('status').then(() => true, () => false))) return finish('SKIPPED', 2, 'needs a running Orca with a workspace open')

  // A new folder for the clone, so that no workspace of the person is read, changed or uploaded. `--folder` names
  // an existing checkout instead. It is read only, it is never removed, and the same checks refuse a changed one.
  const base = mkdtempSync(join(tmpdir(), 'cloud-tasks-project-run-'))
  const own = values.folder === undefined
  const checkout = own ? join(mkdtempSync(join(tmpdir(), 'cloud-tasks-project-clone-')), 'orca-cloud-tasks') : values.folder
  if (own) {
    const cloned = spawnSync('git', ['clone', '--quiet', '--depth', '1', REPOSITORY, checkout], { encoding: 'utf8', windowsHide: true })
    if (cloned.status !== 0) return finish('FAIL', 1, 'the clone from GitHub failed')
  }
  const wait = values['wait-for-owner'] ? OWNER_WAIT : {}
  const port = new OrcaTerminals({ title: wait.title })
  try {
    const { proved, task } = await liveTask({
      provider: 'claude', clis, base, project: checkout, port, say, repository: true,
      version: undefined, ...wait
    })
    finish('PASS', 0, `${proved.join(', ')}; cloud id ${short(task.cloudId)}`)
  } catch (err) {
    finish('FAIL', 1, String(err?.message ?? err))
  } finally {
    await port.closeAll()
    if (own) rmSync(join(checkout, '..'), { recursive: true, force: true, maxRetries: 3, retryDelay: 300 })
    // Kept after a failure, as smoke.mjs does: they hold the full cloud id and what the CLI printed.
    if (!process.exitCode) rmSync(base, { recursive: true, force: true, maxRetries: 3, retryDelay: 300 })
    else console.log(`the files of this run stay in the temporary folder: ${base.split(/[\\/]/).pop()}`)
  }
}

await main()
