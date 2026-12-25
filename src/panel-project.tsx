// The sidebar's project choice. It is an explicit pick for one send: nothing is chosen for the person, and
// nothing stays after the send. The panel shows the facts that the worker checked; the worker checks them
// again before it sends or starts anything.
import { atom, Box, Button, plugin, read, set, Stack, Text } from 'orca'
import type { ProjectChoice, ProjectPreview, ProjectService } from './core/project'
import { ui, type Lang } from './i18n'
import type { PanelState, WorkspaceRow } from './protocol'

export interface ProjectShown {
  provider: ProjectService
  choice: ProjectChoice
  label: string
  preview: ProjectPreview
}

export const projectOpen = atom(false)
export const projectRepos = atom<WorkspaceRow[]>([])
export const projectMore = atom(0)
export const projectShown = atom<ProjectShown | null>(null)
export const savedIds = atom<PanelState['saved']>({})

/** Refusals that happen before anything is stored: the person may check again and send. */
export const PROJECT_REFUSALS: readonly string[] = [
  'project_not_supported', 'settings_changed', 'bad_environment', 'not_repository', 'no_commit',
  'detached_head', 'uncommitted_changes', 'git_missing', 'project_changed'
]

interface Offer {
  key: string
  label: string
  choice: ProjectChoice
}

/** What may be picked for this service: the saved environment, and for Claude the local repositories. */
export function offersFor(provider: ProjectService, saved: PanelState['saved'], repos: WorkspaceRow[], lang: Lang): Offer[] {
  const offers: Offer[] = []
  const environment = saved[provider]
  if (environment) {
    offers.push({ key: 'env', label: ui(lang, 'projectOffers') + ': ' + environment, choice: { kind: 'environment', provider, environment } })
  }
  if (provider === 'claude') {
    for (const repo of repos) offers.push({ key: 'repo-' + repo.id, label: ui(lang, 'projectRepository') + ': ' + repo.name, choice: { kind: 'repository', provider: 'claude', workspaceId: repo.id } })
  }
  return offers
}

function sameChoice(a: ProjectChoice, b: ProjectChoice): boolean {
  if (a.kind !== b.kind) return false
  return a.kind === 'environment' && b.kind === 'environment'
    ? a.provider === b.provider && a.environment === b.environment
    : a.kind === 'repository' && b.kind === 'repository' && a.workspaceId === b.workspaceId
}

/** Opens the choice. Local repositories are listed, and nothing is checked until the person picks one. */
export async function openProject(): Promise<void> {
  set(projectShown, null)
  set(projectOpen, true)
  try {
    const { workspaces, more } = await plugin.request('workspaces.list')
    set(projectRepos, workspaces)
    set(projectMore, more)
  } catch {
    set(projectRepos, [])
    set(projectMore, 0)
  }
}

export function closeProject(): void {
  set(projectOpen, false)
  set(projectShown, null)
}

/** Reads and checks one choice, and shows what would be sent. Nothing is sent or stored. A refusal is reported by its code. */
export async function previewChoice(provider: ProjectService, offer: Offer): Promise<string | undefined> {
  set(projectShown, null)
  const result = await plugin.request('tasks.projectPreview', { provider, choice: offer.choice })
  if (!result.ok) return String(result.code)
  set(projectShown, { provider, choice: offer.choice, label: offer.label, preview: result.preview })
  return undefined
}

function facts(lang: Lang, shown: ProjectShown): string[] {
  const t = (key: Parameters<typeof ui>[1]) => ui(lang, key)
  const p = shown.preview
  if (p.kind === 'environment') {
    return [t('projectEnvironment') + ': ' + (p.environment ?? ''), ...(p.provider === 'codex' ? [t('projectCodexNote')] : [])]
  }
  const lines = [p.github !== undefined ? t('projectGitHub') + ': ' + p.github : t('projectNoGitHub')]
  lines.push(t('projectBranch') + ': ' + (p.branch ?? ''), t('projectCommit') + ': ' + (p.commit ?? ''))
  lines.push(p.unpushed === undefined ? t('projectNoUpstream') : t('projectUnpushed') + ': ' + p.unpushed)
  lines.push(t('projectClean'), t('projectRoute'), t('projectAsk'))
  return lines
}

/** The section under the text box, for Codex and Claude. Shown only when the person has opened it. */
export function projectSection(lang: Lang, provider: ProjectService, busy: boolean, report: (code: string) => void) {
  const t = (key: Parameters<typeof ui>[1]) => ui(lang, key)
  if (!read(projectOpen)) {
    return (
      <Box direction="row" align="center" wrap gap="xs">
        <Button size="sm" variant="outline" icon="cloud" disabled={busy} onPress={() => void openProject()}>{t('projectToggle')}</Button>
      </Box>
    )
  }
  const offers = offersFor(provider, read(savedIds), read(projectRepos), lang)
  const shown = read(projectShown)
  const current = shown && shown.provider === provider ? shown : null
  return (
    <Stack gap="xs">
      <Text muted size="xs">{t('projectPick')}</Text>
      {offers.length === 0 ? <Text tone="warning" size="sm">{t('projectNone')}</Text> : null}
      {read(projectMore) > 0 ? <Text muted size="xs">{t('projectMore')} ({read(projectMore)})</Text> : null}
      <Box direction="row" align="center" wrap gap="xs">
        {offers.map((offer) => (
          <Button key={offer.key} size="sm" variant={current && sameChoice(current.choice, offer.choice) ? 'solid' : 'outline'} disabled={busy}
            onPress={() => void previewChoice(provider, offer).then((code) => { if (code !== undefined) report(code) })}>{offer.label}</Button>
        ))}
        <Button size="sm" variant="ghost" disabled={busy} onPress={closeProject}>{t('projectText')}</Button>
      </Box>
      {current ? (
        <Stack gap="xs">
          <Text size="sm">{t('projectShows')}</Text>
          {facts(lang, current).map((line) => <Text key={line} size="xs">{line}</Text>)}
        </Stack>
      ) : null}
    </Stack>
  )
}
