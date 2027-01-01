// `npm run verify` as a black box: the real script in a small repository, with a stand-in for Orca.
import assert from 'node:assert/strict'
import { execFileSync, spawn, spawnSync } from 'node:child_process'
import { cpSync, existsSync, linkSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { delimiter, dirname, join } from 'node:path'
import { after, describe, it } from 'node:test'
import { fileURLToPath } from 'node:url'

const WINDOWS = process.platform === 'win32'
const REPOSITORY = fileURLToPath(new URL('..', import.meta.url))
const ROOT = realpathSync(mkdtempSync(join(tmpdir(), 'ctv-')))
after(() => rm(ROOT, { recursive: true, force: true, maxRetries: 10 }))

/** Where this computer has git, which one of the checks uses. */
const git = execFileSync(WINDOWS ? 'where' : 'which', ['git'], { encoding: 'utf8' }).split(/\r?\n/)[0]

/**
 * Orca is played by Node: `orca plugin test .` runs the file plugin.js of the repository, and that runs
 * the tests in the folder `orca`. It notes which step it was, and what it was given for the CLIs.
 * A shell stands in between, because on Windows Node ends the processes that it has started itself.
 */
const PLAYS_ORCA = `
import { spawnSync } from 'node:child_process'
import { appendFileSync, readdirSync } from 'node:fs'
const within = process.env.CLOUD_TASKS_CLIS_WITHIN
appendFileSync('node_modules/steps.jsonl', JSON.stringify({ step: process.argv[2], within, holds: within && readdirSync(within) }) + '\\n')
const test = '"' + process.execPath + '" --test orca/a.test.mjs'
if (process.argv[2] === 'test') process.exitCode = spawnSync(test, { shell: true, stdio: process.env.SAYS_NOTHING ? 'ignore' : 'inherit' }).status
`
const PASSES = `it('runs', () => {})`

async function verify({ tests = PASSES, orcaTests = PASSES, files = 'tests/*.test.mjs', orca = true, env = {}, command = ['verify.mjs'] } = {}) {
  const dir = mkdtempSync(join(ROOT, 'repo-'))
  const put = (name, text) => {
    mkdirSync(dirname(join(dir, name)), { recursive: true })
    writeFileSync(join(dir, name), text)
  }
  for (const name of ['verify.mjs', 'repeat-verify.mjs', 'check-permissions.mjs', 'scan-secrets.mjs', 'check-names.mjs']) cpSync(join(REPOSITORY, 'scripts', name), join(dir, 'scripts', name))
  put('package.json', JSON.stringify({ type: 'module', scripts: { test: 'node --test --test-timeout=1500 --test-force-exit --test-reporter=spec ' + files } }))
  put('orca-plugin.json', '{}')
  put('src/worker.ts', '')
  put('node_modules/typescript/bin/tsc', '')
  put('scripts/check-frame.mjs', '')
  put('.gitignore', 'node_modules\n')
  const file = (text) => `import { describe, it } from 'node:test'\n${text}\n`
  put('tests/a.test.mjs', file(tests))
  put('orca/a.test.mjs', file(orcaTests))
  put('plugin.js', PLAYS_ORCA)
  execFileSync(git, ['init', '--quiet'], { cwd: dir })

  const bin = join(dir, 'node_modules', '.bin')
  mkdirSync(bin)
  if (!WINDOWS) symlinkSync(git, join(bin, 'git'))
  if (orca && WINDOWS) linkOrCopy(process.execPath, join(bin, 'orca.exe'))
  else if (orca) symlinkSync(process.execPath, join(bin, 'orca'))
  const given = { ...process.env, ...env }
  // This test may run inside a test runner of its own.
  for (const name of Object.keys(given)) if (/^(path|node_test_context|node_options|cloud_tasks_.*)$/i.test(name)) delete given[name]
  given.PATH = [bin, ...(WINDOWS ? [dirname(git), join(process.env.SystemRoot, 'System32')] : [])].join(delimiter)

  const child = spawn(process.execPath, ['scripts/' + command[0], ...command.slice(1)], { cwd: dir, env: given, stdio: ['ignore', 'pipe', 'inherit'] })
  let output = ''
  child.stdout.setEncoding('utf8').on('data', (d) => (output += d))
  const code = await new Promise((resolve) => child.on('close', resolve))
  const lines = output.trim().split(/\r?\n/)
  const notes = join(dir, 'node_modules', 'steps.jsonl')
  const steps = existsSync(notes) ? readFileSync(notes, 'utf8').trim().split('\n').map((l) => JSON.parse(l)) : []
  return { dir, code, output, last: lines.at(-1), skipped: lines.filter((l) => l.includes('SKIPPED')).map((l) => l.trim().replace(/\s+/g, ' ')).sort(), steps }
}

function linkOrCopy(from, to) {
  try {
    linkSync(from, to)
  } catch {
    cpSync(from, to)
  }
}

describe('npm run verify', { concurrency: true }, () => {
  it('passes when everything has run', async () => {
    const { code, last, skipped, output } = await verify()
    assert.deepEqual([code, last, skipped], [0, 'RESULT: PASS, all 10 checks', []], output)
  })

  it('lets no step of Orca start a CLI that is installed: each gets an empty folder, which is gone afterwards', async () => {
    const { steps } = await verify()
    assert.deepEqual(steps.map((s) => s.step).sort(), ['check', 'test', 'types', 'validate'])
    assert.deepEqual([...new Set(steps.map((s) => JSON.stringify(s.holds)))], ['[]'])
    assert.deepEqual(steps.map((s) => existsSync(s.within)), [false, false, false, false])
  })

  it('names every test that was skipped, in both runners, and does not call that a pass', async () => {
    const { code, last, skipped, output } = await verify({
      tests: `it('runs', () => {})
        describe('a suite', () => { it('needs (1.5ms) # Windows', { skip: 'Windows only' }, () => {}) })
        describe('a whole suite', { skip: 'no compiler' }, () => { it('is not named', () => {}) })`,
      orcaTests: `it('runs', () => {}); it('skips itself', (t) => t.skip())`
    })
    assert.deepEqual(skipped, [
      'SKIPPED a whole suite: no compiler',
      'SKIPPED needs (1.5ms) # Windows: Windows only',
      'SKIPPED skips itself: no reason given'
    ], output)
    assert.deepEqual([code, last], [0, 'RESULT: what ran has passed; NOT FULLY VERIFIED, skipped: 0 checks, 3 tests'])
    assert.match(output, /^PARTLY +tests: core and providers/m)
    assert.match(output, /^PARTLY +orca plugin test/m)
  })

  it('names the checks that need Orca where it is not installed', async () => {
    const { code, last, skipped } = await verify({ orca: false })
    assert.equal(skipped.length, 4)
    assert.deepEqual([code, last], [0, 'RESULT: what ran has passed; NOT FULLY VERIFIED, skipped: 4 checks, 0 tests'])
  })

  const HANGS = `import { writeFileSync } from 'node:fs'
    it('hangs', () => new Promise(() => { writeFileSync('node_modules/pid', String(process.pid)); setInterval(() => {}, 1000) }))`
  /** The process in which that test ran. One that is left would hold files and never end. */
  const left = ({ dir }) => {
    try {
      return process.kill(Number(readFileSync(join(dir, 'node_modules', 'pid'), 'utf8')), 0)
    } catch {
      return false
    }
  }

  it('fails, with the name of the test, when one fails or never ends', async () => {
    const wrong = await verify({ tests: `it('is wrong', () => { throw new Error('no') })` })
    assert.deepEqual([wrong.code, wrong.last, wrong.output.includes('is wrong')], [1, 'RESULT: FAIL (tests: core and providers)', true], wrong.output)
    const endless = await verify({ tests: HANGS })
    assert.deepEqual([endless.code, endless.last, endless.output.includes('hangs')], [1, 'RESULT: FAIL (tests: core and providers)', true], endless.output)
    assert.equal(left(endless), false)
  })

  it('ends a check that does not end, with everything that it has started', async () => {
    const endless = await verify({ orcaTests: HANGS, command: ['verify.mjs', '8'] })
    assert.equal(endless.code, 1)
    assert.match(endless.output, /^FAIL +orca plugin test .*\n +not finished after 8 s$/m)
    assert.equal(left(endless), false)
  })

  it('fails when it cannot tell what has run, or when a test is marked in a way that it cannot fail', async () => {
    const silent = await verify({ env: { SAYS_NOTHING: '1' } })
    assert.deepEqual([silent.code, silent.last], [1, 'RESULT: FAIL (orca plugin test)'], silent.output)
    const none = await verify({ files: 'moved/*.test.mjs' })
    assert.deepEqual([none.code, none.last], [1, 'RESULT: FAIL (tests: core and providers)'], none.output)
    const todo = await verify({ orcaTests: `it('later', { todo: true }, () => { throw new Error('no') })` })
    assert.deepEqual([todo.code, todo.last], [1, 'RESULT: FAIL (orca plugin test)'], todo.output)
  })
})

it('npm run verify:repeat does not count a run in which something was skipped as passed', async () => {
  const [full, partly] = await Promise.all([true, false].map((orca) => verify({ orca, command: ['repeat-verify.mjs', '1'] })))
  assert.match(full.last, /^1 of 1 runs passed; /, full.output)
  assert.match(partly.last, /^0 of 1 runs passed; /, partly.output)
  // Neither is a record: this repository was never pushed.
  assert.deepEqual([full.code, partly.code], [1, 1])
})

it('npm run verify:repeat leaves the time limits to verify.mjs unless seconds are given', async () => {
  // A stand-in for verify.mjs that only says what it was given.
  const dir = mkdtempSync(join(ROOT, 'limits-'))
  mkdirSync(join(dir, 'scripts'))
  cpSync(join(REPOSITORY, 'scripts', 'repeat-verify.mjs'), join(dir, 'scripts', 'repeat-verify.mjs'))
  writeFileSync(join(dir, 'scripts', 'verify.mjs'), "console.log('RESULT: given ' + JSON.stringify(process.argv.slice(2)))")
  execFileSync(git, ['init', '--quiet'], { cwd: dir })
  const run = (...args) => spawnSync(process.execPath, ['scripts/repeat-verify.mjs', '1', ...args], { cwd: dir, encoding: 'utf8' })
  assert.match(run().stdout, /RESULT: given \[\]/)
  assert.match(run('900').stdout, /limit per check: 900 s[^]*RESULT: given \["900"\]/)
  assert.equal(run('0').status, 2)
})

it('the tests of this repository have a time limit, and the ones of this script are among them', () => {
  const { scripts } = JSON.parse(readFileSync(join(REPOSITORY, 'package.json'), 'utf8'))
  assert.match(scripts.test, / --test-timeout=\d{4,5} /)
  assert.ok(scripts.test.split(' ').includes('scripts/*.test.mjs'))
})
