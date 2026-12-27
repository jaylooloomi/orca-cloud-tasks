import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { isBranch, parseSent, projectText, pullRequestOf, repositoryOf, withDigest, type ProjectFacts } from './project'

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
    for (const part of ['acme/shop', 'starting from its branch main', 'Never push to main', 'never merge', 'pull request from that branch into main']) assert.ok(text.includes(part), part)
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
})
