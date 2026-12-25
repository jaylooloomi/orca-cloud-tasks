// Checks that the capabilities in orca-plugin.json are exactly the ones the code uses: a call without
// its capability fails, and so does a declared capability that nothing uses.
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

/** Host methods the code may call, with the capability each one needs (Orca's host API reference). */
const METHODS = {
  'workspace.readContext': 'workspace:read',
  'workspace.list': 'workspace:read',
  'terminal.create': 'terminal:send',
  'terminal.read': 'terminal:read',
  'terminal.sendText': 'terminal:send',
  'terminal.focus': 'workspace:write',
  'notifications.show': 'notifications:show',
  'statusBar.update': undefined,
  'shell.openExternal': undefined
}
const APIS = { 'orca.storage.': 'storage:own', 'orca.settings.': 'settings:own' }
/** Tests, their helpers and the scenes for `orca plugin check` do not run inside Orca. */
const NOT_SHIPPED = /\.(test|check)\.tsx?$|[\\/]fixtures[\\/]|[\\/]fakes\.ts$/

export function checkPermissions(root = fileURLToPath(new URL('..', import.meta.url))) {
  const { capabilities = [] } = JSON.parse(readFileSync(join(root, 'orca-plugin.json'), 'utf8'))
  const declared = new Set(capabilities.map((c) => c.kind))
  const used = new Set()
  const problems = []
  for (const name of readdirSync(join(root, 'src'), { recursive: true })) {
    if (!/\.tsx?$/.test(name) || NOT_SHIPPED.test(name)) continue
    const text = readFileSync(join(root, 'src', name), 'utf8')
    const need = (capability, what) => {
      used.add(capability)
      if (!declared.has(capability)) problems.push(`src/${name}: ${what} needs ${capability}, which is not declared`)
    }
    for (const [, method] of text.matchAll(/host\s*\.call\(\s*(?:['"]([\w.]+)['"])?/g)) {
      if (method === undefined) problems.push(`src/${name}: a host call whose method is not written out`)
      else if (!(method in METHODS)) problems.push(`src/${name}: "${method}" is not in scripts/check-permissions.mjs`)
      else if (METHODS[method]) need(METHODS[method], method)
    }
    for (const [prefix, capability] of Object.entries(APIS)) if (text.includes(prefix)) need(capability, `${prefix}*`)
  }
  for (const capability of declared) if (!used.has(capability)) problems.push(`${capability} is declared but nothing uses it`)
  return problems
}

if (process.argv[1]?.endsWith('check-permissions.mjs')) {
  const problems = checkPermissions()
  console.log(problems.join('\n') || 'the declared capabilities match the code')
  process.exitCode = problems.length > 0 ? 1 : 0
}
