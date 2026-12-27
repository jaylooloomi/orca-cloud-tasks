// The panel <-> worker contract, declared once. Both src/panel.tsx and src/worker.ts include it.
// Failures are answers, not exceptions: Orca passes only its own error codes on to a panel.
import type { OpenResult } from './core/provider'
import type { ErrorCode } from './core/service'
import type { Reason } from './core/state'
import type { ProjectOffer, ProjectPreview } from './core/project'
import type { ProviderId } from './core/types'
import type { TaskDetail, TaskRow } from './core/view'
import type { AgentDraft } from './agent-draft'

export interface PanelState {
  /** Only an opaque reference. No draft body in task lists or events. */
  draftId?: string
  tasks: TaskRow[]
  /** Stored tasks that this version cannot read. */
  unreadable: number
  live: number
  maxLive: number
  enabled: Record<ProviderId, boolean>
  /** Codex environment setting: an id, or why there is none. Without one Codex cannot change files. */
  environment: { state: 'none' | 'invalid' | 'set'; id?: string }
  autoCheck: boolean
  /** Orca could read the settings. If not, these are the last ones that it read, or the defaults. */
  settingsRead: boolean
  /** The plugin finds Node.js, which starts every task. A terminal can have another PATH and find it nevertheless. */
  node: boolean
}

export interface WorkspaceRow {
  id: string
  name: string
  detail: string
}

export type Answer<T extends object = object> = ({ ok: true } & T) | { ok: false; code: ErrorCode }

declare module 'orca' {
  interface PluginRequests {
    /** `locale` is Orca's language: the worker cannot read it and uses it for notifications. */
    'tasks.list': { input: { locale: string }; output: PanelState }
    'tasks.get': { input: { id: string }; output: { task: TaskDetail | null } }
    'tasks.agentDraft': { input: { id: string }; output: { draft: (Omit<AgentDraft, 'returnRoute'> & { shareWith?: string }) | null } }
    'tasks.discardDraft': { input: { id: string }; output: Answer }
    /** An explicit press in the inline composer. Neither path nor cloud environment comes from the caller. */
    'tasks.dispatch': { input: { provider: string; prompt: string; key: string; shareWith?: string; project?: { repository: string; digest: string } }; output: Answer<{ id: string }> }
    /** The person's GitHub repositories, read when they open the picker. Not kept by the worker. */
    'projects.list': { output: Answer<{ source: 'gh' | 'workspaces'; projects: ProjectOffer[]; more: boolean }> }
    /** What GitHub says about one repository. Stores, sends and starts nothing. */
    'projects.preview': { input: { provider: string; repository: string }; output: Answer<{ preview: ProjectPreview }> }
    'tasks.receipt': { input: { key: string }; output: { id: string | null } }
    'tasks.create': { input: { provider: string; prompt: string; workspaceId: string; key: string }; output: Answer<{ id: string }> }
    /** `environment` is the Codex environment that the person saw. */
    'tasks.confirm': { input: { id: string; environment?: string }; output: Answer }
    'tasks.check': { input: { id: string }; output: Answer<{ seen: Reason | null }> }
    /** `after`: the number of turns that the person saw. A repeated request starts no second one. */
    'tasks.followUp': { input: { id: string; text: string; after: number }; output: Answer }
    'tasks.open': { input: { id: string }; output: Answer<{ result: OpenResult }> }
    /** Presses Esc in the task's own terminal, if the service has a running turn there. `sent`: the terminal accepted it. */
    'tasks.stop': { input: { id: string; after: number }; output: Answer<{ sent: boolean }> }
    /** Focus only. Do not resume a stopped session. */
    'tasks.focus': { input: { id: string; after: number }; output: Answer }
    /** `warned`: the person has read that the task may keep running. `draft`: they discard a draft, and were asked nothing. */
    'tasks.forget': { input: { id: string; warned?: boolean; draft?: boolean }; output: Answer }
    /** Workspaces on this computer. `hidden` counts the ones on SSH hosts or in WSL. */
    'workspaces.list': { output: { workspaces: WorkspaceRow[]; focusedId: string | null; hidden: number } }
  }
  interface PluginPanelEvents {
    /** Posted after any task changes, so the panel reads again instead of polling. */
    'tasks.changed': { live: number }
  }
}
