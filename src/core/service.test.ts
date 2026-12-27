// The rules of the TaskService, with a fake provider: queueing, double presses, restarts, settings.
import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { asAtStart, FakeProvider, memoryKv, record, WORKSPACE } from './fakes'
import { LaunchError, type Observation } from './provider'
import { INVALID_ENVIRONMENT, ServiceError, TaskService, type Options, type ServiceErrorCode } from './service'
import { MAX_STORED_TASKS, StorageError, TaskStore, type KeyValue } from './store'
import { MAX_PROMPT_CHARS, MAX_REPLY_CHARS, type ProviderId, type TaskRecord } from './types'
import { summaryOf, rowOf } from './view'
import { stamp } from './history'

async function build(over: Partial<Options> = {}, kv: KeyValue = memoryKv(), panelHost = false) {
  const clock = { now: 1_000_000 }
  /** Files on this computer: `locked` ones are in use and cannot be deleted. */
  const files = { deleted: [] as string[], locked: new Set<string>() }
  let seq = 0
  const options: Options = { maxLive: 2, enabled: { codex: true, claude: true, antigravity: true }, ...over }
  const providers = { codex: new FakeProvider('codex'), claude: new FakeProvider('claude'), antigravity: new FakeProvider('antigravity') }
  providers.codex.supportsFollowUp = true
  const notified: string[] = []
  /** Orca cannot read the settings: what it answers may not be the person's. */
  const settings = { unread: false }
  const store = new TaskStore(kv)
  await store.load()
  const service = new TaskService({
    store,
    providers,
    beforePanelLaunch: panelHost ? async () => {} : undefined,
    options: (sure = false) => {
      if (sure && settings.unread) throw new Error('not sure')
      return options
    },
    now: () => (clock.now += 1),
    newId: () => `id-${++seq}`,
    notify: (t) => notified.push(`${t.id} ${t.status}`),
    removeFiles: (id) => !files.locked.has(id) && files.deleted.push(id) > 0
  })
  const add = (key: string, provider: ProviderId = 'claude', prompt = 'do it') =>
    service.create({ provider, prompt, idempotencyKey: key, workspace: WORKSPACE })
  return { service, store, options, settings, clock, files, notified, add, ...providers }
}

const refusedWith = (code: ServiceErrorCode) => (err: unknown) => err instanceof ServiceError && err.code === code

describe('creating a task', () => {
  it('does not send a stale sidebar retry after pruning, cleanup and restart', async () => {
    const kv = memoryKv()
    const { service, store } = await build({}, kv)
    const original = { panel: true as const, provider: 'codex' as const, prompt: 'one task',
      idempotencyKey: 'panel:retry-after-eviction', workspace: WORKSPACE }
    const first = await service.create(original)
    await store.mutate(() => {
      store.put({ ...first, status: 'done', turns: 1 })
      for (let i = 0; i < MAX_STORED_TASKS; i++) store.put(record({ id: 'other-' + i, status: 'pending' }))
    })
    assert.equal(service.get(first.id), undefined)
    await store.filesDeleted(first.id)
    await store.mutate(() => store.remove('other-1'))
    const next = await build({}, kv)
    await assert.rejects(next.service.create(original), refusedWith('task_changed'))
    assert.deepEqual(next.codex.launched, [])
  })

  it('stores a draft and starts nothing', async () => {
    const { service, add, claude } = await build()
    const t = await add('a', 'claude', '  do it  ')
    assert.deepEqual([t.status, t.queued, t.prompt, t.turns], ['pending', false, 'do it', 0])
    await service.tick()
    assert.deepEqual(claude.launched, [])
  })

  it('finds the same task for the same key', async () => {
    const { service, add } = await build()
    const [a, b] = await Promise.all([add('same'), add('same')])
    assert.equal(a.id, b.id)
    assert.equal(service.list().length, 1)
  })

  it('but not when the text, the service or the workspace is another one by now', async () => {
    const { service, add } = await build()
    const elsewhere = { provider: 'claude', prompt: 'do it', idempotencyKey: 'same', workspace: { ...WORKSPACE, id: 'ws-2' } } as const
    const made = [await add('same'), await add('same', 'claude', 'do that'), await add('same', 'codex'), await service.create(elsewhere)]
    assert.equal(new Set(made.map((t) => t.id)).size, 4)
    assert.deepEqual([(await add('same', 'claude', ' do it ')).id, (await service.create(elsewhere)).id], [made[0]!.id, made[3]!.id])
  })

  it('refuses what cannot be sent before storing anything', async () => {
    const { service, options, add } = await build()
    await assert.rejects(add('e', 'claude', '   '), refusedWith('prompt_size'))
    await assert.rejects(add('s', 'claude', 'session_01ABC'), refusedWith('prompt_is_session'))
    await assert.rejects(add('c', 'antigravity', '/exit'), refusedWith('prompt_is_command'))
    await assert.rejects(add('p', 'nobody' as ProviderId), refusedWith('unknown_service'))
    await assert.rejects(service.create({ provider: 'claude', prompt: 'x', idempotencyKey: 'w', workspace: undefined }), refusedWith('no_workspace'))
    options.enabled.claude = false
    await assert.rejects(add('d'), refusedWith('service_disabled'))
    assert.equal(service.list().length, 0)
  })
})

it('refuses another draft when the list is full of open tasks, and makes room by dropping finished ones', async () => {
  const { service, add, claude } = await build()
  const first = await add('first')
  await service.confirm(first.id)
  for (let i = 1; i < MAX_STORED_TASKS; i++) await add(`k${i}`)
  await assert.rejects(add('one more'), refusedWith('too_many'))
  assert.equal(service.list().length, MAX_STORED_TASKS)
  claude.seen = { status: 'done', code: 'claude_turn_ended' }
  await service.observe(first.id)
  await add('one more')
  assert.equal(service.get(first.id), undefined)
})

it('starts nothing whose result could not be stored', async () => {
  const { service, store, add, claude, codex } = await build()
  const t = await add('a')
  const long = { status: 'unknown', prompt: '字'.repeat(MAX_PROMPT_CHARS), lastReply: '字'.repeat(MAX_REPLY_CHARS) } as const
  for (let i = 0; !store.full(); i++) await store.mutate(() => store.put(record({ id: `u${i}`, ...long })))
  await store.mutate(() => store.put(record({ id: 'done', status: 'done', turns: 1, cloudId: 'abc' })))
  await assert.rejects(service.confirm(t.id), refusedWith('too_many'))
  await assert.rejects(service.followUp('done', 'more', 1), refusedWith('too_many'))
  assert.deepEqual([service.get(t.id)!.status, service.get(t.id)!.queued, service.get('done')!.status], ['pending', false, 'done'])
  assert.deepEqual([claude.launched, codex.launched], [[], []])
})

describe('confirming', () => {
  it('starts once for a double press', async () => {
    const { service, add, claude } = await build()
    const t = await add('a')
    await Promise.all([service.confirm(t.id), service.confirm(t.id)])
    await service.confirm(t.id)
    assert.deepEqual(claude.launched, [t.id])
    assert.equal(service.get(t.id)!.status, 'starting')
    assert.equal(service.get(t.id)!.terminalId, `term-${t.id}`)
  })

  it('queues over the limit and starts the next one when a slot is free', async () => {
    const { service, add, claude, options } = await build({ maxLive: 1 })
    const [a, b, c] = [await add('a'), await add('b'), await add('c')]
    for (const t of [a, b, c]) await service.confirm(t.id)
    assert.deepEqual(claude.launched, [a.id])
    assert.deepEqual([b, c].map((t) => service.get(t.id)!.queued), [true, true])
    claude.seen = { status: 'done', code: 'claude_turn_ended' }
    await service.tick()
    assert.deepEqual(claude.launched, [a.id, b.id])
    claude.seen = undefined
    options.maxLive = 2
    await service.tick()
    assert.deepEqual(claude.launched, [a.id, b.id, c.id], 'also when the limit was raised')
  })

  it('does not wait for a slow look to start the next one or to see the others', async () => {
    const { service, add, claude, codex, options } = await build({ maxLive: 1 })
    const [slow, next] = [await add('a'), await add('b', 'codex')]
    let answer = (): void => undefined
    claude.observe = () => (claude.manual.push(false), new Promise((r) => (answer = () => r(undefined))))
    for (const t of [slow, next]) await service.confirm(t.id)
    const first = service.tick()
    options.maxLive = 2
    await service.tick()
    assert.deepEqual([claude.manual.length, codex.launched], [1, [next.id]])
    answer()
    await first
  })

  it('does not start anything that could not be saved', async () => {
    const kv = memoryKv()
    const { service, add, claude } = await build({}, kv)
    const t = await add('a')
    kv.broken = true
    await assert.rejects(service.confirm(t.id))
    assert.deepEqual(claude.launched, [])
    assert.equal(service.get(t.id)!.status, 'pending')
  })

  it('does not start Codex read-only because of a typing error in the environment id', async () => {
    const { service, add, codex, options } = await build({ environment: INVALID_ENVIRONMENT })
    const t = await add('a', 'codex')
    await assert.rejects(service.confirm(t.id), refusedWith('bad_environment'))
    assert.deepEqual(codex.launched, [])
    options.environment = 'env_1'
    assert.equal((await service.confirm(t.id, { environment: 'env_1' })).environment, 'env_1')
  })

  it('starts a queued Codex task with the environment that was confirmed, whatever the settings say later', async () => {
    for (const [confirmed, later] of [['env_A', 'env_B'], ['env_A', undefined], [undefined, 'env_B'], ['env_A', INVALID_ENVIRONMENT]] as const) {
      const { service, add, claude, codex, options } = await build({ maxLive: 1, environment: confirmed })
      const [first, second] = [await add('a'), await add('b', 'codex')]
      await service.confirm(first.id)
      await service.confirm(second.id, { environment: confirmed })
      assert.deepEqual([service.get(second.id)!.queued, summaryOf(service.get(second.id)!, later).environment], [true, confirmed])
      options.environment = later
      claude.seen = { status: 'done', code: 'claude_turn_ended' }
      await service.tick()
      assert.deepEqual([codex.launched, service.get(second.id)!.environment], [[second.id], confirmed])
    }
  })

  it('asks again when the environment is not the one that the person saw', async () => {
    const { service, add, codex, options } = await build({ environment: 'env_B' })
    const t = await add('a', 'codex')
    await assert.rejects(service.confirm(t.id, { environment: 'env_A' }), refusedWith('settings_changed'))
    await assert.rejects(service.confirm(t.id), refusedWith('settings_changed'))
    options.environment = undefined
    await assert.rejects(service.confirm(t.id, { environment: 'env_B' }), refusedWith('settings_changed'))
    assert.deepEqual([codex.launched, service.get(t.id)!.queued], [[], false])
    await service.confirm(t.id)
    assert.deepEqual(codex.launched, [t.id])
  })

  it('starts a waiting one only while the settings are certain', async () => {
    const { service, add, claude, options, settings } = await build({ maxLive: 1 })
    const [a, b] = [await add('a'), await add('b')]
    for (const t of [a, b]) await service.confirm(t.id)
    options.maxLive = 2
    settings.unread = true
    await assert.rejects(service.tick(), /not sure/)
    assert.deepEqual(claude.launched, [a.id])
    settings.unread = false
    await service.tick()
    assert.deepEqual(claude.launched, [a.id, b.id])
  })

  it('sends nothing at a press either while they are not certain. A second press is not told that nothing was sent', async () => {
    const { service, add, codex, settings } = await build()
    const [first, draft] = [await add('a', 'codex'), await add('b', 'codex')]
    await service.confirm(first.id)
    codex.seen = { status: 'done', code: 'codex_done', patch: { cloudId: 'abc' } }
    await service.observe(first.id)
    codex.seen = undefined
    settings.unread = true
    await assert.rejects(service.confirm(draft.id), /not sure/)
    await assert.rejects(service.followUp(first.id, 'more', 1), /not sure/)
    assert.equal((await service.confirm(first.id)).status, 'done')
    assert.deepEqual([codex.sent, service.get(draft.id)!.status], [['do it'], 'pending'])

    settings.unread = false
    await service.followUp(first.id, 'more', 1)
    settings.unread = true
    assert.equal((await service.followUp(first.id, 'more', 1)).turns, 2)
    assert.deepEqual(codex.sent, ['do it', 'more'])
  })

  it('revokes every disabled panel request with zero panel slots, even across restart', async () => {
    const kv = memoryKv()
    const { service, options } = await build({ maxLive: 0 }, kv)
    const enqueue = async (provider: ProviderId, key: string) => {
      const task = await service.create({ provider, prompt: key, idempotencyKey: key, workspace: WORKSPACE, panel: true })
      return service.confirm(task.id)
    }
    const kept = await enqueue('claude', 'first')
    const revoked = [await enqueue('codex', 'one'), await enqueue('codex', 'two')]
    options.enabled.codex = false
    await service.tick()
    const again = await build({ maxLive: 2 }, kv, true)
    await asAtStart(again.service)
    assert.deepEqual(again.codex.launched, [])
    assert.deepEqual(again.claude.launched, [kept.id])
    for (const t of revoked) assert.equal(again.service.get(t.id)!.queued, false)
    await assert.rejects(again.service.confirm(revoked[0]!.id, { sidebarRetry: true }), refusedWith('task_changed'))
    await again.service.confirm(revoked[0]!.id)
    assert.deepEqual(again.codex.launched, [revoked[0]!.id])
  })

  it('retries a failed queue revocation even after re-enabling', async () => {
    const kv = memoryKv()
    const { service, options, add, codex } = await build({ maxLive: 0 }, kv)
    const task = await add('waiting', 'codex')
    await service.confirm(task.id)
    kv.broken = true
    await assert.rejects(service.revokeQueued(['codex']), StorageError)
    kv.broken = false
    options.maxLive = 1
    await service.tick()
    assert.deepEqual(codex.launched, [])
    assert.equal(service.get(task.id)!.queued, false)
  })

  it('puts a queued task back to a draft when its service was turned off', async () => {
    const { service, add, options, claude } = await build({ maxLive: 1 })
    const [a, b] = [await add('a'), await add('b')]
    await service.confirm(a.id)
    await service.confirm(b.id)
    options.enabled.claude = false
    claude.seen = { status: 'done', code: 'claude_turn_ended' }
    await service.tick()
    assert.deepEqual([service.get(b.id)!.status, service.get(b.id)!.queued], ['pending', false])
    assert.deepEqual(claude.launched, [a.id])
  })
})

describe('a start that fails', () => {
  it('is failed when nothing was handed over', async () => {
    const { service, add, claude, notified } = await build()
    claude.failLaunch = new LaunchError({ code: 'node_missing' })
    const t = await add('a')
    await service.confirm(t.id)
    assert.equal(service.get(t.id)!.status, 'failed')
    assert.equal(service.get(t.id)!.evidence.at(-1)!.code, 'node_missing')
    assert.deepEqual(notified, [`${t.id} failed`])
  })

  it('is unknown when that is not certain', async () => {
    const { service, add, claude } = await build()
    claude.failLaunch = new Error('timed out')
    claude.unsent = false
    const t = await add('a')
    await service.confirm(t.id)
    assert.equal(service.get(t.id)!.status, 'unknown')
    assert.equal(service.get(t.id)!.evidence.at(-1)!.code, 'launch_unclear')
  })

  it('is failed also when the text cannot be taken back, if nothing had been started yet', async () => {
    const { service, add, claude } = await build()
    claude.failLaunch = new LaunchError({ code: 'launch_failed', detail: 'no space left' }, true)
    claude.unsent = false
    const t = await add('a')
    await service.confirm(t.id)
    assert.deepEqual([service.get(t.id)!.status, service.get(t.id)!.evidence.at(-1)!.code], ['failed', 'launch_failed'])
  })

  it('is told apart from one that Orca could not save, and saved as soon as it can', async () => {
    for (const [problem, unsent, answer, later] of [
      [undefined, false, refusedWith('launch_unsaved'), 'starting/confirmed'],
      [new Error('timed out'), false, refusedWith('launch_unsaved'), 'unknown/launch_unclear'],
      [new LaunchError({ code: 'node_missing' }), true, (err: unknown) => err instanceof StorageError, 'failed/node_missing']
    ] as const) {
      const kv = memoryKv()
      const { service, add, claude, notified } = await build({}, kv)
      const t = await add('a')
      claude.unsent = unsent
      let launched = 0
      claude.launch = async () => {
        launched += 1
        kv.broken = true
        if (problem) throw problem
        return { terminalId: 'late' }
      }
      await assert.rejects(service.confirm(t.id), answer, later)
      assert.equal(service.get(t.id)!.status, 'starting')
      kv.broken = false
      await service.tick()
      const now = service.get(t.id)!
      assert.equal(`${now.status}/${now.evidence.at(-1)!.code}`, later)
      assert.deepEqual([now.terminalId, launched, notified.length], [problem ? undefined : 'late', 1, problem ? 1 : 0], later)
    }
  })
})

it('the late result of a start is not written over a newer turn, a newer status or a removal', async () => {
  for (const [what, expected] of [['a newer turn', 'starting/follow_up/2'], ['a newer status', 'done/codex_done/1'], ['a removal', undefined]] as const) {
    const kv = memoryKv()
    const { service, store, add, codex, notified } = await build({}, kv)
    const t = await add('a', 'codex')
    codex.unsent = false
    codex.launch = async () => {
      kv.broken = true
      throw new Error('timed out')
    }
    await assert.rejects(service.confirm(t.id), refusedWith('launch_unsaved'))
    kv.broken = false
    let go = (): void => undefined
    let later: Promise<unknown> | undefined
    if (what === 'a removal') await service.forget(t.id, { warned: true })
    else {
      codex.seen = { status: 'done', code: 'codex_done', patch: { cloudId: 'abc' } }
      await service.observe(t.id)
      codex.seen = undefined
      codex.launch = () => new Promise((r) => (go = () => r({})))
      if (what === 'a newer turn') {
        later = service.followUp(t.id, 'second', 1)
        while (store.get(t.id)!.turns < 2) await new Promise((r) => setTimeout(r, 1))
      }
    }
    notified.length = 0
    await service.tick()
    go()
    await later
    const now = store.get(t.id)
    assert.equal(now && `${now.status}/${now.evidence.at(-1)!.code}/${now.turns}`, expected, what)
    assert.deepEqual(notified, [], what)
  }
})

it('opens a conversation once when two windows ask for it at the same time', async () => {
  const { service, add, antigravity } = await build()
  const t = await add('a', 'antigravity')
  await service.confirm(t.id)
  let opened = 0
  antigravity.open = async () => {
    await new Promise((r) => setTimeout(r, 10))
    return { result: 'resumed', patch: { terminalId: `again-${++opened}` } }
  }
  assert.deepEqual(await Promise.all([service.open(t.id), service.open(t.id)]), ['resumed', 'resumed'])
  assert.deepEqual([opened, service.get(t.id)!.terminalId], [1, 'again-1'])
  await service.open(t.id)
  assert.equal(opened, 2)
})

describe('observing', () => {
  it('keeps the archive stamp through a plain re-check and changes it only with new progress', async () => {
    const { service, add, claude } = await build()
    const t = await add('stamp')
    await service.confirm(t.id)
    claude.seen = { status: 'unknown', code: 'claude_no_answer' }
    await service.observe(t.id)
    const stampOf = () => stamp(rowOf(service.get(t.id)!))
    const first = stampOf()
    claude.seen = { status: 'unknown', code: 'claude_unreadable', detail: 'no access', patch: { checks: { count: 3, failures: 2, lastAt: 9 } } }
    await service.check(t.id)
    assert.equal(stampOf(), first)
    claude.seen = { status: 'running', code: 'claude_working' }
    await service.observe(t.id)
    claude.seen = { status: 'unknown', code: 'claude_no_answer' }
    await service.observe(t.id)
    assert.notEqual(stampOf(), first)
  })

  it('tells the person what is only an answer to their press, and keeps what is known of the task', async () => {
    const { service, add, claude, notified } = await build()
    const t = await add('a')
    await service.confirm(t.id)
    claude.seen = { status: 'unknown', code: 'claude_no_answer' }
    await service.observe(t.id)
    claude.seen = { status: 'unknown', code: 'claude_unreadable', detail: 'no access', aside: true, patch: { checks: { count: 2, failures: 1, lastAt: 7 }, lastReply: 'not this' } }
    assert.deepEqual((await service.check(t.id)).seen, { code: 'claude_unreadable', detail: 'no access' })
    const now = service.get(t.id)!
    assert.deepEqual([now.evidence.at(-1)!.code, now.checks, now.lastReply, notified.length], ['claude_no_answer', { count: 2, failures: 1, lastAt: 7 }, undefined, 1])
  })

  it('notifies once for each status that needs attention', async () => {
    const { service, add, claude, notified } = await build()
    const t = await add('a')
    await service.confirm(t.id)
    for (const seen of [
      { status: 'needs_input', code: 'terminal_asks' },
      { status: 'needs_input', code: 'terminal_asks' },
      { status: 'running', code: 'claude_created' },
      { status: 'done', code: 'claude_turn_ended' }
    ] as const) {
      claude.seen = seen
      await service.observe(t.id)
    }
    assert.deepEqual(notified, [`${t.id} needs_input`, `${t.id} done`])
  })

  it('shows the question that waits now when another one follows, and does not call the person twice', async () => {
    const { service, add, claude, notified } = await build()
    const t = await add('a')
    await service.confirm(t.id)
    const ask = async (detail?: string): Promise<string[]> => {
      claude.seen = { status: 'needs_input', code: 'terminal_asks', detail }
      await service.observe(t.id)
      return service.get(t.id)!.evidence.filter((e) => e.code === 'terminal_asks').map((e) => e.detail!)
    }
    assert.deepEqual(await ask('Trust this folder?'), ['Trust this folder?'])
    assert.deepEqual(await ask('Trust this folder?'), ['Trust this folder?'])
    for (const detail of ['Upload person@example.com?', 'Upload person@example.com?', undefined]) assert.deepEqual(await ask(detail), ['Trust this folder?', 'Upload <e-mail>?'])
    assert.deepEqual(notified, [`${t.id} needs_input`])
  })

  it('calls the person again when Claude asks something else in its cloud session, where nobody sees it', async () => {
    const { service, add, claude, notified } = await build()
    const t = await add('a')
    await service.confirm(t.id)
    const notices = async (detail?: string): Promise<number> => {
      claude.seen = { status: 'needs_input', code: 'claude_question', detail }
      await service.observe(t.id)
      return notified.length
    }
    assert.deepEqual([await notices(), await notices('Red or blue?')], [1, 1], 'the text of the same question may come later')
    assert.deepEqual([await notices('Red or blue?'), await notices(), await notices('Red or blue?')], [1, 1, 1], 'the same one')
    assert.deepEqual([await notices('Which size?'), await notices('Which size?')], [2, 2], 'another one')
    assert.equal(service.get(t.id)!.evidence.at(-1)!.detail, 'Which size?')
    assert.equal(await notices('Red or blue?'), 3, 'the first one once more')
    assert.deepEqual(new Set(notified), new Set([`${t.id} needs_input`]))
  })

  it('notifies when a task that was unknown already needs somebody to look', async () => {
    const { service, add, claude, notified } = await build()
    const t = await add('a')
    await service.confirm(t.id)
    for (const code of ['claude_unreadable', 'claude_checks_over', 'claude_checks_over', 'claude_unreadable'] as const) {
      claude.seen = { status: 'unknown', code }
      await service.observe(t.id)
    }
    assert.deepEqual(notified, [`${t.id} unknown`])
  })

  it('looks once for presses at the same time, and again when the look before them brought nothing', async () => {
    const { service, add, claude } = await build()
    const t = await add('a')
    await service.confirm(t.id)
    const answers: Array<(seen?: Observation) => void> = []
    claude.observe = (_, { manual }) => (claude.manual.push(manual), new Promise((r) => answers.push(r)))
    const working: Observation = { status: 'running', code: 'claude_working' }
    const looks = [service.observe(t.id), service.check(t.id), service.check(t.id)]
    answers[0]!()
    await new Promise((r) => setTimeout(r, 10))
    assert.deepEqual(claude.manual, [false, true], 'one look for both presses')
    answers[1]!(working)
    await Promise.all(looks)
    assert.deepEqual(claude.manual, [false, true])
    const joined = [service.observe(t.id), service.check(t.id)]
    answers[2]!(working)
    await Promise.all(joined)
    assert.deepEqual(claude.manual, [false, true, false], 'a press is content with what a look has just seen')
  })

  it('ignores what the state machine does not allow, and a provider that throws', async () => {
    const { service, add, claude } = await build()
    const t = await add('a')
    claude.seen = { status: 'done', code: 'claude_turn_ended' }
    await service.observe(t.id)
    assert.equal(service.get(t.id)!.status, 'pending')
    await service.confirm(t.id)
    claude.observe = async () => { throw new Error('unreadable') }
    await service.observe(t.id)
    assert.equal(service.get(t.id)!.status, 'starting')
  })

  it('saves new fields and new reasons without a change of status, and nothing when all is equal', async () => {
    const kv = memoryKv()
    const { service, add, claude } = await build({}, kv)
    const t = await add('a')
    await service.confirm(t.id)
    claude.seen = { status: 'running', code: 'claude_created', patch: { link: 'https://example.invalid/x' } }
    await service.observe(t.id)
    claude.seen = { status: 'running', code: 'claude_working', patch: { lastReply: 'half' } }
    await service.observe(t.id)
    const seen = service.get(t.id)!
    assert.deepEqual([seen.link, seen.lastReply, seen.replyTurn, seen.evidence.at(-1)!.code], ['https://example.invalid/x', 'half', 1, 'claude_working'])
    const writes = kv.copies.length
    await service.observe(t.id)
    assert.equal(kv.copies.length, writes)
  })

  it('keeps an id or address that comes with a status it refuses, and nothing else of it', async () => {
    const { service, add, claude, notified } = await build()
    const t = await add('a')
    await service.confirm(t.id)
    claude.seen = { status: 'done', code: 'claude_turn_ended', patch: { lastReply: 'one' } }
    await service.observe(t.id)
    claude.seen = { status: 'unknown', code: 'agy_closed', patch: { cloudId: 'late-id', link: 'https://example.invalid/late', lastReply: 'other' } }
    await service.observe(t.id)
    const seen = service.get(t.id)!
    assert.deepEqual([seen.status, seen.evidence.at(-1)!.code, seen.lastReply], ['done', 'claude_turn_ended', 'one'])
    assert.deepEqual([seen.cloudId, seen.link], ['late-id', 'https://example.invalid/late'])
    assert.equal(notified.length, 1)
  })

  it('takes back that a turn has ended when a check sees that its session went on, also when no other check comes', async () => {
    const { service, add, claude, notified } = await build()
    const t = await add('a')
    await service.confirm(t.id)
    for (const code of ['claude_question', 'claude_working', 'claude_turn_error', 'claude_unclear_end'] as const) {
      claude.seen = { status: 'done', code: 'claude_turn_ended', patch: { lastReply: 'one' } }
      await service.check(t.id)
      claude.seen = { status: 'unknown', code, detail: 'red or blue?' }
      await service.check(t.id)
      const { status, evidence } = service.get(t.id)!
      assert.deepEqual([status, evidence.at(-1)!.code, evidence.at(-1)!.detail], ['unknown', code, 'red or blue?'])
    }
    // An open question is news too, since somebody has to answer it (it was not news while it was only a check's word).
    // The error is news. Working and an unclear end are not.
    assert.equal(notified.filter((n) => n.endsWith('unknown')).length, 2, 'the open question and the error are news; working and an unclear end are not')
  })

  it('saves what a look must not lose before the look goes on, and only for the turn it belongs to', async () => {
    const kv = memoryKv()
    const { service, add, claude } = await build({}, kv)
    const t = await add('a')
    await service.confirm(t.id)
    const checks = { count: 1, failures: 0 }
    const saved: unknown[] = []
    claude.observe = async (_, { save }) => {
      await save({ checks })
      saved.push((kv.data.get(`task.${t.id}`) as TaskRecord).checks)
      await service.forget(t.id, { warned: true })
      await assert.rejects(save({ checks: { count: 2, failures: 0 } }))
      return undefined
    }
    await service.observe(t.id)
    assert.deepEqual(saved, [checks])
    assert.equal(service.get(t.id), undefined, 'a removed task does not come back')
  })

  it('looks at live tasks each time, at unknown ones now and then for a day, at finished ones only while they can change', async () => {
    const { service, add, claude, clock } = await build()
    const t = await add('a')
    await service.confirm(t.id)
    const looks = async () => {
      const before = claude.manual.length
      await service.tick()
      return claude.manual.length - before
    }
    assert.equal(await looks(), 1)
    claude.seen = { status: 'unknown', code: 'cli_no_session' }
    assert.equal(await looks(), 1)
    assert.equal(await looks(), 0)
    clock.now += 61_000
    assert.equal(await looks(), 1)
    clock.now += 25 * 60 * 60_000
    assert.equal(await looks(), 0)
    claude.seen = { status: 'done', code: 'claude_turn_ended' }
    await service.check(t.id)
    assert.equal(claude.manual.at(-1), true)
    assert.equal(await looks(), 0)
    claude.watch = true
    assert.equal(await looks(), 1)
  })

  it('says since when the computer has been awake: a gap between two looks was a sleep, or the clock was set', async () => {
    const { service, add, claude, clock } = await build()
    const t = await add('a')
    const awake: number[] = []
    claude.observe = async (_, { awakeSince }) => void awake.push(awakeSince)
    const [start, hour] = [clock.now, 60 * 60_000]
    // Awake all the time, with nothing to look at.
    for (let i = 0; i < 10; i++) {
      clock.now += 30_000
      await service.tick()
    }
    await service.confirm(t.id)
    for (const [step, look] of [[0, 'tick'], [30_000, 'tick'], [30_000, 'check'], [2 * hour, 'check'], [5000, 'tick'], [-8 * hour, 'tick'], [5000, 'tick']] as const) {
      clock.now += step
      await (look === 'tick' ? service.tick() : service.check(t.id))
    }
    const [first, , , woke, , set] = awake
    assert.ok(Math.abs(first! - start) < 100)
    assert.deepEqual(awake, [first, first, first, woke, woke, set, set])
    assert.ok(woke! - first! > 2 * hour && set! < first!)
  })

  it('goes on looking at unknown ones after the clock was set back', async () => {
    const { service, add, claude, clock } = await build()
    clock.now = Date.parse('2026-01-01T12:00:00Z')
    const t = await add('a')
    await service.confirm(t.id)
    claude.seen = { status: 'unknown', code: 'cli_no_session' }
    await service.tick()
    const looks = claude.manual.length
    clock.now -= 8 * 60 * 60_000
    await service.tick()
    assert.equal(claude.manual.length, looks + 1)
  })

  it('keeps and shows no private things of what a tool printed', async () => {
    const { service, add, claude } = await build()
    const seen = await add('a')
    await service.confirm(seen.id)
    claude.seen = { status: 'unknown', code: 'cli_no_session', detail: 'no access for person@example.com' }
    assert.deepEqual((await service.check(seen.id)).seen, { code: 'cli_no_session', detail: 'no access for <e-mail>' })
    claude.failLaunch = new LaunchError({ code: 'launch_failed', detail: 'person@example.com is signed out' })
    const failed = await add('b')
    await service.confirm(failed.id)
    assert.deepEqual([seen, failed].map((t) => service.get(t.id)!.evidence.at(-1)!.detail), ['no access for <e-mail>', '<e-mail> is signed out'])
  })

  it('answers a check by hand with what was seen, also when it changes nothing', async () => {
    const { service, add, claude } = await build()
    const t = await add('a')
    assert.equal((await service.check(t.id)).seen, undefined, 'a draft')
    await service.confirm(t.id)
    claude.seen = { status: 'done', code: 'claude_turn_ended' }
    await service.check(t.id)
    claude.seen = { status: 'unknown', code: 'claude_unreadable', detail: 'signed out' }
    const { task, seen } = await service.check(t.id)
    assert.equal(task.status, 'done', 'a finished turn stays finished')
    assert.deepEqual(seen, { code: 'claude_unreadable', detail: 'signed out' })
  })
})

describe('follow-ups', () => {
  const finished = async (over: Partial<Options> = {}) => {
    const all = await build(over)
    const t = await all.add('a', 'codex', 'first')
    await all.service.confirm(t.id)
    all.codex.seen = { status: 'done', code: 'codex_done', patch: { cloudId: 'abc', lastReply: 'one' } }
    await all.service.observe(t.id)
    all.codex.seen = undefined
    return { ...all, id: t.id }
  }

  it('start one new turn and keep the reply of the turn before it, marked as such', async () => {
    const { service, codex, id } = await finished()
    await Promise.all([service.followUp(id, 'second', 1), service.followUp(id, 'second', 1)])
    const t = service.get(id)!
    assert.deepEqual([t.status, t.turns, t.lastReply, t.replyTurn, t.cloudId], ['starting', 2, 'one', 1, 'abc'])
    assert.deepEqual(codex.sent, ['first', 'second'])
  })

  it('are found again when their request is repeated, also after their end', async () => {
    const { service, codex, id } = await finished()
    await service.followUp(id, 'second', 1)
    await service.followUp(id, ' second ', 1)
    codex.seen = { status: 'done', code: 'codex_done', patch: { lastReply: 'two' } }
    await service.tick()
    await service.followUp(id, 'second', 1)
    assert.deepEqual([codex.sent, service.get(id)!.status], [['first', 'second'], 'done'])
    await assert.rejects(service.followUp(id, 'another', 1), refusedWith('turn_changed'), 'from another window')
    await service.followUp(id, 'second', 2)
    assert.deepEqual(codex.sent, ['first', 'second', 'second'], 'on purpose')
  })

  it('are refused without support, before the end, and over the limit', async () => {
    const { service, add, claude, id, options } = await finished()
    const c = await add('c')
    await service.confirm(c.id)
    await assert.rejects(service.followUp(c.id, 'x', 1), refusedWith('not_supported'))
    options.maxLive = 1
    await assert.rejects(service.followUp(id, 'x', 1), refusedWith('busy'))
    options.maxLive = 2
    await assert.rejects(service.followUp(id, '  ', 1), refusedWith('prompt_size'))
    await service.followUp(id, 'x', 1)
    await assert.rejects(service.followUp(id, 'x', 2), refusedWith('not_done'))
    assert.equal(claude.launched.length, 1)
  })

  it('leave the finished turn alone when they could not be sent', async () => {
    const { service, codex, id } = await finished()
    codex.failLaunch = new LaunchError({ code: 'node_missing' })
    const t = await service.followUp(id, 'second', 1)
    assert.deepEqual([t.status, t.evidence.at(-1)!.code, t.evidence.at(-1)!.because, t.lastReply, t.replyTurn], ['done', 'follow_up_not_sent', 'node_missing', 'one', 1])
  })

  it('do the same when that is found later, keep their text, and can be sent again', async () => {
    for (const code of ['cli_missing', 'launcher_silent', 'codex_refused'] as const) {
      const { service, codex, notified, id } = await finished()
      await service.followUp(id, 'second', 1)
      codex.seen = { status: 'failed', code, detail: 'why' }
      await service.tick()
      await service.check(id)
      const t = service.get(id)!
      const { because, detail } = t.evidence.at(-1)!
      assert.deepEqual([t.status, t.evidence.at(-1)!.code, because, detail], ['done', 'follow_up_not_sent', code, 'why'])
      assert.deepEqual([t.lastReply, t.replyTurn, t.followUp, notified.length], ['one', 1, 'second', 2])
      codex.seen = undefined
      await service.followUp(id, 'second', 2)
      assert.deepEqual([service.get(id)!.status, service.get(id)!.turns, codex.sent], ['starting', 3, ['first', 'second', 'second']])
    }
  })

  it('are unknown when they may have been sent', async () => {
    const { service, codex, id } = await finished()
    await service.followUp(id, 'second', 1)
    codex.seen = { status: 'unknown', code: 'codex_ended_early' }
    await service.tick()
    await assert.rejects(service.followUp(id, 'second', 2), refusedWith('not_done'))
    assert.equal(service.get(id)!.status, 'unknown')
  })

  it('are not finished by a look that started before them', async () => {
    const { service, codex, id } = await finished()
    let answer: (() => void) | undefined
    codex.observe = () => new Promise((r) => { answer = () => r({ status: 'done', code: 'codex_done', patch: { lastReply: 'one' } }) })
    const look = service.observe(id)
    await service.followUp(id, 'second', 1)
    answer!()
    await look
    assert.deepEqual([service.get(id)!.status, service.get(id)!.turns], ['starting', 2])
  })
})

describe('after a restart', () => {
  it('a turn that was being started is unknown and never sent again, at every moment of the start', async () => {
    const kv = memoryKv()
    const first = await build({}, kv)
    const t = await first.add('a', 'codex', 'first')
    await first.service.confirm(t.id)
    first.codex.seen = { status: 'done', code: 'codex_done', patch: { cloudId: 'abc', lastReply: 'one' } }
    await first.service.observe(t.id)
    await first.service.followUp(t.id, 'second', 1)
    for (const unsent of [true, false]) {
      const seen: string[] = []
      for (const copy of kv.copies.filter((c) => c.has(`task.${t.id}`))) {
        const again = await build({}, memoryKv(copy))
        again.codex.unsent = unsent
        const before = again.service.get(t.id)!
        await asAtStart(again.service)
        const after = again.service.get(t.id)!
        seen.push(`${before.status}/${before.turns} -> ${after.status}/${after.evidence.at(-1)!.code}`)
        assert.deepEqual(again.codex.launched, [], `sent again from ${before.status}`)
        if (after.evidence.at(-1)!.code === 'follow_up_not_sent') assert.deepEqual([after.followUp, after.replyTurn], ['second', 1])
        else if (after.status === 'done') assert.equal(after.replyTurn, after.turns, 'only a turn with its own reply is finished')
      }
      assert.deepEqual([...new Set(seen)], [
        'pending/0 -> pending/created',
        `starting/1 -> unknown/${unsent ? 'restart_unsent' : 'restart_unconfirmed'}`,
        'done/1 -> done/codex_done',
        unsent ? 'starting/2 -> done/follow_up_not_sent' : 'starting/2 -> unknown/restart_unconfirmed'
      ])
    }
  })

  it('says whether the text had been handed over', async () => {
    for (const [unsent, code] of [[true, 'restart_unsent'], [false, 'restart_unconfirmed']] as const) {
      const kv = memoryKv()
      const first = await build({}, kv)
      await first.service.confirm((await first.add('a')).id)
      const again = await build({}, memoryKv(kv.data))
      again.claude.unsent = unsent
      await asAtStart(again.service)
      assert.equal(again.service.list()[0]!.evidence.at(-1)!.code, code)
    }
  })

  it('finds a turn again whose launcher did run, and starts what was only queued', async () => {
    const kv = memoryKv()
    const first = await build({ maxLive: 1 }, kv)
    const [a, b] = [await first.add('a'), await first.add('b')]
    await first.service.confirm(a.id)
    await first.service.confirm(b.id)
    const again = await build({ maxLive: 1 }, memoryKv(kv.data))
    again.claude.unsent = false
    again.claude.seen = { status: 'running', code: 'claude_created' }
    await asAtStart(again.service)
    assert.equal(again.service.get(a.id)!.status, 'running')
    assert.deepEqual(again.claude.launched, [], 'the slot is taken again')
    again.claude.seen = { status: 'done', code: 'claude_turn_ended' }
    await again.service.tick()
    assert.deepEqual(again.claude.launched, [b.id])
    const alone = await build({}, memoryKv([...kv.data].filter(([key]) => key !== `task.${a.id}`)))
    await asAtStart(alone.service)
    assert.deepEqual(alone.claude.launched, [b.id], 'with nothing else to look at')
  })
})

describe('removing', () => {
  it('forgets the task and its files, and lets the next one start', async () => {
    const { service, add, claude, files } = await build({ maxLive: 1 })
    const [a, b] = [await add('a'), await add('b')]
    await service.confirm(a.id)
    await service.confirm(b.id)
    await service.forget(a.id, { warned: true })
    await service.forget(a.id, { warned: true })
    assert.equal(service.get(a.id), undefined)
    assert.deepEqual(files.deleted, [a.id])
    await service.tick()
    assert.deepEqual(claude.launched, [a.id, b.id])
  })

  it('needs the warning for every task that may still run, also when the panel did not know that yet', async () => {
    const { service, add, claude } = await build()
    const t = await add('a')
    await service.confirm(t.id)
    for (const [status, code, allowed] of [
      [undefined, undefined, false], ['running', 'claude_working', false], ['needs_input', 'claude_question', false], ['unknown', 'claude_checks_over', false],
      ['done', 'claude_turn_ended', true]
    ] as const) {
      if (status) claude.seen = { status, code }
      await service.observe(t.id)
      if (allowed) await service.forget(t.id)
      else await assert.rejects(service.forget(t.id), refusedWith('task_changed'), status)
      assert.equal(service.get(t.id) === undefined, allowed, status)
    }
    await service.forget((await add('a draft')).id)
    assert.deepEqual(service.list(), [])
  })

  it('discards only what is still a draft, because the person is asked nothing then', async () => {
    const { service, add, claude } = await build({ maxLive: 1 })
    const [sent, queued, draft] = [await add('a'), await add('b'), await add('c')]
    await service.confirm(sent.id)
    await service.confirm(queued.id)
    for (const [status, code] of [['running', 'claude_working'], ['unknown', 'claude_unreadable'], ['done', 'claude_turn_ended'], ['failed', 'claude_stopped']] as const) {
      claude.seen = { status, code }
      await service.observe(sent.id)
      await assert.rejects(service.forget(sent.id, { draft: true }), refusedWith('task_changed'), status)
    }
    await assert.rejects(service.forget(queued.id, { draft: true }), refusedWith('task_changed'), 'it starts by itself')
    await service.forget(draft.id, { draft: true })
    assert.deepEqual(service.list().map((t) => t.id).sort(), [sent.id, queued.id].sort())
  })

  it('gives up a start that may still send something, but not one whose text was taken back', async () => {
    for (const unsent of [true, false]) {
      const { service, add, codex } = await build()
      const t = await add('a', 'codex')
      codex.unsent = unsent
      await service.confirm(t.id)
      await service.forget(t.id, { warned: true })
      assert.deepEqual(codex.abandoned, unsent ? [] : [t.id])
    }
  })

  it('deletes files that were in use later, also after a restart, and then keeps no trace', async () => {
    const kv = memoryKv()
    const first = await build({}, kv)
    const t = await first.add('a')
    first.files.locked.add(t.id)
    await first.service.forget(t.id)
    await first.service.cleanUp(0)
    assert.deepEqual(first.files.deleted, [])
    const again = await build({}, memoryKv(kv.data))
    assert.deepEqual(again.service.list(), [])
    await again.service.cleanUp(0)
    await again.service.cleanUp(0)
    assert.deepEqual(again.files.deleted, [t.id])
    assert.equal((await build({}, kv)).store.removed().length, 1)
  })

  it('is done as soon as that is saved, also when what is left has to wait', async () => {
    const kv = memoryKv()
    const { service, store, add } = await build({}, kv)
    const t = await add('a')
    const works = kv.delete
    kv.delete = async () => { throw new Error('disk full') }
    await service.forget(t.id)
    assert.deepEqual([service.list(), store.removed()], [[], [t.id]])
    kv.delete = works
    await service.cleanUp(0)
    assert.deepEqual([store.removed(), [...kv.data.keys()].filter((key) => key.includes(t.id))], [[], []])
  })

  it('never deletes files of a task it does not know', async () => {
    const { service, files } = await build()
    await service.cleanUp(Number.MAX_SAFE_INTEGER)
    await service.forget('of-another-copy-of-the-plugin')
    assert.deepEqual(files.deleted, [])
  })

  it('keeps the files that are needed to ask for an unknown outcome, until it is known or the task is removed', async () => {
    const { service, add, claude, files } = await build({ maxLive: 3 })
    const [a, b] = [await add('a'), await add('b')]
    for (const t of [a, b]) await service.confirm(t.id)
    claude.seen = { status: 'unknown', code: 'claude_checks_over' }
    for (const t of [a, b]) await service.observe(t.id)
    claude.needs = true
    await service.cleanUp(Infinity)
    assert.deepEqual([files.deleted, !!service.get(a.id)!.runDir], [[], true])
    await service.forget(b.id, { warned: true })
    assert.deepEqual(files.deleted, [b.id])
    claude.needs = false
    await service.cleanUp(Infinity)
    assert.deepEqual([files.deleted, service.get(a.id)!.runDir], [[b.id, a.id], undefined])
  })

  it('releases the files of tasks that ended long ago and keeps their entries', async () => {
    const { service, add, claude, clock, files } = await build()
    const [a, b] = [await add('a'), await add('b')]
    await service.confirm(a.id)
    await service.confirm(b.id)
    claude.seen = { status: 'done', code: 'claude_turn_ended' }
    await service.observe(a.id)
    await service.cleanUp(clock.now - 1000)
    assert.deepEqual(files.deleted, [], 'too new')
    clock.now += 1000
    files.locked.add(a.id)
    await service.cleanUp(clock.now)
    assert.ok(service.get(a.id)!.runDir, 'in use')
    files.locked.clear()
    await service.cleanUp(clock.now)
    await service.cleanUp(clock.now)
    assert.deepEqual(files.deleted, [a.id], 'the live one keeps its files')
    assert.equal(service.get(a.id)!.runDir, undefined)
    assert.equal(service.get(a.id)!.status, 'done')
  })
})
