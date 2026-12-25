// Project sends: which cloud environment or local repository a sidebar task may use, and the facts that
// the person confirms. Pure rules. No process runs.
import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { digestOf, environmentProblem, factsOfEnvironment, factsOfRepo, githubOf, repoProblem, type GitState } from './project'

const CLEAN: GitState = { topLevel: true, branch: 'main', changes: 0, origin: 'https://github.com/owner/repo.git', commit: 'abc1234', unpushed: 0 }

describe('environment ids', () => {
  it('takes the Codex id shape for Codex and the self-hosted ccpool_ shape for Claude', () => {
    assert.equal(environmentProblem('codex', 'env_123abc'), undefined)
    assert.equal(environmentProblem('claude', 'ccpool_AbC-1_x'), undefined)
  })

  it('refuses the Anthropic-hosted env_ id for Claude, since its CLI rejects it, and any odd text', () => {
    assert.equal(environmentProblem('claude', 'env_123abc'), 'bad_environment')
    for (const bad of ['', 'ccpool_', 'ccpool_a b', 'ccpool_a;b', 'ccpool_$(x)', '--environment', 'ccpool_' + 'x'.repeat(200), 'ccpool_a\nb']) {
      assert.equal(environmentProblem('claude', bad), 'bad_environment', JSON.stringify(bad))
    }
    for (const bad of ['', '-x', 'a b', 'a;b', 'a"b', '$(x)', 'x'.repeat(200)]) {
      assert.equal(environmentProblem('codex', bad), 'bad_environment', JSON.stringify(bad))
    }
  })
})

describe('GitHub remotes', () => {
  it('names owner/repo for the three GitHub address forms, with or without .git', () => {
    assert.equal(githubOf('https://github.com/owner/repo.git'), 'owner/repo')
    assert.equal(githubOf('https://github.com/owner/repo'), 'owner/repo')
    assert.equal(githubOf('https://github.com/owner/repo/'), 'owner/repo')
    assert.equal(githubOf('git@' + 'github.com:owner/repo.git'), 'owner/repo')
    assert.equal(githubOf('ssh://git@' + 'github.com/owner/re.po.git'), 'owner/re.po')
  })

  it('never shows credentials, other hosts or odd names', () => {
    for (const bad of [
      undefined, '', 'https://token@' + 'github.com/owner/repo.git', 'https://user:pw@' + 'github.com/owner/repo',
      'https://gitlab.com/owner/repo.git', 'https://github.com.evil.example/owner/repo', 'https://github.com/owner/..',
      'https://github.com/owner/repo/extra', 'file:///C:/x/repo', 'https://github.com/own er/repo'
    ]) {
      assert.equal(githubOf(bad), undefined, String(bad))
    }
  })
})

describe('whether a repository may be sent', () => {
  it('accepts a clean branch with a commit', () => {
    assert.equal(repoProblem(CLEAN), undefined)
  })

  it('refuses in order: not a repository, no commit, detached HEAD, uncommitted changes', () => {
    assert.equal(repoProblem({ ...CLEAN, topLevel: false }), 'not_repository')
    assert.equal(repoProblem({ ...CLEAN, commit: undefined }), 'no_commit')
    assert.equal(repoProblem({ ...CLEAN, branch: undefined }), 'detached_head')
    assert.equal(repoProblem({ ...CLEAN, changes: 1 }), 'uncommitted_changes')
  })

  it('reports a repository without an origin as having no GitHub remote, not as refused', () => {
    assert.equal(repoProblem({ ...CLEAN, origin: undefined }), undefined)
    assert.equal(factsOfRepo('here', { ...CLEAN, origin: undefined }).github, undefined)
  })
})

describe('what the person confirms', () => {
  it('has a digest that does not depend on the order of the fields, and changes with any shown fact', () => {
    const facts = factsOfRepo('here', CLEAN)
    const shuffled = Object.fromEntries(Object.entries(facts).reverse()) as typeof facts
    assert.equal(digestOf(facts), digestOf(shuffled))
    assert.match(digestOf(facts), /^[0-9a-f]{64}$/)
    assert.notEqual(digestOf(facts), digestOf(factsOfRepo('here', { ...CLEAN, commit: 'def5678' })))
    assert.notEqual(digestOf(facts), digestOf(factsOfRepo('here', { ...CLEAN, branch: 'other' })))
    assert.notEqual(digestOf(facts), digestOf(factsOfRepo('there', CLEAN)))
    assert.notEqual(digestOf(facts), digestOf({ ...facts, unpushed: 1 }))
  })

  it('ignores a digest field that is already there, so the digest of a stored preview can be checked', () => {
    const facts = factsOfEnvironment('claude', 'ccpool_abc')
    assert.equal(digestOf({ ...facts, digest: 'anything' } as typeof facts), digestOf(facts))
  })

  it('keeps the environment facts apart from repository facts', () => {
    assert.deepEqual(factsOfEnvironment('codex', 'env_1'), { kind: 'environment', provider: 'codex', environment: 'env_1' })
    assert.notEqual(digestOf(factsOfEnvironment('codex', 'env_1')), digestOf(factsOfEnvironment('claude', 'env_1')))
  })
})
