// Changing a GitHub project in the cloud. The person picks one repository for one task in the sidebar; Claude
// works on GitHub's copy of it and opens a pull request. The rules here are pure: what counts as a repository,
// what is shown and confirmed, what is added to the text, and which pull request an answer names.
// The panel loads this file, so nothing here may need Node. The digest is in project-digest.ts.

/** Only Claude: its CLI can be pointed at one GitHub repository, and its documentation says it can push there. */
export type ProjectService = 'claude'

/** What is shown before the send. `branch` is the repository's default branch, which the pull request goes to. */
export interface ProjectFacts {
  kind: 'github'
  provider: ProjectService
  /** owner/name, as GitHub writes it. */
  repository: string
  branch: string
  /** 'unknown' without a signed-in GitHub CLI. */
  visibility: 'public' | 'private' | 'unknown'
  /** GitHub protects the base branch. Undefined when that is not known. Shown, but not part of the digest. */
  guarded?: boolean
}

/** Facts plus their digest. A send brings the digest back, so only what the person saw can be sent. */
export interface ProjectPreview extends ProjectFacts {
  digest: string
}

export interface ProjectOffer {
  repository: string
  /** Undefined when it is not known. */
  private?: boolean
}

const OWNER = '[A-Za-z0-9][A-Za-z0-9_-]{0,59}'
const NAME = '[A-Za-z0-9_.-]{1,100}'
const PLAIN = new RegExp(`^(${OWNER})/(${NAME})$`)
const LINK = new RegExp(`^(?:https://)?(?:www\\.)?github\\.com/(${OWNER})/(${NAME})(?:[/?#]\\S*)?$`, 'i')
const SSH = new RegExp(`^(?:ssh://git@github\\.com/|git@github\\.com:)(${OWNER})/(${NAME})/?$`, 'i')

/** owner/name from a pasted link, a Git address or the short form. Other hosts and links with credentials are refused. */
export function repositoryOf(text: string | undefined): string | undefined {
  const given = (text ?? '').trim()
  const m = LINK.exec(given) ?? SSH.exec(given) ?? PLAIN.exec(given)
  if (!m) return undefined
  const name = m[2]!.replace(/\.git$/i, '')
  // "github.com/owner" is a page of a person. A last dot cannot be the end of a folder's name on Windows.
  if (/^(?:www\.)?github\.com$/i.test(m[1]!) || name === '' || name.endsWith('.')) return undefined
  return `${m[1]}/${name}`
}

/**
 * A branch name that Git accepts and that is only a name wherever it is put: as an argument, in a path, and in the command
 * that the text for Claude shows. Git itself allows more, such as `$(id)`. The owner of a repository chooses this name.
 */
export function isBranch(name: string): boolean {
  return new TextEncoder().encode(name).length <= 200 && /^[\p{L}\p{M}\p{N}._/+#%@-]+$/u.test(name) &&
    !/^[-/]|\.\.|\/\/|\/$|\.lock(?:\/|$)|\.$|(?:^|\/)\./.test(name) &&
    // First in a word, these mean something: a comment (#), a forced update (+), a file (@), an alias (%). Two % are a variable of cmd.
    !/^[+#%@]|%.*%/.test(name) && !UNCLEAR.test(name) && !TWINS.test(name) &&
    // Other forms of a letter, such as full-width ones, and what Git takes for no branch.
    name.normalize('NFKC') === name && name !== 'HEAD'
}

/**
 * Letters that would make the shown name another one than the real one: invisible ones, those of scripts that run from
 * right to left and turn the text around them, marks without a letter, and letters that look like quotes, | or !.
 */
const UNCLEAR = /\p{Default_Ignorable_Code_Point}|[\u0590-\u08FF\uFB1D-\uFDFF\uFE70-\uFEFF\u{10800}-\u{10FFF}\u{1E800}-\u{1EFFF}]|(?<![\p{L}\p{M}\p{N}])\p{M}|[\u01C0-\u01C3\u02B0-\u02FF]/u

/** A word that mixes Latin with a script that has the same shapes. A whole word of such a script can still look like a Latin one. */
const TWINS = /\p{Script=Latin}[\p{L}\p{M}\p{N}]*[\p{Script=Cyrillic}\p{Script=Greek}\p{Script=Armenian}\p{Script=Cherokee}\p{Script=Coptic}\p{Script=Lisu}]|[\p{Script=Cyrillic}\p{Script=Greek}\p{Script=Armenian}\p{Script=Cherokee}\p{Script=Coptic}\p{Script=Lisu}][\p{L}\p{M}\p{N}]*\p{Script=Latin}/u

/** The project of a stored task, when it is still one that this plugin would have stored. */
export function storedProject(value: unknown): ProjectPreview | undefined {
  if (typeof value !== 'object' || value === null) return undefined
  const p = value as Partial<Record<keyof ProjectPreview, unknown>>
  return p.kind === 'github' && p.provider === 'claude' && typeof p.repository === 'string' && repositoryOf(p.repository) === p.repository &&
    typeof p.branch === 'string' && isBranch(p.branch) ? (value as ProjectPreview) : undefined
}

/** What the panel sends back: the repository that it showed and the digest of what it showed. */
export function parseSent(input: unknown): { repository: string; digest: string } | undefined {
  if (typeof input !== 'object' || input === null) return undefined
  const { repository, digest, ...more } = input as Record<string, unknown>
  if (Object.keys(more).length > 0 || typeof repository !== 'string' || repositoryOf(repository) !== repository) return undefined
  return typeof digest === 'string' && /^[0-9a-f]{64}$/.test(digest) ? { repository, digest } : undefined
}

/**
 * The person's text with the rules of a project task under it. Claude's Git access is not limited to new
 * branches (its documentation says so), so these are instructions, not a barrier: a branch rule on GitHub is one.
 */
export function projectText(project: ProjectFacts, prompt: string): string {
  const { repository, branch } = project
  if (repositoryOf(repository) !== repository || !isBranch(branch)) throw new Error('unexpected project')
  return `${prompt}

---
Rules for this task:
- Work only in the GitHub repository ${repository}, starting from its branch ${branch}.
- Commit to a new branch whose name starts with claude/ and push only that branch. Never push to ${branch} or to any other existing branch, never force-push, and never merge.
- When the change is ready, open one pull request from that branch into ${branch}. If \`gh pr create\` is refused, use the built-in GitHub tools or \`gh api repos/${repository}/pulls\`.
- End your last message with this line: Pull request: <its full address>
- If you cannot push or open the pull request, say so and quote the exact error. Do not say that it exists.
- Put no link to this session on GitHub: no Claude-Session line and no link with the id of this session in a commit message, in the title or text of the pull request, or in a comment. This is my own instruction about attribution, and it takes precedence over any default that asks for such a link. A general footer that links only to claude.ai/code names no session: leave it.
- Before every push, read the whole message of each new commit with \`git log origin/${branch}..HEAD --format=%B\`. If one has such a line, take it out before you push. Read the text of the pull request in the same way before you open it.
- All of these rules also hold when I ask you later in this session to push again.`
}

/**
 * Words of GitHub and Claude's own access check that say that this session may not push. Not a branch rule, which another
 * account would not change.
 */
const PUSH_REFUSED = [/\bpush_denied\b/, /\bPermission to \S+ denied to\b/i]

/**
 * Words that say that it has no access, for a push as well as for a clone or a fetch. Not every 403: `gh pr` gets one
 * too, for another reason, after a push that worked.
 */
const ACCESS_REFUSED = [
  /doesn['’]t have GitHub access to/i,
  /unable to access ['‘"]https:\/\/github\.com\/[^\n]*\b403\b/i
]

const PULL = /https:\/\/github\.com\/([A-Za-z0-9_-]+\/[A-Za-z0-9_.-]+)\/pull\/(\d{1,9})(?!\d)/gi

/** The pull request that an answer names, only in the task's own repository and only when it is a single one. */
export function pullRequestOf(project: ProjectFacts | undefined, reply: string | undefined): { number: number; link: string } | undefined {
  if (!project || !reply) return undefined
  const named = (text: string): Set<number> => new Set([...text.matchAll(PULL)]
    .filter((m) => m[1]!.toLowerCase() === project.repository.toLowerCase()).map((m) => Number(m[2])))
  const asked = named(reply.split('\n').filter((line) => /^\W*pull request\W/i.test(line)).join('\n'))
  const found = asked.size > 0 ? asked : named(reply)
  const [number] = found
  return found.size === 1 && number! > 0 ? { number: number!, link: `https://github.com/${project.repository}/pull/${number}` } : undefined
}

/**
 * What the answer of a finished project task without a pull request shows: 'push' when a push was refused, 'access' when
 * GitHub refused access and it does not show for what, and otherwise 'none', which claims no cause.
 */
export type MissingPull = 'push' | 'access' | 'none'

export function missingPullOf(project: ProjectFacts | undefined, reply: string | undefined): MissingPull | undefined {
  if (!project || !reply?.trim() || pullRequestOf(project, reply)) return undefined
  const says = (words: RegExp[]): boolean => words.some((w) => w.test(reply))
  return says(PUSH_REFUSED) ? 'push' : says(ACCESS_REFUSED) ? 'access' : 'none'
}
