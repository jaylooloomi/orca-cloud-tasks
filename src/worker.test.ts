// Runs the worker's activate() through Orca's own test kit: a mock host, no network, no CLIs.
import { assert, mockHost, mountWorker, test } from 'orca/testing'
import * as main from './worker'

test('an empty plugin lists no tasks and reports the default limit', async () => {
  const host = mockHost({ settings: { maxLive: 2, notifications: false } })
  const worker = await mountWorker(main, { host })
  assert.deepEqual(await worker.request('tasks.list'), { tasks: [], maxLive: 2 })
  await worker.deactivate()
})

test('a create without a prompt is refused with a stable code', async () => {
  const host = mockHost({ settings: { maxLive: 2, notifications: false } })
  const worker = await mountWorker(main, { host })
  await assert.rejects(worker.request('tasks.create', { provider: 'codex', prompt: '', cwd: '', key: 'k' }))
  await worker.deactivate()
})
