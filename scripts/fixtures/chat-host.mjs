// Stand-in for Orca's app in scripts/fixtures/chat-world.mjs. It runs under a copy of Node that stands next to
// resources/bin, so the plugin's own AgentFeed.publish finds the stand-in CLI as it finds the real one. It keeps
// the lease fresh and runs the terminals that the stand-in CLI asks for, with its own environment.
import { spawn, spawnSync } from 'node:child_process'
import { existsSync, openSync, readdirSync, readFileSync, unlinkSync, closeSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

const [root, home, world] = process.argv.slice(2)
// The plugin's own loader hooks for its TypeScript sources.
await import(pathToFileURL(join(root, 'scripts', 'agent-runtime.mjs')).href)
const { AgentFeed } = await import(pathToFileURL(join(root, 'src', 'agent-feed.ts')).href)
const feed = new AgentFeed(home)
const publish = () => feed.publish({ enabled: { codex: true, claude: true, antigravity: true }, maxLive: 4, autoCheck: true })
publish()
// As the worker does. An export of an older plugin, to see a test fail there, has no such module.
const starts = join(root, 'src', 'agent-starts.ts')
if (existsSync(starts) && !existsSync(join(world, 'no-starts'))) (await import(pathToFileURL(starts).href)).serveStarts(join(home, '.orca-cloud-tasks', 'agent-v1'), { enabled: () => true })
process.stdout.write('ready\n')

const terminals = []
const folder = join(world, 'terminals')
let published = Date.now()
const timer = setInterval(() => {
  if (existsSync(join(world, 'quit'))) {
    clearInterval(timer)
    // With what a terminal has started: that keeps the folders of the world in use.
    for (const t of terminals) {
      if (t.exitCode !== null) continue
      if (process.platform === 'win32') spawnSync(join(process.env.SystemRoot, 'System32', 'taskkill.exe'), ['/pid', String(t.pid), '/t', '/f'], { stdio: 'ignore', windowsHide: true })
      else t.kill()
    }
    process.exit(0)
  }
  if (Date.now() - published > 5000) {
    published = Date.now()
    try { publish() } catch { /* A reader can hold the old file for a moment. */ }
  }
  for (const name of readdirSync(folder).filter(n => n.endsWith('.command'))) {
    const command = readFileSync(join(folder, name), 'utf8')
    unlinkSync(join(folder, name))
    const out = openSync(join(folder, name.replace('.command', '.out')), 'a')
    terminals.push(spawn(command, { shell: true, stdio: ['ignore', out, out], windowsHide: true }))
    closeSync(out)
  }
}, 100)
