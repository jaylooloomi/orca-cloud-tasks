import { closeSync, constants, fstatSync, lstatSync, mkdirSync, openSync, readSync } from 'node:fs'

export function directory(path: string, create: boolean): boolean {
  if (create) {
    try { mkdirSync(path, { mode: 0o700 }) }
    catch (e) { if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e }
  }
  const stat = lstatSync(path, { throwIfNoEntry: false })
  if (!stat) return false
  if (!stat.isDirectory() || stat.isSymbolicLink() ||
    (process.getuid && (stat.uid !== process.getuid() || (stat.mode & 0o022) !== 0))) throw Error('Unsafe agent directory')
  return true
}

export function read(path: string, limit = 2048): string {
  const before = lstatSync(path)
  if (!before.isFile() || before.nlink !== 1 || before.size > limit) throw Error('Invalid status file')
  const fd = openSync(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0))
  try {
    const after = fstatSync(fd)
    if (!after.isFile() || after.nlink !== 1 || before.dev !== after.dev || before.ino !== after.ino ||
        (process.getuid && after.uid !== process.getuid())) throw Error('Changed status file')
    const buf = Buffer.alloc(limit + 1)
    const length = readSync(fd, buf)
    if (length > limit || length !== after.size) throw Error('Invalid status size')
    return buf.toString('utf8', 0, length)
  } finally { closeSync(fd) }
}
