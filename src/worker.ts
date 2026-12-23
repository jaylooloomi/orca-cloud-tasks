// The plugin's worker. Phase 1: the task store is wired to the plugin's own storage and the
// panel can list it. Sending and polling arrive in phases 2 to 4.
import type { JsonValue, OrcaWorkerApi } from 'orca/worker'
import { TaskStore, type KeyValue } from './core/store.ts'

export default function activate(orca: OrcaWorkerApi): void {
  const kv: KeyValue = {
    get: async (key) => (await orca.storage.get(key)) ?? null,
    set: (key, value) => orca.storage.set(key, value as JsonValue)
  }
  const store = new TaskStore(kv)
  const ready = store.load()

  orca.panels.handle('tasks.list', async () => {
    await ready
    return { tasks: store.list(), maxLive: 2 }
  })
}
