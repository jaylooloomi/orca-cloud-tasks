// Only the preview panel receives these fixtures. Nothing enters worker storage.
import { defineCheck } from 'orca/testing'
import { record } from './core/fakes'
import { withDigest } from './core/project'
import { stamp } from './core/history'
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
    environment: { state: 'none' }, autoCheck: true, settingsRead: true, node: true
  }
  return { theme, requests: { 'tasks.list': state } }
}

function suggestion() {
  const { requests } = scene(examples)
  const draft = { id: 'a'.repeat(32), provider: 'antigravity' as const, prompt: '請為購物車的折扣計算列出三個測試案例。' }
  return { requests: {
    'tasks.list': { ...requests['tasks.list'], draftId: draft.id },
    'tasks.agentDraft': { draft }
  } }
}

const project = withDigest({ kind: 'github', provider: 'claude', repository: 'acme/webshop', branch: 'main', visibility: 'private', guarded: false })

function countsScene() {
  const many = Array.from({ length: 220 }, (_, i) => sample('many' + i, '', { status: 'done' }))
  return { ...scene(many), persisted: { plugin: { 'history-archive-v1': many.slice(0, 120).map(stamp) } } }
}

export default defineCheck({
  // A GitHub project: a pull request, a refused access, a refused push, and a question about an upload.
  projects: scene([
    sample('20', '修正結帳錯誤', { project, status: 'done', turns: 1, replyTurn: 1, lastReply: 'Pull request: https://github.com/acme/webshop/pull/128' }),
    sample('22', '補上翻譯', { project, status: 'done', turns: 1, replyTurn: 1, lastReply: "fatal: unable to access 'https://github.com/acme/webshop/': The requested URL returned error: 403" }),
    sample('23', '更新相依套件', { project, status: 'done', turns: 1, replyTurn: 1, lastReply: 'remote: Permission to acme/webshop.git denied to someone.' }),
    sample('21', '更新說明文件', { project, status: 'needs_input', evidence: [{ at: 1, status: 'needs_input', code: 'claude_wants_upload' }] })
  ]),
  suggestion: suggestion(),
  empty: scene([]),
  emptyLight: scene([], 'light'),
  tasks: scene(examples),
  tasksLight: scene(examples, 'light'),
  unreadable: scene([], 'dark', 1),
  // Unknown rows: what is known about each, and the one stopped with its answer (no longer counted as needing attention).
  unknown: scene([
    sample('10', '核對匯出檔案', { status: 'unknown', provider: 'antigravity', turns: 1, replyTurn: 1, lastReply: 'Sample answer',
      evidence: [{ at: 1, status: 'unknown', code: 'agy_stopped' }] }),
    sample('11', '同步設定', { status: 'unknown', provider: 'codex', evidence: [{ at: 1, status: 'unknown', code: 'launch_unclear' }] }),
    sample('12', '更新文件', { status: 'unknown', provider: 'claude', evidence: [{ at: 1, status: 'unknown', code: 'claude_unreadable' }] })
  ]),
  // Three-digit totals on both tabs, which is as wide as the tab row gets.
  counts: countsScene(),
  narrow: scene([
    sample('6', '檢查購物車跨裝置結帳流程與付款服務的例外處理並補上測試', { status: 'needs_input' }),
    sample('7', '更新文件', { status: 'failed' }),
    sample('8', '更新文件', { status: 'starting' }),
    sample('9', '', { status: 'done' })
  ])
})
