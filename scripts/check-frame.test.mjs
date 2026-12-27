// The panel of 1.4.0 did not load in Orca: a file that it shares with the worker imported node:crypto.
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { checkFrames } from './check-frame.mjs'

function plugin(t, files, contributes = { panels: [{ id: 'p', entry: 'src/panel.tsx' }] }) {
  const dir = mkdtempSync(join(tmpdir(), 'check-frame-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  for (const [name, text] of Object.entries({ 'orca-plugin.json': JSON.stringify({ main: 'src/worker.ts', contributes }), 'src/worker.ts': "import 'node:fs'\n", ...files })) {
    mkdirSync(dirname(join(dir, name)), { recursive: true })
    writeFileSync(join(dir, name), text)
  }
  return checkFrames(dir)
}
const only = (t, text) => plugin(t, { 'src/panel.tsx': text, 'src/a.ts': 'export const a = 1\nexport type A = 1\n' }).problems

test('the panel of this plugin needs nothing from Node', () => {
  const { problems, files } = checkFrames(fileURLToPath(new URL('..', import.meta.url)))
  assert.deepEqual(problems, [])
  for (const file of ['src/panel.tsx', 'src/core/view.ts', 'src/core/project.ts']) assert.ok(files.includes(file), file)
  assert.ok(!files.includes('src/core/project-digest.ts') && !files.includes('src/worker.ts'))
})

test('finds the import that 1.4.0 shipped, two files away from the panel, and says how it got there', t => {
  const { problems } = plugin(t, {
    'src/panel.tsx': "import { row } from './core/view'\nexport default row\n",
    'src/core/view.ts': "import { digest } from './project'\nexport const row = digest\n",
    'src/core/project.ts': "// rules\nimport { createHash } from 'node:crypto'\nexport const digest = createHash\n"
  })
  assert.deepEqual(problems, ['src/core/project.ts:2 imports node:crypto, which only Node has (loaded by src/panel.tsx -> src/core/view.ts -> src/core/project.ts)'])
})

test('follows every kind of import that exists at run time', t => {
  for (const text of ["import 'node:fs'", "import fs from 'fs'", "import * as p from 'path/posix'", "export * from 'node:os'", "export { join } from 'path'", "import { type Stats } from 'node:fs'",
    "const f = () => import('node:fs')", "import x = require('node:fs')"]) assert.match(only(t, text).join('\n'), /which only Node has/, text)
  assert.match(only(t, "import x from 'left-pad'").join(), /imports left-pad, which Orca does not give to a panel/)
  assert.match(only(t, "import { mount } from 'orca/testing'").join(), /orca\/testing, which Orca does not give/)
  assert.match(only(t, 'const n = "x"; import(n)').join(), /only known at run time/)
  assert.match(only(t, "import './gone'").join(), /does not exist/)
})

test('leaves out what is gone at run time, and what Orca gives', t => {
  assert.deepEqual(only(t, "import type { Stats } from 'node:fs'\nexport type { Hash } from 'node:crypto'\nimport { atom } from 'orca'\nimport { a } from './a'\nimport type { A } from './a.js'\ntype T = import('node:fs').Stats\n// import 'node:fs'\nconst s = \"import 'node:fs'\"\nexport { a, atom, s, type T, type A, type Stats }"), [])
})

test('finds names that only Node has, and not properties, types or own variables of that name', t => {
  for (const text of ['process.env.X', 'const f = () => Buffer.from("x")', 'const o = { process }', 'globalThis.process', 'globalThis["process"]', 'const g = globalThis; g.process', 'require("x")', '__dirname', 'const v = <p>{process.pid}</p>'])
    assert.match(only(t, text).join(), /src\/panel\.tsx:1 uses \w+, which only Node has/, text)
  assert.deepEqual(only(t, 'const a = { process: 1, global: 2 }\na.process\nfunction f(process: number) { return process }\ninterface P { Buffer: number }\nlet b: Buffer\nconst { module } = { module: 1 }\nmodule'), [])
})

test('checks every entry of a frame, and does not pass when there is nothing that it can check', t => {
  const bad = { 'src/panel.tsx': '', 'src/editor.ts': "import 'node:fs'" }
  assert.match(plugin(t, bad, { panels: [{ entry: 'src/panel.tsx' }], customEditors: [{ entry: 'src/editor.ts' }] }).problems.join(), /src\/editor\.ts:1 imports node:fs/)
  assert.match(plugin(t, bad, {}).problems.join(), /nothing was checked/)
  assert.match(plugin(t, bad, { panels: [{ entry: 'panel.html' }] }).problems.join(), /cannot read this entry/)
})
