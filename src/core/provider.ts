// What every vendor provider must offer the TaskService. Providers never write the store;
// they return what should change and the service decides and records it.
import type { Evidence, ProviderId, TaskRecord, TaskStatus } from './types'

/** A status the provider has seen, with the signal it was based on. */
export interface Observation {
  status: TaskStatus
  source: string
  detail: string
  /** Fields to save with the status (reply text, link, error, process id ...). */
  patch?: Partial<TaskRecord>
}

export interface Provider {
  readonly id: ProviderId
  /** Codex can continue a finished task with a new turn; the others cannot in v1. */
  readonly supportsFollowUp: boolean
  /**
   * Pure. Fields saved before anything is launched, so that a crash after this point is seen
   * as "unknown, not resent" instead of "never started".
   */
  prepare(task: TaskRecord, turn: number): Partial<TaskRecord>
  /**
   * Starts the vendor CLI with the prompt. Throws only if nothing was started. Vendor-side
   * failures are reported later through observe(). Returns fields to save (process id ...).
   */
  launch(task: TaskRecord, prompt: string): Promise<Partial<TaskRecord>>
  /** Reads the current state, or undefined when nothing new is known. */
  observe(task: TaskRecord): Promise<Observation | undefined>
  /** Optional: calls back when a launched run ends, so the service can look at it at once. */
  onSettled?(listener: (taskId: string) => void): () => void
}

export function evidenceOf(source: string, detail: string): Omit<Evidence, 'at'> {
  return { source, detail }
}
