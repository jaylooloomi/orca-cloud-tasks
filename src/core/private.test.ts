// What must not be kept from a screen or an error message. Some texts are put together here, because the
// check for private data (scripts/scan-secrets.mjs) would take them for real ones.
import assert from 'node:assert/strict'
import { it } from 'node:test'
import { scrub } from './private'

const home = (name: string, sep = '\\'): string => ['C:', 'Users', name].join(sep)
const unix = (top: string, name: string): string => `/${top}/${name}`

it('takes e-mail addresses, tokens and home folders out of a text', () => {
  const cases: Array<[string, string]> = [
    ['Signed in as first.last+x@example.com (Max)', 'Signed in as <e-mail> (Max)'],
    ['王小明@example.com, b@example.org', '<e-mail>, <e-mail>'],
    [`cannot read ${home('someone')}\\.codex\\auth.json`, 'cannot read ~\\.codex\\auth.json'],
    [`open ${home('J. Doe 王')}\\x: no`, 'open ~\\x: no'],
    [`in ${home('someone', '/')}/a, ${home('someone', '\\\\')}\\\\b and ${home('someone')}`, 'in ~/a, ~\\\\b and ~'],
    [`${unix('c/Users', 'someone')}/a ${unix('Users', 'someone')}/b "${unix('home', 'someone')}"`, '~/a ~/b "~"'],
    [`token ${'ghp_'}${'a1B2'.repeat(9)}!`, 'token <token>!'],
    [`key=${'sk-'}ant-oat01-${'x9'.repeat(20)}, ${'AIza'}${'Sy'.repeat(18)}`, 'key=<token>, <token>'],
    [`Authorization: Bearer ${'q7'.repeat(15)}`, 'Authorization: Bearer <token>'],
    [`jwt ${'eyJ'}hbGciOi.${'eyJ'}zdWIiOi.c2lnbmF0dXJl`, 'jwt <token>']
  ]
  for (const [text, expected] of cases) {
    assert.equal(scrub(text), expected)
    assert.equal(scrub(expected), expected, 'a second time changes nothing')
  }
})

it('leaves everything else as it is', () => {
  for (const text of [
    'Linux\n86117125b92a', 'npm install -g @openai/codex@0.179.0', 'uses: actions/checkout@v7', `git clone ${'git'}@github.com:owner/repo.git`,
    `https://example.com${'/home'}/page and /homework${'/users'}/x`, 'commit 3a8ee062f61be611801a498b04bff54aa47a71ff', 'task-something, risk-free, desk-lamp', 'a @ b', ''
  ]) {
    assert.equal(scrub(text), text)
  }
})

it('is quick on a long text without spaces', () => {
  const started = Date.now()
  for (const c of ['a', '1.', '@', '\\', '/home', 'C:/']) scrub(c.repeat(100_000 / c.length))
  assert.ok(Date.now() - started < 1000)
})
