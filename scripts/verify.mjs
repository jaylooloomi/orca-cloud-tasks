// L1 gate: `npm run verify`. Unit tests here are the ones that need no Orca runner; src/worker.test.ts
// imports orca/testing and runs under `orca plugin test` (checked in the orca-test step). Runs independent checks in parallel and prints one line per check.
// A check whose prerequisite is missing (for example the Orca CLI) prints SKIPPED, never PASS.
// Exit code is 1 if any check FAILs. SKIPPED does not fail the run, but the result line says so.
import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { checkPermissions } from './check-permissions.mjs'
import { scanRepository } from './scan-secrets.mjs'

const ROOT = fileURLToPath(new URL('..', import.meta.url))
const TSC = join(ROOT, 'node_modules', 'typescript', 'bin', 'tsc')

/** Runs a command with fixed arguments (never user text), no shell. */
function run(command, args, { cwd = ROOT } = {}) {
  return new Promise((resolve) => {
    const child = spawn(command, args, { cwd, shell: false, windowsHide: true })
    let output = ''
    child.stdout.on('data', (d) => (output += d))
    child.stderr.on('data', (d) => (output += d))
    child.on('error', (err) => resolve({ code: 1, output: String(err.message) }))
    child.on('close', (code) => resolve({ code: code ?? 1, output }))
  })
}

function tail(text, lines = 12) {
  return text.trim().split(/\r?\n/).slice(-lines).join('\n')
}

function outcome(r, tailLines) {
  return r.code === 0
    ? { status: 'PASS', detail: '' }
    : { status: 'FAIL', detail: tail(r.output, tailLines) }
}

const checks = [
  {
    name: 'typecheck-core',
    run: async () => outcome(await run(process.execPath, [TSC, '-p', 'tsconfig.core.json']), 20)
  },
  {
    name: 'unit',
    run: async () =>
      outcome(
        await run(process.execPath, [
          '--import',
          'tsx',
          '--test',
          'src/core/*.test.ts',
          'src/providers/*.test.ts'
        ]),
        40
      )
  },
  {
    name: 'typecheck-plugin',
    run: async (orcaPresent) => {
      if (!orcaPresent) return { status: 'SKIPPED', detail: 'Orca CLI not installed (needs `orca plugin types .`)' }
      if (!existsSync(join(ROOT, '.orca', 'types', 'tsconfig.json'))) {
        return { status: 'FAIL', detail: 'orca plugin types did not write .orca/types/tsconfig.json' }
      }
      return outcome(await run(process.execPath, [TSC, '-p', 'tsconfig.json', '--noEmit']), 20)
    }
  },
  {
    name: 'secrets-and-paths',
    run: async () => {
      const findings = await scanRepository(ROOT)
      return findings.length === 0
        ? { status: 'PASS', detail: '' }
        : { status: 'FAIL', detail: findings.slice(0, 10).join('\n') }
    }
  },
  {
    name: 'permissions',
    run: async () => {
      const problems = await checkPermissions(ROOT)
      return problems.length === 0
        ? { status: 'PASS', detail: '' }
        : { status: 'FAIL', detail: problems.join('\n') }
    }
  },
  ...['validate', 'test', 'check'].map((sub) => ({
    name: `orca-${sub}`,
    run: async (orcaPresent) => {
      if (!orcaPresent) return { status: 'SKIPPED', detail: 'Orca CLI not installed' }
      return outcome(await run('orca', ['plugin', sub, '.', '--json']), 20)
    }
  }))
]

const orcaPresent = (await run('orca', ['--version'])).code === 0
// Generate the editor typings once, before the parallel checks, so they never race each other.
if (orcaPresent) {
  const typed = await run('orca', ['plugin', 'types', '.'])
  if (typed.code !== 0) console.log(`FAIL     orca-types\n${tail(typed.output, 20)}`)
}

const results = await Promise.all(
  checks.map(async (c) => {
    try {
      return { name: c.name, ...(await c.run(orcaPresent)) }
    } catch (err) {
      return { name: c.name, status: 'FAIL', detail: String(err?.stack ?? err) }
    }
  })
)

for (const r of results) {
  console.log(`${r.status.padEnd(8)} ${r.name}`)
  if (r.detail && r.status !== 'PASS') console.log(r.detail.replace(/^/gm, '    '))
}

const failed = results.filter((r) => r.status === 'FAIL').map((r) => r.name)
const skipped = results.filter((r) => r.status === 'SKIPPED').map((r) => r.name)
if (failed.length) {
  console.log(`RESULT: FAIL (${failed.join(', ')})`)
  process.exit(1)
}
if (skipped.length) {
  console.log(`RESULT: checks that ran passed; NOT FULLY VERIFIED, skipped: ${skipped.join(', ')}`)
} else {
  console.log('RESULT: PASS (all checks ran)')
}
