// The installed command must work without tsx, node_modules or a build step.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { cpSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

test('Node loads the service and three provider classes from a clean install outside the working directory', t => {
  const dir = mkdtempSync(join(tmpdir(), 'ct runtime 測試 '))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const root = fileURLToPath(new URL('../', import.meta.url))
  const install = join(dir, 'plugin')
  const cwd = join(dir, 'empty')
  mkdirSync(cwd)
  mkdirSync(join(install, 'scripts'), { recursive: true })
  cpSync(join(root, 'scripts', 'agent-runtime.mjs'), join(install, 'scripts', 'agent-runtime.mjs'))
  cpSync(join(root, 'src'), join(install, 'src'), {
    recursive: true,
    filter: path => !path.endsWith('fixtures') && !path.includes('.test.')
  })
  const probe = `
    import { pathToFileURL } from 'node:url'
    const root = pathToFileURL(process.argv[1])
    await import(root.href + '/scripts/agent-runtime.mjs')
    const classes = []
    for (const file of ['core/service', 'providers/codex', 'providers/claude', 'providers/antigravity']) {
      const mod = await import(root.href + '/src/' + file + '.ts')
      classes.push(...Object.keys(mod).filter(name => /Provider$|TaskService$/.test(name)))
    }
    console.log(classes.join(','))
  `
  const { NODE_OPTIONS, NODE_PATH, ...env } = process.env
  const result = spawnSync(process.execPath, ['--input-type=module', '-e', probe, install], {
    cwd, env: { ...env, CLOUD_TASKS_CLIS_WITHIN: cwd }, timeout: 15000, encoding: 'utf8', windowsHide: true
  })
  assert.equal(result.status, 0, result.stderr)
  assert.equal(result.stdout.trim(), 'TaskService,CodexProvider,ClaudeProvider,AntigravityProvider')
})
