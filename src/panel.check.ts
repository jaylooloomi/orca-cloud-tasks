// Only the preview panel receives these fixtures. Nothing enters worker storage.
import { defineCheck } from 'orca/testing'
import { record } from './core/fakes'
import { plain, type TaskRecord } from './core/types'
import { rowOf } from './core/view'
import type { PanelState } from './protocol'

const sample = (id: string, shortTitle: string, fields: Partial<TaskRecord>) =>
  plain(rowOf(record({ id, shortTitle, prompt: 'Hidden sample instruction', turns: 1, ...fields })))

const examples = [
  sample('1', '檢查登入異常', { status: 'needs_input' }),
  sample('2', '補上購物車測試', { status: 'running' }),
  sample('3', '整理本週更新', { status: 'pending', queued: true, turns: 0 }),
  sample('4', '分析測試失敗原因', { status: 'done', lastReply: 'Sample answer', replyTurn: 1, updatedAt: 2 }),
  sample('5', '核對匯出檔案', { status: 'unknown', provider: 'antigravity' })
]

function scene(tasks: PanelState['tasks'], theme: 'dark' | 'light' = 'dark', unreadable = 0) {
  const state: PanelState = {
    tasks, unreadable, live: 0, maxLive: 2, enabled: { codex: true, claude: true, antigravity: true },
    environment: { state: 'none' }, autoCheck: true, suggest: false, settingsRead: true, node: true
  }
  return { theme, requests: { 'tasks.list': state } }
}

function suggestOn(theme: 'dark' | 'light' = 'dark') {
  const { requests } = scene(examples, theme)
  return { theme, requests: { 'tasks.list': { ...requests['tasks.list'], suggest: true } } }
}

function suggestion() {
  const { requests } = scene(examples)
  const draft = { id: 'a'.repeat(32), provider: 'antigravity' as const, prompt: '請為購物車的折扣計算列出三個測試案例。' }
  return { requests: {
    'tasks.list': { ...requests['tasks.list'], draftId: draft.id },
    'tasks.agentDraft': { draft }
  } }
}

export default defineCheck({
  suggestion: suggestion(),
  empty: scene([]),
  emptyLight: scene([], 'light'),
  tasks: scene(examples),
  tasksLight: scene(examples, 'light'),
  unreadable: scene([], 'dark', 1),
  suggestOn: suggestOn(),
  suggestOnLight: suggestOn('light'),
  // Unknown rows: what is known about each, and the one stopped with its answer (no longer counted as needing attention).
  unknown: scene([
    sample('10', '核對匯出檔案', { status: 'unknown', provider: 'antigravity', turns: 1, replyTurn: 1, lastReply: 'Sample answer',
      evidence: [{ at: 1, status: 'unknown', code: 'agy_stopped' }] }),
    sample('11', '同步設定', { status: 'unknown', provider: 'codex', evidence: [{ at: 1, status: 'unknown', code: 'launch_unclear' }] }),
    sample('12', '更新文件', { status: 'unknown', provider: 'claude', evidence: [{ at: 1, status: 'unknown', code: 'claude_unreadable' }] })
  ]),
  narrow: scene([
    sample('6', '檢查購物車跨裝置結帳流程與付款服務的例外處理並補上測試', { status: 'needs_input' }),
    sample('7', '更新文件', { status: 'failed' }),
    sample('8', '更新文件', { status: 'starting' }),
    sample('9', '', { status: 'done' })
  ])
})
