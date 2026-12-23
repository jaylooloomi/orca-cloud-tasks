// Screen parsing on text lines that were recorded from the real CLIs (see docs/verification-log.md)
// or are written to match the documented messages. Completion is never inferred.
import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { parseScreen } from './screen'

describe('parseScreen: claude', () => {
  it('finds the session link and id', () => {
    const facts = parseScreen(
      ['Created cloud session: fix the login bug', 'View: https://claude.ai/code/session_EXAMPLE1', 'Resume with: claude --teleport session_EXAMPLE1'],
      'claude'
    )
    assert.equal(facts.link, 'https://claude.ai/code/session_EXAMPLE1')
    assert.equal(facts.cloudId, 'session_EXAMPLE1')
    assert.equal(facts.needsInput, undefined)
  })

  it('asks for a person on the real trust prompt wording and does not claim completion', () => {
    // Wording seen on screen when claude --cloud ran in a new folder (see docs/verification-log.md).
    const facts = parseScreen(['Trust this folder?', 'C:\\some\\empty', '❯ No, exit', '  Yes, I trust this folder'], 'claude')
    assert.match(facts.needsInput ?? '', /Trust this folder/)
    assert.equal(facts.link, undefined)
    assert.match(parseScreen(['Do you trust the contents of this project?'], 'antigravity').needsInput ?? '', /trust/)
  })

  it('reports a failed start only from its message', () => {
    const facts = parseScreen(['Cloud Tasks launcher: could not start claude (ENOENT)'], 'claude')
    assert.match(facts.startFailed ?? '', /could not start claude/)
  })

  it('an empty or unrelated screen yields no facts at all', () => {
    assert.deepEqual(parseScreen(['PS C:\\> ', 'Build finished in 3s'], 'claude'), { cliExited: false })
  })

  it('detects that the CLI exited: our launcher line, then the shell prompt again', () => {
    const screen = ["PS C:\\w> node 'C:\\t\\launch.cjs' 'C:\\t\\p.txt' claude", 'View: https://claude.ai/code/session_EXAMPLE1', 'PS C:\\w>']
    assert.equal(parseScreen(screen, 'claude').cliExited, true)
    assert.equal(parseScreen(["PS C:\\w> node 'C:\\t\\launch.cjs' x", 'Running command...'], 'antigravity').cliExited, false)
    assert.equal(parseScreen(['PS C:\\w>'], 'antigravity').cliExited, false, 'the shell prompt alone is not an exit')
  })
})

describe('parseScreen: antigravity', () => {
  it('reads the conversation id from the exit message', () => {
    const facts = parseScreen(['remote workspace', 'agy --remote-agent --conversation=conv_12345678'], 'antigravity')
    assert.equal(facts.cloudId, 'conv_12345678')
    assert.equal(facts.link, undefined, 'no link format is verified for Antigravity yet')
  })

  it('treats a login prompt as needs input', () => {
    const facts = parseScreen(['Please sign in to continue'], 'antigravity')
    assert.ok(facts.needsInput)
  })

  it('never returns a done-like field', () => {
    const facts: Record<string, unknown> = { ...parseScreen(['Task completed successfully', 'All done!'], 'antigravity') }
    assert.equal('done' in facts, false)
    assert.equal(facts.cloudId, undefined)
  })
})
