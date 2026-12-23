// The panel <-> worker contract, declared once. Both src/panel.tsx and src/worker.ts read it.
export {}

export const PROVIDER_IDS = ['codex', 'claude', 'antigravity'] as const
export type ProviderId = (typeof PROVIDER_IDS)[number]

declare module 'orca' {
  interface PluginRequests {
    /** Every task record, newest first. */
    'tasks.list': { output: { tasks: unknown[]; maxLive: number } }
  }
  interface PluginPanelEvents {
    /** Posted after any task changes, so the panel re-reads instead of polling. */
    'tasks.changed': { count: number }
  }
}
