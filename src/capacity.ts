// Each side has exactly one writer: the plugin worker, or the command holding command.lock.
// Publish a reservation before reading the other side. With atomic renames both contenders
// can decline, but they cannot both miss each other's reservation. No task data is shared.
import { randomUUID } from 'node:crypto'
import { lstatSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

export type Source = 'agent' | 'panel'

function file(root: string, source: Source) {
  if (!lstatSync(dirname(root)).isDirectory() || !lstatSync(root).isDirectory()) throw Error('Unsafe slot directory')
  return join(root, source + '-slots.json')
}

export function slots(root: string, source: Source): number {
  const path = file(root, source)
  const stat = lstatSync(path, { throwIfNoEntry: false })
  if (!stat) {
    // Do not assume a previous command or an older worker is idle.
    if (source === 'panel' || lstatSync(join(root, 'private.json'), { throwIfNoEntry: false })) throw Error('Missing slot count')
    return 0
  }
  if (!stat.isFile() || stat.size > 64 || stat.nlink !== 1) throw Error('Unsafe slot file')
  const value: unknown = JSON.parse(readFileSync(path, 'utf8'))
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) throw Error('Invalid slot count')
  return value
}

export function publishSlots(root: string, source: Source, n: number) {
  const path = file(root, source)
  if (!Number.isSafeInteger(n) || n < 0) throw Error('Invalid slot count')
  const temp = join(root, randomUUID() + '.tmp')
  writeFileSync(temp, JSON.stringify(n), { flag: 'wx', mode: 0o600 })
  try { renameSync(temp, path) }
  catch (e) { unlinkSync(temp); throw e }
}
