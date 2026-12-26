// Generate the reviewed, single-line stdio launcher. The working directory
// belongs to the user's project. Never resolve a script or package there.
import { readFileSync, writeFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { pathToFileURL } from 'node:url'

/**
 * The digest of the committed (LF) server file. A file with CR characters on disk has another digest from the one
 * in git, so it is refused: pinning it would ship a launcher that rejects the real server for every user.
 */
export function serverDigest(file = new URL('mcp-server.mjs', import.meta.url)) {
  const content = readFileSync(file)
  if (content.includes(0x0d)) throw Error('scripts/mcp-server.mjs has CR line endings on disk. Convert it to LF (git stores LF) before pinning.')
  return createHash('sha256').update(content).digest('hex')
}

export function contribution() {
  const digest = serverDigest()
  const script = [
    "import{homedir}from'node:os'",
    "import{join,dirname,isAbsolute,basename}from'node:path'",
    "import{readFileSync,lstatSync}from'node:fs'",
    "import{createHash}from'node:crypto'",
    "import{pathToFileURL}from'node:url'",
    "const read=(p,n)=>{const s=lstatSync(p);if(!s.isFile()||s.nlink!==1||s.size>n)throw Error();return readFileSync(p)}",
    "try{const h=JSON.parse(read(join(homedir(),'.orca-cloud-tasks','agent-v1','host.json'),16384))",
    "const root=dirname(dirname(h.entry))",
    "if(!isAbsolute(root)||basename(dirname(root))!=='jaylooloomi.cloud-tasks'||!/^[a-f0-9]{64}$/.test(basename(root))||h.entry!==join(root,'scripts','agent.mjs'))throw Error()",
    "const p=join(root,'scripts','mcp-server.mjs')",
    "if(createHash('sha256').update(read(p,65536)).digest('hex')!=='" + digest + "')throw Error()",
    "await(await import(pathToFileURL(p).href)).serve(root)}catch{console.error('Cloud Tasks unavailable. Check the installed plugin and restart this session.');process.exitCode=1}"
  ].join(';')
  return { name: 'cloud-tasks', command: 'node', args: ['--input-type=module', '--eval', script] }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const file = new URL('../orca-plugin.json', import.meta.url)
  const json = readFileSync(file, 'utf8')
  const current = JSON.parse(json).contributes.mcpServers
  const line = '    "mcpServers": ' + JSON.stringify([contribution()]) + ','
  if (current && (current.length !== 1 || current[0].name !== 'cloud-tasks' ||
    !/^    "mcpServers": \[.*\],$/m.test(json))) throw Error('Check existing MCP contributions first')
  const updated = current ? json.replace(/^    "mcpServers": \[.*\],$/m, () => line)
    : json.replace('"contributes": {', () => '"contributes": {\n' + line)
  if (JSON.stringify(JSON.parse(updated).contributes.mcpServers) !== JSON.stringify([contribution()])) throw Error('Missing contribution')
  const runner = new URL('../skills/orca-cloud-tasks/scripts/run.mjs', import.meta.url)
  const content = readFileSync(runner, 'utf8')
  const pin = /^const expected = '[0-9a-f]{64}'$/m
  if (!pin.test(content)) throw Error('Missing skill pin')
  writeFileSync(runner, content.replace(pin, "const expected = '" + serverDigest() + "'"))
  writeFileSync(file, updated)
}
