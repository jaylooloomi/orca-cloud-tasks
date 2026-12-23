// L1: `npm run verify`. The one gate, for every commit and in CI. No network, no account, no quota.
// The checks run side by side. One that cannot run here prints SKIPPED, which is not a pass, and the
// last line says so. Exit code: 1 if a check failed, else 0.
import { spawn } from 'node:child_process'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { checkPermissions } from './check-permissions.mjs'
import { scanRepository } from './scan-secrets.mjs'

const ROOT = fileURLToPath(new URL('..', import.meta.url))
const TSC = join(ROOT, 'node_modules', 'typescript', 'bin', 'tsc')
/** A run that hangs has failed. */
const LIMIT_MS = 120_000

/** Resolves to what is wrong, or undefined when the command ended with exit code 0. */
function run(command, ...args) {
  return new Promise((resolve) => {
    let output = ''
    const child = spawn(command, args, { cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true })
    // Not spawn's own `timeout`: up to Node 24.19 it kept this process alive when a program was missing.
    const timer = setTimeout(() => child.kill('SIGKILL'), LIMIT_MS)
    const end = (problem) => {
      clearTimeout(timer)
      resolve(problem)
    }
    for (const stream of [child.stdout, child.stderr]) stream.setEncoding('utf8').on('data', (d) => (output += d))
    child.on('error', (err) => end(String(err.message)))
    child.on('close', (code, signal) => {
      if (code === 0) return end(undefined)
      const lines = output.trim().split(/\r?\n/)
      const failures = lines.findIndex((l) => l.includes('failing tests'))
      const shown = failures < 0 ? lines.slice(-25) : lines.slice(failures, failures + 60)
      end([signal ? `stopped after ${LIMIT_MS / 1000} s` : `exit code ${code}`, ...shown].join('\n'))
    })
  })
}

const list = async (problems) => (problems.length > 0 ? problems.slice(0, 20).join('\n') : undefined)
const node = (...args) => run(process.execPath, ...args)

const hasOrca = (await run('orca', '--version')) === undefined
// Written before the parallel part, because two checks read it.
const typings = hasOrca ? await run('orca', 'plugin', 'types', '.') : undefined

/** Checks that need Orca are marked: they are skipped where it is not installed, as in CI. */
const checks = [
  ['types: core and providers', () => node(TSC, '-p', 'tsconfig.core.json')],
  ['tests: core and providers', () => node('--import', 'tsx', '--test', 'src/core/*.test.ts', 'src/providers/*.test.ts')],
  ['nothing private', () => list(scanRepository(ROOT))],
  ['permissions', () => list(checkPermissions(ROOT))],
  ['types: everything', async () => typings ?? node(TSC, '-p', 'tsconfig.json', '--noEmit'), 'orca'],
  ['orca plugin validate', () => run('orca', 'plugin', 'validate', '.'), 'orca'],
  ['orca plugin test', () => run('orca', 'plugin', 'test', '.'), 'orca'],
  ['orca plugin check', () => run('orca', 'plugin', 'check', '.'), 'orca']
]

const failed = []
const skipped = []
await Promise.all(
  checks.map(async ([name, check, needs]) => {
    if (needs === 'orca' && !hasOrca) {
      skipped.push(name)
      console.log(`SKIPPED  ${name}: Orca is not installed here`)
      return
    }
    const started = Date.now()
    const problem = await check().catch((err) => String(err?.stack ?? err))
    if (problem !== undefined) failed.push(name)
    console.log(`${problem === undefined ? 'PASS    ' : 'FAIL    '} ${name} (${((Date.now() - started) / 1000).toFixed(1)} s)`)
    if (problem !== undefined) console.log(problem.replace(/^/gm, '         '))
  })
)

if (failed.length > 0) console.log(`RESULT: FAIL (${failed.join('; ')})`)
else if (skipped.length > 0) console.log(`RESULT: what ran has passed; NOT FULLY VERIFIED, ${skipped.length} skipped`)
else console.log(`RESULT: PASS, all ${checks.length} checks`)
process.exitCode = failed.length > 0 ? 1 : 0
