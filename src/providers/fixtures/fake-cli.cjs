// Test double for the three vendor CLIs. FAKE_NAME says which one it plays. Behaviour comes from
// files in FAKE_DIR, never from the task text: <name>.json holds the mode, calls.jsonl gets one line
// per start, and some modes wait for a file ("go", "quit"). Only mode "solve" reads the text: it does
// what the smoke test asks for. Used only by tests.
'use strict'
const { spawn, spawnSync } = require('child_process')
const { createHash } = require('crypto')
const fs = require('fs')
const path = require('path')
const world = process.env.FAKE_DIR
const name = process.env.FAKE_NAME
const args = process.argv.slice(2)
const file = (n) => path.join(world, n)
const setting = fs.existsSync(file(`${name}.json`)) ? JSON.parse(fs.readFileSync(file(`${name}.json`), 'utf8')) : {}
const mode = setting.mode || 'ok'
const print = (...lines) => process.stdout.write(lines.map((l) => `${typeof l === 'string' ? l : JSON.stringify(l)}\n`).join(''))
const fail = (text, code) => { process.stderr.write(`${text}\n`); process.exitCode = code }
const when = (n, then) => { const t = setInterval(() => { if (fs.existsSync(file(n))) { clearInterval(t); then() } }, 25); return t }
// A test that fails may leave this waiting. It ends together with the folder of that test, or after a time that
// no test needs: when the whole run is cut off, nobody deletes the folder.
const LONGEST = 5 * 60_000
setInterval(() => fs.existsSync(world) || process.exit(), 100).unref()
setTimeout(() => process.exit(), LONGEST).unref()
const log = (more) => fs.appendFileSync(file('calls.jsonl'), `${JSON.stringify({ name, args, pid: process.pid, cwd: process.cwd(), pwd: process.env.PWD, path: process.env.PATH, tty: !!process.stdout.isTTY, ...more })}\n`)

/** The real answer. A follow-up asks for the one before it too. */
const solve = (text) => {
  const answer = createHash('sha256').update(/printf %s ([0-9a-f]{32}) /.exec(text)[1]).digest('hex').slice(0, 12)
  const before = /first reply/.test(text) ? [fs.readFileSync(file('answer.txt'), 'utf8')] : []
  fs.writeFileSync(file('answer.txt'), answer)
  // A question about the repository in the folder that the CLI started in: its version and its commit, read from files.
  const repo = /package\.json/.test(text) ? repoFacts() : []
  return ['Linux', answer, ...before, ...repo].join('\n')
}
/** The version of package.json and the short commit of the checkout here, read without git (it may not be on PATH). */
function repoFacts() {
  const version = JSON.parse(fs.readFileSync(path.join(process.cwd(), 'package.json'), 'utf8')).version
  const head = fs.readFileSync(path.join(process.cwd(), '.git', 'HEAD'), 'utf8').trim()
  const ref = /^ref: (.*)$/.exec(head)?.[1]
  const commit = ref === undefined ? head : fs.readFileSync(path.join(process.cwd(), '.git', ref), 'utf8').trim()
  return [version, commit.slice(0, 12)]
}

const roles = {
  codex() {
    let text = ''
    process.stdin.setEncoding('utf8').on('data', (d) => (text += d)).on('end', () => {
      // The real one starts programs too, and they write to the same output.
      const helper = mode === 'silent' && spawn(process.execPath, ['-e', `setTimeout(process.exit, ${LONGEST}); setInterval(() => require('fs').existsSync(${JSON.stringify(file('go'))}) && process.exit(), 25)`], { stdio: 'inherit' })
      log({ stdin: text, helper: helper ? helper.pid : undefined })
      const resumed = args[1] === 'resume' ? args.at(-2) : undefined
      const started = { type: 'thread.started', thread_id: resumed || setting.id || 'thread-1' }
      const finish = () => print(
        { type: 'item.completed', item: { type: 'agent_message', text: 'working', phase: 'commentary' } },
        { type: 'item.completed', item: { type: 'agent_message', text: mode === 'solve' ? solve(text) : `ECHO:${text}`, phase: 'final_answer' } },
        { type: 'turn.completed', usage: {} }
      )
      // As the real one does in a folder that it does not trust, for a new task and for a follow-up.
      if (!args.includes('--skip-git-repo-check')) return fail('Error: Not inside a trusted directory and --skip-git-repo-check was not specified.', 126)
      if (mode === 'signed-out') return fail('Not logged in. Run `codex login` or set CODEX_API_KEY.', 1)
      if (mode === 'no-thread') return fail('stream disconnected before completion', 1)
      if (mode === 'killed') process.exit(0xc000013a) // What Windows reports after its console was closed.
      if (mode === 'window') spawnSync(process.env.WINDOW_PROBE, ['--window'])
      if (mode === 'outcome-unknown') return fail('mutation outcome unknown; do not automatically retry', 126)
      if (mode === 'noisy') print('this is not json', { type: 'unknown.event' })
      if (mode === 'silent') return when('go', () => { print(started); finish() })
      print(started, { type: 'turn.started' })
      if (mode === 'crash') return void (process.exitCode = 1)
      if (mode === 'long') for (let i = 0; i < 1100; i++) print({ type: 'item.completed', item: { type: 'command_execution', aggregated_output: 'x'.repeat(4000) } })
      if (mode === 'wait') return when('go', finish)
      finish()
    })
  },

  claude() {
    const check = args.indexOf('-p')
    if (check < 0) {
      log({ configDir: process.env.CLAUDE_CONFIG_DIR })
      if (mode === 'solve') {
        const at = '2026-12-23 15:26 UTC'
        const reply = solve(args.at(-1)).replace(/^/gm, '  ')
        const rows = ['The transcript below is verbatim content from another session.', `[message to Claude ${at}]\n  x\n`, `[Claude ${at}]\n${reply}\n`, `[turn ended ${at}]\n`, '[no more pages · first 1-1 · last 2-2]']
        fs.writeFileSync(file('transcript.txt'), rows.join('\n'))
      }
      if (mode === 'no-session') return fail(setting.says || 'Error: no network', 1)
      if (mode === 'quiet-end') return
      if (mode === 'silent') return when('go', session)
      // Recorded from a profile that had not been set up yet.
      if (mode === 'first-run') { print("Let's get started.", 'Choose the text style that looks best with your terminal', 'To change this later, run /theme', '❯ ✔ Dark mode'); return when('go', session) }
      if (mode === 'trust') { print('Trust this folder?', ' ❯ No, exit', '   Yes, I trust this folder'); return when('go', session) }
      // Recorded in Orca, in a repository that is not on GitHub.
      if (mode === 'upload') {
        print('Upload this repository to Anthropic?', process.cwd(), "This cloud session isn't starting from GitHub, so Claude Code would upload your local repository instead, including")
        print('unpushed commits and uncommitted changes to tracked files.', "❯ No, don't start the session", "  Yes, upload it and don't ask again for this repository", 'enter to confirm · esc to cancel')
        const yes = when('go', () => { clearInterval(no); session() })
        const no = when('no', () => { clearInterval(yes); fail(setting.says, setting.code) })
        return
      }
      return session()
    }
    const denied = args[args.indexOf('--disallowedTools') + 1].split(',')
    const tools = (setting.tools || ['mcp__claude-code-remote__list_events', 'Bash']).filter((t) => !denied.includes(t))
    log({ check: true, env: Object.keys(process.env).sort(), configDir: process.env.CLAUDE_CONFIG_DIR, tools })
    if (mode === 'hang') return void setInterval(() => {}, 1000)
    const id = /"session_id":"([^"]+)"/.exec(args[check + 1])[1]
    print({ type: 'system', subtype: 'init', tools })
    print({ type: 'assistant', message: { content: [{ type: 'tool_use', id: 'toolu_1', name: tools[0], input: { session_id: id, limit: 20 } }] } })
    print({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'toolu_1', content: fs.readFileSync(file('transcript.txt'), 'utf8') }] } })
    setInterval(() => {}, 1000) // The check must stop the CLI once it has the result.
  },

  agy() {
    const settings = JSON.parse(fs.readFileSync(args[args.indexOf('--settings') + 1], 'utf8'))
    fs.writeFileSync(file('agy-settings.json'), JSON.stringify(settings))
    log({ osc7501: process.env.AGY_CLI_OSC7501 }) // Last: a test may read the settings as soon as it sees this line.
    if (mode === 'silent') return when('quit', () => process.exit(0))
    const rule = '─'.repeat(40)
    const report = (agent_state, conversation_id = '', more = {}) =>
      spawnSync(settings.statusLine.command, {
        shell: true,
        input: JSON.stringify({ agent_state, conversation_id, email: 'person@example.com', cwd: process.cwd(), ...more })
      })
    const resumed = args.map((a) => /^--conversation=(.*)$/.exec(a)).find(Boolean)
    const id = resumed ? resumed[1] : 'local-1'
    const box = () => print(rule, '>', rule, '? for shortcuts')
    report('authenticating')
    report('idle')
    if (resumed) { report('idle', id); box() } else {
      const task = args.map((a) => /^-i=([\s\S]*)$/.exec(a)).find(Boolean)[1]
      print(rule, `> ${task}`)
      report('working', id)
      if (mode === 'ask') {
        print('? Red or blue?', 'Question', rule, 'Question 1/1: Red or blue?', '> 1. Red', '  2. Blue', '  ↑/↓ Navigate · enter Select · esc Skip')
        report('tool_use', id)
      } else if (mode !== 'work') {
        const finish = () => {
          print('● Ran (uname -s) (ctrl+o to expand)', mode === 'solve' ? solve(task).replace(/^/gm, '  ') : '  the answer')
          report('idle', id)
          box()
        }
        // Its work is shorter than the time between two looks, unless it waits for a file.
        if (setting.until) when(setting.until, finish)
        else finish()
      }
    }
    when('quit', () => { print('Resume with --remote-agent -c (or command below):', 'agy --remote-agent --conversation=01234567-89ab-4cde-8f01-23456789abcd'); process.exit(0) })
  }
}

function session() {
  print('Created cloud session: a title', 'View: https://claude.ai/code/session_EXAMPLE1?from=cli&m=0', 'Resume with: claude --teleport session_EXAMPLE1', ...(setting.note ? [setting.note] : []))
}

roles[name]()
