// Task text that a vendor CLI would not treat as a task. Checked before anything is stored.
import { MAX_PROMPT_CHARS, type ProviderId } from './types'

export type PromptProblem = 'prompt_size' | 'prompt_characters' | 'prompt_is_session' | 'prompt_is_command'

/** `claude --cloud=<value>` also accepts the id or address of an existing session and attaches to it. */
const CLAUDE_SESSION = /^(?:https?:\/\/)?(?:[a-z0-9-]+\.)*claude\.(?:ai|com)\/\S*$|^(?:session|cse)_[A-Za-z0-9_-]+$/i
/** `agy -i` runs text that starts like this as a CLI or shell command, on this computer. */
const AGY_COMMAND = /^[/!]/

/** The reason the text cannot be sent, or undefined when it is fine. `text` is already trimmed. */
export function promptProblem(provider: ProviderId, text: string): PromptProblem | undefined {
  if (text.length === 0 || text.length > MAX_PROMPT_CHARS) return 'prompt_size'
  if (text.includes('\0')) return 'prompt_characters'
  if (provider === 'claude' && CLAUDE_SESSION.test(text)) return 'prompt_is_session'
  if (provider === 'antigravity' && AGY_COMMAND.test(text)) return 'prompt_is_command'
  return undefined
}
