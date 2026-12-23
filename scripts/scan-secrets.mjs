// Scans every tracked or new (not ignored) file for tokens, private keys, e-mail addresses and
// personal home paths. The repository is public, so this runs in verify and in CI.
import { execFileSync } from 'node:child_process'
import { readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const PATTERNS = [
  ['github-token', /\bgh[pousr]_[A-Za-z0-9]{20,}\b/],
  ['github-fine-grained-token', /\bgithub_pat_[A-Za-z0-9_]{20,}\b/],
  ['api-key', /\bsk-[A-Za-z0-9_-]{20,}\b/],
  ['aws-access-key', /\bAKIA[0-9A-Z]{16}\b/],
  ['bearer-token', /\bBearer\s+[A-Za-z0-9._~+/-]{20,}/],
  ['private-key', /-----BEGIN [A-Z ]*PRIVATE KEY-----/],
  ['e-mail address', /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)*\.[a-z]{2,}\b/],
  // Windows or macOS/Linux home folders with a real user name (placeholders such as <you> pass).
  ['personal path', /(?:[A-Za-z]:[\\/]+Users[\\/]+|\/Users\/|\/home\/)(?![<$%{])[A-Za-z0-9._-]+/]
]

/** Files that are binary or that the scanner itself must not judge. */
const SKIP = /\.(png|jpe?g|webp|gif|ico|woff2?|zip|gz|lock)$/i
const SELF = 'scripts/scan-secrets.mjs'

export function listFiles(root) {
  const out = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard'], {
    cwd: root,
    encoding: 'utf8'
  })
  return out.split(/\r?\n/).filter(Boolean)
}

export async function scanRepository(root = fileURLToPath(new URL('..', import.meta.url))) {
  const findings = []
  for (const file of listFiles(root)) {
    if (SKIP.test(file) || file === SELF) continue
    const full = join(root, file)
    if (!statSync(full).isFile()) continue
    const lines = readFileSync(full, 'utf8').split(/\r?\n/)
    lines.forEach((line, i) => {
      for (const [name, re] of PATTERNS) {
        if (re.test(line)) findings.push(`${file}:${i + 1} ${name} (value not shown)`)
      }
    })
  }
  return findings
}

if (import.meta.url === `file://${process.argv[1].replace(/\\/g, '/')}` || process.argv[1]?.endsWith('scan-secrets.mjs')) {
  const findings = await scanRepository()
  if (findings.length) {
    console.log(findings.join('\n'))
    process.exit(1)
  }
  console.log('no secrets or personal paths found')
}
