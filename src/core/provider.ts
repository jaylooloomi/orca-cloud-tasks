// What every vendor provider offers the TaskService. Providers never write the store: they return
// what should change, and the service decides and records it.
import type { Reason } from './state'
import type { ProviderId, TaskRecord, TaskStatus } from './types'

/** A status the provider has seen, with the reason and the fields to save. */
export interface Observation extends Reason {
  status: TaskStatus
  patch?: Partial<TaskRecord>
  /** An answer for the person who asked, and no more: what is known of the task says more, and stays. */
  aside?: true
}

/**
 * Thrown by launch(): the reason is shown to the person. `nothingStarted`: it is certain that no process and
 * no terminal was started, so nothing was sent, whatever withdraw() finds.
 */
export class LaunchError extends Error {
  constructor(readonly reason: Reason, readonly nothingStarted = false) {
    super(reason.detail ?? reason.code)
  }
}

export type OpenResult = 'focused' | 'resumed' | 'nothing'

export interface LookOptions {
  /** The person asked. */
  manual: boolean
  /** Nothing could be reported before this: the computer slept until then, or its clock was set. */
  awakeSince: number
  /**
   * Saves fields of this turn before the look goes on, for what must not be lost whatever comes next.
   * Rejects when they could not be saved.
   */
  save(patch: Partial<TaskRecord>): Promise<void>
}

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
  /** The task is removed, and withdraw() came too late. Ends what may still send its text, unseen. */
  abandon?(task: TaskRecord): void
  /** Reads the current state, or undefined when there is nothing new. */
  observe(task: TaskRecord, options: LookOptions): Promise<Observation | undefined>
  /** True for a task that is not live and has to be looked at all the time nevertheless. */
  watches?(task: TaskRecord): boolean
  /** True while the outcome is not known and only the files of this task let anybody ask for it. */
  needsFiles?(task: TaskRecord): boolean
  /** True while the CLI that holds this task's conversation may still be open (or cannot be shown to be closed). */
  busy?(task: TaskRecord): boolean
  /** Shows the task's terminal, or resumes the conversation in a new one. */
  open?(task: TaskRecord): Promise<{ result: OpenResult; patch?: Partial<TaskRecord> }>
}
