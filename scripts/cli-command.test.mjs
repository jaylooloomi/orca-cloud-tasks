// ORCA_CLI_COMMAND as Orca's Windows launcher writes it: a bare name, which means the CLI in the verified lease.
// Stand-in files only. Every home folder is temporary, and no test starts the real Orca CLI.
import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { installedCaller } from './mcp-server.mjs'

const key = 'jaylooloomi.cloud-tasks'
const session = '01234567-89ab-4cde-1234-123456789012'
const hash = 'e'.repeat(64)
const exe = process.platform === 'win32' ? 'orca.exe' : process.platform === 'darwin' ? 'orca' : 'orca-ide'
const agent = fileURLToPath(new URL('agent.mjs', import.meta.url))

/** A temporary home with a plugin folder, a stand-in CLI in the expected bundle layout, and a lease. */
function fixture(t, { lease = true, age = 0, cli = {}, entry } = {}) {
  const home = mkdtempSync(join(realpathSync(tmpdir()), 'ct-cli-'))
  t.after(() => rmSync(home, { recursive: true, force: true }))
  const root = join(home, 'plugins', key, hash)
  mkdirSync(join(root, 'scripts'), { recursive: true })
  writeFileSync(join(root, 'scripts', 'agent.mjs'), '')
  const bundle = join(home, 'Orca', 'resources', 'bin')
  mkdirSync(bundle, { recursive: true })
  const real = join(bundle, exe)
  writeFileSync(real, 'stand-in')
  const other = join(home, 'Other', 'resources', 'bin', exe)
  mkdirSync(join(home, 'Other', 'resources', 'bin'), { recursive: true })
  writeFileSync(other, 'stand-in')
  const leasePath = join(home, '.orca-cloud-tasks', 'agent-v1')
  mkdirSync(leasePath, { recursive: true })
  if (lease) {
    writeFileSync(join(leasePath, 'host.json'), JSON.stringify({ version: 1, updatedAt: Date.now() - age,
      cli: cli.lease ?? real, entry: entry ?? join(root, 'scripts', 'agent.mjs'), enabled: {} }))
  }
  return { home, root, real, other, bundle }
}

/** Runs installedCaller with the given environment, restoring the process environment afterwards. */
function withEnv(t, env) {
  const saved = { ...process.env }
  t.after(() => {
    for (const k of Object.keys(process.env)) if (!(k in saved)) delete process.env[k]
    Object.assign(process.env, saved)
  })
  for (const [k, v] of Object.entries(env)) {
    if (v === undefined) delete process.env[k]
    else process.env[k] = v
  }
}

/** The refusal code, or 'reached' when every check before the stand-in CLI passed. The stand-in cannot run. */
async function outcome(f) {
  const caller = installedCaller(f.root)
  try {
    const result = await caller('capabilities', {})
    return result.error ?? 'returned'
  } catch (err) {
    return 'reached'
  }
}

function env(f, cli) {
  return { HOME: f.home, USERPROFILE: f.home, ORCA_AGENT_SESSION_ID: session, ORCA_CLI_COMMAND: cli, PATH: '' }
}

test('bare orca and orca-ide use the CLI in the lease, and pass every check up to the first Orca call', async t => {
  for (const bare of ['orca', 'orca-ide']) {
    const f = fixture(t)
    withEnv(t, env(f, bare))
    assert.equal(await outcome(f), 'reached', bare)
  }
})

test('an absolute path equal to the lease still passes unchanged', async t => {
  const f = fixture(t)
  withEnv(t, env(f, f.real))
  assert.equal(await outcome(f), 'reached')
})

test('an arbitrary relative or unknown bare value is refused as unexpected', async t => {
  for (const value of ['orca.exe', '../orca.exe', './orca', 'orca-dev', 'node', 'Orca', '']) {
    const f = fixture(t)
    withEnv(t, env(f, value))
    assert.equal(await outcome(f), value === '' ? 'missing_orca_context' : 'unexpected_cli_command', JSON.stringify(value))
  }
})

test('an absolute path that differs from the lease is refused as a lease mismatch', async t => {
  const f = fixture(t)
  withEnv(t, env(f, f.other))
  assert.equal(await outcome(f), 'cli_lease_mismatch')
})

test('a missing lease is refused for a bare name and for an absolute path', async t => {
  for (const value of ['orca', null]) {
    const f = fixture(t, { lease: false })
    withEnv(t, env(f, value ?? f.real))
    assert.equal(await outcome(f), 'missing_lease')
  }
})

test('a stale lease is refused, not treated as a mismatch', async t => {
  for (const value of ['orca', null]) {
    const f = fixture(t, { age: 120000 })
    withEnv(t, env(f, value ?? f.real))
    assert.equal(await outcome(f), 'stale_lease')
  }
})

test('a bare name never runs a program found on PATH', async t => {
  // The lease points at a CLI that is missing. A PATH copy must not be used instead.
  const f = fixture(t)
  rmSync(f.real)
  const pathDir = join(f.home, 'bin')
  mkdirSync(pathDir)
  writeFileSync(join(pathDir, exe), 'stand-in on PATH')
  withEnv(t, { ...env(f, 'orca'), PATH: pathDir })
  assert.equal(await outcome(f), 'unverified_install')
})

test('a lease whose CLI path has the wrong shape is refused as an invalid lease', async t => {
  const f = fixture(t, { cli: { lease: 'relative' + exe } })
  withEnv(t, env(f, 'orca'))
  assert.equal(await outcome(f), 'invalid_lease')
})

test('the agent script refuses the same way when run from Orca with a bare name', t => {
  const f = fixture(t, { entry: agent })
  const run = (value) => spawnSync(process.execPath, [agent, 'inbox'], {
    input: '{}', encoding: 'utf8', windowsHide: true, timeout: 15000,
    env: { HOME: f.home, USERPROFILE: f.home, SystemRoot: process.env.SystemRoot, PATH: '', ORCA_AGENT_SESSION_ID: session, ORCA_CLI_COMMAND: value }
  })
  const bare = JSON.parse(run('orca').stdout.trim())
  assert.equal(bare.error, 'unavailable_or_unknown_outcome')
  assert.equal(JSON.parse(run(f.other).stdout.trim()).error, 'cli_lease_mismatch')
  assert.equal(JSON.parse(run('orca.exe').stdout.trim()).error, 'unexpected_cli_command')
})
