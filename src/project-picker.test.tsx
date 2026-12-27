// The list of GitHub projects: all of them, in a Select that Orca draws over the rest of the panel.
import { assert, mockHost, mount, test as run } from 'orca/testing'
import { limited } from './core/fakes'
import type { ProjectOffer } from './core/project'
import * as panel from './panel'
import { listNames, shortName } from './panel-project'
import type { ErrorCode } from './core/service'
import type { PanelState } from './protocol'

const test = limited(run)
const state: PanelState = {
  tasks: [], unreadable: 0, live: 0, maxLive: 2, enabled: { codex: true, claude: true, antigravity: true },
  environment: { state: 'none' }, autoCheck: true, settingsRead: true, node: true
}
const TEXTS = {
  en: { open: 'Change a GitHub project', search: 'Search your projects or paste a link', list: 'GitHub projects', none: 'No project', card: 'does not merge' },
  'zh-TW': { open: '修改 GitHub 專案', search: '搜尋專案，或貼上 GitHub 連結', list: 'GitHub 專案', none: '不選專案', card: '不會合併' }
}
type Listed = { ok: true; source: 'gh' | 'workspaces'; projects: ProjectOffer[]; more: boolean } | { ok: false; code: ErrorCode }
const many = (n: number): ProjectOffer[] => Array.from({ length: n }, (_, i) => ({ repository: `acme/${i % 2 ? 'web' : 'app'}-${i}`, private: i % 3 === 0 }))

async function picker({ locale = 'en' as keyof typeof TEXTS, projects = many(3), source = 'gh' as 'gh' | 'workspaces', more = false, list = undefined as (() => Listed | Promise<Listed>) | undefined, preview = undefined as ErrorCode | undefined } = {}) {
  const host = mockHost({ requests: {
    'tasks.list': () => state,
    'projects.list': list ?? (() => ({ ok: true, source, projects, more })),
    'projects.preview': ({ repository }: { repository: string }) => preview ? { ok: false as const, code: preview }
      : { ok: true as const, preview: { kind: 'github' as const, provider: 'claude' as const, repository, branch: 'main', visibility: 'private' as const, guarded: true, digest: 'x' } }
  } })
  const view = await mount(panel, { host, locale })
  const t = TEXTS[locale]
  const select = () => {
    const { disabled, props } = view.find({ type: 'Select', label: t.list })! as unknown as { disabled?: boolean; props: { placeholder: string; options: { value: string; label: string }[] } }
    return { closed: props.placeholder, options: props.options, disabled: !!disabled }
  }
  await view.press({ type: 'ListItem', text: 'Claude' })
  return {
    view, host, t, select, tree: () => JSON.stringify(view.tree()),
    open: () => view.press({ type: 'Button', text: t.open }),
    type: (text: string, submit = false) => view.type({ label: t.search }, text, { replace: true, submit }),
    names: () => (host.callsOf('plugin.request') as { name: string }[]).map((c) => c.name),
    async finish() {
      await view.unmount()
      assert.deepEqual([view.errors, view.warnings, view.refusals], [[], [], []])
    }
  }
}

test('lists every project that was read, in the order of GitHub, and says how many', async () => {
  const projects = many(300)
  const p = await picker({ projects })
  await p.open()
  const { closed, options, disabled } = p.select()
  assert.deepEqual([closed, disabled], ['Choose a project (300)', false])
  assert.deepEqual(options.map((o) => o.value), projects.map((x) => x.repository))
  assert.deepEqual(options.slice(0, 2).map((o) => o.label), ['acme/app-0 · Private', 'acme/web-1'])
  await p.finish()
})

test('typing filters the same list, and a single match opens with Enter', async () => {
  const p = await picker({ projects: many(30), locale: 'zh-TW' })
  await p.open()
  assert.equal(p.select().closed, '選擇專案（30）')
  assert.equal(p.select().options[0]!.label, 'acme/app-0 · 私人')
  await p.type('WEB-1')
  assert.deepEqual([p.select().closed, p.select().options.map((o) => o.value)], ['6 個符合', ['acme/web-1', ...[11, 13, 15, 17, 19].map((n) => `acme/web-${n}`)]])
  await p.type('web-1', true)
  assert.ok(!p.names().includes('projects.preview'), 'Enter does nothing while there are several')
  await p.type('zzz')
  assert.deepEqual([p.select().closed, p.select().disabled, p.tree().includes('請改貼 GitHub 連結')], ['找不到符合的專案', true, true])
  await p.type('web-29')
  assert.ok(p.tree().includes('按 Enter 選擇 acme/web-29'))
  await p.type('web-29', true)
  assert.ok(p.tree().includes(p.t.card))
  await p.finish()
})

test('choosing only opens the card: nothing is sent, and the list can be used again after a refusal', async () => {
  const p = await picker({ preview: 'project_read_only' })
  await p.view.type({ type: 'Textarea' }, 'fix it')
  await p.open()
  for (const _ of [1, 2]) {
    await p.view.select({ type: 'Select', label: p.t.list }, 'acme/web-1')
    assert.ok(p.tree().includes('cannot push to this project'))
    assert.deepEqual([p.select().closed, p.select().disabled, p.view.valueOf({ type: 'Select', label: p.t.list })], ['Choose a project (3)', false, ''])
  }
  assert.deepEqual(p.names(), ['tasks.list', 'projects.list', 'projects.preview', 'projects.preview'])
  await p.finish()
  const good = await picker()
  await good.view.type({ type: 'Textarea' }, 'fix it')
  await good.open()
  await good.view.select({ type: 'Select', label: good.t.list }, 'acme/web-1')
  assert.ok(good.tree().includes('acme/web-1') && good.tree().includes(good.t.card))
  assert.deepEqual(good.names(), ['tasks.list', 'projects.list', 'projects.preview'])
  await good.finish()
})

test('a pasted link that is not in the list is offered in it, and opens with Enter', async () => {
  const p = await picker()
  await p.open()
  await p.type('https://github.com/other/lib/tree/main')
  assert.deepEqual([p.select().closed, p.select().options], ['Use other/lib', [{ value: 'other/lib', label: 'Use other/lib · visibility unknown' }]])
  await p.type('https://github.com/other/lib', true)
  assert.ok(p.tree().includes('other/lib') && p.tree().includes(p.t.card))
  await p.finish()
})

test('the closed list says that it is loading, empty or not readable, and the notes stay honest', async () => {
  let answer: (value: Listed) => void = () => {}
  const p = await picker({ list: () => new Promise((r) => (answer = r)) })
  void p.open()
  await new Promise((r) => setTimeout(r, 50))
  assert.deepEqual([p.select().closed, p.select().disabled], ['Reading your GitHub projects…', true])
  answer({ ok: true, source: 'gh', projects: [], more: false })
  await p.view.settled()
  assert.deepEqual([p.select().closed, p.select().disabled], ['No projects', true])
  await p.finish()
  for (const [given, closed, note] of [
    [{ list: () => ({ ok: false as const, code: 'project_unreadable' as const }) }, 'The list could not be read', 'GitHub could not be read'],
    [{ source: 'workspaces' }, 'Choose a project (3)', 'only projects of your Orca workspaces'],
    [{ more: true }, 'Choose a project (3)', 'Only your most recent projects are listed']
  ] as const) {
    const q = await picker(given)
    await q.open()
    assert.deepEqual([q.select().closed, q.tree().includes(note)], [closed, true], closed)
    await q.finish()
  }
})

test('a project whose visibility is not known says so in the list, and is never taken for a public one', async () => {
  for (const [locale, unknown, hidden] of [['en', 'visibility unknown', 'Private'], ['zh-TW', '不知是否私人', '私人']] as const) {
    const p = await picker({ locale, source: 'workspaces', projects: [{ repository: 'acme/a' }, { repository: 'acme/b', private: true }, { repository: 'acme/c', private: false }] })
    await p.open()
    assert.deepEqual(p.select().options.map((o) => o.label), [`acme/a · ${unknown}`, `acme/b · ${hidden}`, 'acme/c'])
    await p.finish()
  }
})

test('Enter in an empty search chooses nothing, also when there is only one project', async () => {
  const p = await picker({ projects: many(1) })
  await p.open()
  for (const text of ['', '  ']) {
    await p.type(text, true)
    assert.ok(!p.names().includes('projects.preview') && !p.tree().includes('Press Enter'))
  }
  await p.type('app', true)
  assert.ok(p.tree().includes(p.t.card))
  await p.finish()
})

for (const way of ['Enter', 'the list']) test(`a link chosen with ${way} while the list still loads stays chosen when the list arrives`, async () => {
  let answer: (value: Listed) => void = () => {}
  const p = await picker({ list: () => new Promise((r) => (answer = r)) })
  // Every act waits for the list too, so none is awaited until it has arrived; a letter is typed when the one before is there.
  const acts: Promise<void>[] = []
  const act = async (done: Promise<void>, shows: string) => {
    acts.push(done)
    for (let i = 0; i < 400 && !p.tree().includes(shows); i++) await new Promise((r) => setTimeout(r, 5))
    assert.ok(p.tree().includes(shows), `${shows} is not in ${p.tree()}`)
  }
  const link = 'https://github.com/other/lib'
  await act(p.open(), p.t.search)
  for (let i = 0; i < link.length; i++) await act(p.view.type({ label: p.t.search }, link[i]!), `"${link.slice(0, i + 1)}"`)
  await act(way === 'Enter' ? p.view.submit({ label: p.t.search }) : p.view.select({ type: 'Select', label: p.t.list }, 'other/lib'), p.t.card)
  assert.deepEqual(p.names(), ['tasks.list', 'projects.list', 'projects.preview'])
  answer(way === 'Enter' ? { ok: true, source: 'gh', projects: many(3), more: false } : { ok: false, code: 'project_unreadable' })
  await Promise.all(acts)
  assert.ok(p.tree().includes('other/lib') && p.tree().includes(p.t.card) && !p.tree().includes('acme/') && !p.tree().includes('could not be read'), p.tree())
  assert.deepEqual(p.names(), ['tasks.list', 'projects.list', 'projects.preview'])
  await p.finish()
})

test('two long names that would be shortened to the same text are shown in full', async () => {
  const [a, b] = ['one', 'two'].map((x) => `acme-international-research/service-${x}-with-the-same-ending`) as [string, string]
  assert.equal(shortName(a), shortName(b))
  const p = await picker({ projects: [a, b, 'acme/web'].map((repository) => ({ repository, private: false })) })
  await p.open()
  assert.deepEqual(p.select().options.map((o) => o.label.replaceAll('\u200b', '')), [a, b, 'acme/web'])
  await p.type('service-one')
  assert.equal(p.select().options[0]!.label.replaceAll('\u200b', ''), a, 'also when the other one is filtered out')
  assert.equal(listNames([a])(a), shortName(a))
  await p.finish()
})

test('the closed and the open picker keep the same space, whatever they say', async () => {
  const p = await picker({ more: true })
  const heights = () => [...p.tree().matchAll(/"(?:minHeight|height)":(\d+)/g)].map((m) => Number(m[1]))
  const closed = heights()
  await p.open()
  const opened = heights()
  assert.equal(opened[0], closed[0])
  for (const text of ['web', 'zzz', '']) {
    await p.type(text)
    assert.deepEqual(heights(), opened, text)
  }
  await p.view.press({ type: 'IconButton', label: p.t.none })
  assert.deepEqual(heights(), closed)
  await p.finish()
})

test('a long name keeps its start and its end in the list, and the choice is the full name', async () => {
  const long = `${'o'.repeat(39)}/${'r'.repeat(96)}-end`
  assert.equal(shortName(long), `${'o'.repeat(20)}…rrrrrrrrr-end`)
  assert.equal(shortName('acme/a-name-of-34-characters-in-all'.slice(0, 34)), 'acme/a-name-of-34-characters-in-all'.slice(0, 34))
  const p = await picker({ projects: [{ repository: long, private: true }] })
  await p.open()
  assert.deepEqual(p.select().options, [{ value: long, label: `${shortName(long)} · Private` }])
  await p.view.select({ type: 'Select', label: p.t.list }, long)
  assert.ok(p.tree().includes(long))
  await p.finish()
})
