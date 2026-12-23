// What every vendor provider offers the TaskService. Providers never write the store: they return
// what should change, and the service decides and records it.
import type { Reason } from './state'
import type { ProviderId, TaskRecord, TaskStatus } from './types'

/** A status the provider has seen, with the reason and the fields to save. */
export interface Observation extends Reason {
  status: TaskStatus
  patch?: Partial<TaskRecord>
}

/** Thrown by launch(): the reason is shown to the person. */
export class LaunchError extends Error {
  constructor(readonly reason: Reason) {
    super(reason.detail ?? reason.code)
  }
}

export type OpenResult = 'focused' | 'resumed' | 'nothing'

export interface Provider {
  readonly id: ProviderId
  /** Can send a new turn to a finished task. */
  readonly supportsFollowUp: boolean
  /** Pure. Fields saved in the same write that marks the turn as starting, before anything runs. */
  prepare(task: TaskRecord, turn: number): Partial<TaskRecord>
  /** Starts the vendor CLI once. Returns fields to save (terminal id). Throws LaunchError. */
  launch(task: TaskRecord, prompt: string): Promise<Partial<TaskRecord>>
  /**
   * Makes sure a turn that was not picked up yet never will be. True only if that proves the text
   * was not handed to the vendor CLI.
   */
  withdraw(task: TaskRecord): boolean
  /** Reads the current state, or undefined when there is nothing new. `manual`: the person asked. */
  observe(task: TaskRecord, options: { manual: boolean }): Promise<Observation | undefined>
  /** True while a finished task may still change by itself (its terminal session is open). */
  watchFinished?(task: TaskRecord): boolean
  /** Shows the task's terminal, or resumes the conversation in a new one. */
  open?(task: TaskRecord): Promise<{ result: OpenResult; patch?: Partial<TaskRecord> }>
}
