import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { isBranch, missingPullOf, parseSent, projectText, pullRequestOf, repositoryOf, withDigest, type ProjectFacts } from './project'

const facts: ProjectFacts = { kind: 'github', provider: 'claude', repository: 'acme/shop', branch: 'main', visibility: 'private' }
const SSH = 'git@' + 'github.com:'

describe('a GitHub project', () => {
  it('reads a repository from a link, a Git address or its short name', () => {
    for (const text of ['acme/shop', ' https://github.com/acme/shop ', 'github.com/acme/shop', 'https://www.github.com/acme/shop/', 'https://github.com/acme/shop.git',
      'https://github.com/acme/shop/tree/dev?x=1#top', `${SSH}acme/shop.git`, `ssh://${SSH.replace(':', '/')}acme/shop`]) assert.equal(repositoryOf(text), 'acme/shop', text)
  })

  it('takes nothing else for one', () => {
    for (const text of [undefined, '', 'acme', 'github.com/acme', 'acme/', '../shop', '-x/shop', 'acme/..', 'acme/.', 'acme/shop.', 'a b/c', 'acme/shop extra',
      'https://gitlab.com/acme/shop', 'https://github.com.evil.example/acme/shop', 'https://token' + '@github.com/acme/shop', 'https://evil.example/github.com/acme/shop',
      'http://github.com/acme/shop', 'acme/shop\nx', 'acme\\shop', 'acme/$(x)']) assert.equal(repositoryOf(text), undefined, String(text))
  })

  it('accepts only branch names that are safe as an argument and a path', () => {
    for (const name of ['main', 'release/1.0', 'über']) assert.ok(isBranch(name), name)
    for (const name of ['', '-f', '/x', 'a..b', 'a b', 'a:b', 'x.lock', 'a@{1}', 'a\\b', 'x/', 'a\nb', '+a:b']) assert.ok(!isBranch(name), name)
  })

  it('has another digest as soon as what was shown is different', () => {
    const { digest } = withDigest(facts)
    for (const more of [{ repository: 'acme/other' }, { branch: 'dev' }, { visibility: 'public' as const }]) assert.notEqual(withDigest({ ...facts, ...more }).digest, digest)
    assert.deepEqual(parseSent({ repository: 'acme/shop', digest }), { repository: 'acme/shop', digest })
    for (const input of [null, 'x', {}, { repository: 'acme/shop' }, { repository: 'https://github.com/acme/shop', digest }, { repository: 'acme/shop', digest: 'x' }, { repository: 'acme/shop', digest, branch: 'dev' }])
      assert.equal(parseSent(input), undefined, JSON.stringify(input))
  })

  it('puts the rules under the text of the person', () => {
    const text = projectText(facts, 'fix the login')
    assert.ok(text.startsWith('fix the login\n\n---\n'))
    for (const part of ['acme/shop', 'starting from its branch main', 'Never push to main', 'never merge', 'pull request from that branch into main',
      'no Claude-Session line and no claude.ai link', 'my own instruction about attribution', 'git log origin/main..HEAD --format=%B', 'ask you later in this session to push again']) assert.ok(text.includes(part), part)
  })

  it('names a pull request only when the answer names exactly one of this project', () => {
    const at = (n: number, repository = 'acme/shop') => `https://github.com/${repository}/pull/${n}`
    const found = { number: 7, link: at(7) }
    for (const reply of [`Done.\nPull request: ${at(7)}`, `see ${at(7)}.`, `**Pull request:** [#7](${at(7)}/files)`, `Like ${at(3)}.\nPull request: ${at(7)}`, `Pull request: ${at(7, 'Acme/Shop')}`])
      assert.deepEqual(pullRequestOf(facts, reply), found, reply)
    for (const reply of [undefined, '', 'Pull request: #7', at(7, 'evil/shop'), at(7, 'acme/shop-2'), `${at(7)} and ${at(8)}`, `Pull request: ${at(0)}`, 'http://github.com/acme/shop/pull/7'])
      assert.equal(pullRequestOf(facts, reply), undefined, String(reply))
    assert.equal(pullRequestOf(undefined, at(7)), undefined)
  })

  it('says that the push was refused only when the answer shows it', () => {
    // The first one is what a real session quoted, on 2026-12-27.
    for (const reply of [
      "remote: Claude doesn't have GitHub access to acme/shop for your organization. ...\nfatal: unable to access 'https://github.com/acme/shop/': The requested URL returned error: 403",
      'check_repo_access: `gate: push_denied`', 'Claude doesn’t have GitHub access to acme/shop', 'remote: Permission to acme/shop.git denied to someone.'
    ]) assert.equal(missingPullOf(facts, reply), 'access', reply)
    for (const reply of [
      'Which login do you mean?', 'I could not open it: gh pr create returned HTTP 403.', '! [remote rejected] main -> main (protected branch hook declined)',
      'The tests fail with error 403.', 'Pull request: not created', 'Pull request: https://github.com/evil/shop/pull/7'
    ]) assert.equal(missingPullOf(facts, reply), 'none', reply)
    // With a pull request nothing is missing, whatever went wrong before it.
    assert.equal(missingPullOf(facts, 'First: push_denied.\nPull request: https://github.com/acme/shop/pull/7'), undefined)
    for (const [project, reply] of [[undefined, 'x'], [facts, undefined], [facts, ' ']] as const) assert.equal(missingPullOf(project, reply), undefined)
  })
})
