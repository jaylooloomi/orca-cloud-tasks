import { afterEach, assert, hostError, mockHost, mount, test as anyTest, type TestPanel } from 'orca/testing'
import { limited, record } from './core/fakes'
import { MAX_STORED_TASKS } from './core/store'
import { plain, REASONS, type TaskRecord } from './core/types'
import { rowOf, type TaskRow } from './core/view'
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
  await drawn?.unmount()
  assert.deepEqual([drawn?.errors, drawn?.warnings, drawn?.refusals], [[], [], []])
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
  assert.ok(!/Button|Card|Textarea|Select|CodeView|secret|old private|Codex|demo|沒有雲端/.test(tree()))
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
  const positions = ['登入問題','待你確認','執行任務','執行中','排隊任務','排隊中','新項目','失敗','舊項目','本輪結束'].map(s => tree().indexOf(s))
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
  assert.ok(!/private|hidden|secret|file:|example|Link|Button/.test(tree()))
  assert.equal(new Set(tree().match(/Task [A-Z0-9]+/g)).size, titles.length)
})

test('keeps duplicate short names distinguishable and the largest list bounded', async () => {
  const tasks = Array.from({ length: MAX_STORED_TASKS }, (_, i) => task({ id: String(i), shortTitle: '整理'.repeat(60), status: 'starting' }))
  const { tree } = await show(() => state(tasks), 'en-US')
  assert.ok(!tree().includes('整理'.repeat(30)))
  assert.equal(new Set(tree().match(/\d+ · 整理[^"]+/g)).size, tasks.length)
  assert.equal(tree().match(/Starting/g)?.length, tasks.length)
  assert.ok(tree().length < 512 * 1024)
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
