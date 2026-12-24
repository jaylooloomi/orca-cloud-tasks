// The person's settings, and whether Orca could read them. While another program holds their file, Orca
// answers with the defaults and no error. So the plugin keeps a mark of its own in that file: an answer
// that holds the mark was read from it, and says what the person wants, also when that is the defaults.
import { storedKeys, type KeyValue } from './store'

export type Values = Record<string, unknown>

/** The plugin's settings in Orca (`orca.settings`) or a fake in tests. */
export interface SettingsFile {
  get(): Promise<Values>
  set(key: string, value: number): Promise<void>
}

/** Not in the manifest, so Orca neither shows it to the person nor adds it to its answers. */
const MARK = 'format'
/** In the plugin's storage: the settings have been marked. When the mark is gone after that, they were lost. */
const MARKED = 'settings'

/** Orca could not read the person's settings, or has lost them. */
export class SettingsError extends Error {}

export class Settings {
  private last?: Values
  private marked = false
  /** Somebody has set something since. So what Orca has now is what they want, whatever was lost before. */
  private setSince = false
  private chain: Promise<unknown> = Promise.resolve()

  constructor(
    private readonly file: SettingsFile,
    private readonly storage: KeyValue
  ) {}

  /** What the person has set. Rejects when that is not certain: no reason to send, check or delete anything. */
  async sure(): Promise<Values> {
    // One at a time: to one that asked first, the mark that another has just set would look lost.
    const reading = this.chain.then(() => this.readFile())
    this.chain = reading.catch(() => undefined)
    try {
      return (this.last = await reading)
    } catch (err) {
      throw new SettingsError(String((err as Error)?.message ?? err))
    }
  }

  /** What the person has set, as it was read now or before in this run. Undefined when it never was. */
  async read(): Promise<Values | undefined> {
    return this.sure().catch(() => this.last)
  }

  /** For what is only shown. Never read, it is what Orca answers. */
  async known(): Promise<{ values: Values; sure: boolean }> {
    try {
      return { values: await this.sure(), sure: true }
    } catch {
      return { values: this.last ?? (await this.file.get()), sure: false }
    }
  }

  /** Orca's news that a setting was written or taken back. */
  changed(key: string): void {
    if (key !== MARK) this.setSince = true
  }

  private async readFile(): Promise<Values> {
    let values = await this.file.get()
    if (!(MARK in values)) {
      if (!this.setSince && (await this.wereMarked())) throw new Error('Orca cannot read the settings of this plugin, or has lost them')
      // Refused while Orca cannot read the file. It would write over a damaged one, which it takes for empty.
      await this.file.set(MARK, 1)
      values = await this.file.get()
      if (!(MARK in values)) throw new Error('Orca cannot read the settings of this plugin')
    }
    if (!(await this.wereMarked())) await this.storage.set(MARKED, true)
    this.marked = true
    this.setSince = false
    return values
  }

  private async wereMarked(): Promise<boolean> {
    return this.marked || (await storedKeys(this.storage)).includes(MARKED)
  }
}
