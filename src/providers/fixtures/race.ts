// One side of a race for the task texts of many run folders, in a thread of its own. Before each
// round all threads wait for the last one, so that they reach for the text at the same moment.
import { parentPort, workerData } from 'node:worker_threads'
import * as fs from 'node:fs'
import { join } from 'node:path'
import { RunFolders } from '../runs'
import { RUN_SCRIPT } from '../scripts'

export interface Racer {
  side: 'launcher' | 'plugin'
  base: string
  threads: number
  /** Threads that have arrived, one number per round. */
  arrived: Int32Array
}

const { side, base, threads, arrived } = workerData as Racer
const runs = new RunFolders(base, { within: base })
/** What the launcher does to take the text, word for word. */
const line = /try \{ (fs\..*?) \} catch \{\s+say\('this task was already/.exec(RUN_SCRIPT)![1]!
const take = new Function('fs', 'file', line) as (f: typeof fs, file: (name: string) => string) => void

const won: number[] = []
for (let round = 0; round < arrived.length; round++) {
  const dir = runs.pathOf('race', round + 1)
  Atomics.add(arrived, round, 1)
  while (Atomics.load(arrived, round) < threads);
  try {
    if (side === 'launcher') take(fs, (name) => join(dir, name))
    else if (!runs.withdraw({ id: 'race', runDir: dir })) continue
    won.push(round)
  } catch {
    // Another one was first.
  }
}
parentPort!.postMessage(won)
