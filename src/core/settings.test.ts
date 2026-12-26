// When an answer about the person's settings is theirs, and when it is only the defaults.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, it } from 'node:test'
import { memoryKv } from './fakes'
import { DEFAULTS, Settings, SettingsError } from './settings'

/**
 * Orca 1.4.320 keeps the settings of a plugin in one file. While it cannot read it, it answers with the
 * defaults and no error, and refuses to write. A damaged one counts as empty, and it writes over it.
 */
function setup(own: Record<string, unknown> = {}, kv = memoryKv([['format', 1]])) {
  const file = {
    own,
    held: false,
    writes: [] as string[],
    get: async () => ({ retentionDays: 7, claudeAutoCheck: true, ...(file.held ? {} : file.own) }) as Record<string, unknown>,
    set: async (key: string, value: unknown) => {
      if (file.held) throw new Error('could not be read; refusing to overwrite it')
      file.writes.push(key)
      file.own = { ...file.own, [key]: value }
    }
  }
  return { file, kv, settings: new Settings(file, kv), restarted: () => new Settings(file, kv) }
}
const unsure = (settings: Settings) => assert.rejects(settings.sure(), SettingsError)

describe('the settings', () => {
  it('are marked at the first start. What was set before that stays', async () => {
    const { file, kv, settings, restarted } = setup({ retentionDays: 90 })
    assert.equal((await settings.sure()).retentionDays, 90)
    assert.deepEqual([file.own, kv.data.get('settings')], [{ retentionDays: 90, format: 1 }, true])
    await settings.sure()
    await restarted().sure()
    assert.deepEqual(file.writes, ['format'], 'once')
  })

  it('are certain for everybody who asks at the first start, also when an answer from before the mark comes late', async () => {
    const { file, settings } = setup()
    const { get } = file
    let asked = 0
    file.get = async () => {
      const answer = await get()
      if (++asked === 2) await new Promise((r) => setTimeout(r, 20))
      return answer
    }
    await Promise.all([settings.sure(), settings.sure(), settings.sure()])
  })

  it('are not certain while Orca cannot read them, from the first start on', async () => {
    const { file, kv, settings } = setup({ retentionDays: 90 })
    file.held = true
    await unsure(settings)
    assert.deepEqual([await settings.known(), kv.data.has('settings')], [{ values: { retentionDays: 7, claudeAutoCheck: true }, sure: false }, false])
    assert.equal(await settings.read(), undefined, 'the defaults of Orca are not what the person wants')
    file.held = false
    assert.equal((await settings.sure()).retentionDays, 90)
  })

  it('are shown as they were read last, and nothing is written, while Orca cannot read them', async () => {
    const { file, settings, restarted } = setup({ retentionDays: 90 })
    await settings.sure()
    file.held = true
    for (let i = 0; i < 3; i++) await unsure(settings)
    const { values, sure } = await settings.known()
    assert.deepEqual([values.retentionDays, sure, (await settings.read())?.retentionDays], [90, false, 90])
    await unsure(restarted())
    file.held = false
    assert.deepEqual([(await settings.known()).sure, file.writes], [true, ['format']])
  })

  it('are the defaults when the person went back to them', async () => {
    const { file, settings, restarted } = setup({ retentionDays: 90 })
    await settings.sure()
    file.own = { format: 1 }
    for (const asks of [settings, restarted()]) assert.equal((await asks.sure()).retentionDays, 7)
  })

  it('are not certain because a write was accepted: the answer after it has to hold the mark', async () => {
    const { file, settings } = setup({ retentionDays: 90 })
    const { set } = file
    file.set = async (key, value) => {
      await set(key, value)
      file.held = true
    }
    await unsure(settings)
  })

  it('that were lost are not taken for the defaults, and not written over, until somebody sets one', async () => {
    const { file, settings, restarted } = setup({ retentionDays: 90 })
    await settings.sure()
    file.own = {}
    const next = restarted()
    for (const asks of [settings, next]) await unsure(asks)
    assert.equal(next.changed('format'), false)
    await unsure(next)
    assert.deepEqual(file.own, {}, 'the news of its own write is no permission for another')

    // Set, and set back: it says nothing that the defaults do not say, but the news of it came.
    file.own = { retentionDays: 7 }
    await unsure(next)
    assert.equal(next.changed('retentionDays'), true)
    file.held = true
    await unsure(next)
    file.held = false
    assert.equal((await next.sure()).retentionDays, 7)
    assert.deepEqual(file.own, { retentionDays: 7, format: 1 })
    file.own = {}
    await unsure(next)
  })

  it('were read when one of them is not the default, also when the mark was lost and the news of it never came', async () => {
    for (const own of [{ retentionDays: 90 }, { claudeAutoCheck: false }, { codexEnvironment: 'env_1' }]) {
      const { file, settings } = setup(own, memoryKv([['format', 1], ['settings', true]]))
      const values = await settings.sure()
      assert.deepEqual([{ ...values, ...own }, file.own], [values, { ...own, format: 1 }])
    }
    const { contributes } = JSON.parse(readFileSync('orca-plugin.json', 'utf8')) as { contributes: { settings: Array<{ key: string; default: unknown }> } }
    assert.deepEqual(DEFAULTS, Object.fromEntries(contributes.settings.map((s) => [s.key, s.default])))
  })

  it('that were read before do not say what the person wants once something was set that cannot be read', async () => {
    const { file, settings } = setup({ retentionDays: 90 })
    const wanted = async () => (await settings.read())?.retentionDays
    await settings.sure()
    file.held = true
    assert.equal(await wanted(), 90)
    file.own = { ...file.own, retentionDays: 30 }
    settings.changed('retentionDays')
    assert.equal(await wanted(), undefined)
    assert.deepEqual([(await settings.known()).values.retentionDays, (await settings.known()).sure], [90, false], 'shown as what may be out of date')
    file.held = false
    assert.equal(await wanted(), 30)
    file.held = true
    assert.equal(await wanted(), 30)
  })

  it('are out of date when something is set while they are being read', async () => {
    const { file, settings } = setup({ retentionDays: 90, format: 1 })
    const { get } = file
    file.get = async () => {
      file.get = get
      const answer = await get()
      settings.changed('retentionDays')
      return answer
    }
    await settings.sure()
    file.held = true
    assert.equal(await settings.read(), undefined)
  })

  it('are not certain while it is not known whether they were marked before', async () => {
    const { file, kv, settings } = setup({}, memoryKv([['format', 1], ['settings', true]]))
    kv.unreadable = true
    await unsure(settings)
    kv.unreadable = false
    await unsure(settings)
    assert.deepEqual(file.writes, [])
  })
  it('a write waits for a read that is still running, so the read cannot see it half done', async () => {
    const { file, settings } = setup()
    const events: string[] = []
    const get = file.get
    const set = file.set
    file.get = async () => { events.push('get'); await new Promise(r => setTimeout(r, 5)); return get() }
    file.set = async (key: string, value: unknown) => { events.push('set ' + key); return set(key, value) }
    await Promise.all([settings.sure(), settings.set('suggestCloud', true)])
    assert.equal(events[0], 'get')
    assert.equal(events.at(-1), 'set suggestCloud', JSON.stringify(events))
    assert.equal(file.own.suggestCloud, true)
  })
})

/**
 * Orca as it really answers: the stored values over the manifest defaults, and only the defaults while it cannot
 * read the file. So a default of true must never be taken for a value that was read.
 */
function orca(own: Record<string, unknown>, kv = memoryKv([['format', 1]])) {
  const file = {
    own,
    held: false,
    get: async () => ({ ...DEFAULTS, ...(file.held ? {} : file.own) }) as Record<string, unknown>,
    set: async (key: string, value: unknown) => {
      if (file.held) throw new Error('could not be read; refusing to overwrite it')
      file.own = { ...file.own, [key]: value }
    }
  }
  return { file, kv, settings: new Settings(file, kv) }
}

describe('the suggestion switch is on by default', () => {
  it('is on for a fresh install, and for an update from 1.2.0 or 1.3.0 that never stored it', async () => {
    assert.equal(DEFAULTS.suggestCloud, true)
    assert.equal((await orca({}).settings.sure()).suggestCloud, true)
    // 1.3.0 had marked the file, but the person never touched the switch.
    assert.equal((await orca({ format: 1, retentionDays: 90 }, memoryKv([['format', 1], ['settings', true]])).settings.sure()).suggestCloud, true)
    // 1.2.0 never marked anything: the first read marks it and the default applies.
    assert.equal((await orca({ retentionDays: 7 }).settings.sure()).suggestCloud, true)
  })

  it('an owner who turned it off stays off, and one who turned it on stays on', async () => {
    assert.equal((await orca({ format: 1, suggestCloud: false }).settings.sure()).suggestCloud, false)
    assert.equal((await orca({ format: 1, suggestCloud: true }).settings.sure()).suggestCloud, true)
    // A stored true equal to the new default is still a value that was read, not a lost file.
    const kv = memoryKv([['format', 1], ['settings', true]])
    assert.equal((await orca({ format: 1, suggestCloud: true, retentionDays: 90 }, kv).settings.sure()).suggestCloud, true)
  })

  it('unreadable settings are not sure, so the default true is never taken as a read value', async () => {
    // Read as off earlier in this run: while held, what was read stays the answer, and it is not sure.
    const read = orca({ format: 1, suggestCloud: false })
    await read.settings.sure()
    read.file.held = true
    await unsure(read.settings)
    const known = await read.settings.known()
    assert.equal(known.sure, false)
    assert.equal(known.values.suggestCloud, false)
    // Never read, and held: the answer is the manifest default true, but it is not sure, so nothing turns on.
    const never = orca({ format: 1 })
    never.file.held = true
    await unsure(never.settings)
    const shown = await never.settings.known()
    assert.equal(shown.sure, false)
    assert.equal(shown.values.suggestCloud, true)
  })

  it('a lost file is not sure either, also when the lost file had stored true', async () => {
    // Marked earlier, now answers only defaults with no mark of ours: lost, not a fresh install.
    const kv = memoryKv([['format', 1], ['settings', true]])
    const lost = orca({}, kv)
    await unsure(lost.settings)
    const withSetting = orca({ suggestCloud: true, retentionDays: 90 }, kv)
    assert.equal((await withSetting.settings.sure()).suggestCloud, true, 'a readable file with its mark still reads its own value')
    const again = orca({}, memoryKv([['format', 1], ['settings', true]]))
    await unsure(again.settings)
  })

  it('the first write of the switch is kept, and a later read sees it', async () => {
    const { file, settings } = orca({})
    await settings.set('suggestCloud', false)
    assert.equal(file.own.suggestCloud, false)
    assert.equal((await settings.sure()).suggestCloud, false)
    await settings.set('suggestCloud', true)
    assert.equal((await settings.sure()).suggestCloud, true)
  })
})
