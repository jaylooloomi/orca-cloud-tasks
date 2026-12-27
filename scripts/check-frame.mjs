// Fails when a panel could not load in Orca. A panel runs in a browser frame: it has no Node and no network, only its
// own files and the modules that Orca gives it. `orca plugin check` and all tests run panels in Node, so they cannot
// see an import of `node:crypto` (1.4.0 shipped one, and its panel did not load).
// This starts at every `entry` in orca-plugin.json and follows all imports that exist at run time. It also
// finds the usual uses of names that only Node has (`process`, `Buffer`), but not every indirect one. Run as part of
// `npm run check` and `npm run verify`; `node scripts/check-frame.mjs <folder>` checks another copy of the plugin.
import { existsSync, readFileSync, statSync } from 'node:fs'
import { builtinModules, createRequire } from 'node:module'
import { dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

// Not `import`: `orca plugin test` runs the test of this file too, and it refuses to import a package.
const ts = createRequire(import.meta.url)('typescript')

/** What Orca puts into a frame (.orca/types). 'orca/worker', 'orca/host' and 'orca/testing' are not for frames. */
const GIVEN = new Set(['orca', 'orca/jsx-runtime', 'orca/jsx-dev-runtime', 'orca/frame'])
const BUILT_IN = new Set(builtinModules)
const NODE_ONLY = new Set(['process', 'Buffer', 'require', 'module', 'exports', 'global', '__dirname', '__filename', 'setImmediate', 'clearImmediate'])
const CODE = /\.(?:[cm]?[jt]s|[jt]sx)$/

/** Every `entry` of what the plugin contributes. `main` is the worker, which has Node. */
function entriesOf(manifest) {
  const found = []
  const look = (value) => {
    if (typeof value !== 'object' || value === null) return
    if (typeof value.entry === 'string') found.push(value.entry)
    Object.values(value).forEach(look)
  }
  look(manifest.contributes)
  return found
}

function fileOf(from, name) {
  const base = resolve(dirname(from), name)
  const swapped = base.replace(/\.([cm]?)js(x?)$/, '.$1ts$2')
  return [base, swapped, ...['.ts', '.tsx', '.mts', '.js', '.jsx', '.mjs', '/index.ts', '/index.tsx', '/index.js'].map((end) => base + end)]
    .find((file) => existsSync(file) && statSync(file).isFile())
}

/** Only `import type` and `export type` are gone at run time: with verbatimModuleSyntax, `import { type A }` still loads. */
function importsOf(source) {
  const found = []
  const add = (node, name) => found.push({ at: node.getStart(source), name: name && ts.isStringLiteralLike(name) ? name.text : undefined })
  const visit = (node) => {
    if (ts.isImportDeclaration(node)) { if (!node.importClause?.isTypeOnly) add(node, node.moduleSpecifier) }
    else if (ts.isExportDeclaration(node)) { if (node.moduleSpecifier && !node.isTypeOnly) add(node, node.moduleSpecifier) }
    else if (ts.isImportEqualsDeclaration(node)) { if (!node.isTypeOnly && ts.isExternalModuleReference(node.moduleReference)) add(node, node.moduleReference.expression) }
    else if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword) add(node, node.arguments[0])
    ts.forEachChild(node, visit)
  }
  visit(source)
  return found
}

/** Uses of a name that only Node has. The type checker tells them from a property, a type or a variable of that name. */
function nodeNamesIn(files) {
  const program = ts.createProgram(files, { allowJs: true, noResolve: true, noLib: true, types: [], jsx: ts.JsxEmit.Preserve, target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext })
  const checker = program.getTypeChecker()
  const found = []
  /** globalThis, or a variable that is only another name for it. */
  const isGlobal = (node) => ts.isIdentifier(node) && (/^(?:globalThis|window|self)$/.test(node.text) ||
    (checker.getSymbolAtLocation(node)?.declarations ?? []).some((d) => ts.isVariableDeclaration(d) && d.initializer && ts.isIdentifier(d.initializer) && /^(?:globalThis|window|self)$/.test(d.initializer.text)))
  for (const file of files) {
    const source = program.getSourceFile(file)
    const visit = (node) => {
      if (ts.isTypeNode(node)) return
      const parent = node.parent
      if (ts.isIdentifier(node) && NODE_ONLY.has(node.text)) {
        const ofGlobal = ts.isPropertyAccessExpression(parent) && parent.name === node && isGlobal(parent.expression)
        const isName = (ts.isPropertyAccessExpression(parent) && parent.name === node) || ((ts.isPropertyAssignment(parent) || ts.isMethodDeclaration(parent) || ts.isPropertyDeclaration(parent) || ts.isJsxAttribute(parent) || ts.isImportSpecifier(parent) || ts.isBindingElement(parent)) && (parent.name === node || parent.propertyName === node))
        // `{ process }` reads the variable, and its own symbol is the property.
        const symbol = ts.isShorthandPropertyAssignment(parent) ? checker.getShorthandAssignmentValueSymbol(parent) : checker.getSymbolAtLocation(node)
        if (ofGlobal || (!isName && !symbol?.declarations?.length)) found.push({ file, at: node.getStart(source), name: node.text })
      }
      if (ts.isElementAccessExpression(node) && isGlobal(node.expression) && ts.isStringLiteralLike(node.argumentExpression) && NODE_ONLY.has(node.argumentExpression.text)) found.push({ file, at: node.getStart(source), name: node.argumentExpression.text })
      ts.forEachChild(node, visit)
    }
    visit(source)
  }
  return found
}

/** One line for each reason why a panel would not load or run. `files` are the files that frames load. */
export function checkFrames(root) {
  const problems = []
  const cameFrom = new Map()
  const short = (file) => relative(root, file).replaceAll('\\', '/')
  const way = (file) => { const steps = []; for (let f = file; f; f = cameFrom.get(f)) steps.unshift(short(f)); return steps.join(' -> ') }
  const sources = new Map()
  const line = (file, at) => sources.get(file).getLineAndCharacterOfPosition(at).line + 1
  const queue = []
  const load = (file, from) => { if (!cameFrom.has(file)) { cameFrom.set(file, from); queue.push(file) } }
  const entries = entriesOf(JSON.parse(readFileSync(join(root, 'orca-plugin.json'), 'utf8')))
  if (!entries.length) problems.push('orca-plugin.json names no entry of a panel, so nothing was checked')
  for (const entry of entries) {
    const file = resolve(root, entry)
    if (!CODE.test(entry) || !existsSync(file)) problems.push(`${entry}: this check cannot read this entry`)
    else load(file, undefined)
  }
  for (let file = queue.shift(); file; file = queue.shift()) {
    if (!CODE.test(file)) continue
    const source = ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.ES2022, true)
    sources.set(file, source)
    for (const { at, name } of importsOf(source)) {
      const say = (what) => problems.push(`${short(file)}:${line(file, at)} ${what} (loaded by ${way(file)})`)
      if (name === undefined) say('imports a name that is only known at run time')
      else if (/^\.\.?\//.test(name)) {
        const next = fileOf(file, name)
        if (next) load(next, file)
        else say(`imports ${name}, which does not exist`)
      } else if (name.startsWith('node:') || BUILT_IN.has(name)) say(`imports ${name}, which only Node has`)
      else if (!GIVEN.has(name)) say(`imports ${name}, which Orca does not give to a panel`)
    }
  }
  const files = [...sources.keys()]
  for (const { file, at, name } of nodeNamesIn(files)) problems.push(`${short(file)}:${line(file, at)} uses ${name}, which only Node has (loaded by ${way(file)})`)
  return { problems, files: files.map(short) }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { problems, files } = checkFrames(resolve(process.argv[2] ?? fileURLToPath(new URL('..', import.meta.url))))
  for (const problem of problems) console.error(problem)
  if (problems.length) { console.error(`${problems.length} reason(s) why a panel would not load in Orca`); process.exit(1) }
  console.log(`check: the ${files.length} files that panels load need nothing from Node`)
}
