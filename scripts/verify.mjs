// L1: `npm run verify [-- <seconds for each check>]`. The one gate, for every commit and in CI. No network,
// no account, no quota. The checks run side by side. What cannot run here, a check or a single test, is
// named as SKIPPED. That is not a pass, and the last line says so. Exit code: 1 if something failed, else 0.
import { spawn, spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { checkPermissions } from './check-permissions.mjs'
import { scanRepository } from './scan-secrets.mjs'

const ROOT = fileURLToPath(new URL('..', import.meta.url))
const TSC = join(ROOT, 'node_modules', 'typescript', 'bin', 'tsc')
const WINDOWS = process.platform === 'win32'
/** A check that takes longer has failed. */
const LIMIT = Number(process.argv[2] ?? 120)
/**
 * Without a given time, the two test runs have more: they are the slow checks. Measured: 81 to 135 s for one,
 * and more than 120 s on Windows in CI.
 */
const TEST_LIMIT = Number(process.argv[2] ?? 300)

/**
 * An empty folder, as the only place that vendor CLIs may be started from (src/providers/clis.ts). In
 * `orca plugin check` nothing else would tell the plugin that this is not a real Orca. Tests name their own.
 */
const NO_CLIS = mkdtempSync(join(tmpdir(), 'cloud-tasks-verify-'))
const { FORCE_COLOR, ...inherited } = process.env
const ENV = { ...inherited, NO_COLOR: '1', CLOUD_TASKS_CLIS_WITHIN: NO_CLIS }

const running = new Set()

/** Ends a command and everything that it has started, which would go on alone. */
function stop(child) {
  if (WINDOWS) spawnSync('taskkill', ['/pid', String(child.pid), '/t', '/f'], { stdio: 'ignore', windowsHide: true })
  else process.kill(-child.pid, 'SIGKILL')
}
// Outside Windows each command is a process group of its own, which Ctrl+C does not reach.
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => (running.forEach(stop), process.exit(1)))

/** Resolves to the output, and to what is wrong unless the command ended with exit code 0. */
function run([command, ...args], more = {}, limit = LIMIT) {
  return new Promise((resolve) => {
    let output = ''
    const child = spawn(command, args, { cwd: ROOT, env: { ...ENV, ...more }, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true, detached: !WINDOWS })
    if (child.pid !== undefined) running.add(child)
    const end = (wrong) => {
      clearTimeout(timer)
      running.delete(child)
      if (wrong === undefined) return resolve({ output })
      const lines = output.trim().split(/\r?\n/)
      const failures = lines.findIndex((l) => l.includes('failing tests'))
      const shown = failures < 0 ? [...lines.slice(0, -25).filter((l) => l.includes('✖')), ...lines.slice(-25)] : lines.slice(failures, failures + 60)
      resolve({ output, problem: [wrong, ...shown].join('\n') })
    }
    // Not spawn's own `timeout`: up to Node 24.19 it kept this process alive when a program was missing.
    const timer = setTimeout(() => {
      stop(child)
      end(`not finished after ${limit} s`)
    }, limit * 1000)
    for (const stream of [child.stdout, child.stderr]) stream.setEncoding('utf8').on('data', (d) => (output += d))
    child.on('error', (err) => end(err.message))
    child.on('close', (code) => end(code === 0 ? undefined : `exit code ${code}`))
  })
}

/** Runs tests, and names the ones that were skipped. Reads what Node's reporter "spec" prints. */
async function runTests(command, more) {
  const { output, problem } = await run(command, more, TEST_LIMIT)
  if (problem !== undefined) return { problem }
  const lines = output.split(/\r?\n/)
  const count = (what) => Number(lines.map((l) => l.match(`^ℹ ${what} (\\d+)$`)?.[1]).find(Boolean))
  if (!(count('tests') > 0)) return { problem: 'It is not known that any test has run.' }
  if (count('todo') !== 0) return { problem: 'A test that is marked "todo" cannot fail.' }
  const skipped = lines.flatMap((l) => {
    const [, name, why] = /^\s*﹣ (.*) \([\d.]+ms\)(?: # (.*))?$/.exec(l) ?? []
    return name === undefined ? [] : [`${name}: ${why === undefined || why === 'SKIP' ? 'no reason given' : why}`]
  })
  // A suite that was skipped has a line, but does not count.
  return count('skipped') > skipped.length ? { problem: 'Tests were skipped, and it is not known which.' } : { skipped }
}

const list = async (problems) => ({ problem: problems.length > 0 ? problems.slice(0, 20).join('\n') : undefined })
const node = (...args) => run([process.execPath, ...args])
const orca = (...args) => ['orca', 'plugin', ...args, '.']
/** The command of `npm test`, which begins with "node". */
const [, ...test] = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')).scripts.test.split(' ')

const hasOrca = (await run(['orca', '--version'])).problem === undefined
// Written before the parallel part, because two checks read it.
const typings = hasOrca ? await run(orca('types')) : undefined

/** Checks that need Orca are marked: they are skipped where it is not installed, as in CI. */
const checks = [
  ['types: core and providers', () => node(TSC, '-p', 'tsconfig.core.json')],
  ['tests: core and providers', () => runTests([process.execPath, ...test])],
  ['names: scripts and skill', () => node(join(ROOT, 'scripts', 'check-names.mjs'))],
  ['panels load without Node', () => node(join(ROOT, 'scripts', 'check-frame.mjs'))],
  ['nothing private', () => list(scanRepository(ROOT))],
  ['permissions', () => list(checkPermissions(ROOT))],
  ['types: everything', async () => (typings.problem === undefined ? node(TSC, '-p', 'tsconfig.json', '--noEmit') : typings), 'orca'],
  ['orca plugin validate', () => run(orca('validate')), 'orca'],
  // It takes no options, but it is Node's test runner.
  ['orca plugin test', () => runTests(orca('test'), { NODE_OPTIONS: `${process.env.NODE_OPTIONS ?? ''} --test-reporter=spec`.trim() }), 'orca'],
  ['orca plugin check', () => run(orca('check')), 'orca']
]

const failed = []
const notRun = { checks: 0, tests: 0 }
await Promise.all(
  checks.map(async ([name, check, needs]) => {
    if (needs === 'orca' && !hasOrca) {
      notRun.checks++
      console.log(`SKIPPED  ${name}: Orca is not installed here`)
      return
    }
    const started = Date.now()
    const { problem, skipped = [] } = await check().catch((err) => ({ problem: String(err?.stack ?? err) }))
    if (problem !== undefined) failed.push(name)
    notRun.tests += skipped.length
    const result = problem !== undefined ? 'FAIL' : skipped.length > 0 ? 'PARTLY' : 'PASS'
    const more = problem === undefined ? skipped.map((test) => `SKIPPED  ${test}`) : problem.split('\n')
    console.log([`${result.padEnd(8)} ${name} (${((Date.now() - started) / 1000).toFixed(1)} s)`, ...more.map((l) => `         ${l}`)].join('\n'))
  })
)
rmdirSync(NO_CLIS)

if (failed.length > 0) console.log(`RESULT: FAIL (${failed.join('; ')})`)
else if (notRun.checks + notRun.tests > 0) console.log(`RESULT: what ran has passed; NOT FULLY VERIFIED, skipped: ${notRun.checks} checks, ${notRun.tests} tests`)
else console.log(`RESULT: PASS, all ${checks.length} checks`)
process.exitCode = failed.length > 0 ? 1 : 0
