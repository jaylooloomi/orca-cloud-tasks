// Use only the matching Cloud Tasks installation. Refresh the pin with scripts/pin-mcp.mjs.
import { createHash } from 'node:crypto'
import { readFileSync, lstatSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, dirname, join, isAbsolute } from 'node:path'
import { pathToFileURL } from 'node:url'

const expected = '7ad7d5e4f9b9962531ff591dc5deff1ad628e772a6392ccb2841834292b46fca'
function read(path, max) {
  const s = lstatSync(path)
  if (!s.isFile() || s.nlink !== 1 || s.size > max) throw Error()
  return readFileSync(path)
}
try {
  if (process.argv.length !== 3 || process.stdin.isTTY) throw Error()
  const { entry } = JSON.parse(read(join(homedir(), '.orca-cloud-tasks', 'agent-v1', 'host.json'), 16384))
  const root = dirname(dirname(entry))
  if (!isAbsolute(root) || basename(dirname(root)) !== 'jaylooloomi.cloud-tasks' ||
      !/^[a-f0-9]{64}$/.test(basename(root)) || entry !== join(root, 'scripts', 'agent.mjs')) throw Error()
  const path = join(root, 'scripts', 'mcp-server.mjs')
  if (createHash('sha256').update(read(path, 65536)).digest('hex') !== expected) throw Error()
  const { callTool, installedCaller } = await import(pathToFileURL(path).href)
  let json = ''
  for await (const part of process.stdin.setEncoding('utf8')) {
    json += part
    if (json.length > 65536) throw Error()
  }
  const result = await callTool(process.argv[2], JSON.parse(json), installedCaller(root))
  console.log(result.content[0].text)
  if (result.isError) process.exitCode = 1
} catch {
  console.log(JSON.stringify({ error: 'unavailable_or_unknown_outcome', action: 'Check the plugin and existing task. Do not resend.' }))
  process.exitCode = 1
}
