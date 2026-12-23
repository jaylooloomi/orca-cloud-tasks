// Orca's terminals through its CLI, for running the plugin's providers outside the plugin. `read`
// makes the same runtime call as the plugin's terminal.read, so the providers get the same rows.
import { spawn } from 'node:child_process'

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

/** Opens terminals in the workspace of the current folder, and closes only its own. */
export class OrcaTerminals {
  opened = []

  async create({ title, command }) {
    const { terminal } = await orca('terminal', 'create', '--worktree', 'active', '--title', title, '--command', command, '--keep-open')
    this.opened.push(terminal.handle)
    return terminal.handle
  }

  read(id, maxLines) {
    return orca('terminal', 'read', '--terminal', id, '--limit', String(maxLines)).then((r) => r.terminal.tail, () => undefined)
  }

  /** The person's window is left alone. */
  async focus() {
    return false
  }

  type(id, text) {
    return orca('terminal', 'send', '--terminal', id, '--text', text, '--enter')
  }

  async closeAll() {
    for (const id of this.opened.splice(0)) await orca('terminal', 'close', '--terminal', id).catch(() => undefined)
  }
}
