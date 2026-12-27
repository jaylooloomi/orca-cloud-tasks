// Fails on a name that is used but never declared or imported (TypeScript's "Cannot find name", TS2304, and its
// spelling hint, TS2552) in the plugin's plain JavaScript: the scripts and the skill's scripts. Other type checks stay
// out: these files are not typed. Run as `npm run check`; pass files to check only those.
import { spawnSync } from 'node:child_process'
import { existsSync, readdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('..', import.meta.url))
const folders = ['scripts', 'skills/orca-cloud-tasks/scripts']
const listed = dir => !existsSync(join(root, dir)) ? [] : readdirSync(join(root, dir), { withFileTypes: true })
  .filter(e => e.isFile() && e.name.endsWith('.mjs')).map(e => join(root, dir, e.name))

export function unknownNames(files = folders.flatMap(listed)) {
  const tsc = join(root, 'node_modules', 'typescript', 'bin', 'tsc')
  const args = [tsc, '--noEmit', '--allowJs', '--checkJs', '--allowImportingTsExtensions', '--skipLibCheck',
    '--module', 'nodenext', '--target', 'es2022', '--strict', 'false', '--noImplicitAny', 'false', ...files]
  const run = spawnSync(process.execPath, args, { cwd: root, encoding: 'utf8', maxBuffer: 16 << 20 })
  if (run.error) throw run.error
  return (run.stdout ?? '').split('\n')
    .filter(line => /error TS(2304|2552):/.test(line))
    .map(line => line.replaceAll(root, '').replaceAll('\\', '/'))
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const hits = unknownNames(process.argv.length > 2 ? process.argv.slice(2).map(f => resolve(f)) : undefined)
  for (const hit of hits) console.error(hit)
  if (hits.length) { console.error(`${hits.length} name(s) used but not declared`); process.exit(1) }
  console.log('check: no undeclared names in the plugin scripts')
}
