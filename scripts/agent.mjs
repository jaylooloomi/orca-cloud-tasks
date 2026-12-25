import './agent-runtime.mjs'
import { basename, dirname, isAbsolute, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { lstatSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'

const { execute, Refusal, pump } = await import('./agent-command.mjs')
function launcher() {
  const path = join(homedir(), '.orca-cloud-tasks', 'agent-v1', 'host.json')
  const stat = lstatSync(path)
  if (!stat.isFile() || stat.nlink !== 1 || stat.size > 16384) throw new Refusal('invalid_lease')
  const host = JSON.parse(readFileSync(path, 'utf8'))
  const entry = fileURLToPath(import.meta.url)
  const command = host.cli
  const expected = process.platform === 'win32' ? 'orca.exe' : process.platform === 'darwin' ? 'orca' : 'orca-ide'
  if (host.entry !== entry || !Number.isSafeInteger(host.updatedAt) || host.updatedAt > Date.now() ||
      Date.now() - host.updatedAt > 60000 || typeof command !== 'string' || !isAbsolute(command) ||
      basename(command) !== expected || basename(dirname(command)) !== 'bin' ||
      basename(dirname(dirname(command))).toLowerCase() !== 'resources' ||
      !lstatSync(command).isFile() || (process.env.ORCA_CLI_COMMAND && process.env.ORCA_CLI_COMMAND !== command))
    throw new Refusal('orca_unavailable')
  return command
}
async function run(...args) {
  const cli = launcher()
  const { stdout } = await promisify(execFile)(cli, [...args, '--environment', 'local', '--json'],
    { windowsHide: true, timeout: 15000, maxBuffer: 4 * 1024 * 1024 })
  const response = JSON.parse(stdout)
  if (!response.ok) throw new Refusal('orca_unavailable')
  return response.result
}
try {
  if (process.argv.length === 3 && process.argv[2] === '--delivery-pulse') {
    const root = dirname(dirname(fileURLToPath(import.meta.url)))
    const { treeHash } = await import('./mcp-server.mjs')
    if (basename(dirname(root)) !== 'jaylooloomi.cloud-tasks' || treeHash(root) !== basename(root))
      throw new Refusal('unverified_install')
    launcher()
    await pump({ home: homedir(), installHash: basename(root), run })
    process.exit(0)
  }
  if (process.argv.length !== 3 || process.stdin.isTTY) throw new Refusal('expected_json_stdin')
  let data = ''
  for await (const chunk of process.stdin.setEncoding('utf8')) {
    data += chunk
    if (data.length > 65536) throw new Refusal('input_too_large')
  }
  const result = await execute(process.argv[2], JSON.parse(data), {
    home: homedir(), session: process.env.ORCA_AGENT_SESSION_ID, run
  })
  console.log(JSON.stringify(result))
} catch (err) {
  console.log(JSON.stringify({ error: err instanceof Refusal ? err.message : 'unavailable_or_unknown_outcome' }))
  process.exitCode = 1
}
