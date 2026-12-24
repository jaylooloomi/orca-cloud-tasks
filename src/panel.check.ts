// Scenes for `orca plugin check`: the panel, drawn with the real worker on a stand-in host.
// The worker runs on this computer. So no scene may hold a queued task or one with a run folder: the
// worker would start the first and read the files of the second.
import { defineCheck } from 'orca/testing'
import type { JsonValue } from 'orca'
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

export default defineCheck({
  empty: { results },
  emptyLight: { results, theme: 'light' },
  tasks: { results, storage: LIST, settings: { codexEnvironment: 'env_example' } },
  tasksLight: { results, storage: LIST, theme: 'light' },
  wrongEnvironment: { results, storage: tasks({ id: 'draft', provider: 'codex', prompt: 'x' }), settings: { codexEnvironment: 'not an id' } },
  allServicesOff: { results, settings: { codexEnabled: false, claudeEnabled: false, antigravityEnabled: false } },
  workspacesUnread: {}
})
