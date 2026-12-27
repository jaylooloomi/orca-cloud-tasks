// A Codex chat against a stand-in that cannot send. Real: the plugin's files in the installed layout, its
// manifest's MCP server, the one command that server gives the chat, run.mjs, the lease that AgentFeed.publish
// writes, and the launcher. Stand-ins: Orca's app and CLI, and the three vendor CLIs.
// Used by scripts/codex-chat.e2e.test.mjs. It never starts a real vendor CLI (CLOUD_TASKS_CLIS_WITHIN).
import { spawn, spawnSync } from 'node:child_process'
import {
  chmodSync, copyFileSync, cpSync, existsSync, linkSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync,
  renameSync, rmSync, symlinkSync, writeFileSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import { delimiter, dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

export const WINDOWS = process.platform === 'win32'
const REPO = fileURLToPath(new URL('../..', import.meta.url))
const HOST = fileURLToPath(new URL('./chat-host.mjs', import.meta.url))
const ORCA = fileURLToPath(new URL('./chat-orca.mjs', import.meta.url))
const FAKE_CLI = join(REPO, 'src', 'providers', 'fixtures', 'fake-cli.cjs')
const CSC = join(process.env.SystemRoot ?? '', 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe')
const POWERSHELL = 'C:/Windows/System32/WindowsPowerShell/v1.0/powershell.exe'
export const CAN_RUN = !WINDOWS || existsSync(CSC)
export const SESSION = '01234567-89ab-4cde-8f01-123456789012'
// What a Codex chat's shell had on the owner's machine: one literal entry from a "$PATH:" setting, and no system folder.
export const BROKEN_PATH = WINDOWS ? '$PATH:C:\\no-such-folder' : '$PATH:/no-such-folder'

const sleep = ms => new Promise(r => setTimeout(r, ms))
const same = (from, to) => { try { linkSync(from, to) } catch { copyFileSync(from, to) } }

/** A Windows program that only hands its command line to a Node script: Orca's CLI is started without a shell. */
const SHIM = String.raw`
using System;
using System.Diagnostics;
using System.IO;
static class Shim {
  static int Main() {
    var me = Process.GetCurrentProcess().MainModule.FileName;
    var target = File.ReadAllLines(me + ".target");
    var line = Environment.CommandLine;
    var end = line.StartsWith("\"") ? line.IndexOf('"', 1) + 1 : line.IndexOf(' ');
    var rest = end > 0 && end < line.Length ? line.Substring(end) : "";
    var start = new ProcessStartInfo(target[0], "\"" + target[1] + "\"" + rest) { UseShellExecute = false, RedirectStandardOutput = true };
    var child = Process.Start(start);
    child.StandardOutput.BaseStream.CopyTo(Console.OpenStandardOutput());
    child.WaitForExit();
    return child.ExitCode;
  }
}
`

/**
 * A program that runs one command line in a Windows job object which ends every process in it when the command
 * ends, detached ones too, with the limits measured on Antigravity's command tool: KILL_ON_JOB_CLOSE and
 * BREAKAWAY_OK. It is in the job itself and holds its only handle, so its end closes the job.
 */
const JOB = String.raw`
using System;
using System.Diagnostics;
using System.Runtime.InteropServices;
static class Job {
  [DllImport("kernel32.dll")] static extern IntPtr CreateJobObject(IntPtr security, string name);
  [DllImport("kernel32.dll")] static extern bool SetInformationJobObject(IntPtr job, int cls, byte[] info, int length);
  [DllImport("kernel32.dll")] static extern bool AssignProcessToJobObject(IntPtr job, IntPtr process);
  static int Main() {
    var job = CreateJobObject(IntPtr.Zero, null);
    var limits = new byte[IntPtr.Size == 8 ? 144 : 112];
    BitConverter.GetBytes(0x2800).CopyTo(limits, 16);
    if (!SetInformationJobObject(job, 9, limits, limits.Length) || !AssignProcessToJobObject(job, Process.GetCurrentProcess().Handle)) return 97;
    var line = Environment.CommandLine;
    var rest = line.Substring(line.StartsWith("\"") ? line.IndexOf('"', 1) + 1 : line.IndexOf(' ')).TrimStart();
    var end = rest.StartsWith("\"") ? rest.IndexOf('"', 1) + 1 : rest.IndexOf(' ');
    var start = new ProcessStartInfo(rest.Substring(0, end).Trim('"'), rest.Substring(end)) { UseShellExecute = false };
    var child = Process.Start(start);
    child.WaitForExit();
    return child.ExitCode;
  }
}
`

/** Builds JOB once for a world. Windows only. */
export function jobRunner(w) {
  const exe = join(w.dir, 'job.exe')
  if (!existsSync(exe)) {
    writeFileSync(join(w.dir, 'job.cs'), JOB)
    const built = spawnSync(CSC, ['/nologo', `/out:${exe}`, join(w.dir, 'job.cs')], { encoding: 'utf8', windowsHide: true })
    if (built.status !== 0) throw new Error('could not compile the job runner: ' + built.stdout + built.stderr)
  }
  return exe
}

function npmShim(target) {
  return ['@ECHO off', 'GOTO start', ':find_dp0', 'SET dp0=%~dp0', 'EXIT /b', ':start', 'SETLOCAL', 'CALL :find_dp0', '',
    'IF EXIST "%dp0%\\node.exe" (', '  SET "_prog=%dp0%\\node.exe"', ') ELSE (', '  SET "_prog=node"', '  SET PATHEXT=%PATHEXT:;.JS;=;%', ')', '',
    `endLocal & goto #_undefined_# 2>NUL || title %COMSPEC% & "%_prog%"  "%dp0%\\${target}" %*`, ''].join('\r\n')
}

// The stand-in Codex: it records what it got and answers with a word that a chat could not work out itself.
const codexProgram = (dir, wordFile = 'codeword.txt', gated = false) => `const fs = require('fs')
let text = ''
process.stdin.setEncoding('utf8').on('data', d => (text += d)).on('end', () => {
  fs.appendFileSync(${JSON.stringify(join(dir, 'calls.jsonl'))}, JSON.stringify({ name: 'codex', args: process.argv.slice(2), stdin: text, path: process.env.PATH }) + '\\n')
  const answer = () => {
  const word = fs.readFileSync(${JSON.stringify(join(dir, wordFile))}, 'utf8')
  for (const line of [{ type: 'thread.started', thread_id: 'thread-standin-1' }, { type: 'turn.started' },
    { type: 'item.completed', item: { type: 'agent_message', text: 'The code word is ' + word + '.', phase: 'final_answer' } },
    { type: 'turn.completed', usage: {} }]) process.stdout.write(JSON.stringify(line) + '\\n')
  }
  // A slow one says nothing until the test lets it.
  const look = () => (${gated} && !fs.existsSync(${JSON.stringify(join(dir, 'release'))}) ? setTimeout(look, 100) : answer())
  look()
})
`

/**
 * One program in `bin` under `name`. 'npm': the shim npm writes, which needs Node. 'volta': the two lines that
 * Volta writes, which hand over to a `volta` program elsewhere on PATH, which needs Node too.
 */
function install(w, name, program, kind) {
  const { bin, volta } = w
  if (!WINDOWS) {
    writeFileSync(join(bin, name), `#!/usr/bin/env node\n${program}`)
    return chmodSync(join(bin, name), 0o755)
  }
  const at = join('node_modules', name, 'cli.js')
  const holder = kind === 'volta' ? volta : bin
  mkdirSync(dirname(join(holder, at)), { recursive: true })
  writeFileSync(join(holder, at), program)
  if (kind !== 'volta') return writeFileSync(join(bin, `${name}.cmd`), npmShim(at))
  writeFileSync(join(bin, `${name}.cmd`), '@echo off\r\nvolta run %~n0 %*\r\n')
  writeFileSync(join(volta, 'volta.cmd'), `@node "%~dp0node_modules\\%2\\cli.js" %3 %4 %5 %6 %7 %8 %9\r\n`)
}

/**
 * Builds the world. `source`: the plugin's files to install (this repository, or an export of another commit).
 * `clis`: the vendor CLIs that Orca's PATH has, each 'npm' or 'volta'.
 */
export async function chatWorld({ source = REPO, clis = { codex: 'volta', claude: 'npm', agy: 'npm' }, codeword = 'quartz-heron-7319', chatCodex, gated = false, starts = true, agent = 'codex' } = {}) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'ct-chat-')))
  const home = join(dir, 'home')
  const bin = join(dir, 'cli-bin')
  const volta = join(dir, 'volta')
  const node = join(dir, 'node')
  const app = join(dir, 'app')
  for (const d of [home, bin, volta, node, join(app, 'resources', 'bin'), join(dir, 'terminals'), join(home, 'AppData', 'Roaming'), join(home, 'AppData', 'Local')]) mkdirSync(d, { recursive: true })

  // Node in a folder that holds nothing else, and a copy of it that plays Orca's app, so that the plugin finds
  // Orca's CLI next to the program it runs in, as it does in a real install.
  if (WINDOWS) same(process.execPath, join(node, 'node.exe'))
  else symlinkSync(process.execPath, join(node, 'node'))
  const appExe = join(app, WINDOWS ? 'Orca.exe' : 'orca-app')
  same(process.execPath, appExe)
  const cliName = WINDOWS ? 'orca.exe' : process.platform === 'darwin' ? 'orca' : 'orca-ide'
  const resources = process.platform === 'darwin' ? join(dir, 'Resources', 'bin') : join(app, 'resources', 'bin')
  mkdirSync(resources, { recursive: true })
  const orcaCli = join(resources, cliName)
  if (WINDOWS) {
    const cs = join(dir, 'shim.cs')
    writeFileSync(cs, SHIM)
    const built = spawnSync(CSC, ['/nologo', `/out:${orcaCli}`, cs], { encoding: 'utf8', windowsHide: true })
    if (built.status !== 0) throw new Error('could not compile the stand-in Orca CLI: ' + built.stdout + built.stderr)
    writeFileSync(orcaCli + '.target', `${process.execPath}\r\n${ORCA}\r\n`)
  } else {
    writeFileSync(orcaCli, `#!${process.execPath}\nprocess.env.CT_CHAT_WORLD ||= ${JSON.stringify(dir)}\nimport(${JSON.stringify(pathToFileURL(ORCA).href)})\n`)
    chmodSync(orcaCli, 0o755)
  }

  // The installed layout: jaylooloomi.cloud-tasks/<tree hash>.
  const plugins = join(dir, 'plugins', 'jaylooloomi.cloud-tasks')
  const staging = join(plugins, 'staging')
  mkdirSync(staging, { recursive: true })
  for (const name of ['orca-plugin.json', 'package.json', 'scripts', 'skills', 'src'])
    cpSync(join(source, name), join(staging, name), { recursive: true })
  const { treeHash } = await import(pathToFileURL(join(staging, 'scripts', 'mcp-server.mjs')).href)
  const hash = treeHash(staging)
  const root = join(plugins, hash)
  renameSync(staging, root)

  const w = { dir, home, bin, volta, node, root, hash, codeword, orcaCli }
  writeFileSync(join(dir, 'codeword.txt'), codeword)
  // What Orca says the chat is.
  writeFileSync(join(dir, 'agent.txt'), agent)
  // The stand-in app then keeps the lease fresh and starts no launcher.
  if (!starts) writeFileSync(join(dir, 'no-starts'), '')
  for (const [name, kind] of Object.entries(clis)) {
    const program = name === 'codex' ? codexProgram(dir, undefined, gated)
      : `process.env.FAKE_NAME = ${JSON.stringify(name)}\nprocess.env.FAKE_DIR = ${JSON.stringify(dir)}\nrequire(${JSON.stringify(FAKE_CLI)})\n`
    install(w, name, program, kind)
  }

  // A CLI that only the chat's own PATH has, with its own code word, to see which one ran.
  if (chatCodex) {
    w.chatBin = join(dir, 'chat-bin')
    mkdirSync(w.chatBin)
    writeFileSync(join(dir, 'chat-codeword.txt'), chatCodex)
    install({ ...w, bin: w.chatBin, volta: w.chatBin }, 'codex', codexProgram(dir, 'chat-codeword.txt'), 'volta')
  }

  // Orca's app: publishes the plugin's lease every few seconds with its own full PATH, and runs terminals.
  const system = WINDOWS ? [join(process.env.SystemRoot, 'System32')] : ['/usr/bin', '/bin']
  w.orcaPath = [bin, volta, node, ...system]
  const appEnv = baseEnv(w, w.orcaPath.join(delimiter))
  const host = spawn(appExe, [HOST, root, home, dir], { env: appEnv, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true })
  let failed = ''
  host.stderr.setEncoding('utf8').on('data', d => (failed += d))
  await new Promise((resolve, reject) => {
    host.stdout.once('data', resolve)
    host.once('exit', code => reject(new Error(`the stand-in app ended (${code}): ${failed}`)))
    host.once('error', reject)
  })

  w.calls = name => {
    const file = join(dir, 'calls.jsonl')
    const all = existsSync(file) ? readFileSync(file, 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l)) : []
    return name ? all.filter(c => c.name === name) : all
  }
  /** For the message of a test that fails: what the stand-in app and its terminals wrote. */
  w.said = () => {
    const terminals = join(dir, 'terminals')
    const outs = existsSync(terminals) ? readdirSync(terminals).filter(n => n.endsWith('.out')) : []
    return [`\n[stand-in app: ${host.exitCode ?? host.signalCode ?? 'still running'}] ${failed.slice(-600)}`,
      ...outs.slice(-5).map(n => `\n[${n}] ${readFileSync(join(terminals, n), 'utf8').slice(-600)}`)].join('')
  }
  w.endApp = () => new Promise(r => { host.once('exit', r); host.kill() })
  w.close = async () => {
    writeFileSync(join(dir, 'quit'), '')
    writeFileSync(join(dir, 'go'), '')
    if (host.exitCode === null && host.signalCode === null) await Promise.race([new Promise(r => host.once('exit', r)), sleep(5000)])
    host.kill()
    // A program that was just told to end can hold its folder for a moment (Antigravity waits in its terminal).
    for (let tries = 0; ; tries++) {
      try { return rmSync(dir, { recursive: true, force: true }) } catch (err) { if (tries === 100) throw err }
      await sleep(200)
    }
  }
  return w
}

/**
 * The environment of a program in this world, with no variable of this process that a Codex shell does not have.
 * Observed with `codex sandbox` and inherit = "core" on Windows: APPDATA and LOCALAPPDATA are there, HOME and
 * CODEX_HOME are not.
 */
function baseEnv(w, path) {
  const keep = WINDOWS
    ? ['PATHEXT', 'COMSPEC', 'SystemRoot', 'SystemDrive', 'windir', 'TEMP', 'TMP', 'USERNAME', 'ProgramData', 'ProgramFiles', 'ProgramFiles(x86)', 'ProgramW6432', 'HOMEDRIVE', 'HOMEPATH']
    : ['TMPDIR', 'SHELL', 'USER', 'LOGNAME', 'LANG']
  const env = {}
  for (const name of keep) if (process.env[name] !== undefined) env[name] = process.env[name]
  if (WINDOWS) Object.assign(env, { USERPROFILE: w.home, APPDATA: join(w.home, 'AppData', 'Roaming'), LOCALAPPDATA: join(w.home, 'AppData', 'Local') })
  else env.HOME = w.home
  env.PATH = path
  env.CLOUD_TASKS_CLIS_WITHIN = w.dir
  env.CT_CHAT_WORLD = w.dir
  return env
}

/** What the chat's shell has: the reduced PATH, and the Orca session that Orca sets there. */
export function shellEnv(w, { path = BROKEN_PATH, without = [] } = {}) {
  const env = { ...baseEnv(w, path), ORCA_CLI_COMMAND: 'orca', ORCA_AGENT_SESSION_ID: SESSION }
  for (const name of without) delete env[name]
  return env
}

/** The manifest's own MCP server command, started as Codex starts it: without the Orca session. */
export async function mcpServer(w, { session = false, job = false } = {}) {
  const [server] = JSON.parse(readFileSync(join(w.root, 'orca-plugin.json'), 'utf8')).contributes.mcpServers
  const env = baseEnv(w, [w.node, process.env.PATH].join(delimiter))
  // Then this process looks for the CLI, so it must not have this computer's own PATH.
  if (session) Object.assign(env, { ORCA_CLI_COMMAND: w.orcaCli, ORCA_AGENT_SESSION_ID: SESSION, PATH: [w.node, ...(WINDOWS ? [join(process.env.SystemRoot, 'System32')] : ['/usr/bin', '/bin'])].join(delimiter) })
  const [file, args] = job ? [jobRunner(w), [process.execPath, ...server.args]] : [process.execPath, server.args]
  const child = spawn(file, args, { env, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true })
  const waiting = new Map()
  let buffer = '', errors = '', next = 0
  child.stderr.setEncoding('utf8').on('data', d => (errors += d))
  child.stdout.setEncoding('utf8').on('data', d => {
    buffer += d
    const lines = buffer.split('\n')
    buffer = lines.pop()
    for (const line of lines) {
      const message = JSON.parse(line)
      waiting.get(message.id)?.resolve(message)
    }
  })
  child.on('exit', () => { for (const w of waiting.values()) w.reject(new Error('the MCP server ended: ' + errors)) })
  const send = message => child.stdin.write(JSON.stringify({ jsonrpc: '2.0', ...message }) + '\n')
  const ask = (method, params) => new Promise((resolve, reject) => {
    const id = ++next
    waiting.set(id, { resolve, reject })
    send({ id, method, params })
  })
  await ask('initialize', { protocolVersion: '2025-06-18' })
  send({ method: 'notifications/initialized' })
  return {
    async call(name, args) {
      const { result } = await ask('tools/call', { name, arguments: args })
      return JSON.parse(result.content[0].text)
    },
    close: () => child.stdin.end(),
    ended: new Promise(r => child.on('exit', r))
  }
}

/** Runs a command in the chat's shell, as Codex runs it (PowerShell on Windows), and returns the JSON line. */
export async function inShell(w, command, options) {
  let [file, args] = WINDOWS ? [POWERSHELL, ['-NoProfile', '-NonInteractive', '-Command', command]] : ['/bin/sh', ['-c', command]]
  if (options?.job) [file, args] = [jobRunner(w), [file, ...args]]
  const child = spawn(file, args, { cwd: w.home, env: shellEnv(w, options), stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true })
  let out = '', errors = ''
  child.stdout.setEncoding('utf8').on('data', d => (out += d))
  child.stderr.setEncoding('utf8').on('data', d => (errors += d))
  await new Promise((resolve, reject) => { child.on('close', resolve); child.on('error', reject) })
  const line = out.trim().split(/\r?\n/).at(-1)
  try { return JSON.parse(line) } catch { throw new Error(`no result from the command: ${out} ${errors}`) }
}

/** One tool call the way a chat does it: ask the MCP server, then run the command that it gives. */
export async function chatCall(w, mcp, name, args, options) {
  const refusal = await mcp.call(name, args)
  if (refusal.error !== 'missing_orca_context' || !refusal.command) throw new Error('expected a command: ' + JSON.stringify(refusal))
  return inShell(w, refusal.command, options)
}
