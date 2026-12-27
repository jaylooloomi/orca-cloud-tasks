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
/** In no terminal: started by detach(), for Codex. */
const alone = process.argv[2] === 'alone'

function is(kind, p) {
  try { return fs.statSync(p)[kind]() } catch { return false }
}

function canRun(p) {
  try { fs.accessSync(p, fs.constants.X_OK); return is('isFile', p) } catch { return false }
}

// Absolute PATH folders only: a program lying in the project folder must not be started, not by the CLI
// either. One from npm begins with "#!/usr/bin/env node". (Volta outside Windows does not go by PATH: its
// own starter prefers the copy of the CLI that the project names. That is in the README.)
const unquoted = (d) => d.replace(/^"(.*)"$/, '$1')
const absolute = (list) => (Array.isArray(list) ? list : []).map((d) => (typeof d === 'string' ? unquoted(d) : '')).filter((d) => path.isAbsolute(d))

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

function resolveCli(name, dirs) {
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

// The plugin writes the file "stop" when the task was removed, and this process then ends its CLI. The plugin
// ends none itself: it only knows a number, and after a restart of the computer that can be any program.
const told = () => alone && is('isFile', file('stop'))

// Whether something that the CLI has started goes on without it: cmd.exe, which runs a .cmd file, is ended
// alone when taskkill does not do its part. On Windows that something still has the output open, and then the
// file cannot be opened for one process only (0x10000000 is UV_FS_O_EXLOCK of libuv). Elsewhere the CLI leads
// a group of processes, which is there as long as one of them is.
function leftBehind(child) {
  try {
    if (!WINDOWS) return process.kill(-child.pid, 0)
    fs.closeSync(fs.openSync(file('out.jsonl'), fs.constants.O_RDWR | 0x10000000))
    return false
  } catch (err) { return err.code === (WINDOWS ? 'EBUSY' : 'EPERM') }
}

// Looks every second. "stopped" means that everything has ended: not that somebody wanted it, nor that
// taskkill said so. Until then this process goes on too, and the plugin keeps the files.
function endWhenTold(child, hasEnded) {
  let looks = 0
  let asking = false
  const look = () => {
    if (asking || !told()) return
    if (hasEnded() && !leftBehind(child)) {
      note('stopped')
      process.exit(0)
    }
    looks += 1
    if (looks === 5) try { note('stop_failed') } catch {}
    // Once it has ended, its number can belong to another program.
    if (hasEnded()) return
    if (!WINDOWS) {
      try { process.kill(-child.pid, 'SIGKILL') } catch {}
    } else if (looks > 2) child.kill()
    else {
      asking = true
      const answered = () => { asking = false }
      const taskkill = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'taskkill.exe')
      // Node tells of one that is missing with 'error', and throws at once when Windows does not let it start.
      try {
        spawn(taskkill, ['/pid', String(child.pid), '/t', '/f'], { stdio: 'ignore', windowsHide: true, timeout: 10000 }).on('error', answered).on('exit', answered)
      } catch { answered() }
    }
  }
  look()
  setInterval(look, 1000)
}

function emptyDirectory(cwd) {
  try {
    const expected = typeof agentCwd === 'string' ? agentCwd : path.resolve(__dirname, '..', '..', 'empty')
    if (cwd !== expected || !path.isAbsolute(cwd) || fs.readdirSync(cwd).length) return false
    for (let dir = cwd; ; dir = path.dirname(dir)) {
      if (!fs.lstatSync(dir).isDirectory() || fs.lstatSync(path.join(dir, '.git'), { throwIfNoEntry: false })) return false
      if (path.dirname(dir) === dir) return true
    }
  } catch { return false }
}

/** A folder that checkout.ts made: directly in ours, and with nothing in it but Git's own data. */
function bareCheckout(cwd) {
  try {
    return path.dirname(cwd) === path.resolve(__dirname, '..', '..', 'github') && fs.lstatSync(cwd).isDirectory() &&
      fs.readdirSync(cwd).join() === '.git' && fs.lstatSync(path.join(cwd, '.git')).isDirectory()
  } catch { return false }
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
  // This process's PATH, then the folders of Orca's PATH that the plugin wrote into run.json: a chat's shell can
  // have a PATH without the CLI or without Node.
  const own = absolute((process.env.PATH || '').split(path.delimiter))
  const orca = absolute(spec.hostPath)
  const dirs = [...new Set([...own, ...orca])]
  // With the text on stdin every argument is a constant or a checked id, so a shell is safe.
  const bySafeShell = (c) => c.reason === 'cli_shim' && spec.prompt === 'stdin' && !/["%]/.test(c.detail) && spec.args.every((a) => /^[A-Za-z0-9._-]+$/.test(a))
  const usable = (c) => !c.reason || bySafeShell(c)
  // The own PATH is searched in full first, shims too: where it has a CLI that can be started, that one is.
  let cli = resolveCli(spec.cli, own)
  if (!usable(cli)) {
    const other = resolveCli(spec.cli, orca)
    if (usable(other) || cli.reason === 'cli_missing') cli = other
  }
  const viaShell = bySafeShell(cli)
  if (cli.reason === 'cli_missing') refuse('cli_missing', spec.cli, 'the "' + spec.cli + '" command was not found on PATH.')
  if (cli.reason === 'cli_shim' && !viaShell) {
    refuse('cli_shim', cli.detail, cli.detail + ' passes its arguments through a command shell, which is not safe for task text. Install the CLI with its own installer.')
  }
  const program = cli.detail || cli.args[0] || cli.command
  if (!isAllowed(spec.clis, program)) refuse('launch_failed', program + ' is not in the folder that CLIs may be started from', program + ' may not be started here.')
  if (!is('isDirectory', spec.cwd)) refuse('folder_missing', spec.cwd, 'the folder ' + spec.cwd + ' does not exist.')
  const textOnly = spec.textOnly || typeof agentCwd === 'string'

  // If this cannot be recorded, it throws, and nothing is sent.
  note('launcher', { pid: process.pid, command: cli.command || cli.detail, args: cli.args, configDir: spec.cli === 'claude' ? process.env.CLAUDE_CONFIG_DIR : undefined })
  fs.writeFileSync(file('alive'), '', { mode: 0o600 })
  setInterval(() => { try { const now = new Date(); fs.utimesSync(file('alive'), now, now) } catch {} }, 10000).unref()

  // cmd.exe looks for a command in the current folder first, and that is a project: what lies there must
  // not run. A CLI, or the shim it is started through, can look for other programs with cmd.exe.
  // On Windows the copy has "Path", and two keys of that name would reach the child process as two variables.
  const env = { ...process.env, ...spec.env, PATH: dirs.join(path.delimiter), ...(WINDOWS ? { NoDefaultCurrentDirectoryInExePath: '1' } : { PWD: spec.cwd }) }
  for (const key of Object.keys(env)) if (key !== 'PATH' && /^path$/i.test(key)) delete env[key]
  // Nothing in this terminal may point the CLI at another repository, or make Claude upload instead of reading GitHub.
  if (spec.checkout) delete env.CCR_FORCE_BUNDLE
  if (textOnly || spec.checkout) {
    for (const key in env) if (/^(ORCA_|GIT_|NODE_OPTIONS$|OLDPWD$|INIT_CWD$)/i.test(key)) delete env[key]
    env.PWD = spec.cwd
  }
  let child
  if (told()) {
    drop()
    note('stopped')
    process.exit(3)
  }
  if (textOnly && !emptyDirectory(spec.cwd)) refuse('launch_failed', 'unsafe directory', 'Cannot verify an empty folder outside a project.')
  if (spec.checkout && !bareCheckout(spec.cwd)) refuse('launch_failed', 'unsafe directory', 'Cannot verify the folder for the GitHub project.')
  if (spec.prompt === 'stdin') {
    const stdio = [fs.openSync(file('prompt.txt'), 'r'), fs.openSync(file('out.jsonl'), 'a', 0o600), fs.openSync(file('err.txt'), 'a', 0o600)]
    const how = { cwd: spec.cwd, env, stdio, windowsHide: true, detached: alone && !WINDOWS }
    child = viaShell
      ? spawn(['"' + cli.detail + '"', ...spec.args].join(' '), { ...how, shell: true })
      : spawn(cli.command, [...cli.args, ...spec.args], how)
    for (const fd of stdio) fs.closeSync(fd)
  } else {
    const args = [...cli.args, ...spec.args]
    // One argument, as in --cloud=<text>: text that starts with a dash cannot become an option.
    if (spec.prompt === 'argument') args.push(spec.prefix + prompt)
    drop()
    print(${JSON.stringify(STARTS)})
    child = spawn(cli.command, args, { cwd: spec.cwd, env, stdio: 'inherit' })
  }
  let ended = false
  child.on('spawn', () => {
    note('spawned', { pid: child.pid })
    if (alone) endWhenTold(child, () => ended)
  })
  // Later errors are about ending it, for example when its terminal was closed. It has started then.
  child.on('error', (err) => { if (child.pid === undefined) notStarted(spec.cli, err) })
  child.on('exit', (code, signal) => {
    drop()
    ended = true
    // Then endWhenTold() goes on until nothing is left of it.
    if (told()) return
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
