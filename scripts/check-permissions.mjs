// Checks that the capabilities in orca-plugin.json match what the code actually calls, both ways:
// a call without its capability fails, and a declared capability nothing uses fails.
// Only literal host method names are checked; see docs/VERIFICATION.md L1 item 5.
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

/** Host methods the code may call, and the capability each one needs. */
export const METHOD_CAPABILITY = {
  'workspace.readContext': 'workspace:read',
  'workspace.list': 'workspace:read',
  'terminal.create': 'terminal:send',
  'terminal.read': 'terminal:read',
  'notifications.show': 'notifications:show'
}
/** Host methods a components panel may call with no capability (the person's press is the gate). */
export const NO_CAPABILITY = new Set(['shell.openExternal', 'plugin.request'])
/** Non-host APIs that need a capability just by being used. */
export const API_CAPABILITY = {
  'orca.storage.': 'storage:own',
  'orca.settings.': 'settings:own'
}

const CODE_DIR = 'src'

function sourceFiles(dir) {
  const out = []
  for (const name of readdirSync(dir)) {
    const full = join(dir, name)
    if (statSync(full).isDirectory()) out.push(...sourceFiles(full))
    else if (/\.(ts|tsx)$/.test(name) && !/\.test\.(ts|tsx)$/.test(name)) out.push(full)
  }
  return out
}

export async function checkPermissions(root = fileURLToPath(new URL('..', import.meta.url))) {
  const manifest = JSON.parse(readFileSync(join(root, 'orca-plugin.json'), 'utf8'))
  const declared = new Set((manifest.capabilities ?? []).map((c) => c.kind))
  const used = new Set()
  const problems = []

  for (const file of sourceFiles(join(root, CODE_DIR))) {
    const text = readFileSync(file, 'utf8')
    const rel = file.slice(root.length).replace(/\\/g, '/')
    for (const m of text.matchAll(/host\.call\(\s*['"]([\w.]+)['"]/g)) {
      const method = m[1]
      if (NO_CAPABILITY.has(method)) continue
      const cap = METHOD_CAPABILITY[method]
      if (!cap) {
        problems.push(`${rel}: host method "${method}" has no capability mapping in scripts/check-permissions.mjs`)
        continue
      }
      used.add(cap)
      if (!declared.has(cap)) problems.push(`${rel}: calls "${method}" but orca-plugin.json does not declare ${cap}`)
    }
    for (const [prefix, cap] of Object.entries(API_CAPABILITY)) {
      if (text.includes(prefix)) {
        used.add(cap)
        if (!declared.has(cap)) problems.push(`${rel}: uses ${prefix}* but orca-plugin.json does not declare ${cap}`)
      }
    }
  }

  for (const cap of declared) {
    if (!used.has(cap)) problems.push(`orca-plugin.json declares ${cap} but no code uses it; remove it`)
  }
  return problems
}

if (process.argv[1]?.endsWith('check-permissions.mjs')) {
  const problems = await checkPermissions()
  if (problems.length) {
    console.log(problems.join('\n'))
    process.exit(1)
  }
  console.log('declared capabilities match the code')
}
