// Only the read-only panel receives sample summaries. Nothing enters worker storage.
import { defineCheck } from 'orca/testing'
import { record } from './core/fakes'
import { plain, type TaskRecord } from './core/types'
import { summaryOf } from './core/view'
import type { PanelState } from './protocol'

const sample = (id: string, shortTitle: string, fields: Partial<TaskRecord>) =>
  plain(summaryOf(record({ id, shortTitle, prompt: 'Hidden sample instruction', turns: 1, ...fields }), undefined))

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
    environment: { state: 'none' }, autoCheck: true, settingsRead: true, node: true
  }
  return { theme, requests: { 'tasks.list': state } }
}

export default defineCheck({
  empty: scene([]),
  emptyLight: scene([], 'light'),
  tasks: scene(examples),
  tasksLight: scene(examples, 'light'),
  unreadable: scene([], 'dark', 1),
  narrow: scene([
    sample('6', '檢查購物車跨裝置結帳流程與付款服務的例外處理並補上測試', { status: 'needs_input' }),
    sample('7', '更新文件', { status: 'failed' }),
    sample('8', '更新文件', { status: 'starting' }),
    sample('9', '', { status: 'done' })
  ])
})
