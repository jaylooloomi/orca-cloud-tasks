// The pinned digest must be the digest of the committed server file, never of a local copy with CR line endings.
import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { serverDigest } from './pin-mcp.mjs'

const ROOT = fileURLToPath(new URL('../', import.meta.url))
const SERVER = new URL('mcp-server.mjs', import.meta.url)
const sha = (bytes) => createHash('sha256').update(bytes).digest('hex')
const pinned = () => /^const expected = '([0-9a-f]{64})'$/m.exec(readFileSync(new URL('../skills/orca-cloud-tasks/scripts/run.mjs', import.meta.url), 'utf8'))?.[1]

test('the working server file has no CR characters', () => {
  assert.equal(readFileSync(SERVER).includes(0x0d), false)
})

test('the pinned digest equals the digest of the committed blob of the server file', () => {
  let blob
  try {
    blob = execFileSync('git', ['show', 'HEAD:scripts/mcp-server.mjs'], { cwd: ROOT, maxBuffer: 8 << 20 })
  } catch {
    // Not a git checkout (for example an exported archive): the LF bytes on disk are the committed bytes.
    blob = readFileSync(SERVER)
  }
  assert.equal(blob.includes(0x0d), false, 'the committed server file has CR characters')
  assert.equal(pinned(), sha(blob), 'run the pin script again after changing the server file')
  assert.equal(serverDigest(), sha(blob))
})

test('the pin script refuses a server file with CR characters, with a clear message', () => {
  const dir = mkdtempSync(join(tmpdir(), 'pin-mcp-'))
  try {
    const file = join(dir, 'mcp-server.mjs')
    writeFileSync(file, 'const a = 1\r\nexport {}\r\n')
    assert.throws(() => serverDigest(file), /CR line endings on disk/)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
