// Picking the GitHub project of a new Claude task. What is read here lives only in this panel's memory: the
// atoms have no name, so Orca does not store them, and closing the picker forgets them.
import { atom, Badge, Box, Button, env, IconButton, Input, plugin, read, Select, set, shell, Stack, Text } from 'orca'
import { repositoryOf, type ProjectOffer, type ProjectPreview } from './core/project'
import { langOf, project as projectText, ui, type Lang } from './i18n'

/** Where the person sees and changes which repositories the Claude GitHub App covers. */
const APP_PAGE = 'https://github.com/apps/claude/installations/new'
/** Where the person connects a GitHub account to their Claude account: the one that Claude pushes with. */
export const CONNECT_PAGE = 'https://claude.ai/connect-github'
/** Two lines of small text. The space is kept when there is no note, so that a note moves nothing. */
const NOTE_HEIGHT = 32
/** The search field, the list and the note. The closed picker takes the same space, so that opening it moves nothing. */
const PICKER_HEIGHT = 108
/** Fits one line of the list in a sidebar of 320 pixels. */
const LONGEST_NAME = 34

/** A name that is too long for the list keeps its start and its end. The card shows all of it. */
export const shortName = (name: string): string =>
  name.length <= LONGEST_NAME ? name : `${name.slice(0, 20)}…${name.slice(21 - LONGEST_NAME)}`

/** The names in the list. Two that would be shortened to the same text are shown in full, with places to break the line. */
export function listNames(names: readonly string[]): (name: string) => string {
  const seen = new Map<string, number>()
  for (const name of names) seen.set(shortName(name), (seen.get(shortName(name)) ?? 0) + 1)
  return (name) => (seen.get(shortName(name)) ?? 0) > 1 ? name.match(/.{1,30}/g)!.join('\u200b') : shortName(name)
}

const open = atom(false)
const offers = atom<{ source: 'gh' | 'workspaces'; projects: ProjectOffer[]; more: boolean } | null>(null)
const search = atom('')
const picked = atom<ProjectPreview | null>(null)
const reading = atom<'list' | 'project' | null>(null)
const problem = atom('')
/** An answer that comes after the person went on is dropped. */
let current = 0

const PROBLEMS = ['git_missing', 'project_not_supported', 'project_not_found', 'project_read_only', 'project_archived', 'project_branch', 'project_unreadable', 'project_changed'] as const
/** The text for a refusal that is about the project. Nothing was sent then. */
export function projectProblem(lang: Lang, code: string): string | undefined {
  const known = PROBLEMS.find((c) => c === code)
  return known && ui(lang, known)
}

export const projectOpen = (): boolean => read(open)
export const pickedProject = (): ProjectPreview | null => read(picked)

export function closeProject(): void {
  current++
  set(open, false)
  set(offers, null)
  set(search, '')
  set(picked, null)
  set(reading, null)
  set(problem, '')
}

async function openPicker(): Promise<void> {
  closeProject()
  const mine = current
  set(open, true)
  set(reading, 'list')
  const result = await plugin.request('projects.list').catch(() => ({ ok: false as const, code: 'internal' as const }))
  if (mine !== current) return
  set(reading, null)
  if (result.ok) set(offers, { source: result.source, projects: result.projects, more: result.more })
  else set(problem, projectProblem(langOf(env.locale), result.code) ?? ui(langOf(env.locale), 'project_unreadable'))
}

/** Reads one repository from GitHub and shows it. Also after a refusal, so that the person sees what is true now. */
export async function pickProject(repository: string, note = ''): Promise<void> {
  const mine = ++current
  set(open, true)
  set(picked, null)
  set(problem, note)
  set(reading, 'project')
  const result = await plugin.request('projects.preview', { provider: 'claude', repository }).catch(() => ({ ok: false as const, code: 'internal' as const }))
  if (mine !== current) return
  set(reading, null)
  if (result.ok) set(picked, result.preview)
  else set(problem, projectProblem(langOf(env.locale), result.code) ?? ui(langOf(env.locale), 'project_unreadable'))
}

export function projectPicker(lang: Lang, locked: boolean, touched: () => void) {
  const t = (key: Parameters<typeof ui>[1]) => ui(lang, key)
  const press = (work: () => void) => () => { touched(); work() }
  if (!read(open)) {
    return (
      <Box gap="xs" minHeight={PICKER_HEIGHT}>
        <Button size="sm" variant="outline" disabled={locked} onPress={press(() => void openPicker())}>{t('pickProject')}</Button>
        <Text muted size="xs">{t('projectOptional')}</Text>
      </Box>
    )
  }
  const project = read(picked)
  const note = read(problem) ? <Text tone="warning" size="sm">{read(problem)}</Text> : null
  if (project) {
    return (
      <Box background="muted" radius="md" padding="sm">
        <Stack gap="xs">
          <Box direction="row" align="center" gap="xs">
            <Box grow minWidth={0}><Text weight="medium" size="sm">{project.repository}</Text></Box>
            {project.visibility === 'unknown' ? null
              : <Box shrink={false}><Badge {...(project.visibility === 'private' ? { tone: 'warning' as const } : {})}>{t(project.visibility === 'private' ? 'privateProject' : 'publicProject')}</Badge></Box>}
          </Box>
          {project.visibility === 'unknown' ? <Text tone="warning" size="xs">{t('unknownProject')}</Text> : null}
          <Text size="sm">{projectText.plan(lang, project.branch)}</Text>
          {project.guarded === true ? null : <Text tone="warning" size="xs">{projectText.unguarded(lang, project.branch, project.guarded === false)}</Text>}
          <Text muted size="xs">{t('appNote')}</Text>
          <Text muted size="xs">{t('asksNote')}</Text>
          <Text muted size="xs">{t('afterNote')}</Text>
          {note}
          <Box direction="row" wrap gap="xs">
            <Button size="xs" variant="outline" disabled={locked} onPress={press(() => void openPicker())}>{t('changeProject')}</Button>
            <Button size="xs" variant="ghost" disabled={locked} onPress={() => void shell?.openExternal(CONNECT_PAGE)}>{t('connectOpen')}</Button>
            <Button size="xs" variant="ghost" disabled={locked} onPress={() => void shell?.openExternal(APP_PAGE)}>{t('appOpen')}</Button>
            <Button size="xs" variant="ghost" disabled={locked} onPress={press(closeProject)}>{t('noProject')}</Button>
          </Box>
        </Stack>
      </Box>
    )
  }
  const text = read(search)
  const typed = text.trim().toLowerCase()
  const known = read(offers)
  const matches = (known?.projects ?? []).filter((p) => p.repository.toLowerCase().includes(typed))
  // A link, or a full name that is not in the list.
  const given = repositoryOf(text)
  const pasted = given && !matches.some((p) => p.repository.toLowerCase() === given.toLowerCase()) ? given : undefined
  const busy = locked || read(reading) === 'project'
  // Only for what was typed: Enter in an empty field chooses nothing.
  const only = !typed ? undefined : pasted ?? (matches.length === 1 ? matches[0]!.repository : undefined)
  const choose = (repository: string): void => { if (!busy) { touched(); void pickProject(repository) } }
  // What the closed list says: its content, or why it has none.
  const holds = read(reading) ? t(read(reading) === 'list' ? 'readingProjects' : 'readingProject')
    : pasted ? `${t('useLink')} ${shortName(pasted)}`
    : !known ? t('noList')
    : typed ? projectText.matches(lang, matches.length)
    : projectText.choose(lang, matches.length)
  const more = known?.source === 'workspaces' ? t('fromWorkspaces') : known?.more ? t('partialProjects') : ''
  const hint = read(problem) ? <Text tone="warning" size="xs">{read(problem)}</Text>
    : <Text muted size="xs">{only && !read(reading) ? projectText.enter(lang, shortName(only)) : more || (known && typed && !matches.length ? t('pasteInstead') : '')}</Text>
  const nameOf = listNames([...(known?.projects ?? []).map((p) => p.repository), ...(pasted ? [pasted] : [])])
  // Unknown is said, so that nobody takes it for public.
  const seenBy = (hidden?: boolean): string => hidden === undefined ? ` · ${t('unknownInList')}` : hidden ? ` · ${t('privateProject')}` : ''
  return (
    <Box gap="xs" minHeight={PICKER_HEIGHT}>
      <Box direction="row" align="center" gap="xs">
        <Box grow minWidth={0}>
          <Input label={t('searchProject')} labelHidden type="search" placeholder={t('searchHint')} value={text} maxLength={300} disabled={busy}
            onChange={(value: string) => { touched(); set(search, value); set(problem, '') }}
            onSubmit={() => { if (only) choose(only) }} />
        </Box>
        <Box shrink={false}><IconButton icon="close" label={t('noProject')} disabled={locked} onPress={press(closeProject)} /></Box>
      </Box>
      {/* Orca's Select is the one control that floats over the rest of the panel. Choosing in it only opens the card. */}
      <Select label={t('listProjects')} labelHidden value="" placeholder={holds} disabled={busy || !(pasted || matches.length)}
        options={[
          ...(pasted ? [{ value: pasted, label: `${t('useLink')} ${nameOf(pasted)}${seenBy()}` }] : []),
          ...matches.map((p) => ({ value: p.repository, label: nameOf(p.repository) + seenBy(p.private) }))
        ]}
        onChange={choose} />
      <Box height={NOTE_HEIGHT} scroll="y">{hint}</Box>
    </Box>
  )
}
