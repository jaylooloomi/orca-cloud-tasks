// A chat whose MCP server has no Orca context (Codex starts MCP servers with a reduced environment) gets one
// command for the same operation, to run in its own shell. The owner's text travels as base64 on stdin, so no shell parses it.
import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { callTool, installedCaller, shellCommand } from './mcp-server.mjs'

const key = 'jaylooloomi.cloud-tasks'
const hash = 'e'.repeat(64)
const session = '01234567-89ab-4cde-1234-123456789012'
const receipt = 'f'.repeat(32)
// Quotes, expansions, cmd and PowerShell metacharacters, a line break, non-ASCII text and a backslash.
const hostile = 'He said "hi" $HOME `x` %PATH% !bang & | < > ^ ; \'quote\' \\back 中文 😀\nand a line break'
// A stand-in for run.mjs: prints the argument and the stdin it received, as ASCII JSON so no console codepage matters.
const STUB = `const chunks = []
for await (const c of process.stdin) chunks.push(c)
const text = JSON.stringify({ argv: process.argv.slice(2), stdin: Buffer.concat(chunks).toString('utf8') })
console.log(text.replace(/[\\u0080-\\uffff]/g, c => '\\\\u' + c.charCodeAt(0).toString(16).padStart(4, '0')))
`

function install(t, { base = 'ct-shell-', runner = true } = {}) {
  const home = mkdtempSync(join(realpathSync(tmpdir()), base))
  t.after(() => rmSync(home, { recursive: true, force: true }))
  // A space in the path checks the quoting that a real user name can need.
  const root = join(home, 'with space', key, hash)
  mkdirSync(join(root, 'skills', 'orca-cloud-tasks', 'scripts'), { recursive: true })
  if (runner) writeFileSync(join(root, 'skills', 'orca-cloud-tasks', 'scripts', 'run.mjs'), STUB)
  return root
}

function withEnv(t, env) {
  const saved = { ...process.env }
  t.after(() => {
    for (const k of Object.keys(process.env)) if (!(k in saved)) delete process.env[k]
    Object.assign(process.env, saved)
  })
  for (const [k, v] of Object.entries(env)) {
    if (v === undefined) delete process.env[k]
    else process.env[k] = v
  }
}

const dispatch = { provider: 'codex', prompt: hostile, requestId: 'a'.repeat(32) }
const decode = result => JSON.parse(result.content[0].text)

test('the command runs the same operation with the same owner text in bash, PowerShell and cmd', t => {
  const root = install(t)
  const command = shellCommand(root, 'cloud_dispatch', dispatch)
  assert.equal(typeof command, 'string')
  const dir = mkdtempSync(join(realpathSync(tmpdir()), 'ct-run-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const shells = [
    { name: 'bash', file: 'run.sh', exe: process.platform === 'win32' ? 'C:/Program Files/Git/bin/bash.exe' : 'bash', args: f => [f] },
    { name: 'powershell', file: 'run.ps1', exe: 'C:/Windows/System32/WindowsPowerShell/v1.0/powershell.exe', args: f => ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', f] },
    { name: 'cmd', file: 'run.cmd', exe: 'C:\\Windows\\System32\\cmd.exe', args: f => ['/d', '/c', f] }
  ]
  for (const shell of shells) {
    if (shell.name === 'powershell' && process.platform !== 'win32') continue
    if (shell.name === 'cmd' && process.platform !== 'win32') continue
    if (!existsSync(shell.exe)) { t.diagnostic(`${shell.name} not found, skipped`); continue }
    const file = join(dir, shell.file)
    writeFileSync(file, command + '\n')
    const out = spawnSync(shell.exe, shell.args(file), { encoding: 'utf8', timeout: 30000, windowsHide: true, env: process.env })
    assert.equal(out.status, 0, `${shell.name}: ${out.stderr}`)
    const result = JSON.parse(out.stdout.trim().split(/\r?\n/).pop())
    assert.deepEqual(result.argv, ['cloud_dispatch'], shell.name)
    assert.equal(result.stdin, JSON.stringify(dispatch), shell.name)
  }
})

test('missing Orca context returns the command for the same operation and nothing private', async t => {
  const root = install(t)
  withEnv(t, { ORCA_AGENT_SESSION_ID: undefined, ORCA_CLI_COMMAND: undefined })
  const response = await callTool('cloud_dispatch', dispatch, installedCaller(root))
  const body = decode(response)
  assert.equal(body.error, 'missing_orca_context')
  assert.equal(body.command, shellCommand(root, 'cloud_dispatch', dispatch))
  assert.equal(response.isError, true)
  assert.doesNotMatch(response.content[0].text, new RegExp(session))
})

test('cloud_ack gets no command, so the receipt never leaves the server through the refusal', async t => {
  const root = install(t)
  withEnv(t, { ORCA_AGENT_SESSION_ID: undefined, ORCA_CLI_COMMAND: undefined })
  const args = { id: 'b'.repeat(32), receipt }
  const response = await callTool('cloud_ack', args, installedCaller(root))
  const body = decode(response)
  assert.equal(body.error, 'missing_orca_context')
  assert.equal(body.command, undefined)
  assert.match(body.action, /later|repeat/)
  assert.doesNotMatch(response.content[0].text, new RegExp(receipt))
})

test('no command is offered for a root, runner, tool or length that cannot be checked', t => {
  const root = install(t)
  assert.equal(shellCommand(root, 'cloud_ack', { id: 'b'.repeat(32), receipt }), null)
  assert.equal(shellCommand(root, 'cloud_nope', {}), null)
  assert.equal(shellCommand(root, 'cloud_capabilities', {}) !== null, true)
  assert.equal(shellCommand(join(root, '..', '..', 'elsewhere', hash), 'cloud_capabilities', {}), null)
  assert.equal(shellCommand(install(t, { runner: false }), 'cloud_capabilities', {}), null)
  assert.equal(shellCommand(root, 'cloud_draft', { provider: 'codex', prompt: 'a'.repeat(8000) }), null, 'too long for cmd.exe')
  const dollar = install(t, { base: 'ct$shell-' })
  assert.equal(shellCommand(dollar, 'cloud_capabilities', {}), null, 'a root with a shell metacharacter is refused')
})

test('the command text holds no quote, expansion or line break outside the quoted node argument', t => {
  const root = install(t)
  const command = shellCommand(root, 'cloud_dispatch', dispatch)
  // The Node that runs this test, unquoted (no spaces in its path), or the word node when its path has spaces.
  const node = process.execPath.replaceAll('\\', '/')
  const first = /^node -e "|^[^ "]+ -e "/.exec(command)?.[0]
  assert.ok(first, command.slice(0, 60))
  assert.ok(first.startsWith(/\s/.test(node) ? 'node' : node), first)
  const inner = command.slice(first.length, -1)
  assert.doesNotMatch(inner, /[$`!%\\^&|<>"\n\r]/)
})
