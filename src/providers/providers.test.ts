// Terminal providers: launcher, quoting, the one-line command, and status rules. No real CLI runs.
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, it } from 'node:test'
import { fileURLToPath } from 'node:url'
import type { TaskRecord } from '../core/types'
import { launchCommand, launcherSource, quotePath } from './launcher'
import { TerminalProvider, type TerminalPort } from './terminal'

const FAKE_CHILD = fileURLToPath(new URL('./fixtures/fake-child.mjs', import.meta.url))
const TRICKY = `He said "hi" \`tick\` $(date) %PATH% 你好 it's\nline2 \\" \\\\ end`

function scratch(): string {
  return mkdtempSync(join(tmpdir(), 'cts-prov-'))
}

function task(partial: Partial<TaskRecord> = {}): TaskRecord {
  return {
    id: 'task-1',
    provider: 'claude',
    prompt: TRICKY,
    createdAt: 1,
    updatedAt: 1,
    status: 'starting',
    queued: false,
    idempotencyKey: 'k',
    workspaceId: 'ws-1',
    turns: 1,
    evidence: [],
    ...partial
  }
}

function fakePort(lines: readonly string[] | undefined) {
  const created: Array<{ workspaceId: string; title: string; command: string }> = []
  const port: TerminalPort = {
    async create(input) {
      created.push(input)
      return 'term-1'
    },
    async read() {
      return lines
    }
  }
  return { port, created }
}

describe('launcher', () => {
  it('passes the prompt byte for byte as one argument, with no shell involved', () => {
    const dir = scratch()
    try {
      const launcher = join(dir, 'launch.cjs')
      const promptFile = join(dir, 'p.txt')
      writeFileSync(launcher, launcherSource({ fake: { command: process.execPath, args: [FAKE_CHILD] } }), 'utf8')
      writeFileSync(promptFile, TRICKY, 'utf8')
      const r = spawnSync(process.execPath, [launcher, promptFile, 'fake'], { encoding: 'utf8' })
      assert.equal(r.status, 0, r.stderr)
      const line = r.stdout.trim().split('\n').at(-1)!
      assert.deepEqual(JSON.parse(line), { argv: [TRICKY] })
      assert.equal(existsSync(promptFile), false, 'the prompt file is removed after it is read')
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('refuses unknown keys and reports a missing file without starting anything', () => {
    const dir = scratch()
    try {
      const launcher = join(dir, 'launch.cjs')
      writeFileSync(launcher, launcherSource({ fake: { command: process.execPath, args: [FAKE_CHILD] } }), 'utf8')
      const unknownKey = spawnSync(process.execPath, [launcher, join(dir, 'x'), 'rm'], { encoding: 'utf8' })
      assert.equal(unknownKey.status, 2)
      const missing = spawnSync(process.execPath, [launcher, join(dir, 'nope.txt'), 'fake'], { encoding: 'utf8' })
      assert.equal(missing.status, 2)
      assert.match(missing.stderr, /could not read the task file/)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('quotes single quotes for PowerShell and POSIX shells', () => {
    assert.equal(quotePath("C:\\a'b\\c.txt", 'win32'), "'C:\\a''b\\c.txt'")
    assert.equal(quotePath("/tmp/a'b", 'linux'), `'/tmp/a'\\''b'`)
  })

  it('rejects paths that could break the one-line command', () => {
    for (const bad of ['C:\\x"y', 'a`b', 'a$b', 'a\nb', 'a%b']) {
      assert.throws(() => quotePath(bad, 'win32'), /cannot be passed safely/, bad)
    }
  })

  it('builds a command with paths and a fixed key only', () => {
    const cmd = launchCommand({ nodePath: 'node', launcherPath: "C:\\d\\launch.cjs", promptPath: "C:\\d\\t.txt", key: 'claude', platform: 'win32' })
    assert.equal(cmd, "'node' 'C:\\d\\launch.cjs' 'C:\\d\\t.txt' claude")
    assert.throws(() => launchCommand({ nodePath: 'node', launcherPath: 'a', promptPath: 'b', key: 'x y', platform: 'win32' }))
  })
})

describe('TerminalProvider', () => {
  it('never puts task text on the terminal command line; it goes to a one-time file', async () => {
    const dir = scratch()
    try {
      const { port, created } = fakePort(['waiting'])
      const provider = new TerminalProvider({ id: 'claude', port, dir, platform: 'win32' })
      const patch = await provider.launch(task(), TRICKY)
      assert.equal(patch.terminalId, 'term-1')
      assert.equal(created.length, 1)
      assert.equal(created[0]!.workspaceId, 'ws-1')
      assert.equal(created[0]!.command.includes('tick'), false)
      assert.equal(created[0]!.command.includes('$(date)'), false)
      assert.equal(created[0]!.command.includes('你好'), false)
      const promptFile = created[0]!.command.match(/'([^']*\.prompt\.txt)'/)![1]!.replace(/''/g, "'")
      assert.equal(readFileSync(promptFile, 'utf8'), TRICKY)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('a screen with a session link is unknown with the link, never done', async () => {
    const { port } = fakePort(['View: https://claude.ai/code/session_EXAMPLE1'])
    const provider = new TerminalProvider({ id: 'claude', port, dir: scratch(), platform: 'linux' })
    const obs = await provider.observe(task({ terminalId: 'term-1' }))
    assert.equal(obs?.status, 'unknown')
    assert.equal(obs?.patch?.link, 'https://claude.ai/code/session_EXAMPLE1')
    assert.notEqual(obs?.status, 'done')
  })

  it('a session created after an old trust prompt is unknown, not needs_input', async () => {
    const { port } = fakePort(['Trust this folder?', 'Created cloud session: x', 'View: https://claude.ai/code/session_EXAMPLE1'])
    const provider = new TerminalProvider({ id: 'claude', port, dir: scratch(), platform: 'linux' })
    assert.equal((await provider.observe(task({ terminalId: 'term-1' })))?.status, 'unknown')
  })

  it('a trust prompt is needs_input and the provider does not answer it', async () => {
    const port: TerminalPort = {
      async create() {
        return 't'
      },
      async read() {
        return ['Do you trust the contents of this folder?']
      }
    }
    const provider = new TerminalProvider({ id: 'claude', port, dir: scratch(), platform: 'linux' })
    const obs = await provider.observe(task({ terminalId: 'term-1' }))
    assert.equal(obs?.status, 'needs_input')
  })

  it('a start message without a session is failed; with a session it is unknown', async () => {
    const failed = new TerminalProvider({
      id: 'antigravity',
      port: fakePort(['Cloud Tasks launcher: could not start agy (ENOENT)']).port,
      dir: scratch(),
      platform: 'linux'
    })
    assert.equal((await failed.observe(task({ provider: 'antigravity', terminalId: 'term-1' })))?.status, 'failed')
    const withSession = new TerminalProvider({
      id: 'antigravity',
      port: fakePort(['could not start agy', 'agy --remote-agent --conversation=conv_9999']).port,
      dir: scratch(),
      platform: 'linux'
    })
    assert.equal((await withSession.observe(task({ provider: 'antigravity', terminalId: 'term-1' })))?.status, 'unknown')
  })

  it('an unreadable terminal is unknown, never done', async () => {
    const provider = new TerminalProvider({ id: 'claude', port: fakePort(undefined).port, dir: scratch(), platform: 'linux' })
    const obs = await provider.observe(task({ terminalId: 'term-1' }))
    assert.equal(obs?.status, 'unknown')
  })

  it('a live CLI with no session link yet is running, never done', async () => {
    const provider = new TerminalProvider({ id: 'antigravity', port: fakePort(['Running command...']).port, dir: scratch(), platform: 'linux' })
    const obs = await provider.observe(task({ provider: 'antigravity', terminalId: 'term-1', status: 'starting' }))
    assert.equal(obs?.status, 'running')
    assert.equal(await provider.observe(task({ provider: 'antigravity', terminalId: 'term-1', status: 'running' })), undefined)
  })

  it('a CLI that exited without a session is unknown, never done', async () => {
    const screen = ["PS C:\\w> node 'C:\\t\\launch.cjs' 'C:\\t\\p.txt' antigravity", 'Some output', 'PS C:\\w>']
    const provider = new TerminalProvider({ id: 'antigravity', port: fakePort(screen).port, dir: scratch(), platform: 'linux' })
    assert.equal((await provider.observe(task({ provider: 'antigravity', terminalId: 'term-1' })))?.status, 'unknown')
  })
})
