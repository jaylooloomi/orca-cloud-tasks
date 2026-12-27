// Test double for the GitHub CLI. Loaded into every Node of a test with NODE_OPTIONS, and it only acts when that Node
// was started under the name "gh". What GitHub has comes from the file in FAKE_GH. Used only by tests.
'use strict'
const path = require('path')
const fs = require('fs')
if (/^gh(\.exe)?$/i.test(path.basename(process.env.FAKE_GH_RUNS || process.execPath)) && process.env.FAKE_GH) {
  const { signedIn, repos } = JSON.parse(fs.readFileSync(process.env.FAKE_GH, 'utf8'))
  // Node puts what follows its own name here, before it looks for a script.
  const args = process.argv.slice(1).join(' ')
  fs.appendFileSync(`${process.env.FAKE_GH}.calls`, `${args}\n`)
  const say = (value) => { fs.writeSync(1, `${typeof value === 'string' ? value : JSON.stringify(value)}\n`); process.exit(0) }
  const fail = (text) => { fs.writeSync(2, `${text}\n`); process.exit(1) }
  if (!signedIn) fail('To get started with GitHub CLI, please run:  gh auth login')
  if (/ user --silent$/.test(args)) process.exit(0)
  const page = / user\/repos\?\S*&page=(\d+) /.exec(args)
  if (page) say({ n: page[1] === '1' ? repos.length : 0, r: page[1] === '1' ? repos.filter((r) => r.push && !r.archived).map((r) => [r.name, r.private]) : [] })
  const [, name, branch] = / repos\/([^/ ]+\/[^/ ]+)(?:\/branches\/(\S+))? /.exec(args) || []
  const repo = repos.find((r) => r.name.toLowerCase() === String(name).toLowerCase())
  if (!repo) fail('gh: Not Found (HTTP 404)')
  if (branch) say(String(repo.protected))
  say({ name: repo.name, branch: repo.branch, private: repo.private, archived: repo.archived, push: repo.push })
}
