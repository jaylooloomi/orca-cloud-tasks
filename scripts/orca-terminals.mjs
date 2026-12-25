// Orca's terminals through its CLI, for running the plugin's providers outside the plugin. `read`
// makes the same runtime call as the plugin's terminal.read, so the providers get the same rows.
//
// Only this script types into a terminal, for the smoke test. The plugin cannot (terminal.ts).
import { spawn } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { agyQuestion, ENDED } from '../src/core/screen.ts'

/** Orca's CLI finds its app and this workspace with these. smoke.mjs takes them away from the plugin's code. */
const env = { ...process.env }

/** Runs one `orca` command without a shell and returns its result. */
export function orca(...args) {
  return new Promise((resolve, reject) => {
    const child = spawn('orca', [...args, '--json'], { env, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true })
    let out = ''
    child.stdout.setEncoding('utf8').on('data', (d) => (out += d))
    child.on('error', reject)
    child.on('close', () => {
      try {
        const answer = JSON.parse(out)
        if (answer.ok) return resolve(answer.result)
        reject(new Error(answer.error?.message ?? 'orca refused the command'))
      } catch {
        reject(new Error(`orca ${args.slice(0, 2).join(' ')} gave no answer`))
      }
    })
  })
}

const BACKSPACE = '\x7f'
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

/** What the input box of Antigravity's CLI holds: the rows between the last two rules. Undefined without one. */
function inputBox(rows) {
  const [top, bottom] = rows.flatMap((row, i) => (/^─{8,}$/.test(row.trim()) ? [i] : [])).slice(-2)
  if (bottom === undefined || agyQuestion(rows)) return undefined
  if (rows.slice(bottom).some((row) => row.trimEnd() === ENDED || row.startsWith('Resume with '))) return undefined
  const [first = '', ...more] = rows.slice(top + 1, bottom).map((row) => row.trim())
  return first.startsWith('>') ? [first.slice(1).trim(), ...more].join('') : undefined
}

/**
 * A shell on Windows in which Claude uses the account in `folder`, whichever one is selected in Orca. It
 * writes what the programs that it starts will get to `note`. Orca types this command into the person's own
 * shell, so nothing in it may mean something to one.
 */
function shellWithProfile({ folder, note }) {
  if (![folder, note].every((path) => /^[A-Za-z]:\\[\p{L}\p{N}_ .\\~-]+$/u.test(path))) throw new Error('this Claude profile cannot be used here: its path has unusual characters')
  const set = `[Environment]::SetEnvironmentVariable('CLAUDE_CONFIG_DIR', '${folder}')`
  const tell = `[IO.File]::WriteAllText('${note}', [Environment]::GetEnvironmentVariable('CLAUDE_CONFIG_DIR'))`
  return `C:/Windows/System32/WindowsPowerShell/v1.0/powershell.exe -NoProfile -NoExit -Command "${set}; ${tell}"`
}

/** Opens terminals in the workspace of the current folder, and closes only its own. */
export class OrcaTerminals {
  opened = []

  /** `profile`: { folder, note }, for shellWithProfile(). Every answer of a terminal gets `patience` ms. */
  /** `title`: replaces the title that the plugin gives its terminals, for a run that the person watches. */
  constructor({ run = orca, profile, every = 250, patience = 10_000, title } = {}) {
    Object.assign(this, { orca: run, profile, every, patience, title })
  }

  async create({ title, command }) {
    title = this.title ?? title
    if (this.profile === undefined) return this.open(title, command)
    const id = await this.open(title, shellWithProfile(this.profile))
    const end = Date.now() + this.patience
    while (this.profileInUse() !== this.profile.folder) {
      if (Date.now() > end) throw new Error('the terminal does not use the Claude profile that was named: nothing was started in it')
      await wait(this.every)
    }
    await this.type(id, command)
    await this.pressEnter(id)
    return id
  }

  async open(title, command) {
    const { terminal } = await this.orca('terminal', 'create', '--worktree', 'active', '--title', title, '--command', command, '--keep-open')
    this.opened.push(terminal.handle)
    return terminal.handle
  }

  profileInUse() {
    try {
      return readFileSync(this.profile.note, 'utf8')
    } catch {
      return undefined
    }
  }

  read(id, maxLines) {
    return this.orca('terminal', 'read', '--terminal', id, '--limit', String(maxLines)).then((r) => r.terminal.tail, () => undefined)
  }

  /** The person's window is left alone. */
  async focus() {
    return false
  }

  type(id, text) {
    return this.orca('terminal', 'send', '--terminal', id, '--text', text)
  }

  pressEnter(id) {
    return this.orca('terminal', 'send', '--terminal', id, '--enter')
  }

  /**
   * Ends Antigravity's CLI. Enter sends whatever the input box holds, and anything but this command is a new
   * turn that costs quota. That has happened: an answer of the terminal to the CLI lay in front of it. So
   * Enter is pressed only while the box holds the command and nothing else.
   */
  async exit(id) {
    for (let attempt = 0; attempt < 3; attempt++) {
      const left = await this.inBox(id, '')
      if (left === undefined) throw new Error('the terminal shows no input box: Enter was not pressed')
      if (left !== '') {
        // Some more, because a long text is cut into rows without the spaces at their ends.
        await this.type(id, BACKSPACE.repeat(left.length + 16))
        if ((await this.inBox(id, '')) !== '') continue
      }
      await this.type(id, '/exit')
      if ((await this.inBox(id, '/exit')) === '/exit') return void (await this.pressEnter(id))
    }
    throw new Error('the input box does not hold "/exit" alone: Enter was not pressed')
  }

  /** What the input box holds, once that is `wanted` at three looks in a row, or when the time is up. */
  async inBox(id, wanted) {
    const end = Date.now() + this.patience
    for (let same = 0; ; await wait(this.every)) {
      const found = inputBox((await this.read(id, 100)) ?? [])
      same = found === wanted ? same + 1 : 0
      if (same === 3 || (same === 0 && Date.now() > end)) return found
    }
  }

  async closeAll() {
    for (const id of this.opened.splice(0)) await this.orca('terminal', 'close', '--terminal', id).catch(() => undefined)
  }
}
