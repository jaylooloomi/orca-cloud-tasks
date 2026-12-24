// The panel, drawn by Orca's own test kit against stand-in answers of the worker.
import { afterEach, assert, describe, hostError, mockHost, mount, test as anyTest, type MockHost, type MockRequests, type TestPanel } from 'orca/testing'
import { limited, record } from './core/fakes'
import type { Reason } from './core/state'
import { MAX_STORED_TASKS } from './core/store'
import { MAX_DETAIL_CHARS, MAX_EVIDENCE, MAX_PROMPT_CHARS, MAX_REPLY_CHARS, PROVIDERS, REASONS, STATUSES } from './core/types'
import { detailOf, summaryOf, type TaskDetail, type TaskSummary } from './core/view'
import { reasonText, statusText } from './i18n'
import * as panelModule from './panel'
import type { PanelState } from './protocol'

const test = limited(anyTest)
const task = (over: Partial<TaskSummary> = {}): TaskSummary => ({
  id: 't1', provider: 'codex', title: 'Fix the login test', status: 'pending', queued: false, workspaceName: 'demo / here',
  createdAt: 1, updatedAt: 1, turns: 1, can: { check: false, followUp: false, open: false }, ...over
})
const draft = (over: Partial<TaskSummary> = {}): TaskSummary => task({ turns: 0, ...over })
const state = (tasks: TaskSummary[] = [], over: Partial<PanelState> = {}): PanelState => ({
  tasks, unreadable: 0, live: 0, maxLive: 2, enabled: { codex: true, claude: true, antigravity: true }, environment: { state: 'none' }, autoCheck: true, settingsRead: true, node: true, ...over
})
const PLACES = { workspaces: [{ id: 'here', name: 'demo / here', detail: '/work/demo' }], focusedId: 'here', hidden: 0 }

let panel: TestPanel | undefined
afterEach(async () => {
  const drawn = panel
  panel = undefined
  assert.deepEqual([drawn?.errors ?? [], drawn?.warnings ?? [], drawn?.refusals ?? []], [[], [], []])
  await drawn?.unmount()
})
async function show(shown: PanelState, requests: MockRequests = {}, locale = 'en-US', persisted?: Record<string, unknown>) {
  const host = mockHost({ requests: { 'tasks.list': shown, 'workspaces.list': PLACES, ...requests }, results: { 'shell.openExternal': { opened: true } } })
  panel = await mount(panelModule, { host, locale, ...(persisted ? { persisted: { plugin: persisted } } : {}) })
  return { panel, host }
}
const asked = (host: MockHost, name: string): unknown[] =>
  (host.callsOf('plugin.request') as Array<{ name: string; input?: unknown; data?: unknown }>).filter((c) => c.name === name).map((c) => c.input ?? c.data)
/** Looks at everything that is drawn, titles and labels included. */
const says = (p: TestPanel, text: string): boolean => JSON.stringify(p.tree()).includes(JSON.stringify(text).slice(1, -1))
const button = (name: string) => ({ type: 'Button', text: name })

describe('a new task', () => {
  test('is only a draft until it is confirmed', async () => {
    const { panel, host } = await show(state(), { 'tasks.create': { ok: true, id: 't1' } })
    assert.ok(says(panel, 'Nothing is sent before you confirm.'))
    assert.equal(panel.find(button('Review'))!.disabled, true, 'without a text')
    await panel.type({ label: 'Task' }, 'Fix the login test')
    await panel.select({ label: 'Service' }, 'antigravity')
    await panel.press(button('Review'))
    const [sent] = asked(host, 'tasks.create') as Array<{ provider: string; prompt: string; workspaceId: string; key: string }>
    assert.deepEqual([sent!.provider, sent!.prompt, sent!.workspaceId], ['antigravity', 'Fix the login test', 'here'])
    assert.equal(panel.valueOf({ label: 'Task' }), '')
    assert.deepEqual(asked(host, 'tasks.confirm'), [])
  })

  test('keeps its text and its key when it could not be created', async () => {
    let fail = true
    const { panel, host } = await show(state(), { 'tasks.create': () => (fail ? { ok: false, code: 'storage_failed' } : { ok: true, id: 't1' }) })
    await panel.type({ label: 'Task' }, 'x')
    await panel.press(button('Review'))
    assert.ok(says(panel, 'Orca could not save this, so nothing was started.'))
    assert.equal(panel.valueOf({ label: 'Task' }), 'x')
    fail = false
    await panel.press(button('Review'))
    await panel.type({ label: 'Task' }, 'another')
    await panel.press(button('Review'))
    const keys = asked(host, 'tasks.create').map((i) => (i as { key: string }).key)
    assert.equal(keys[0], keys[1], 'the same task')
    assert.notEqual(keys[1], keys[2], 'a new task')
  })

  test('says that the workspaces are being read, and offers another try when that failed', async () => {
    for (const [locale, label, loading, failure, again] of [
      ['en-US', 'Workspace', 'Loading…', 'The workspaces could not be read.', 'Try again'],
      ['zh-TW', '工作區', '讀取中…', '讀不到工作區。', '重試']
    ] as const) {
      let answer = (): void => undefined
      let tries = 0
      const { panel } = await show(state(), {
        'workspaces.list': () => {
          if (tries++ === 0) throw hostError('unavailable')
          return new Promise<typeof PLACES>((r) => (answer = () => r(PLACES)))
        }
      }, locale)
      assert.ok(says(panel, failure) && panel.find({ label }) === null)
      const pressed = panel.press(button(again))
      await new Promise((r) => setTimeout(r, 20))
      const { props, disabled } = panel.find({ label })!
      assert.deepEqual([props.placeholder, props.value, disabled], [loading, undefined, true])
      answer()
      await pressed
      assert.deepEqual([panel.valueOf({ label }), panel.find({ label })!.disabled], ['here', false])
    }
  })

  test('needs a workspace on this computer and a service that is turned on', async () => {
    const { panel } = await show(state(), { 'workspaces.list': { workspaces: [], focusedId: null, hidden: 2 } })
    assert.ok(says(panel, 'Open a workspace on this computer first.') && says(panel, '2 on SSH hosts or in WSL are not listed'))
    await panel.type({ label: 'Task' }, 'x')
    assert.equal(panel.find(button('Review'))!.disabled, true)
    const off = await show(state([], { enabled: { codex: false, claude: false, antigravity: false } }))
    assert.ok(says(off.panel, 'All services are turned off in the plugin settings.'))
    const some = await show(state([], { enabled: { codex: false, claude: true, antigravity: false } }))
    assert.equal(some.panel.valueOf({ label: 'Service' }), 'claude')
  })
})

describe('before a task is sent', () => {
  const readOnly = 'None: the task is read-only'
  const noFiles = 'None. Codex does not get the files of this workspace.'
  const codexLogin = 'the Codex login of this computer (~/.codex), not of the Codex account that is selected in Orca'
  const claudeAccount = 'the Claude account that is selected in Orca when the task starts'
  for (const [name, shown, over, texts, not] of [
    ['Codex without an environment', { provider: 'codex' }, {}, [readOnly, 'it cannot change files', noFiles, codexLogin], ['env_1']],
    ['Codex with one', { provider: 'codex' }, { environment: { state: 'set', id: 'env_1' } }, ['env_1', 'The repositories of this environment, not the workspace above.', codexLogin], [readOnly, noFiles]],
    ['Codex with a wrong one', { provider: 'codex' }, { environment: { state: 'invalid' } }, ['The id in the settings is not valid'], [readOnly]],
    ['Claude', { provider: 'claude' }, {}, ['all branches', 'uncommitted changes to tracked files', 'not pushed', 'each check uses a little more quota', claudeAccount, 'under another account'], [readOnly]],
    ['Claude without checks', { provider: 'claude' }, { autoCheck: false }, ['Only when you press "Check now"'], []],
    ['Antigravity', { provider: 'antigravity' }, {}, ['does not get the files of this workspace', 'run commands in the cloud without asking', 'the account that agy is signed in to'], [readOnly]]
  ] as const) {
    test(`${name}: the panel says what it gets, what it may do and who pays`, async () => {
      const { panel, host } = await show(state([draft(shown)], over as Partial<PanelState>), { 'tasks.confirm': { ok: true } })
      for (const text of [...texts, 'demo / here']) assert.ok(says(panel, text), text)
      for (const text of not) assert.ok(!says(panel, text), `not: ${text}`)
      await panel.press(button('Confirm and send'))
      assert.deepEqual(asked(host, 'tasks.confirm'), [{ id: 't1', ...(texts[0] === 'env_1' ? { environment: 'env_1' } : {}) }], 'with what was shown')
    })
  }

  test('a missing Node.js is named before the person confirms, and refuses nothing', async () => {
    for (const [provider, text] of [['codex', 'Without it this task cannot start.'], ['claude', 'If your terminal finds none either'], ['antigravity', 'If your terminal finds none either']] as const) {
      const without = await show(state([draft({ provider })], { node: false }))
      assert.ok(says(without.panel, 'Node.js was not found on the PATH that Orca gave this plugin.') && says(without.panel, text), provider)
      assert.ok(!without.panel.find(button('Confirm and send'))!.disabled)
      const { panel } = await show(state([draft({ provider })]))
      assert.ok(!says(panel, 'Node.js'))
    }
  })

  test('a changed setting is shown before the task can be confirmed again', async () => {
    let id = 'env_A'
    const { panel, host } = await show(state(), {
      'tasks.list': () => state([draft()], { environment: { state: 'set', id } }),
      'tasks.confirm': (input: { environment?: string }) => (input.environment === id ? { ok: true } : { ok: false, code: 'settings_changed' })
    })
    id = 'env_B'
    await panel.press(button('Confirm and send'))
    assert.ok(says(panel, 'The settings have changed') && says(panel, 'env_B') && !says(panel, 'env_A'))
    await panel.press(button('Confirm and send'))
    assert.deepEqual(asked(host, 'tasks.confirm').map((i) => (i as { environment: string }).environment), ['env_A', 'env_B'])
  })

  test('one press is one request, and other buttons wait for it', async () => {
    let answer: ((v: { ok: true }) => void) | undefined
    const { panel, host } = await show(state([draft()]), { 'tasks.confirm': () => new Promise((r) => (answer = r)) })
    const pressed = panel.press(button('Confirm and send'))
    await new Promise((r) => setTimeout(r, 20))
    assert.equal(panel.find(button('Confirm and send'))!.disabled, true)
    assert.equal(panel.find(button('Discard'))!.disabled, true)
    answer!({ ok: true })
    await pressed
    assert.equal(asked(host, 'tasks.confirm').length, 1)
  })
})

describe('a task in the list', () => {
  test('shows every status and every reason in both languages', async () => {
    for (const [locale, lang] of [['en-US', 'en'], ['zh-TW', 'zh-TW'], ['zh-CN', 'zh-TW'], ['ja', 'en']] as const) {
      const tasks = REASONS.map((code, i) =>
        task({
          id: `t${i}`, provider: PROVIDERS[i % 3]!, status: STATUSES[1 + (i % 6)]!, turns: 1 + (i % 2), reason: { at: 1, status: 'running', code, detail: `detail ${i}` },
          link: 'https://claude.ai/code/session_EXAMPLE1', checkedAt: 5, nextCheckAt: 6, can: { check: true, followUp: true, open: true }
        })
      )
      const { panel } = await show(state(tasks, { live: 2 }), {}, locale)
      const drawn = JSON.stringify(panel.tree())
      for (const code of REASONS) assert.ok(drawn.includes(JSON.stringify(reasonText(lang, code))), `${lang} ${code}`)
      for (const status of STATUSES.slice(1)) assert.ok(drawn.includes(statusText(lang, status)), `${lang} ${status}`)
      assert.deepEqual([panel.errors, panel.warnings], [[], []])
    }
  })

  test('is drawn when a later version wrote it, with a status and a reason that this one does not know', async () => {
    const later = { at: 1, status: 'done_v2', code: 'codex_done_v2' } as never
    const one = task({ status: 'done', turns: 1, reason: later })
    const { panel } = await show(state([one], { unreadable: 2 }), { 'tasks.get': { task: { ...one, prompt: 'x', workspacePath: '/work', history: [later] } } })
    assert.ok(says(panel, 'Fix the login test') && says(panel, 'codex_done_v2'))
    assert.ok(says(panel, '2 stored tasks'), 'and those that cannot be shown are counted')
    await panel.press(button('Details'))
    assert.ok(says(panel, 'History'))
  })

  test('is not sent while the settings cannot be read, and the panel says why nothing goes on by itself', async () => {
    const title = 'The settings of this plugin could not be read'
    assert.ok(!says((await show(state([draft()]))).panel, title))
    const { panel } = await show(state([draft(), task({ id: 't2', queued: true, turns: 0 })], { settingsRead: false }), { 'tasks.confirm': { ok: false, code: 'settings_unread' } })
    assert.ok(says(panel, title) && says(panel, 'nothing is sent, nothing is checked or deleted by itself, and you may get no notifications'))
    await panel.press(button('Confirm and send'))
    assert.ok(says(panel, 'so nothing was sent') && says(panel, 'change one of the settings') && says(panel, 'You can change it back'))
  })

  test('is told to be checked only while that is possible here', async () => {
    for (const code of ['claude_checks_off', 'claude_checks_over', 'claude_unreadable', 'claude_no_reader', 'claude_check_slow'] as const) {
      for (const check of [true, false]) {
        const { panel } = await show(state([task({ provider: 'claude', status: 'unknown', reason: { at: 1, status: 'unknown', code }, can: { check, followUp: false, open: false } })]))
        assert.deepEqual([says(panel, 'Press "Check now"'), panel.find(button('Check now')) !== null], [check, check], code)
        assert.ok(says(panel, 'in the browser'), code)
        assert.equal(says(panel, 'files on this computer were deleted'), !check, code)
      }
    }
  })

  test('opens its page in the browser, and never another kind of address', async () => {
    const good = await show(state([task({ status: 'running', link: 'https://claude.ai/code/session_EXAMPLE1' })]))
    await good.panel.press(button('Open in browser'))
    assert.deepEqual(good.host.callsOf('shell.openExternal'), [{ url: 'https://claude.ai/code/session_EXAMPLE1' }])
    const bad = await show(state([task({ status: 'running', link: 'file:///etc/passwd' })]))
    await bad.panel.press(button('Open in browser'))
    assert.deepEqual(bad.host.callsOf('shell.openExternal'), [])
  })

  test('is checked by hand, and says so when nothing changed', async () => {
    let seen: Reason | null = null
    const { panel } = await show(state([task({ provider: 'claude', status: 'unknown', can: { check: true, followUp: false, open: false } })]), { 'tasks.check': () => ({ ok: true, seen }) })
    await panel.press(button('Check now'))
    assert.ok(says(panel, 'Nothing new.'))
    seen = { code: 'claude_unreadable', detail: 'signed out' }
    await panel.press(button('Check now'))
    assert.ok(says(panel, 'The session could not be read.') && says(panel, 'signed out'))
  })

  test('is not called a failure when its check takes longer than Orca waits', async () => {
    const { panel } = await show(state([task({ provider: 'claude', status: 'running', can: { check: true, followUp: false, open: false } })]), {
      'tasks.check': () => { throw hostError('timeout') }
    })
    await panel.press(button('Check now'))
    assert.ok(says(panel, 'This takes longer than usual and goes on.'))
    assert.ok(!says(panel, 'Something went wrong') && !says(panel, 'That did not work'))
    assert.equal(panel.find(button('Check now'))!.disabled, false)
  })

  test('shows its terminal, or says that it is gone', async () => {
    for (const [result, text] of [['nothing', 'The terminal is no longer there.'], ['resumed', 'opening in a new terminal']] as const) {
      const { panel } = await show(state([task({ provider: 'antigravity', status: 'done', can: { check: true, followUp: false, open: true } })]), { 'tasks.open': { ok: true, result } })
      await panel.press(button('Open terminal'))
      assert.ok(says(panel, text), text)
    }
  })

  test('takes a follow-up', async () => {
    let turns = 1
    const { panel, host } = await show(state(), {
      'tasks.list': () => state([task({ status: 'done', turns, can: { check: true, followUp: true, open: false } })]),
      'tasks.followUp': () => (turns++, { ok: true })
    })
    await panel.press(button('Follow up'))
    assert.ok(says(panel, 'Starts a new turn and uses quota.'))
    await panel.type({ label: 'Follow-up' }, 'and now?')
    await panel.press(button('Send'))
    assert.deepEqual(asked(host, 'tasks.followUp'), [{ id: 't1', text: 'and now?', after: 1 }])
    assert.equal(panel.find({ label: 'Follow-up' }), null)
  })

  test('does not offer the text of a follow-up again that may have been sent, once its turn is there', async () => {
    for (const code of ['timeout', 'launch_unsaved', 'internal'] as const) {
      let turns = 1
      const { panel, host } = await show(state(), {
        'tasks.list': () => state([task({ status: 'done', turns, can: { check: true, followUp: true, open: false } })]),
        'tasks.followUp': () => {
          if (code === 'timeout') throw hostError('timeout')
          return { ok: false, code }
        }
      })
      await panel.press(button('Follow up'))
      await panel.type({ label: 'Follow-up' }, 'and now?')
      await panel.press(button('Send'))
      assert.equal(panel.valueOf({ label: 'Follow-up' }), 'and now?', 'not known yet')
      turns = 2
      await panel.post('tasks.changed', { live: 0 })
      assert.equal(panel.find({ label: 'Follow-up' }), null, code)
      await panel.press(button('Follow up'))
      assert.equal(panel.valueOf({ label: 'Follow-up' }), '')
      await panel.type({ label: 'Follow-up' }, 'another')
      await panel.press(button('Send'))
      assert.deepEqual(asked(host, 'tasks.followUp').at(-1), { id: 't1', text: 'another', after: 2 })
    }
  })

  test('keeps the text of a follow-up that was refused, also when another window has sent one', async () => {
    for (const [code, when] of [['turn_changed', 'before'], ['busy', 'after'], ['storage_failed', 'after']] as const) {
      let turns = 1
      const { panel, host } = await show(state(), {
        'tasks.list': () => state([task({ status: 'done', turns, can: { check: true, followUp: true, open: false } })]),
        'tasks.followUp': () => {
          if (when === 'before') turns = 2
          return { ok: false, code }
        }
      })
      await panel.press(button('Follow up'))
      await panel.type({ label: 'Follow-up' }, 'and now?')
      await panel.press(button('Send'))
      turns = 2
      await panel.post('tasks.changed', { live: 0 })
      assert.equal(panel.valueOf({ label: 'Follow-up' }), 'and now?', code)
      assert.equal(asked(host, 'tasks.followUp').length, 1)
    }
  })

  test('keeps that text also when the list shows the turn of the other window before the refusal comes', async () => {
    for (const [answer, kept] of [[{ ok: false, code: 'turn_changed' }, 'and now?'], [{ ok: true }, undefined]] as const) {
      let turns = 1
      let done = (): void => undefined
      const { panel } = await show(state(), {
        'tasks.list': () => state([task({ status: 'done', turns, can: { check: true, followUp: true, open: false } })]),
        'tasks.followUp': () => new Promise((r) => (done = () => r(answer)))
      })
      await panel.press(button('Follow up'))
      await panel.type({ label: 'Follow-up' }, 'and now?')
      // Both wait for the answer.
      const pressed = panel.press(button('Send'))
      await new Promise((r) => setTimeout(r, 20))
      turns = 2
      const posted = panel.post('tasks.changed', { live: 0 })
      await new Promise((r) => setTimeout(r, 20))
      assert.ok(says(panel, 'Turn 2'))
      done()
      await Promise.all([pressed, posted])
      assert.equal(panel.find({ label: 'Follow-up' }) ? panel.valueOf({ label: 'Follow-up' }) : undefined, kept)
      assert.equal(says(panel, 'This task has had another follow-up since you saw it.'), !answer.ok)
    }
  })

  test('says why a follow-up was not sent, and offers its text again', async () => {
    const reason = { at: 1, status: 'done', code: 'follow_up_not_sent', because: 'cli_missing', detail: 'codex' } as const
    const one = task({ status: 'done', turns: 2, reason, can: { check: true, followUp: true, open: false } })
    const { panel } = await show(state([one]), { 'tasks.get': { task: { ...one, prompt: 'x', workspacePath: '/work', history: [reason], followUp: 'and now?' } } })
    assert.ok(says(panel, 'The follow-up could not be sent.') && says(panel, 'was not found on PATH'))
    await panel.press(button('Details'))
    await panel.press(button('Use this text again'))
    assert.equal(panel.valueOf({ label: 'Follow-up' }), 'and now?')
  })

  test('is removed after a warning that fits what can still happen, and what the person can do', async () => {
    const goesOn = 'This does not stop the cloud task'
    const there = 'Stop it in the browser or the terminal.'
    for (const [over, texts, not] of [
      [{ status: 'running', cloudId: 'thread-1' }, [goesOn, 'cannot open or stop Codex tasks', 'thread-1'], there],
      [{ status: 'unknown' }, [goesOn, 'cannot open or stop Codex tasks'], there],
      [{ status: 'starting' }, ['This tries to end the local Codex command', 'It is not certain whether the task was already sent'], goesOn],
      [{ status: 'running', provider: 'claude' }, [goesOn, there], 'Codex'],
      [{ status: 'unknown', provider: 'antigravity' }, [goesOn, there], 'Codex'],
      [{ status: 'done', cloudId: 'thread-1' }, ['Only the entry and the files on this computer are deleted.'], goesOn]
    ] as const) {
      const { panel, host } = await show(state([task(over)]), { 'tasks.forget': { ok: true } })
      await panel.press(button('Remove'))
      const asks = JSON.stringify(panel.find({ type: 'Callout' }))
      for (const text of texts) assert.ok(asks.includes(text), `${JSON.stringify(over)}: ${text}`)
      assert.ok(!asks.includes(not), `${JSON.stringify(over)}, not: ${not}`)
      assert.deepEqual(asked(host, 'tasks.forget'), [])
      await panel.press(button('Remove from the list'))
      assert.deepEqual(asked(host, 'tasks.forget'), [{ id: 't1', warned: over.status !== 'done' }], 'the worker is told what the person has read')
    }
    // A draft goes at once. When it is one no longer, because another window has sent it, the worker refuses.
    const { panel, host } = await show(state([draft()]), { 'tasks.forget': { ok: false, code: 'task_changed' } })
    await panel.press(button('Discard'))
    assert.deepEqual(asked(host, 'tasks.forget'), [{ id: 't1', draft: true }])
    assert.ok(says(panel, 'This task has changed since you saw it.'))
  })

  test('shows the reply, the full text and the history, also when they are long', async () => {
    const reply = `<b>not html</b> [link](https://example.com)\n${'x'.repeat(MAX_REPLY_CHARS)}`
    const long: TaskDetail = {
      ...task({ status: 'failed', turns: 2 }), prompt: 'the full text of the task', workspacePath: '/work/demo', cloudId: 'thread-1', reply, replyTurn: 1,
      history: [{ at: 1, status: 'starting', code: 'confirmed' }, { at: 2, status: 'failed', code: 'codex_turn_failed', detail: 'all of the message' }]
    }
    const { panel } = await show(state([task({ status: 'failed', turns: 2 })]), { 'tasks.get': { task: long } })
    await panel.press(button('Details'))
    assert.ok(says(panel, 'Reply to turn 1') && says(panel, 'thread-1') && says(panel, '/work/demo') && says(panel, reasonText('en', 'confirmed')))
    assert.ok(says(panel, 'all of the message'))
    assert.equal(panel.findAll({ type: 'CodeView' })[0]!.props.code, reply, 'as plain text')
    assert.deepEqual([panel.findAll({ type: 'Markdown' }), panel.findAll({ type: 'Link' })], [[], []])
    await panel.press(button('Copy into a new task'))
    assert.equal(panel.valueOf({ label: 'Task' }), 'the full text of the task')
  })
})

test('the longest list that can be stored is still drawn, with the longest details open', async () => {
  const long = (i: number) =>
    record({
      id: `t${i}`, provider: PROVIDERS[i % 3]!, status: 'needs_input', turns: 2, replyTurn: 1, prompt: '字'.repeat(MAX_PROMPT_CHARS), followUp: '字'.repeat(MAX_PROMPT_CHARS), lastReply: '字'.repeat(MAX_REPLY_CHARS),
      cloudId: '01234567-89ab-4cde-8f01-23456789abcd', link: `https://example.com/${'x'.repeat(60)}`, runDir: 'x', terminalId: 'x', checks: { count: 1, failures: 0, lastAt: 1, nextAt: 2 },
      evidence: Array.from({ length: MAX_EVIDENCE }, () => ({ at: 1, status: 'unknown' as const, code: 'codex_outcome_unknown' as const, detail: '字'.repeat(MAX_DETAIL_CHARS) }))
    })
  const tasks = Array.from({ length: MAX_STORED_TASKS }, (_, i) => summaryOf(long(i), undefined))
  const { panel } = await show(state(tasks), { 'tasks.get': { task: detailOf(long(0), undefined) } })
  await panel.press(panel.findAll(button('Details'))[0]!)
  assert.equal(panel.findAll({ type: 'Card' }).length, MAX_STORED_TASKS + 1)
  assert.equal(panel.findAll({ type: 'CodeView' }).length, 3)
  assert.ok(JSON.stringify(panel.tree()).length > 100_000)
})

describe('the panel', () => {
  test('says when it could not load, and tries again', async () => {
    let broken = true
    const { panel } = await show(state(), { 'tasks.list': () => { if (broken) throw hostError('unavailable'); return state([task({ status: 'done' })]) } })
    assert.ok(says(panel, 'The tasks could not be loaded.') && !says(panel, 'No tasks yet'))
    broken = false
    await panel.press(button('Try again'))
    assert.ok(says(panel, 'Fix the login test') && !says(panel, 'could not be loaded'))
    broken = true
    await panel.post('tasks.changed', { live: 1 })
    assert.ok(says(panel, 'Fix the login test') && says(panel, 'The tasks could not be loaded.'), 'also when it did load before')
  })

  test('follows the worker, and tells it the language', async () => {
    let tasks: TaskSummary[] = []
    const { panel, host } = await show(state(), { 'tasks.list': () => state(tasks) }, 'zh-TW')
    assert.ok(says(panel, '還沒有任務'))
    assert.deepEqual(asked(host, 'tasks.list')[0], { locale: 'zh-TW' })
    tasks = [task({ status: 'running' })]
    await panel.post('tasks.changed', { live: 1 })
    assert.ok(says(panel, 'Fix the login test') && says(panel, '執行中'))
  })

  test('keeps a text that was not sent when it is closed', async () => {
    const first = await show(state())
    await first.panel.type({ label: 'Task' }, 'half a tho')
    const saved = first.panel.persisted.plugin
    await first.panel.unmount()
    const { panel } = await show(state(), {}, 'en-US', saved)
    assert.equal(panel.valueOf({ label: 'Task' }), 'half a tho')
  })
})
