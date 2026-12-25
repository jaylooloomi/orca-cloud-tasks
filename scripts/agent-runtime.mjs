// Used only by the local agent command.
// Orca already transforms its worker's .ts imports. Plain Node needs two extra
// steps for our own sources: extensionless imports and parameter properties.
import { readFileSync } from 'node:fs'
import { registerHooks, stripTypeScriptTypes } from 'node:module'

const source = new URL('../src/', import.meta.url).href
registerHooks({
  resolve(specifier, context, next) {
    if (context.parentURL?.startsWith(source) && /^\.\.?\/[\w/-]+$/.test(specifier)) {
      const url = new URL(specifier + '.ts', context.parentURL).href
      if (url.startsWith(source)) return next(url, context)
    }
    return next(specifier, context)
  },
  load(url, context, next) {
    if (!url.startsWith(source) || !url.endsWith('.ts')) return next(url, context)
    const text = readFileSync(new URL(url), 'utf8')
    return {
      format: 'module',
      shortCircuit: true,
      source: stripTypeScriptTypes(text, { mode: 'transform', sourceUrl: url })
    }
  }
})
