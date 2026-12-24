// Scenes for `orca plugin check`: the panel, drawn with the real worker on a stand-in host.
// The worker runs on this computer. So no scene may hold a queued task or one with a run folder: the
// worker would start the first and read the files of the second.
import { defineCheck } from 'orca/testing'
import type { JsonValue } from 'orca'
import { summaryOf } from './core/view'
import { delayAfter } from './core/schedule'
import type { PanelState } from './protocol'
import { record } from './core/fakes'
import { plain, type TaskRecord } from './core/types'

const NOW = Date.now()
const MINUTE = 60_000

function tasks(...list: Array<Partial<TaskRecord> & { id: string }>): Record<string, JsonValue> {
  return Object.fromEntries(
    list.map((t, i) => {
      const at = NOW - (i + 1) * 7 * MINUTE
      const made = record({ createdAt: at, updatedAt: at, idempotencyKey: t.id, ...t })
      return [`task.${t.id}`, plain(made) as unknown as JsonValue]
    })
  )
}
const why = (status: TaskRecord['status'], code: TaskRecord['evidence'][number]['code'], detail?: string): TaskRecord['evidence'] => [
  { at: NOW - 30 * MINUTE, status: 'pending', code: 'created' },
  { at: NOW - 7 * MINUTE, status, code, ...(detail ? { detail } : {}) }
]

const LIST = tasks(
  { id: 'draft', provider: 'codex', prompt: 'Find out why the login test fails on Windows and propose a fix.' },
  { id: 'running', provider: 'codex', status: 'running', turns: 1, prompt: 'Add tests for the date parser.', environment: 'env_example', evidence: why('running', 'codex_running') },
  {
    id: 'asks', provider: 'claude', status: 'needs_input', turns: 1, prompt: 'Update the changelog for the next release.', cloudId: 'session_EXAMPLE1',
    link: 'https://claude.ai/code/session_EXAMPLE1', checks: { count: 3, failures: 0, lastAt: NOW - 2 * MINUTE, nextAt: NOW + 8 * MINUTE },
    evidence: why('needs_input', 'claude_question', 'Which version number should I use?')
  },
  {
    id: 'finished', provider: 'codex', status: 'done', turns: 1, prompt: 'Explain the difference between the two date parsers.', lastReply: 'The first one is strict.',
    replyTurn: 1, cloudId: '01234567-89ab-4cde-8f01-23456789abcd', evidence: why('done', 'codex_done')
  },
  {
    id: 'stopped', provider: 'antigravity', status: 'unknown', turns: 1, prompt: 'Summarize the open questions in the design notes.', lastReply: 'There are three open questions.',
    replyTurn: 1, cloudId: '01234567-89ab-4cde-8f01-23456789abce', evidence: why('unknown', 'agy_stopped')
  },
  { id: 'failed', provider: 'codex', status: 'failed', turns: 1, prompt: 'Rename the settings module.', evidence: why('failed', 'cli_missing', 'codex') },
  { id: 'unclear', provider: 'claude', status: 'unknown', turns: 1, prompt: 'Check the translations.', evidence: why('unknown', 'cli_no_session', 'Error: no network') }
)

const results = {
  'workspace.list': { workspaces: [{ id: 'w1', kind: 'worktree', name: 'main', project: 'demo', path: '/work/demo', branch: 'main', hostId: 'local' }], truncated: false }
}

// Listing shots use the real task summary and card components. Only the panel sees
// these summaries. No worker storage, run folder, or launcher is involved.
function sample(...rows: TaskRecord[]) {
  const state: PanelState = {
    tasks: rows.map(row => summaryOf(row, undefined)), unreadable: 0,
    live: rows.filter(row => row.status === 'needs_input').length, maxLive: 2,
    enabled: { codex: true, claude: true, antigravity: true },
    environment: { state: 'none' }, autoCheck: true, settingsRead: true, node: true
  }
  return {
    requests: {
      'tasks.list': plain(state),
      'workspaces.list': { workspaces: [{ id: 'ws-1', name: 'demo', detail: '/work/demo' }], focusedId: 'ws-1', hidden: 0 }
    }
  }
}

const turn = { createdAt: NOW - 35 * MINUTE, updatedAt: NOW - 7 * MINUTE, turns: 1, runDir: 'sample-only' }
const finished = (id: string, prompt: string, turns: number) => record({
  ...turn, id, prompt, turns, provider: 'codex', status: 'done', cloudId: id, evidence: why('done', 'codex_done')
})

export default defineCheck({
  listingDraft: sample(record({ id: 'preview', provider: 'claude', createdAt: NOW, updatedAt: NOW, prompt: 'Review the date parser for edge cases.' })),
  listingProgress: sample(
    record({
      ...turn, id: 'question', provider: 'claude', status: 'needs_input', updatedAt: NOW - 2 * MINUTE,
      prompt: 'Update the changelog.', cloudId: 'session_EXAMPLE1', link: 'https://claude.ai/code/session_EXAMPLE1',
      checks: { count: 7, failures: 0, lastAt: NOW - 2 * MINUTE, nextAt: NOW + delayAfter(7) - 2 * MINUTE },
      evidence: why('needs_input', 'claude_question', 'Which version should I use?')
    }),
    record({
      ...turn, id: 'stopped', provider: 'antigravity', status: 'unknown', prompt: 'Summarize the design notes.',
      cloudId: '01234567-89ab-4cde-8f01-23456789abce', evidence: why('unknown', 'agy_stopped')
    })
  ),
  listingFinished: sample(finished('example1', 'Explain the date parser.', 2), finished('example2', 'Compare the two test suites.', 1)),
  empty: { results },
  emptyLight: { results, theme: 'light' },
  tasks: { results, storage: LIST, settings: { codexEnvironment: 'env_example' } },
  tasksLight: { results, storage: LIST, theme: 'light' },
  wrongEnvironment: { results, storage: tasks({ id: 'draft', provider: 'codex', prompt: 'x' }), settings: { codexEnvironment: 'not an id' } },
  allServicesOff: { results, settings: { codexEnabled: false, claudeEnabled: false, antigravityEnabled: false } },
  workspacesUnread: {}
})
