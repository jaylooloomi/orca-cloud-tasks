// When an answer about the person's settings is theirs, and when it is only the defaults.
import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { memoryKv } from './fakes'
import { Settings, SettingsError } from './settings'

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
    next.changed('format')
    await unsure(next)
    assert.deepEqual(file.own, {}, 'the news of its own write is no permission for another')

    file.own = { retentionDays: 30 }
    next.changed('retentionDays')
    file.held = true
    await unsure(next)
    file.held = false
    assert.equal((await next.sure()).retentionDays, 30)
    assert.deepEqual(file.own, { retentionDays: 30, format: 1 })
    file.own = {}
    await unsure(next)
  })

  it('are not certain while it is not known whether they were marked before', async () => {
    const { file, kv, settings } = setup({}, memoryKv([['format', 1], ['settings', true]]))
    kv.unreadable = true
    await unsure(settings)
    kv.unreadable = false
    await unsure(settings)
    assert.deepEqual(file.writes, [])
  })
})
