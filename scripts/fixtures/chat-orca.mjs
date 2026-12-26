// Stand-in for Orca's CLI in scripts/fixtures/chat-world.mjs: only the commands that a direct dispatch uses,
// answered so that the plugin's caller checks pass. It reads the world from CT_CHAT_WORLD.
import { appendFileSync, existsSync, readdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const world = process.env.CT_CHAT_WORLD
const args = process.argv.slice(2)
const option = name => args[args.indexOf(name) + 1]
appendFileSync(join(world, 'orca.jsonl'), JSON.stringify(args.slice(0, 3)) + '\n')
const session = '01234567-89ab-4cde-8f01-123456789012'
const [hash] = readdirSync(join(world, 'plugins', 'jaylooloomi.cloud-tasks'))
const plugin = { pluginKey: 'jaylooloomi.cloud-tasks', isDev: false, status: 'running', needsReconsent: false,
  source: { kind: 'git', url: 'https://github.com/jaylooloomi/orca-cloud-tasks.git', resolvedCommit: 'a'.repeat(40), contentHash: hash } }

function answer() {
  const [kind, action] = args
  if (kind === 'plugin' && action === 'list') return { plugins: [plugin] }
  if (kind === 'mcp' && action === 'list') return { servers: [{ pluginKey: plugin.pluginKey, agentsOff: [], enabledForNewWorkspaces: true, disabledWorkspaceCount: 0 }] }
  if (kind === 'agent' && action === 'show') return { orcaSessionId: session, kind: 'chat', state: 'working',
    places: [{ orcaSessionId: session, hostId: 'local', worktreeId: 'demo::/demo', agent: readFileSync(join(world, 'agent.txt'), 'utf8') }] }
  if (kind === 'terminal' && action === 'create') {
    const handle = 'term-' + Date.now()
    const file = join(world, 'terminals', handle)
    writeFileSync(file + '.tmp', option('--command'))
    renameSync(file + '.tmp', file + '.command')
    return { terminal: { handle } }
  }
  if (kind === 'terminal' && action === 'read') {
    const file = join(world, 'terminals', option('--terminal') + '.out')
    return { terminal: { tail: existsSync(file) ? readFileSync(file, 'utf8').split(/\r?\n/) : [] } }
  }
  if (kind === 'terminal' && action === 'focus') return {}
}
const result = answer()
process.stdout.write(JSON.stringify(result ? { ok: true, result } : { ok: false, error: { message: 'not in this stand-in' } }))
