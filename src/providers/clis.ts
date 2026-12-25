// Where a vendor CLI may be started from. A real one sends tasks and uses quota, so 'installed' is said
// only by the plugin itself and by `npm run smoke -- --live`. Everything else (tests, probes) names one
// folder, and a CLI found anywhere else is refused. PATH alone is no protection: the "node" of a
// version manager puts its own folders in front of it, and a probe of ours started real tasks that way.
import { existsSync, realpathSync } from 'node:fs'
import { isAbsolute, relative } from 'node:path'

export type CliSource = 'installed' | { within: string }

/** For the worker and the smoke test. The variable can only narrow what they may start. */
export function cliSource(): CliSource {
  const within = process.env.CLOUD_TASKS_CLIS_WITHIN
  return within === undefined ? 'installed' : { within }
}

/** Throws unless the caller has said it, and always for 'installed' in a test. */
export function checkSource(clis: CliSource): CliSource {
  if (clis === 'installed') {
    if (process.env.NODE_TEST_CONTEXT !== undefined) throw new Error('a test must not start installed CLIs: name a folder')
  } else if (typeof clis?.within !== 'string' || !isAbsolute(clis.within)) {
    throw new Error("say where CLIs may be started from: { within: <folder> }, or 'installed' (real accounts, real quota)")
  }
  return clis
}

/** `program` is what would be started, or the script that Node would run. run.cjs has the same rule. */
export function assertAllowed(clis: CliSource, program: string): void {
  if (clis === 'installed' || !existsSync(program)) return
  const inside = relative(realpathSync(clis.within), realpathSync(program))
  if (inside === '' || inside.startsWith('..') || isAbsolute(inside)) {
    throw new Error(`${program} is not in the folder that CLIs may be started from`)
  }
}
