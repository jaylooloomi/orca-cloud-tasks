import { ENDED, STARTS } from '../core/screen'

// The two small scripts that are written into each run folder. They run outside the worker (in an
// Orca terminal, or detached), so they are plain Node without imports from this plugin. The tests run
// the generated files.
//
//   run.cjs         starts one vendor CLI for one turn, at most once, and records what happened
//   statusline.cjs  gets Antigravity's status data and records a few fields of it
//
// Why a script: Orca's default Windows terminal is PowerShell 5.1, which breaks quoted arguments
// (measured), and .cmd files hand their arguments to cmd.exe. So the terminal only gets the path of
// run.cjs, and run.cjs hands the text to the CLI as one argument, without a shell.

export const RUN_SCRIPT = String.raw`// Written by the Cloud Tasks plugin for Orca (unofficial). Starts one CLI for one task, at most once.
'use strict'
const { spawn } = require('child_process')
const fs = require('fs')
const path = require('path')

const WINDOWS = process.platform === 'win32'
const file = (name) => path.join(__dirname, name)
// At once: this process may end right after it. A terminal that was closed takes nothing any more.
const print = (line) => { try { fs.writeSync(2, line + '\n') } catch {} }
const say = (text) => print('Cloud Tasks: ' + text)
const note = (type, data) =>
  fs.appendFileSync(file('events.jsonl'), JSON.stringify({ t: Date.now(), type, ...data }) + '\n', { mode: 0o600 })
const drop = () => { try { fs.unlinkSync(file('prompt.txt')) } catch {} }
/** Stays undefined when a conversation is only opened again. */
let prompt

function is(kind, p) {
  try { return fs.statSync(p)[kind]() } catch { return false }
}

function canRun(p) {
  try { fs.accessSync(p, fs.constants.X_OK); return is('isFile', p) } catch { return false }
}

// Absolute PATH folders only: a program lying in the project folder must never be started, not by the CLI
// either. One from npm begins with "#!/usr/bin/env node".
const unquoted = (d) => d.replace(/^"(.*)"$/, '$1')
const PATH = (process.env.PATH || '').split(path.delimiter).filter((d) => path.isAbsolute(unquoted(d)))

function isNodeScript(p) {
  if (/\.[cm]?js$/i.test(p)) return true
  if (path.extname(p) !== '') return false
  const fd = fs.openSync(p, 'r')
  try {
    const start = Buffer.alloc(80)
    return /^#!.*\bnode\b/.test(start.toString('latin1', 0, fs.readSync(fd, start, 0, 80, 0)))
  } finally { fs.closeSync(fd) }
}

// A .cmd file (npm, pnpm, a forwarder) names the program it starts, followed by %*. That program is
// started directly, because cmd.exe would interpret characters in the task text.
function shimTarget(cmdFile) {
  let lines
  try { lines = fs.readFileSync(cmdFile, 'utf8').slice(0, 65536).split(/\r?\n/).reverse() } catch { return undefined }
  for (const line of lines) {
    const word = /"([^"]+)"\s+%\*\s*$/.exec(line)
    if (!word) continue
    const target = path.resolve(path.dirname(cmdFile), word[1].replace(/^%~?dp0%?[\\/]*/i, ''))
    if (target.includes('%') || !is('isFile', target)) continue
    if (/\.(exe|com)$/i.test(target)) return { command: target, args: [] }
    if (isNodeScript(target)) return { command: process.execPath, args: [target] }
  }
  return undefined
}

function resolveCli(name) {
  const dirs = PATH.map(unquoted)
  if (!WINDOWS) {
    const found = dirs.map((d) => path.join(d, name)).find(canRun)
    return found ? { command: found, args: [] } : { reason: 'cli_missing' }
  }
  // A real program anywhere on PATH is better than a shim that comes earlier.
  for (const d of dirs) for (const ext of ['.exe', '.com']) {
    if (is('isFile', path.join(d, name + ext))) return { command: path.join(d, name + ext), args: [] }
  }
  let shim
  for (const d of dirs) for (const ext of ['.cmd', '.bat']) {
    const p = path.join(d, name + ext)
    if (!is('isFile', p)) continue
    const target = shimTarget(p)
    if (target) return target
    shim = shim || p
  }
  return shim ? { reason: 'cli_shim', detail: shim } : { reason: 'cli_missing' }
}

// Tests and probes name the one folder that CLIs may come from, so that they cannot start a real one.
function isAllowed(clis, program) {
  if (clis === 'installed') return true
  const inside = path.relative(fs.realpathSync(clis.within), fs.realpathSync(program))
  return inside !== '' && !inside.startsWith('..') && !path.isAbsolute(inside)
}

function refuse(reason, detail, text) {
  drop()
  note('refused', { reason, detail })
  say(text + (prompt === undefined ? '' : ' Nothing was sent.'))
  process.exit(4)
}

function notStarted(what, err) {
  drop()
  note('spawn_error', { code: String(err.code) })
  say('could not start ' + what + ' (' + err.code + ').')
  process.exit(127)
}

// For Codex, which has no terminal: starts this script again on its own, and ends. The plugin cannot do
// that itself, because "node" on PATH can be a version manager's program that starts Node through
// cmd.exe. Detached, that one shows a window for as long as the task runs, and closing it ends the
// task (seen with Volta). This process is Node itself.
function detach() {
  const next = spawn(process.execPath, [__filename, 'alone'], { cwd: __dirname, detached: true, stdio: 'ignore', windowsHide: true })
  next.on('error', (err) => notStarted('Node', err))
  next.unref()
}

// Ends the CLI when the plugin has written the file "stop", because the task was removed. The plugin ends no
// process itself: it only knows a number, and after a restart of the computer that can be any program.
function endWhenTold(child) {
  const look = setInterval(() => {
    if (!is('isFile', file('stop'))) return
    clearInterval(look)
    note('stopped')
    // Alone means that this process leads a group of its own, with everything that was started in it.
    if (!WINDOWS) return process.kill(0, 'SIGKILL')
    // Not only the child: what a .cmd file has started would go on without it.
    const taskkill = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'taskkill.exe')
    spawn(taskkill, ['/pid', String(child.pid), '/t', '/f'], { stdio: 'ignore', windowsHide: true }).on('error', () => child.kill())
  }, 1000)
}

function main() {
  const spec = JSON.parse(fs.readFileSync(file('run.json'), 'utf8'))
  if (spec.prompt !== 'none') {
    // This file can be created only once: by the first run of this command, or by the plugin when it
    // takes the text back. A rename would not do: on Windows several can succeed at the same moment.
    try { fs.writeFileSync(file('taken'), 'launcher', { flag: 'wx', mode: 0o600 }) } catch {
      say('this task was already started or withdrawn. Nothing was sent.')
      process.exit(3)
    }
    prompt = fs.readFileSync(file('prompt.txt'), 'utf8')
  }
  const cli = resolveCli(spec.cli)
  // With the text on stdin every argument is a constant or a checked id, so a shell is safe.
  const viaShell = cli.reason === 'cli_shim' && spec.prompt === 'stdin' && !/["%]/.test(cli.detail) && spec.args.every((a) => /^[A-Za-z0-9._-]+$/.test(a))
  if (cli.reason === 'cli_missing') refuse('cli_missing', spec.cli, 'the "' + spec.cli + '" command was not found on PATH.')
  if (cli.reason === 'cli_shim' && !viaShell) {
    refuse('cli_shim', cli.detail, cli.detail + ' passes its arguments through a command shell, which is not safe for task text. Install the CLI with its own installer.')
  }
  const program = cli.detail || cli.args[0] || cli.command
  if (!isAllowed(spec.clis, program)) refuse('launch_failed', program + ' is not in the folder that CLIs may be started from', program + ' may not be started here.')
  if (!is('isDirectory', spec.cwd)) refuse('folder_missing', spec.cwd, 'the folder ' + spec.cwd + ' does not exist.')

  // If this cannot be recorded, it throws, and nothing is sent.
  note('launcher', { pid: process.pid, command: cli.command || cli.detail, args: cli.args, configDir: process.env.CLAUDE_CONFIG_DIR })
  fs.writeFileSync(file('alive'), '', { mode: 0o600 })
  setInterval(() => { try { const now = new Date(); fs.utimesSync(file('alive'), now, now) } catch {} }, 10000).unref()

  // cmd.exe looks for a command in the current folder first, and that is a project: what lies there must
  // not run. A CLI, or the shim it is started through, can look for other programs with cmd.exe.
  const env = { ...process.env, ...spec.env, PATH: PATH.join(path.delimiter), ...(WINDOWS ? { NoDefaultCurrentDirectoryInExePath: '1' } : { PWD: spec.cwd }) }
  let child
  if (spec.prompt === 'stdin') {
    const stdio = [fs.openSync(file('prompt.txt'), 'r'), fs.openSync(file('out.jsonl'), 'a', 0o600), fs.openSync(file('err.txt'), 'a', 0o600)]
    child = viaShell
      ? spawn(['"' + cli.detail + '"', ...spec.args].join(' '), { cwd: spec.cwd, env, stdio, shell: true, windowsHide: true })
      : spawn(cli.command, [...cli.args, ...spec.args], { cwd: spec.cwd, env, stdio, windowsHide: true })
  } else {
    const args = [...cli.args, ...spec.args]
    // One argument, as in --cloud=<text>: text that starts with a dash cannot become an option.
    if (spec.prompt === 'argument') args.push(spec.prefix + prompt)
    drop()
    print(${JSON.stringify(STARTS)})
    child = spawn(cli.command, args, { cwd: spec.cwd, env, stdio: 'inherit' })
  }
  child.on('spawn', () => {
    note('spawned', { pid: child.pid })
    if (process.argv[2] === 'alone') endWhenTold(child)
  })
  // Later errors are about ending it, for example when its terminal was closed. It has started then.
  child.on('error', (err) => { if (child.pid === undefined) notStarted(spec.cli, err) })
  child.on('exit', (code, signal) => {
    drop()
    note('exit', { code, signal })
    print(${JSON.stringify(ENDED)})
    process.exit(code === null ? 1 : code)
  })
  // Ctrl+C belongs to the CLI, which shares this terminal. A closed terminal is recorded and passed on.
  process.on('SIGINT', () => {})
  for (const signal of ['SIGTERM', 'SIGHUP']) process.on(signal, () => {
    note('closed', { signal })
    try { child.kill(signal) } catch {}
  })
}

try { process.argv[2] === 'detach' ? detach() : main() } catch (err) {
  drop()
  try { note('spawn_error', { code: String(err && err.code || 'error') }) } catch {}
  say('could not start the task (' + (err && err.code || err) + ').')
  process.exit(5)
}
`

export const STATUSLINE_SCRIPT = String.raw`// Written by the Cloud Tasks plugin for Orca (unofficial). Antigravity runs this with its status data on
// stdin, in this session only. The data also holds your e-mail address and folders: only the three
// fields named here are kept.
'use strict'
const fs = require('fs')
const path = require('path')
const file = path.join(__dirname, 'events.jsonl')
const started = Math.round(Date.now() - process.uptime() * 1000)
const word = (v) => (typeof v === 'string' && /^[\w.-]{1,64}$/.test(v) ? v : undefined)

function lastLine() {
  const fd = fs.openSync(file, 'r')
  try {
    const size = fs.fstatSync(fd).size
    const tail = Buffer.alloc(Math.min(size, 2048))
    fs.readSync(fd, tail, 0, tail.length, size - tail.length)
    return tail.toString('utf8').trimEnd().split('\n').pop()
  } finally { fs.closeSync(fd) }
}

let text = ''
process.stdin.setEncoding('utf8')
process.stdin.on('data', (d) => { if (text.length < 1000000) text += d })
process.stdin.on('end', () => {
  let p
  try { p = JSON.parse(text) } catch { return }
  const row = {
    type: 'state',
    state: word(p.agent_state) || 'unnamed',
    conversation: word(p.conversation_id),
    confirm: p.tool_confirmation_pending === true || undefined
  }
  // Two of these can run at the same time, and then the last line is not always the newest state. So a
  // state is written also when the last line says the same, unless the file has become long.
  try {
    const { t, s, ...last } = fs.statSync(file).size > 1000000 ? JSON.parse(lastLine()) : {}
    if (JSON.stringify(last) === JSON.stringify(row)) return
  } catch {}
  try { fs.appendFileSync(file, JSON.stringify({ t: Date.now(), s: started, ...row }) + '\n', { mode: 0o600 }) } catch {}
})
`
