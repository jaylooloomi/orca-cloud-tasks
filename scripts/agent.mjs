import './agent-runtime.mjs'
import { isAbsolute } from 'node:path'
import { homedir } from 'node:os'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'

const { execute, Refusal } = await import('./agent-command.mjs')
async function run(...args) {
  const cli = process.env.ORCA_CLI_COMMAND || 'orca'
  if (cli !== 'orca' && !isAbsolute(cli)) throw new Refusal('orca_unavailable')
  const { stdout } = await promisify(execFile)(cli, [...args, '--environment', 'local', '--json'],
    { windowsHide: true, timeout: 15000, maxBuffer: 4 * 1024 * 1024 })
  const response = JSON.parse(stdout)
  if (!response.ok) throw new Refusal('orca_unavailable')
  return response.result
}
try {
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
