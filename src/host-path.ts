import { isAbsolute } from 'node:path'

/**
 * A folder of PATH that means the same whatever the current folder and drive are. On Windows "\tools" counts as
 * absolute, but it is on the drive of whoever reads it.
 */
export function fullFolder(dir: string): boolean {
  return isAbsolute(dir) && !/[\r\n\0"]/.test(dir) && !(process.platform === 'win32' && /^[\\/](?![\\/])/.test(dir))
}
