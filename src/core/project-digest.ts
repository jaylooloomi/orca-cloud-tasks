// Only for the worker: it needs Node, which a panel does not have.
import { createHash } from 'node:crypto'
import type { ProjectFacts, ProjectPreview } from './project'

export function digestOf({ kind, provider, repository, branch, visibility }: ProjectFacts): string {
  return createHash('sha256').update(JSON.stringify([kind, provider, repository, branch, visibility])).digest('hex')
}

export function withDigest(facts: ProjectFacts): ProjectPreview {
  return { ...facts, digest: digestOf(facts) }
}
