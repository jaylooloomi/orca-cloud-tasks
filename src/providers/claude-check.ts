// Runs the locked-down Claude check (src/core/claude-stream.ts) and returns the raw transcript.
// The CLI is started without a shell, in an empty folder, with a short list of environment
// variables, and is stopped as soon as the tool has answered or does anything unexpected.
import { spawn } from 'node:child_process'
import { isAbsolute } from 'node:path'
import { checkArgs, createCheckReader, type CheckOutcome } from '../core/claude-stream'
import { assertAllowed, checkSource, type CliSource } from './clis'

export interface ClaudeCli {
  command: string
  args: readonly string[]
  /** CLAUDE_CONFIG_DIR of the terminal that started the task: Orca terminals can use another profile. */
  configDir?: string
}

export type ClaudeCheck = (cli: ClaudeCli, sessionId: string, cwd: string) => Promise<CheckOutcome>

const TIMEOUT_MS = 60_000
const MAX_OUTPUT = 4 * 1024 * 1024
const KEEP = [
  'PATH', 'HOME', 'USER', 'LOGNAME', 'USERNAME', 'USERPROFILE', 'HOMEDRIVE', 'HOMEPATH', 'APPDATA', 'LOCALAPPDATA',
  'TEMP', 'TMP', 'TMPDIR', 'SystemRoot', 'windir', 'ComSpec', 'PATHEXT', 'LANG', 'LC_ALL', 'NODE_EXTRA_CA_CERTS',
  'SSL_CERT_FILE', 'SSL_CERT_DIR', 'HTTPS_PROXY', 'HTTP_PROXY', 'NO_PROXY', 'https_proxy', 'http_proxy', 'no_proxy'
]

export function checkEnv(cli: ClaudeCli, from: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {}
  for (const name of KEEP) if (from[name] !== undefined) env[name] = from[name]
  if (cli.configDir !== undefined) env.CLAUDE_CONFIG_DIR = cli.configDir
  return env
}

export class ClaudeChecks {
  private stopped = false
  private readonly running = new Set<(outcome: CheckOutcome) => void>()

  constructor(private readonly clis: CliSource) {
    checkSource(clis)
  }

  /** One check, repeated once when the CLI offered tools that are not on the deny list yet. */
  readonly run: ClaudeCheck = async (cli, sessionId, cwd) => {
    const first = await this.once(cli, sessionId, cwd, [])
    if (first.kind !== 'extra_tools') return first
    const second = await this.once(cli, sessionId, cwd, first.names)
    if (second.kind !== 'extra_tools') return second
    return { kind: 'refused', why: `the CLI offers tools that could not be turned off: ${second.names.slice(0, 5).join(', ')}` }
  }

  /** For when the worker ends: ends the check in progress and starts no more. */
  stop(): void {
    this.stopped = true
    for (const finish of this.running) finish({ kind: 'stopped' })
  }

  private async once(cli: ClaudeCli, sessionId: string, cwd: string, alsoDeny: readonly string[]): Promise<CheckOutcome> {
    if (this.stopped) return { kind: 'stopped' }
    assertAllowed(this.clis, cli.args[0] ?? cli.command)
    return runCli(cli, sessionId, cwd, alsoDeny, this.running)
  }
}

/** `running` holds what ends this check early while it runs. */
function runCli(cli: ClaudeCli, sessionId: string, cwd: string, alsoDeny: readonly string[], running: Set<(outcome: CheckOutcome) => void>): Promise<CheckOutcome> {
  if (!isAbsolute(cli.command)) return Promise.resolve({ kind: 'refused', why: 'the Claude CLI is not known' })
  const read = createCheckReader(sessionId)
  const args = [...cli.args, ...checkArgs(sessionId, alsoDeny)]
  return new Promise((resolve) => {
    let rest = ''
    let size = 0
    let errors = ''
    let settled = false
    const child = spawn(cli.command, args, { cwd, env: checkEnv(cli), stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true })
    const finish = (outcome: CheckOutcome): void => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      running.delete(finish)
      child.kill()
      resolve(outcome)
    }
    const timer = setTimeout(() => finish({ kind: 'refused', why: 'the check took too long' }), TIMEOUT_MS)
    running.add(finish)
    child.stdout.setEncoding('utf8').on('data', (chunk: string) => {
      size += chunk.length
      if (size > MAX_OUTPUT) return finish({ kind: 'refused', why: 'the check printed too much' })
      const lines = (rest + chunk).split('\n')
      rest = lines.pop() ?? ''
      for (const line of lines) {
        const outcome = settled ? undefined : read(line)
        if (outcome) return finish(outcome)
      }
    })
    child.stderr.setEncoding('utf8').on('data', (chunk: string) => {
      if (errors.length < 2000) errors += chunk
    })
    child.on('error', (err: NodeJS.ErrnoException) => finish({ kind: 'refused', why: `the Claude CLI could not be started (${err.code})` }))
    child.on('close', (code) => {
      const words = errors.trim().split('\n')[0]?.slice(0, 200)
      finish((rest && read(rest)) || { kind: 'refused', why: `the check ended with exit code ${code}${words ? `: ${words}` : ''}` })
    })
  })
}
