// The person's settings, and whether Orca could read them. While another program holds their file, Orca
// answers with the defaults and no error. So the plugin keeps a mark of its own in that file: an answer
// that holds the mark was read from it, and says what the person wants, also when that is the defaults.
import { storedKeys, type KeyValue } from './store'

export type Values = Record<string, unknown>

/** The plugin's settings in Orca (`orca.settings`) or a fake in tests. */
export interface SettingsFile {
  get(): Promise<Values>
  set(key: string, value: number | boolean): Promise<void>
}

/** What the manifest says, and Orca answers while it cannot read the file. Anything else was read from it. */
export const DEFAULTS: Values = {
  maxLive: 2,
  codexEnabled: true,
  codexEnvironment: '',
  claudeEnabled: true,
  claudeAutoCheck: true,
  antigravityEnabled: true,
  notifications: true,
  retentionDays: 7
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
  /** How often somebody has set something, and how much of that the last answer that was read can hold. */
  private news = 0
  private newsRead = 0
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

  /**
   * What the person has set, as it was read now, or before in this run when nothing was set since. Undefined
   * when nobody knows.
   */
  async read(): Promise<Values | undefined> {
    return this.sure().catch(() => (this.setSince ? undefined : this.last))
  }

  /** For what is only shown. Never read, it is what Orca answers. */
  async known(): Promise<{ values: Values; sure: boolean }> {
    try {
      return { values: await this.sure(), sure: true }
    } catch {
      return { values: this.last ?? (await this.file.get()), sure: false }
    }
  }

  /** Writes one of the person's settings, and only after what they have set can be read: an unreadable file is never replaced. */
  async set(key: string, value: number | boolean): Promise<void> {
    // Same queue as sure(): a write cannot interleave with a read that is still running.
    const reading = this.chain.then(() => this.readFile())
    const writing = reading.then(() => this.file.set(key, value))
    this.chain = writing.catch(() => undefined)
    try {
      await reading
    } catch (err) {
      // The same refusal as sure(): an unreadable file is never written over.
      throw new SettingsError(String((err as Error)?.message ?? err))
    }
    return writing
  }

  /** Orca's news that a setting was written or taken back. False when it is only about the plugin's own mark. */
  changed(key: string): boolean {
    if (key === MARK) return false
    this.news++
    return true
  }

  /** So what Orca has now is what they want, whatever was lost before. */
  private get setSince(): boolean {
    return this.news !== this.newsRead
  }

  private async readFile(): Promise<Values> {
    const { news } = this
    let values = await this.file.get()
    if (!(MARK in values)) {
      // Only the keys this version knows count. A value left over from an older version does not make a file read.
      const wasRead = Object.entries(values).some(([key, value]) => key in DEFAULTS && value !== DEFAULTS[key])
      if (!wasRead && !this.setSince && (await this.wereMarked())) throw new Error('Orca cannot read the settings of this plugin, or has lost them')
      // Refused while Orca cannot read the file. It would write over a damaged one, which it takes for empty.
      await this.file.set(MARK, 1)
      values = await this.file.get()
      if (!(MARK in values)) throw new Error('Orca cannot read the settings of this plugin')
    }
    if (!(await this.wereMarked())) await this.storage.set(MARKED, true)
    this.marked = true
    this.newsRead = news
    return values
  }

  private async wereMarked(): Promise<boolean> {
    return this.marked || (await storedKeys(this.storage)).includes(MARKED)
  }
}
