// Looks for tokens, keys, e-mail addresses, home folders and full cloud ids in every file that is in
// the repository or would be added to it. The repository is public. Values are not printed.
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const PATTERNS = [
  ['GitHub token', /\bgh[pousr]_[A-Za-z0-9]{20,}\b|\bgithub_pat_[A-Za-z0-9_]{20,}\b/],
  ['API key', /\bsk-[A-Za-z0-9_-]{20,}\b|\bAKIA[0-9A-Z]{16}\b|\bAIza[A-Za-z0-9_-]{30,}/],
  ['bearer token', /\bBearer\s+[A-Za-z0-9._~+/-]{20,}/],
  ['private key', /-----BEGIN [A-Z ]*PRIVATE KEY-----/],
  // example.com and its siblings are reserved for examples.
  ['e-mail address', /[A-Za-z0-9._%+-]+@(?!example\.(?:com|net|org)\b)[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)*\.[a-z]{2,}\b/],
  // Placeholders such as <user> or $HOME are fine.
  ['home folder', /(?:[A-Za-z]:[\\/]+Users[\\/]+|\/Users\/|\/home\/)(?![<$%{])[A-Za-z0-9._-]+/i],
  ['Claude session id', /\bsession_01[A-Za-z0-9]{8,}/],
  // Made-up ones start with 01234567-89ab or repeat one digit.
  ['full id', /\b(?!01234567-89ab-|(\d)\1{7}-)[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}\b/]
]
const BINARY = /\.(png|jpe?g|webp|gif|ico)$/i
/** Holds the patterns themselves. */
const SELF = 'scripts/scan-secrets.mjs'

export function scanRepository(root = fileURLToPath(new URL('..', import.meta.url))) {
  const listed = execFileSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], { cwd: root, encoding: 'utf8' })
  const findings = []
  for (const file of new Set(listed.split('\0').filter(Boolean))) {
    if (BINARY.test(file) || file === SELF || !existsSync(join(root, file))) continue
    readFileSync(join(root, file), 'utf8').split('\n').forEach((line, i) => {
      for (const [name, pattern] of PATTERNS) if (pattern.test(line)) findings.push(`${file}:${i + 1} ${name}`)
    })
  }
  return findings
}

if (process.argv[1]?.endsWith('scan-secrets.mjs')) {
  const findings = scanRepository()
  console.log(findings.join('\n') || 'nothing private found')
  process.exitCode = findings.length > 0 ? 1 : 0
}
