// `npm run verify:repeat [times] [seconds]`: runs L1 several times on one commit and prints what a record needs:
// the commit, whether it is pushed and unchanged, and the real exit code of every run. (A pipe such as
// `npm run verify | tail` reports the exit code of `tail`.) A run in which something was skipped is not a
// pass. Exit code 0 only if all of it is fine.
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const times = Number(process.argv[2] ?? 3)
// The limit for each check, as `npm run verify -- <seconds>`: only a positive whole number. Without it verify.mjs uses
// its own limits, which are longer for the tests.
const seconds = process.argv[3]
if (seconds !== undefined && !/^[1-9]\d*$/.test(seconds)) {
  console.log(`seconds must be a positive whole number, not ${JSON.stringify(seconds)}`)
  process.exit(2)
}
const git = (...args) => spawnSync('git', args, { encoding: 'utf8' }).stdout.trim()
const state = () => ({ commit: git('rev-parse', 'HEAD'), pushed: git('rev-parse', '@{upstream}'), changes: git('status', '--porcelain') })

const before = state()
console.log(`commit ${before.commit}`)
console.log(`limit per check: ${seconds === undefined ? 'as in verify.mjs' : `${seconds} s`}`)
console.log(`pushed: ${before.commit === before.pushed ? 'yes' : 'NO'}; local changes: ${before.changes === '' ? 'none' : 'YES'}`)
let passed = 0
for (let i = 1; i <= times; i++) {
  const started = Date.now()
  const { status, signal, stdout } = spawnSync(process.execPath, [fileURLToPath(new URL('./verify.mjs', import.meta.url)), ...(seconds === undefined ? [] : [seconds])], { encoding: 'utf8' })
  const result = stdout.trim().split(/\r?\n/).at(-1)
  if (status === 0 && result.startsWith('RESULT: PASS')) passed += 1
  else console.log(stdout)
  console.log(`run ${i}: exit code ${status ?? signal}, ${Math.round((Date.now() - started) / 1000)} s, ${result}`)
}
const after = state()
const same = after.commit === before.commit && after.changes === before.changes
console.log(`${passed} of ${times} runs passed; the files ${same ? 'did not change' : 'CHANGED'} in between`)
process.exitCode = passed === times && same && before.changes === '' && before.commit === before.pushed ? 0 : 1
