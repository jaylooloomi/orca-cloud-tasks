import { afterEach, assert, hostError, mockHost, mount, test as anyTest, type TestPanel } from 'orca/testing'
import { limited, record } from './core/fakes'
import { stamp } from './core/history'
import { MAX_STORED_TASKS } from './core/store'
import { plain, REASONS, type TaskRecord } from './core/types'
import { detailOf, rowOf, type TaskRow } from './core/view'
import { reasonText } from './i18n'
import * as panelModule from './panel'
import type { PanelState } from './protocol'

const test = limited(anyTest)
const task = (fields: Partial<TaskRecord> = {}) => plain(rowOf(record({ turns: 1, prompt: 'secret command', ...fields })))
const state = (tasks: TaskRow[], unreadable = 0): PanelState => ({
  tasks, unreadable, live: 0, maxLive: 2, enabled: { codex: true, claude: true, antigravity: true },
  environment: { state: 'none' }, autoCheck: true, settingsRead: true, node: true
})

let panel: TestPanel | undefined
afterEach(async () => {
  const drawn = panel
  panel = undefined
  // A test that unmounts its own panel (and checks it) leaves nothing here.
  if (!drawn) return
  await drawn.unmount()
  assert.deepEqual([drawn.errors, drawn.warnings, drawn.refusals], [[], [], []])
})
async function show(list: () => PanelState, locale = 'zh-TW', theme: 'light' | 'dark' = 'dark') {
  const host = mockHost({ requests: { 'tasks.list': list } })
  panel = await mount(panelModule, { host, locale, theme, persisted: { plugin: { prompt: 'old private draft' } } })
  const mounted = panel
  return { host, tree: () => JSON.stringify(mounted.tree()), refresh: () => mounted.post('tasks.changed', { live: 1 }) }
}

test('reads only the list, reports the locale and follows changes', async () => {
  let tasks: TaskRow[] = []
  const { tree, refresh, host } = await show(() => state(tasks))
  assert.ok(tree().includes('雲端任務') && tree().includes('目前沒有雲端任務'))
  tasks = [task({ shortTitle: '補上購物車測試', status: 'running' })]
  await refresh()
  assert.ok(tree().includes('補上購物車測試') && tree().includes('執行中'))
  assert.ok(!/Card|CodeView|secret|old private|demo|沒有雲端/.test(tree()))
  assert.ok(panel!.find({ type: 'Toolbar', label: '選擇服務' }) && panel!.find({ label: '新任務' }))
  assert.equal(panel!.find({ type: 'Button', text: '派到雲端' })?.disabled, true)
  const calls = host.callsOf('plugin.request') as { name: string; input?: unknown; data?: unknown }[]
  assert.deepEqual(calls.map(c => c.name), ['tasks.list', 'tasks.list'])
  assert.deepEqual(calls[0]!.input ?? calls[0]!.data, { locale: 'zh-TW' })
})

test('never mistakes unreadable data for empty and keeps stale rows until recovery', async () => {
  let mode = 0
  const { tree, refresh } = await show(() => {
    if (!mode) throw hostError('unavailable')
    if (mode === 1) return state([task({ shortTitle: '測試登入' })])
    if (mode === 4) return state([task({ id: 'new', shortTitle: 'Codex #abc12345' })], 1)
    return state([], mode === 2 ? 1 : 0)
  })
  assert.ok(tree().includes('無法讀取任務') && !tree().includes('目前沒有'))
  for (mode of [1, 0, 2, 4]) {
    await refresh()
    assert.ok(tree().includes('測試登入'))
    if (mode === 4) assert.ok(tree().includes('Codex #abc12345'))
    assert.equal(tree().includes('尚未更新'), mode !== 1)
  }
  mode = 3
  await refresh()
  assert.ok(tree().includes('目前沒有') && !tree().includes('尚未更新'))
})

for (const theme of ['dark', 'light'] as const) test(theme + ' prioritises waiting, running and queued, then newest first', async () => {
  const tasks = [
    task({ id: 'a', shortTitle: '舊項目', status: 'done' }),
    task({ id: 'b', shortTitle: '新項目', updatedAt: 20, status: 'failed' }),
    task({ id: 'c', shortTitle: '排隊任務', queued: true }),
    task({ id: 'd', shortTitle: '執行任務', status: 'running' }),
    task({ id: 'e', shortTitle: '登入問題', status: 'needs_input' })
  ]
  const { tree } = await show(() => state(tasks), 'zh-TW', theme)
  // The status choices above the rows carry some of these words too: each is looked for after the one before it.
  let after = tree().indexOf('登入問題')
  const positions = ['登入問題','待你確認','執行任務','執行中','排隊任務','排隊中','新項目','失敗','舊項目','本輪結束'].map(s => after = tree().indexOf(s, after))
  assert.ok(positions.every((p, i) => p > (positions[i - 1] ?? -1)))
  assert.ok(tree().includes('"shrink":false') && tree().includes('"truncate":true'))
})

test('requires a readable reply for this turn and leaves stopped Antigravity unknown', async () => {
  const done = { status: 'done', turns: 2, lastReply: 'private reply', replyTurn: 2 } as const
  const { tree } = await show(() => state([task(done), task({ ...done, id: 'b', replyTurn: 1 }),
    task({ ...done, id: 'c', lastReply: ' ' }), task({ ...done, id: 'bad', lastReply: 42 as never }), task({ ...done, id: 'd', provider: 'antigravity', status: 'unknown' }),
    task({ ...done, id: 'e', provider: 'antigravity' }), task({ id: 'f', status: 'later' as never })]))
  assert.equal(tree().match(/已回覆/g)?.length, 1)
  assert.equal(tree().match(/本輪結束/g)?.length, 3)
  assert.equal(tree().match(/狀態不明/g)?.length, 3)
  assert.ok(!tree().includes('private reply'))
})

test('hides legacy prompts, addresses, paths, unsafe links and credentials', async () => {
  const titles = [undefined, '/private/demo', 'C:\\private', 'private' + '@' + 'example.invalid', 'https://private.invalid', 'secret command', 'private\ntext', 'private\u202etext']
  const { tree } = await show(() => state(titles.map((shortTitle, i) => ({
    ...task({ id: 'hidden' + i, ...(shortTitle ? { shortTitle } : {}) }), title: 'private legacy prompt', link: 'file:///private'
  }))), 'en-US')
  assert.ok(!/private|secret|file:|example|Link|private legacy prompt|hidden\d/.test(tree()))
  assert.equal(new Set(tree().match(/Task [A-Z0-9]+/g)).size, titles.length)
})

test('keeps duplicate short names distinguishable and the largest list bounded', async () => {
  const tasks = Array.from({ length: MAX_STORED_TASKS }, (_, i) => task({ id: String(i), shortTitle: '整理'.repeat(60), status: 'starting' }))
  const { tree } = await show(() => state(tasks), 'en-US')
  const pages = [tree()]
  for (let n = 1; n < 4; n++) {
    await panel!.press({ type: 'Button', text: 'Next' })
    pages.push(tree())
  }
  assert.ok(pages.every(p => !p.includes('整理'.repeat(30)) && p.length < 512 * 1024))
  assert.equal(new Set(pages.join('').match(/\d+ · 整理[^"]+/g)).size, tasks.length)
  assert.deepEqual(pages.map(p => p.match(/Starting/g)?.length), [30, 30, 30, 10])
  assert.equal(pages.join('').match(/Starting/g)?.length, tasks.length)
})

test('uses a neutral label for a copied first line, old drafts and secret-like names', async () => {
  const tasks = [
    task({ id: 'a', prompt: 'private text\nmore', shortTitle: ' private text ', turns: 0 }),
    task({ id: 'b', shortTitle: 'Bearer ' + 'x'.repeat(22) }),
    task({ id: 'c', shortTitle: 'Task 1' }),
    task({ id: 'd', prompt: 'private instruction long enough to be clipped', shortTitle: 'private instruction long enough to be clipped' }),
    task({ id: 'e', prompt: 'private instruction long enough to be clipped', shortTitle: 'private instruction long…' })
  ]
  const { tree } = await show(() => state(tasks), 'en-US')
  assert.ok(!/private|Bearer|secret/.test(tree()))
  assert.ok(tree().includes('Draft') && tree().includes('1 · Task 1') && tree().includes('3 · Task 1'))
})

test('worker reasons retain both translations', async () => {
  for (const code of REASONS) for (const lang of ['en','zh-TW'] as const) assert.ok(reasonText(lang, code))
  await show(() => state([]))
})

const button = (text: string) => ({ type: ['Codex', 'Claude', 'Antigravity'].includes(text) ? 'ListItem' : 'Button', text })
const row = { type: 'ListItem', text: /^(?!(?:Codex|Claude|Antigravity)$).+/ }
const field = { label: '新任務' }
const selectedService = (p: TestPanel) => ['Codex', 'Claude', 'Antigravity'].filter(name =>
  p.find(button(name))?.props.current === true)
const send = button('派到雲端')
const statusSelect = { type: 'Select', label: '狀態' }
const serviceSelect = { type: 'Select', label: '服務' }
const tabs = { type: 'Tabs' }
const options = (p: TestPanel, query: { type: string; label: string }) =>
  p.find(query)!.props.options as { value: string; label: string; disabled?: boolean }[]
const tabLabels = (p: TestPanel) => (JSON.stringify(p.tree()).match(/(任務|已封存) · \d+/g) ?? [])
test('filtering and archiving keep active tasks, never touch the composer or make a provider call', async () => {
  let items = [
    task({ id: 'one', provider: 'claude', status: 'failed', shortTitle: 'First' }),
    task({ id: 'two', provider: 'codex', status: 'done', shortTitle: 'Second' }),
    task({ id: 'three', provider: 'codex', status: 'unknown', shortTitle: 'Third' })
  ]
  const { tree, host, refresh } = await show(() => state(items))
  const v = panel!
  await v.press(button('Codex'))
  await v.type(field, 'unsent')
  await v.select(statusSelect, 'ended')
  await v.select(serviceSelect, 'claude')
  assert.equal(v.findAll(row).length, 1)
  assert.ok(tree().includes('First') && !tree().includes('Second') && tree().includes('未顯示的待處理任務'))
  await v.press(button('整理'))
  await v.press(button('封存已結束 · 1'))
  items[1] = task({ id: 'two', provider: 'codex', status: 'failed', shortTitle: 'Second' })
  await refresh()
  assert.ok(v.find(button('確認封存 · 1')))
  items = [...items, task({ id: 'four', provider: 'claude', status: 'done', shortTitle: 'Fourth' })]
  await refresh()
  assert.ok(!v.find(button('確認封存 · 1')))
  await v.press(button('封存已結束 · 2'))
  await v.press(button('確認封存 · 2'))
  assert.ok(tree().includes('沒有符合的任務'))
  await v.press(button('清除'))
  assert.equal(v.findAll(row).length, 2)
  assert.ok(tree().includes('Third') && tree().includes('Second'))
  assert.ok(!JSON.stringify(v.persisted.plugin).includes('First'))
  await v.select(tabs, 'archived')
  assert.equal(v.findAll(row).length, 2)
  await v.press(button('還原符合項目 · 2'))
  assert.equal(v.findAll(row).length, 4)
  assert.equal(v.valueOf(field), 'unsent')
  assert.deepEqual(selectedService(v), ['Codex'])
  assert.deepEqual((host.callsOf('plugin.request') as { name: string }[]).map(c => c.name), ['tasks.list', 'tasks.list', 'tasks.list'])
})
test('a new turn empties the archive without trapping the next archive operation', async () => {
  let items = [task({ id: 'alpha', status: 'done', shortTitle: 'Alpha', provider: 'codex' })]
  const { tree, refresh } = await show(() => state(items))
  const v = panel!
  await v.press(button('整理'))
  await v.press(button('封存已結束 · 1'))
  await v.press(button('確認封存 · 1'))
  await v.select(tabs, 'archived')
  items = [task({ id: 'alpha', status: 'running', shortTitle: 'Alpha', provider: 'codex', turns: 2 }),
    task({ id: 'beta', status: 'failed', shortTitle: 'Beta' })]
  await refresh()
  await v.press(button('封存已結束 · 1'))
  await v.press(button('確認封存 · 1'))
  assert.ok(tree().includes('Alpha') && !tree().includes('Beta'))
})
test('an unknown task, agent-started or stopped with its answer, is archived and restored from organize, never counted as hidden', async () => {
  let items = [
    task({ id: 'stale', provider: 'codex', status: 'unknown', shortTitle: 'Stale', evidence: [{ at: 1, status: 'unknown', code: 'codex_outcome_unknown' }] } as Partial<TaskRecord>),
    task({ id: 'stopped', provider: 'antigravity', status: 'unknown', shortTitle: 'Stopped', lastReply: 'kept', replyTurn: 1, turns: 1,
      evidence: [{ at: 1, status: 'unknown', code: 'agy_stopped' }] } as Partial<TaskRecord>),
    task({ id: 'broken', provider: 'claude', status: 'failed', shortTitle: 'Broken' })
  ]
  const { tree, refresh } = await show(() => state(items))
  const v = panel!
  await v.select(statusSelect, 'ended')
  assert.ok(tree().includes('未顯示的待處理任務'))
  await v.press(button('清除'))
  await v.press(button('整理'))
  assert.ok(v.find(button('封存狀態不明 · 2')))
  assert.ok(v.find(button('封存已結束 · 1')))
  await v.press(button('封存狀態不明 · 2'))
  await v.press(button('確認封存 · 2'))
  assert.ok(!tree().includes('Stale') && !tree().includes('Stopped') && tree().includes('Broken'))
  // A plain check that changes nothing keeps them archived.
  items = [...items]
  await refresh()
  assert.ok(!tree().includes('Stale') && !tree().includes('Stopped'))
  await v.select(tabs, 'archived')
  assert.ok(tree().includes('Stale') && tree().includes('Stopped'))
  await v.press(button('還原符合項目 · 2'))
  assert.ok(tree().includes('Stale') && tree().includes('Stopped'))
})
const filed = (fields: Partial<TaskRecord>) => {
  const item = task({ status: 'failed', ...fields })
  return { item, mark: stamp(item) }
}

test('the tabs show totals, the options count what the other choice leaves, and nothing empty can be chosen', async () => {
  const items = [
    task({ id: 'a', provider: 'codex', status: 'failed', shortTitle: 'Aa' }),
    task({ id: 'b', provider: 'claude', status: 'done', shortTitle: 'Bb' }),
    task({ id: 'c', provider: 'claude', status: 'running', shortTitle: 'Cc' })
  ]
  const { tree } = await show(() => state(items))
  const v = panel!
  assert.deepEqual(tabLabels(v), ['任務 · 3', '已封存 · 0'])
  assert.equal(v.find({ type: 'Tab', label: '已封存 · 0' })?.props.disabled, true)
  // Always there, with nothing to clear and nothing said about a filter.
  assert.ok(v.find(statusSelect) && v.find(serviceSelect))
  assert.ok(!v.find(button('清除')) && !tree().includes('筆中的'))
  assert.deepEqual(options(v, serviceSelect).map(o => [o.label, !!o.disabled]),
    [['全部服務', false], ['Codex · 1', false], ['Claude · 2', false], ['Antigravity · 0', true]])
  await v.select(serviceSelect, 'codex')
  assert.deepEqual(options(v, statusSelect).map(o => [o.label, !!o.disabled]),
    [['全部狀態', false], ['進行中 · 0', true], ['待處理 · 0', true], ['已結束 · 1', false], ['失敗 · 1', false]])
  assert.ok(tree().includes('3 筆中的 1 筆'))
  assert.deepEqual(tabLabels(v), ['任務 · 3', '已封存 · 0'])
  await v.select(statusSelect, 'failures')
  assert.deepEqual(options(v, serviceSelect).map(o => o.label), ['全部服務', 'Codex · 1', 'Claude · 0', 'Antigravity · 0'])
  await v.press(button('清除'))
  assert.equal(v.findAll(row).length, 3)
  assert.equal(v.valueOf(statusSelect), 'all')
  assert.equal(v.valueOf(serviceSelect), 'all')
})

test('a choice that runs out stays chosen, says that nothing matches, and can be cleared', async () => {
  let items = [task({ id: 'a', provider: 'codex', status: 'failed', shortTitle: 'Aa' }),
    task({ id: 'b', provider: 'claude', status: 'done', shortTitle: 'Bb' })]
  const { tree, refresh } = await show(() => state(items))
  const v = panel!
  await v.select(serviceSelect, 'codex')
  await v.select(statusSelect, 'failures')
  items = [items[1]!]
  await refresh()
  assert.equal(v.valueOf(serviceSelect), 'codex')
  assert.equal(v.valueOf(statusSelect), 'failures')
  assert.equal(options(v, serviceSelect).find(o => o.value === 'codex')?.disabled, false)
  assert.equal(options(v, statusSelect).find(o => o.value === 'failures')?.disabled, false)
  assert.ok(tree().includes('沒有符合的任務') && tree().includes('1 筆中的 0 筆'))
  await v.press(button('清除'))
  assert.equal(v.findAll(row).length, 1)
})

test('marks stored by 1.3.5 load as the archive; switching tabs resets the filters; a batch takes the matches only', async () => {
  const one = filed({ id: 'a', provider: 'codex', shortTitle: 'Aa' })
  const two = filed({ id: 'b', provider: 'claude', shortTitle: 'Bb' })
  const three = task({ id: 'c', provider: 'claude', status: 'done', shortTitle: 'Cc' })
  const host = mockHost({ requests: { 'tasks.list': () => state([one.item, two.item, three]) } })
  panel = await mount(panelModule, { host, locale: 'en', persisted: { plugin: { 'history-archive-v1': [one.mark, two.mark] } } })
  const v = panel
  const text = () => JSON.stringify(v.tree())
  assert.ok(text().includes('Tasks · 1') && text().includes('Archived · 2'))
  await v.select({ type: 'Select', label: 'Service' }, 'claude')
  await v.select(tabs, 'archived')
  assert.equal(v.valueOf({ type: 'Select', label: 'Service' }), 'all')
  assert.equal(v.findAll(row).length, 2)
  assert.deepEqual(options(v, { type: 'Select', label: 'Status' }).map(o => o.value), ['all', 'failures'])
  await v.select({ type: 'Select', label: 'Service' }, 'codex')
  assert.ok(text().includes('1 of 2') && text().includes('Archived · 2'))
  await v.press(button('Organize'))
  assert.ok(text().includes('Batch actions apply only to the filtered matches.'))
  await v.press(button('Restore matches · 1'))
  assert.ok(text().includes('Archived · 1') && text().includes('No matching tasks'))
  await v.press(button('Clear'))
  // The last one restored leaves the archive, with no filter in force.
  await v.select({ type: 'Select', label: 'Service' }, 'claude')
  await v.press(button('Restore matches · 1'))
  assert.equal(v.valueOf({ type: 'Select', label: 'Service' }), 'all')
  assert.ok(text().includes('Tasks · 3') && text().includes('Archived · 0'))
  assert.equal(v.findAll(row).length, 3)
})

test('a batch that waits for its confirmation is cancelled by a filter change and by a tab change', async () => {
  const gone = filed({ id: 'z', provider: 'claude', shortTitle: 'Zz' })
  const one = task({ id: 'a', provider: 'codex', status: 'done', shortTitle: 'Aa' })
  const host = mockHost({ requests: { 'tasks.list': () => state([one, gone.item]) } })
  panel = await mount(panelModule, { host, locale: 'en', persisted: { plugin: { 'history-archive-v1': [gone.mark] } } })
  const v = panel
  const service = { type: 'Select', label: 'Service' }
  await v.press(button('Organize'))
  // Each change leaves the set of the batch as it was, or brings it back: only the change itself cancels.
  const changes = [
    async () => { await v.select(service, 'codex') },
    async () => { await v.select(tabs, 'archived'); await v.select(tabs, 'tasks') }
  ]
  for (const change of changes) {
    await v.press(button('Archive finished · 1'))
    assert.ok(v.find(button('Confirm archive · 1')))
    await change()
    assert.ok(!v.find(button('Confirm archive · 1')) && v.find(button('Archive finished · 1')))
  }
})

for (const [name, stored] of [
  ['not a list', { a: 1 }],
  ['a text', 'history'],
  ['a list with other things in it', [1, null, {}, ['x'], 'not a mark']]
] as const) test('stored marks that are ' + name + ' load safely', async () => {
  const items = [task({ id: 'a', provider: 'codex', status: 'done', shortTitle: 'Aa' })]
  const host = mockHost({ requests: { 'tasks.list': () => state(items) } })
  panel = await mount(panelModule, { host, locale: 'en', persisted: { plugin: { 'history-archive-v1': stored as never } } })
  const v = panel
  assert.ok(JSON.stringify(v.tree()).includes('Tasks · 1') && JSON.stringify(v.tree()).includes('Archived · 0'))
  await v.press(button('Organize'))
  await v.press(button('Archive finished · 1'))
  await v.press(button('Confirm archive · 1'))
  assert.ok(JSON.stringify(v.tree()).includes('Archived · 1'))
})

const answered = () => record({ panel: true, id: 'codex-turn', turns: 1, replyTurn: 1, lastReply: 'this answer',
  prompt: 'private original', provider: 'codex', cloudId: 'demo', status: 'done' })

test('the native service toolbar starts unselected, tracks one choice and respects disabled services', async () => {
  const data = state([])
  data.enabled.claude = false
  const { host } = await show(() => data)
  const v = panel!
  assert.deepEqual(selectedService(v), [])
  const logos = () => v.findAll({ type: 'Image' }).map(n => [n.props.src, n.props.alt])
  const expected = ['codex', 'claude', 'antigravity'].map(id => ['images/providers/' + id + '.png', ''])
  assert.deepEqual(logos(), expected)
    const outlined = () => ['codex', 'claude', 'antigravity'].filter(id =>
      v.find({ type: 'Box', testId: id })!.props.border === 'accent')
    assert.deepEqual(outlined(), [])
  for (const id of ['codex', 'claude', 'antigravity']) {
    const cell = v.find({ type: 'Box', testId: id })!
    assert.equal(cell.props.width, 0)
    assert.equal(cell.props.minWidth, 0)
    assert.equal(cell.props.grow, true)
  }
  assert.equal(v.find(button('Claude'))?.disabled, true)
  await v.type(field, 'synthetic request')
  assert.equal(v.find(send)?.disabled, true)
  await v.press(button('Antigravity'))
  assert.deepEqual(selectedService(v), ['Antigravity'])
    assert.deepEqual(outlined(), ['antigravity'])
  await v.press(button('Codex'))
  assert.deepEqual(selectedService(v), ['Codex'])
    assert.deepEqual(outlined(), ['codex'])
  assert.deepEqual(logos(), expected)
  assert.equal(v.find(send)?.disabled, false)
  assert.equal(host.callsOf('plugin.request').length, 1)
})

test('native disclosure shows one copy of a reply and leaves untrusted links inert', async () => {
  const t = answered()
  t.lastReply = 'Example `add(2, 3)` returns `5`. [text](https://example.invalid)'
  t.evidence.push({ at: 10, status: 'done', code: 'codex_done' })
  panel = await mount(panelModule, { locale: 'zh-TW', host: mockHost({ requests: {
    'tasks.list': state([plain(rowOf(t))]),
    'tasks.get': () => ({ task: plain(detailOf(t, undefined)) })
  } }) })
  assert.equal(panel.find(row)?.props.icon, 'next')
  await panel.press(row)
  assert.equal(panel.find(row)?.props.icon, 'expand')
  assert.deepEqual(panel.findAll({ type: 'Code' }).map(c => c.text), ['add(2, 3)', '5'])
  assert.equal(panel.find({ type: 'Link' }), null)
  assert.ok(!JSON.stringify(panel.tree()).includes('Codex 已完成這一輪'))
  await panel.press(row)
  assert.equal(panel.find({ type: 'Code' }), null)
})

test('typing and selecting never dispatch, only the button sends one text-only request', async () => {
  const requests: unknown[] = []
  const host = mockHost({ requests: {
    'tasks.list': state([]),
    'tasks.dispatch': input => { requests.push(input); return { ok: true, id: 'new' } }
  } })
  panel = await mount(panelModule, { host, locale: 'zh-TW' })
  await panel.type(field, '  ')
  await panel.press(button('Claude'))
  assert.ok(panel.find(send)?.disabled)
  await panel.type(field, '列出三步\n先只解釋', { replace: true })
  assert.equal(requests.length, 0)
  assert.equal(panel.find(send)?.disabled, false)
  await panel.press(send)
  assert.equal(requests.length, 1)
  const key = (requests[0] as { key: string }).key
  assert.match(key, /^[a-zA-Z0-9_-]{16,64}$/)
  assert.deepEqual(requests[0], { provider: 'claude', prompt: '列出三步\n先只解釋', key })
  assert.equal(panel.valueOf(field), '')
  assert.ok(panel.find(send)?.disabled)
  assert.ok(!JSON.stringify(panel.persisted).includes('列出三步'))
})

test('a lost dispatch response retains the draft and its request key', async () => {
  const keys: string[] = []
  panel = await mount(panelModule, { locale: 'zh-TW', host: mockHost({ requests: {
    'tasks.list': state([]),
    'tasks.dispatch': input => {
      keys.push(input.key)
      if (keys.length === 1) throw hostError('unavailable')
      return { ok: true, id: 'recovered' }
    }
  } }) })
  await panel.press(button('Antigravity'))
  await panel.type(field, 'keep')
  await panel.press(send)
  assert.equal(panel.valueOf(field), 'keep')
  assert.ok(JSON.stringify(panel.tree()).includes('尚未確認'))
  await panel.press(send)
  assert.equal(keys.length, 2)
  assert.equal(keys[0], keys[1])
})

test('reload and edits preserve the opaque receipt until a separate draft is explicitly chosen', async () => {
  const key = 'receipt-retained-1234'
  const keys: string[] = []
  const row = task({ id: 'found-task', panel: true, status: 'running' })
  panel = await mount(panelModule, { locale: 'zh-TW', persisted: { plugin: { 'pending-dispatch-key': key } }, host: mockHost({ requests: {
    'tasks.list': state([row]),
    'tasks.receipt': input => ({ id: input.key === key ? row.id : null }),
    'tasks.dispatch': input => { keys.push(input.key); return { ok: false, code: 'task_changed' } }
  } }) })
  assert.ok(JSON.stringify(panel.tree()).includes('已查到上次任務'))
  await panel.press(button('Codex'))
  await panel.type(field, 'another request')
  await panel.press(send)
  assert.deepEqual(keys, [key])
  await panel.press(button('改為另一筆草稿'))
  assert.deepEqual(keys, [key])
  await panel.press(send)
  assert.notEqual(keys[1], key)
  assert.equal(keys.length, 2)
  assert.ok(!JSON.stringify(panel.persisted).includes('another request'))
})

test('expanding an agent row never requests private details, a terminal or a new task', async () => {
  const { tree, host } = await show(() => state([task({ id: 'a'.repeat(32), shortTitle: 'Agent', status: 'needs_input' })]))
  await panel!.press(row)
  assert.ok(tree().includes('回原對話') && tree().includes('aaaaaaaa'))
  assert.equal(panel!.find(button('開啟原終端機')), null)
  await panel!.press(row)
  assert.ok(!tree().includes('回原對話'))
  assert.equal(host.callsOf('plugin.request').length, 1)
})

test('Codex follow-up stays on its own turn and preserves the new task draft', async () => {
  const task = answered()
  const turns: unknown[] = []
  panel = await mount(panelModule, { locale: 'zh-TW', host: mockHost({ requests: {
    'tasks.list': () => state([plain(rowOf(task))]),
    'tasks.get': () => ({ task: plain(detailOf(task, undefined)) }),
    'tasks.followUp': input => { turns.push(input); return { ok: true } }
  } }) })
  await panel.press(button('Claude'))
  await panel.type(field, 'new draft')
  const ask = button('續問這筆')
  const reply = { label: '續問內容' }
  await panel.press(row)
  assert.ok(JSON.stringify(panel.tree()).includes('this answer'))
  assert.ok(!JSON.stringify(panel.tree()).includes('private original'))
  await panel.press(ask)
  assert.equal(panel.find({ type: 'Toolbar' }), null)
  await panel.type(reply, 'what happened?')
  await panel.press(button('取消續問'))
  assert.equal(panel.valueOf(field), 'new draft')
  await panel.press(row)
  await panel.press(ask)
  assert.equal(panel.valueOf(reply), 'what happened?')
  await panel.press(button('續問 Codex'))
  assert.deepEqual(turns, [{ id: task.id, after: 1, text: 'what happened?' }])
  assert.equal(panel.valueOf(field), 'new draft')
  assert.deepEqual(selectedService(panel), ['Claude'])
  await panel.press(row)
  task.turns++
  task.status = 'running'
  await panel.post('tasks.changed', { live: 1 })
  assert.ok(!JSON.stringify(panel.tree()).includes('this answer'))
  assert.equal(panel.find(ask), null)
})

test('list failure clears private details, and disables stale row actions', async () => {
  const d = answered()
  let broken = false
  panel = await mount(panelModule, { locale: 'zh-TW', host: mockHost({ requests: {
    'tasks.list': () => { if (broken) throw hostError('unavailable'); return state([plain(rowOf(d))]) },
    'tasks.get': { task: plain(detailOf(d, undefined)) }
  } }) })
  await panel.press(row)
  assert.ok(JSON.stringify(panel.tree()).includes('this answer'))
  broken = true
  await panel.post('tasks.changed', { live: 0 })
  assert.equal(panel.find(row)?.disabled, true)
  assert.ok(!JSON.stringify(panel.tree()).includes('this answer'))
})

test('failed text only returns to the composer by choice and never overwrites the current draft', async () => {
  const d = record({ panel: true, turns: 1, prompt: 'try later', provider: 'claude', status: 'failed' })
  panel = await mount(panelModule, { locale: 'zh-TW', host: mockHost({ requests: {
    'tasks.list': state([plain(rowOf(d))]),
    'tasks.get': { task: plain({ ...detailOf(d, undefined), canRestore: true as const }) }
  } }) })
  await panel.press(row)
  await panel.type(field, 'important')
  await panel.press(button('帶回草稿'))
  assert.equal(panel.valueOf(field), 'important')
  await panel.type(field, '', { replace: true })
  await panel.press(button('帶回草稿'))
  assert.equal(panel.valueOf(field), 'try later')
  assert.deepEqual(selectedService(panel), ['Claude'])
  assert.equal(panel.host.callsOf('plugin.request').length, 2)
})

test('an incoming suggestion respects the text being typed, including changes during a refresh', async () => {
  const id = 'cd'.repeat(16)
  const hint = { id, prompt: 'agent proposal', provider: 'codex' as const }
  let incoming = false
  let reads = 0
  let sent: unknown
  panel = await mount(panelModule, { locale: 'zh-TW', host: mockHost({ requests: {
    'tasks.list': () => ({ ...state([]), ...(incoming ? { draftId: id } : {}) }),
    'tasks.agentDraft': () => { reads++; return { draft: hint } },
    'tasks.dispatch': input => { sent = input; incoming = false; return { ok: true, id: 'new' } }
  } }) })
  await panel.type(field, 'my text')
  await panel.press(button('Claude'))
  incoming = true
  await panel.post('tasks.changed', { live: 0 })
  assert.equal(panel.valueOf(field), 'my text')
  assert.deepEqual(selectedService(panel), ['Claude'])
  assert.equal(reads, 0)
  await panel.type(field, '', { replace: true })
  await panel.press(button('載入草稿'))
  assert.equal(panel.valueOf(field), hint.prompt)
  assert.deepEqual(selectedService(panel), ['Codex'])
  await panel.type(field, 'my edited version', { replace: true })
  await panel.press(button('Claude'))
  await panel.post('tasks.changed', { live: 0 })
  assert.equal(reads, 1)
  assert.equal(sent, undefined)
  assert.equal(panel.valueOf(field), 'my edited version')
  await panel.press(send)
  assert.deepEqual(sent, { provider: 'claude', prompt: 'my edited version', key: 'agent-' + id })
  assert.ok(!JSON.stringify(panel.persisted).includes('edited version'))
})

test('a suggestion waits during a follow-up and cannot send once discarded elsewhere', async () => {
  const id = 'ac'.repeat(16)
  const answer = answered()
  let incoming = false
  let reads = 0
  panel = await mount(panelModule, { locale: 'zh-TW', host: mockHost({ requests: {
    'tasks.list': () => ({ ...state([plain(rowOf(answer))]), ...(incoming ? { draftId: id } : {}) }),
    'tasks.get': { task: plain(detailOf(answer, undefined)) },
    'tasks.agentDraft': () => { reads++; return { draft: { id, provider: 'claude' as const, prompt: 'local only' } } }
  } }) })
  await panel.press(row)
  await panel.press(button('續問這筆'))
  await panel.type({ label: '續問內容' }, 'keep this follow-up')
  incoming = true
  await panel.post('tasks.changed', { live: 0 })
  assert.equal(reads, 0)
  assert.ok(JSON.stringify(panel.tree()).includes('keep this follow-up'))
  await panel.press(button('取消續問'))
  assert.equal(panel.valueOf(field), 'local only')
  incoming = false
  await panel.post('tasks.changed', { live: 0 })
  assert.equal(panel.valueOf(field), '')
  assert.equal(panel.find(send)?.disabled, true)
  assert.ok(!JSON.stringify(panel.persisted).includes('local only'))
})

for (const edit of ['text', 'service']) test('keeps ' + edit + ' edits when a different panel handles the draft', async () => {
  const id = 'a3'.repeat(16)
  let visible = true
  const inputs: { provider: string; prompt: string; key: string }[] = []
  panel = await mount(panelModule, { locale: 'zh-TW', host: mockHost({ requests: {
    'tasks.list': () => ({ ...state([]), ...(visible ? { draftId: id } : {}) }),
    'tasks.agentDraft': { draft: { id, provider: 'codex', prompt: 'original suggestion' } },
    'tasks.dispatch': input => { inputs.push(input); return { ok: true, id: 'another' } }
  } }) })
  if (edit === 'text') await panel.type(field, 'my private edits', { replace: true })
  else await panel.press(button('Claude'))
  visible = false
  await panel.post('tasks.changed', { live: 0 })
  const text = edit === 'text' ? 'my private edits' : 'original suggestion'
  assert.equal(panel.valueOf(field), text)
  assert.deepEqual(selectedService(panel), [edit === 'service' ? 'Claude' : 'Codex'])
  assert.equal(panel.find(send)?.disabled, true)
  assert.ok(!JSON.stringify(panel.persisted).includes(text))
  await panel.press(button('改為另一筆草稿'))
  assert.equal(panel.valueOf(field), text)
  assert.equal(inputs.length, 0)
  await panel.press(send)
  assert.equal(inputs.length, 1)
  assert.notEqual(inputs[0]!.key, 'agent-' + id)
  assert.equal(inputs[0]!.prompt, text)
})

/** A stopped Antigravity task, as the service stores it: unknown with agy_stopped, and the id printed when its CLI closed. */
const agyStopped = (fields: Partial<TaskRecord> = {}) => record({ id: 'agy-task', provider: 'antigravity', panel: true, status: 'unknown',
  turns: 2, replyTurn: 2, lastReply: 'agy answer', cloudId: 'conv-1', prompt: 'first', followUp: 'second', shortTitle: 'Agy job',
  evidence: [{ at: 1, status: 'unknown', code: 'agy_stopped' }], ...fields })

/** Opens the task's row in the panel. `detail` overrides what the worker would say (for example a note while the CLI is open). */
async function openAgy(t: TaskRecord, detail: Partial<ReturnType<typeof detailOf>> = {}, locale = 'en') {
  const sent: unknown[] = []
  panel = await mount(panelModule, { locale, host: mockHost({ requests: {
    'tasks.list': () => state([plain(rowOf(t))]),
    'tasks.get': () => ({ task: plain({ ...detailOf(t, undefined), ...detail }) }),
    'tasks.followUp': input => { sent.push(input); return { ok: true } }
  } }) })
  await panel.press({ type: 'ListItem', text: /Agy job/ })
  return sent
}

test('a stopped Antigravity task offers Follow up: press, type, send with its own id and turn', async () => {
  const sent = await openAgy(agyStopped())
  assert.ok(JSON.stringify(panel!.tree()).includes('Stopped, answer available'))
  await panel!.press(button('Follow up'))
  await panel!.type({ label: 'Follow-up' }, 'more detail')
  await panel!.press(button('Send to Antigravity again'))
  assert.deepEqual(sent, [{ id: 'agy-task', after: 2, text: 'more detail' }])
})

test('the heading of a follow-up names the service of its task, in both languages', async () => {
  const codex = record({ id: 'codex-task', provider: 'codex', panel: true, status: 'done', turns: 1, replyTurn: 1, lastReply: 'one', cloudId: 'thread-1', prompt: 'first', shortTitle: 'Agy job',
    evidence: [{ at: 1, status: 'done', code: 'codex_done' }] })
  for (const [t, name, other] of [[agyStopped(), 'Antigravity', 'Codex'], [codex, 'Codex', 'Antigravity']] as const)
    for (const [locale, press] of [['en', 'Follow up'], ['zh-TW', '續問這筆']] as const) {
      await openAgy(t, {}, locale)
      await panel!.press(button(press))
      const short = t.id.slice(0, 8)
      assert.ok(panel!.find({ type: 'Text', text: `${name} #${short}` }), name + ' ' + locale)
      assert.equal(panel!.find({ type: 'Text', text: `${other} #${short}` }), null, locale)
      const drawn = panel!
      panel = undefined
      await drawn.unmount()
      assert.deepEqual([drawn.errors, drawn.warnings, drawn.refusals], [[], [], []])
    }
})

// "Cancel follow-up" and "Send to Antigravity again" do not fit side by side in 320 px, and neither label can shrink.
test('the send button of a follow-up may move to its own line, in both languages', async () => {
  const codex = record({ id: 'codex-task', provider: 'codex', panel: true, status: 'done', turns: 1, replyTurn: 1, lastReply: 'one', cloudId: 'thread-1', prompt: 'first', shortTitle: 'Agy job',
    evidence: [{ at: 1, status: 'done', code: 'codex_done' }] })
  type Node = { type?: string; props?: Record<string, unknown>; children?: unknown[] }
  const rowWith = (node: Node, label: string): Node | undefined => {
    const inner = (node.children ?? []).map(child => child && typeof child === 'object' ? rowWith(child as Node, label) : undefined).find(Boolean)
    return inner ?? (node.type === 'Box' && node.props?.direction === 'row' && JSON.stringify(node).includes(JSON.stringify(label)) ? node : undefined)
  }
  for (const [t, labels] of [[agyStopped(), { en: 'Send to Antigravity again', 'zh-TW': '再次續問 Antigravity' }], [codex, { en: 'Ask Codex again', 'zh-TW': '續問 Codex' }]] as const)
    for (const [locale, press, cancel] of [['en', 'Follow up', 'Cancel follow-up'], ['zh-TW', '續問這筆', '取消續問']] as const) {
      await openAgy(t, {}, locale)
      await panel!.press(button(press))
      const row = rowWith({ children: [panel!.tree()].flat() } as Node, labels[locale])
      assert.ok(row && JSON.stringify(row).includes(cancel), 'the row holds both buttons: ' + locale)
      assert.equal(row.props?.wrap, true, labels[locale])
      const drawn = panel!
      panel = undefined
      await drawn.unmount()
      assert.deepEqual([drawn.errors, drawn.warnings, drawn.refusals], [[], [], []])
    }
})

test('Follow up is absent while running, with an open CLI, without a printed id, and for an older turn\'s answer', async () => {
  const cases: Array<[string, TaskRecord, Partial<ReturnType<typeof detailOf>>?]> = [
    ['running', agyStopped({ status: 'running', evidence: [{ at: 1, status: 'running', code: 'agy_working' }] })],
    ['open CLI', agyStopped(), { followUpNote: 'close_cli', can: { ...detailOf(agyStopped(), undefined).can, followUp: false } }],
    ['no id', agyStopped({ cloudId: undefined })],
    ['older answer', agyStopped({ replyTurn: 1, lastReply: 'old answer' })]
  ]
  for (const [what, t, detail] of cases) {
    await openAgy(t, detail)
    assert.equal(panel!.find(button('Follow up')), null, what)
    // Checked before the panel goes, as afterEach would check the last one only.
    const drawn = panel!
    panel = undefined
    await drawn.unmount()
    assert.deepEqual([drawn.errors, drawn.warnings, drawn.refusals], [[], [], []], what)
  }
})

test('an unsent Antigravity follow-up can be retried with the same turn, and nothing else is offered', async () => {
  const unsent = agyStopped({ evidence: [{ at: 1, status: 'unknown', code: 'follow_up_not_sent', because: 'launch_failed' }], replyTurn: 1, lastReply: 'agy answer' })
  const sent = await openAgy(unsent)
  await panel!.press(button('Follow up'))
  await panel!.type({ label: 'Follow-up' }, 'again')
  await panel!.press(button('Send to Antigravity again'))
  assert.deepEqual(sent, [{ id: 'agy-task', after: 2, text: 'again' }])
})

test('an unsent Codex follow-up can be retried in the same conversation', async () => {
  const sent = await openAgy(record({ id: 'codex-task', provider: 'codex', panel: true, status: 'done', turns: 2, replyTurn: 1, lastReply: 'one', cloudId: 'thread-1', prompt: 'first', followUp: 'second', shortTitle: 'Agy job',
    evidence: [{ at: 1, status: 'done', code: 'follow_up_not_sent', because: 'cli_missing' }] }))
  await panel!.press(button('Follow up'))
  await panel!.type({ label: 'Follow-up' }, 'again')
  await panel!.press(button('Ask Codex again'))
  assert.deepEqual(sent, [{ id: 'codex-task', after: 2, text: 'again' }])
})

test('stopping asks first, sends one Esc request for a running Antigravity turn, and only says it was requested', async () => {
  const t = record({ id: 'stop-task', provider: 'antigravity', panel: true, status: 'running', turns: 1, terminalId: 'term-1', cloudId: 'conv-1', prompt: 'Count from 1 to 40, one number per line.' })
  const stops: unknown[] = []
  panel = await mount(panelModule, { locale: 'en', host: mockHost({ requests: {
    'tasks.list': () => state([plain(rowOf(t))]),
    'tasks.get': () => ({ task: plain(detailOf(t, undefined)) }),
    'tasks.stop': input => { stops.push(input); return { ok: true, sent: true } }
  } }) })
  await panel.press(row)
  await panel.press(button('Stop'))
  assert.ok(JSON.stringify(panel.tree()).includes('Stop this turn?'))
  await panel.press(button('Keep running'))
  assert.deepEqual(stops, [])
  await panel.press(button('Stop'))
  await panel.press(button('Confirm stop'))
  assert.deepEqual(stops, [{ id: 'stop-task', after: 1 }])
  const text = JSON.stringify(panel.tree())
  assert.ok(text.includes('Stop requested.'))
  assert.ok(!text.includes('Stopped'))
})

test('a waiting Antigravity question has no Stop button: the panel says to answer or stop in its terminal', async () => {
  const t = record({ id: 'ask-task', provider: 'antigravity', panel: true, status: 'needs_input', turns: 1, terminalId: 'term-1', cloudId: 'conv-1', prompt: 'Count from 1 to 40, one number per line.', shortTitle: 'Asking job' })
  panel = await mount(panelModule, { locale: 'en', host: mockHost({ requests: {
    'tasks.list': () => state([plain(rowOf(t))]),
    'tasks.get': () => ({ task: plain(detailOf(t, undefined)) }),
    'tasks.stop': () => ({ ok: true, sent: true })
  } }) })
  await panel.press({ type: 'ListItem', text: /Asking job/ })
  assert.ok(JSON.stringify(panel.tree()).includes('Answer it or stop it in its terminal'))
  assert.equal(panel.find(button('Stop')), null)
})

test('a Claude turn stopped by the account limit shows the words it stopped with, and no answer', async () => {
  const limit = "You've hit your 5-hour limit · resets 10:50pm (UTC)"
  const stopped = record({ id: 'claude-limit', provider: 'claude', panel: true, status: 'failed', turns: 1, cloudId: 'session-1', prompt: 'long task', shortTitle: 'Claude limit', evidence: [{ at: 1, status: 'failed', code: 'claude_stopped', detail: limit }] })
  panel = await mount(panelModule, { locale: 'en', host: mockHost({ requests: {
    'tasks.list': () => state([plain(rowOf(stopped))]),
    'tasks.get': () => ({ task: plain(detailOf(stopped, undefined)) })
  } }) })
  await panel.press(row)
  const text = JSON.stringify(panel.tree())
  assert.ok(text.includes('5-hour limit'), 'the words it stopped with are shown')
  assert.ok(!text.includes('Follow up'))
})

test('Claude and Codex never get a stop request from the plugin: Claude names its page and the owner stops there', async () => {
  const claude = record({ id: 'claude-task', provider: 'claude', panel: true, status: 'running', turns: 1, cloudId: 'session-1', link: 'https://claude.ai/code/session_1', prompt: 'long task', shortTitle: 'Claude job' })
  const codex = record({ id: 'codex-task', provider: 'codex', panel: true, status: 'running', turns: 1, cloudId: 'thread-1', prompt: 'long task', shortTitle: 'Codex job' })
  const stops: unknown[] = []
  panel = await mount(panelModule, { locale: 'en', host: mockHost({ requests: {
    'tasks.list': () => state([plain(rowOf(claude)), plain(rowOf(codex))]),
    'tasks.get': input => ({ task: plain(detailOf(input?.id === 'claude-task' ? claude : codex, undefined)) }),
    'tasks.stop': input => { stops.push(input); return { ok: true, sent: false } }
  } }) })
  await panel.press({ type: 'ListItem', text: /Claude job/ })
  assert.ok(JSON.stringify(panel.tree()).includes('Only the owner can stop it there'))
  assert.equal(panel.find(button('Stop')), null)
  await panel.press({ type: 'ListItem', text: /Codex job/ })
  assert.ok(JSON.stringify(panel.tree()).includes('This plugin cannot stop this service'))
  assert.deepEqual(stops, [])
})

