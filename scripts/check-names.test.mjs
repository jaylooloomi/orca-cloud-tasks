// The undefined-name check fails on the bug that 1.3.1 shipped: a helper that used dirname and basename without importing them.
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { unknownNames } from './check-names.mjs'

function fixture(t, text) {
  const dir = mkdtempSync(join(tmpdir(), 'check-names-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const file = join(dir, 'helper.mjs')
  writeFileSync(file, text)
  return file
}

test('a name used without an import is reported with its line', t => {
  const file = fixture(t, "import { join } from 'node:path'\nconst root = dirname(join('a', 'b'))\nconsole.log(root, basename(root))\n")
  const hits = unknownNames([file])
  assert.equal(hits.length, 2, hits.join('\n'))
  assert.match(hits[0], /\(2,\d+\): error TS2(304|552)/)
  assert.match(hits.join('\n'), /dirname/)
  assert.match(hits.join('\n'), /basename/)
})

test('a file that imports every name it uses has no hit', t => {
  const file = fixture(t, "import { basename, dirname, join } from 'node:path'\nconsole.log(dirname(join('a', 'b')), basename('x'))\n")
  assert.deepEqual(unknownNames([file]), [])
})

test('the plugin scripts and the skill scripts have no undeclared name', () => {
  assert.deepEqual(unknownNames(), [])
})
