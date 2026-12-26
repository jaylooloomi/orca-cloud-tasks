// A chat whose MCP server has no Orca context (Codex starts MCP servers with a reduced environment) gets one
// command for the same operation, to run in its own shell. The owner's text travels as base64 on stdin, so no shell parses it.
import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { copyFileSync, existsSync, linkSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { callTool, installedCaller, shellCommand, tools } from './mcp-server.mjs'

const key = 'jaylooloomi.cloud-tasks'
const hash = 'e'.repeat(64)
const session = '01234567-89ab-4cde-1234-123456789012'
const receipt = 'f'.repeat(32)
// Quotes, expansions, cmd and PowerShell metacharacters, a line break, non-ASCII text and a backslash.
const hostile = 'He said "hi" $HOME `x` %PATH% !bang & | < > ^ ; \'quote\' \\back 中文 😀\nand a line break'
// A stand-in for run.mjs: prints the argument and the stdin it received, as ASCII JSON so no console codepage matters.
// It exits 7 for cloud_wait, to check that the exit code of the command survives the shell.
const STUB = `const chunks = []
for await (const c of process.stdin) chunks.push(c)
const text = JSON.stringify({ argv: process.argv.slice(2), stdin: Buffer.concat(chunks).toString('utf8') })
console.log(text.replace(/[\\u0080-\\uffff]/g, c => '\\\\u' + c.charCodeAt(0).toString(16).padStart(4, '0')))
if (process.argv[2] === 'cloud_wait') process.exitCode = 7
`

const POWERSHELL = 'C:/Windows/System32/WindowsPowerShell/v1.0/powershell.exe'
const dispatch = { provider: 'codex', prompt: hostile, requestId: 'a'.repeat(32) }
const decode = result => JSON.parse(result.content[0].text)
/** The JSON that the command passes on stdin, read back from the command text. */
const payloadOf = command => JSON.parse(Buffer.from(/Buffer\.from\('([A-Za-z0-9+/=]+)','base64'\)/.exec(command)[1], 'base64').toString('utf8'))

function install(t, { base = 'ct-shell-', runner = true, spaced = false } = {}) {
  const home = mkdtempSync(join(realpathSync(tmpdir()), base))
  t.after(() => rmSync(home, { recursive: true, force: true }))
  // A space in the path checks the quoting that a real user name can need.
  const root = join(home, 'with space', key, hash)
  mkdirSync(join(root, 'skills', 'orca-cloud-tasks', 'scripts'), { recursive: true })
  if (runner) writeFileSync(join(root, 'skills', 'orca-cloud-tasks', 'scripts', 'run.mjs'), STUB)
  return root
}

/** This test's own Node in a folder whose name has a space, as on a machine where Node lives under Program Files. */
function spacedNode(t) {
  const dir = mkdtempSync(join(realpathSync(tmpdir()), 'ct node '))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const file = join(dir, 'node.exe')
  try { linkSync(process.execPath, file) } catch { copyFileSync(process.execPath, file) }
  return file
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

test('the Windows command runs the same operation with the same owner text in real PowerShell', { skip: process.platform !== 'win32' }, t => {
  const root = install(t)
  const command = shellCommand(root, 'cloud_dispatch', dispatch, { platform: 'win32' })
  assert.match(command, /^& "/, 'PowerShell needs the call operator before a quoted path')
  const dir = mkdtempSync(join(realpathSync(tmpdir()), 'ct-run-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const file = join(dir, 'run.ps1')
  writeFileSync(file, command + '\r\n')
  const out = spawnSync(POWERSHELL, ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', file], { encoding: 'utf8', timeout: 30000, windowsHide: true })
  assert.equal(out.status, 0, out.stderr)
  const result = JSON.parse(out.stdout.trim().split(/\r?\n/).pop())
  assert.deepEqual(result.argv, ['cloud_dispatch'])
  assert.equal(result.stdin, JSON.stringify(dispatch))
})

test('a Node path with a space works in PowerShell, and the exit code of the command survives', { skip: process.platform !== 'win32' }, t => {
  const root = install(t, { spaced: true })
  const node = spacedNode(t)
  const ok = shellCommand(root, 'cloud_capabilities', {}, { platform: 'win32', node })
  assert.ok(ok, 'a spaced Node path is accepted')
  assert.ok(ok.startsWith(`& "${node.replaceAll('\\', '/')}" -e "`), ok.slice(0, 80))
  // -Command runs the text as Codex does; the appended exit line shows $LASTEXITCODE, which is what the shell reports.
  const run = command => spawnSync(POWERSHELL, ['-NoProfile', '-NonInteractive', '-Command', command + '; exit $LASTEXITCODE'], { encoding: 'utf8', timeout: 60000, windowsHide: true })
  const good = run(ok)
  assert.equal(good.status, 0, good.stderr)
  assert.deepEqual(JSON.parse(good.stdout.trim().split(/\r?\n/).pop()).argv, ['cloud_capabilities'])
  const failing = shellCommand(root, 'cloud_wait', { id: 'b'.repeat(32), timeoutMs: 0 }, { platform: 'win32', node })
  const bad = run(failing)
  assert.equal(bad.status, 7, 'run.mjs exit code 7 must come back as the shell exit code')
})

test('the POSIX command runs the same operation with the same owner text in bash', { skip: !existsSync('C:/Program Files/Git/bin/bash.exe') && process.platform === 'win32' }, t => {
  const root = install(t)
  const command = shellCommand(root, 'cloud_dispatch', dispatch, { platform: 'linux' })
  assert.match(command, /^"/, 'no call operator outside PowerShell')
  const dir = mkdtempSync(join(realpathSync(tmpdir()), 'ct-sh-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const file = join(dir, 'run.sh')
  writeFileSync(file, command + '\n')
  const bash = process.platform === 'win32' ? 'C:/Program Files/Git/bin/bash.exe' : 'bash'
  const out = spawnSync(bash, [file], { encoding: 'utf8', timeout: 30000, windowsHide: true })
  assert.equal(out.status, 0, out.stderr)
  const result = JSON.parse(out.stdout.trim().split(/\r?\n/).pop())
  assert.deepEqual(result.argv, ['cloud_dispatch'])
  assert.equal(result.stdin, JSON.stringify(dispatch))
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
  assert.match(body.action, /once/)
  assert.match(body.action, /same requestId/)
})

test('after missing_orca_context the command is the first and only send, and the dispatch text says the same', async t => {
  const root = install(t)
  withEnv(t, { ORCA_AGENT_SESSION_ID: undefined, ORCA_CLI_COMMAND: undefined })
  const body = decode(await callTool('cloud_dispatch', dispatch, installedCaller(root)))
  assert.match(body.action, /first and only send for this request, not a resend/)
  const description = tools.find(t => t.name === 'cloud_dispatch').description
  // The rule of a refusal reads as one rule: no second send, except the one command that is the first send.
  assert.match(description, /do not send again, except a missing_orca_context refusal, which gives one command for the chat\'s shell: that command is the first and only send, not a resend\./)
  assert.doesNotMatch(description, /after a refusal or error, do not send again\. Send without/)
})

test('cloud_ack gets a command whose receipt reaches only the chat, never the plain text of the refusal', async t => {
  const root = install(t)
  withEnv(t, { ORCA_AGENT_SESSION_ID: undefined, ORCA_CLI_COMMAND: undefined })
  const args = { id: 'b'.repeat(32), receipt }
  const response = await callTool('cloud_ack', args, installedCaller(root))
  const body = decode(response)
  assert.equal(body.error, 'missing_orca_context')
  assert.deepEqual(payloadOf(body.command), args, 'the receipt travels in the base64 body')
  assert.doesNotMatch(body.action, new RegExp(receipt))
  assert.doesNotMatch(response.content[0].text.replace(/Buffer\.from\('[^']*'/, ''), new RegExp(receipt))
})

test('a wait longer than the shell allows is shortened in the command', async t => {
  const root = install(t)
  withEnv(t, { ORCA_AGENT_SESSION_ID: undefined, ORCA_CLI_COMMAND: undefined })
  for (const [name, timeoutMs] of [['cloud_wait', 25000], ['cloud_wait', 60000], ['cloud_result', 60000]]) {
    const body = decode(await callTool(name, { id: 'c'.repeat(32), timeoutMs }, installedCaller(root)))
    assert.equal(payloadOf(body.command).timeoutMs, 8000)
  }
})

test('no command is offered for a root, runner, tool or length that cannot be checked', t => {
  const root = install(t)
  assert.equal(shellCommand(root, 'cloud_nope', {}), null)
  assert.equal(shellCommand(root, 'cloud_capabilities', {}) !== null, true)
  assert.equal(shellCommand(join(root, '..', '..', 'elsewhere', hash), 'cloud_capabilities', {}), null)
  assert.equal(shellCommand(install(t, { runner: false }), 'cloud_capabilities', {}), null)
  assert.equal(shellCommand(root, 'cloud_draft', { provider: 'codex', prompt: 'a'.repeat(8000) }), null, 'too long for cmd.exe')
  const dollar = install(t, { base: 'ct$shell-' })
  assert.equal(shellCommand(dollar, 'cloud_capabilities', {}), null, 'a root with a shell metacharacter is refused')
  assert.equal(shellCommand(root, 'cloud_capabilities', {}, { node: '/x/no$de' }), null, 'a Node path with a metacharacter is refused')
})

test('the command text holds no quote, expansion or line break outside the quoted node argument', t => {
  const root = install(t)
  for (const platform of ['win32', 'linux']) {
    const command = shellCommand(root, 'cloud_dispatch', dispatch, { platform })
    const first = /^(?:& )?"[^"]+" -e "/.exec(command)?.[0]
    assert.ok(first, command.slice(0, 60))
    const inner = command.slice(first.length, -1)
    assert.doesNotMatch(inner, /[$`!%\\^&|<>"\n\r]/)
  }
})
