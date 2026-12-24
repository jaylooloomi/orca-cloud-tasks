// The messages that Claude Code writes itself, in Claude's name: when a limit, the login, the model or the API
// ends a turn. The transcript that we can read shows them exactly like an answer, so only their words tell.
//
// Sources: every text that goes to the functions for such messages in Claude Code 2.1.109 and 2.1.314, whose
// programs can be read, and what is worded anew in 2.1.357, whose texts can be read but not its code
// (docs/verification-log.md, fact W).
//
// Not in this list: what the server words, and what a later version words anew. Such a turn looks like an answer
// and is shown as finished, together with the text; the README says so.
//
// An answer can begin like one of these messages too. Its status is then unknown instead of finished, and the
// person reads the text. That is the cheaper mistake. Only a message that says itself that nothing goes on is
// taken as a failure.

/** What follows these words when the CLI writes them. In a sentence about them, other words follow. */
const STOP = String.raw`(?=$|[.:|]| [·∙])`
/** The name of a model, or of Claude itself: "Opus 5.6", "Claude Code". */
const NAME = String.raw`[A-Z][\w.]*(?: [\w.()]+){0,3}`

const API_ERROR = String.raw`API Error(?:$|:| \()`

const API = [
  API_ERROR,
  String.raw`Request timed out${STOP}`,
  String.raw`Connection error\.$`,
  'Repeated 529 Overloaded errors',
  String.raw`Server is temporarily limiting requests \(`,
  String.raw`${NAME} is experiencing high load(?:, please use /model |\. Switch to )`,
  'Gateway refused the request'
]

const LOGIN = [
  'Authentication error · ',
  String.raw`Failed to authenticate(?: through the broker)?[.:]`,
  String.raw`(?:Failed to refresh OAuth token|Could not refresh your login)(?::| because )`,
  String.raw`(?:Not logged in|(?:Anthropic profile )?[Ll]ogin expired|Invalid API key|Invalid auth token)${STOP}`,
  String.raw`OAuth token (?:(?:has been )?revoked|(?:has )?expired)${STOP}`,
  String.raw`Invalid (?:ANTHROPIC_CUSTOM_HEADERS|request header from the environment)${STOP}`,
  'Your ANTHROPIC_API_KEY belongs to a disabled organization',
  String.raw`Your organization has disabled (?:API key authentication|Claude subscription access for Claude Code)${STOP}`,
  String.raw`This organization has been disabled\.`,
  'Your account is on hold',
  'This session has no login that it can use',
  "Claude Code can['’]t use (?:your Claude subscription|the Anthropic Console sign-in)",
  "Claude Code isn['’]t included in your plan",
  String.raw`Claude Code didn['’]t send your claude\.ai login, because `,
  String.raw`Your organization doesn['’]t allow this network${STOP}`,
  String.raw`Claude Code did not send this request\.`,
  "Nothing was sent: this session can['’]t continue on",
  'No LLM gateway: ',
  '(?:AWS|Google Cloud) credentials expired or invalid',
  '(?:AWS|Google Cloud|Microsoft Foundry) authentication failed'
]

const MODEL = [
  String.raw`There['’]s an issue with the selected model \(`,
  String.raw`The model [^\n]{1,100} is not available on your [^\n]{1,40} deployment\.`,
  String.raw`${NAME} is currently unavailable\. Learn more: `,
  String.raw`${NAME} is not available with the ${NAME} plan\.`,
  String.raw`Auto mode is unavailable(?:${STOP}| —| for (?:your plan|this model))`,
  'Your model policy only allows ',
  'CLAUDE_CODE_NO_MODEL_FALLBACK is set',
  'The server routed this response to a model that is not in your organization'
]

const LIMITS = [
  String.raw`You['’]ve hit your (?:[^\n]{1,60} )?(?:limit|budget)`,
  String.raw`You['’]ve reached your (?:[\w.-]+ ){1,3}limit${STOP}`,
  String.raw`(?:[\w-]+ ){1,4}limit reached${STOP}`,
  "You['’]re out of (?:extra usage|usage credits)",
  String.raw`(?:Your organization|The organization you['’]re using) is out of usage credits(?: for Claude Code)?${STOP}`,
  String.raw`Your org is out of usage${STOP}`,
  "Your seat type doesn['’]t include (?:extra )?usage",
  String.raw`This service is disabled for your org${STOP}`,
  'Your usage allocation has been disabled by your admin',
  String.raw`Your group['’]s usage limit is set to \$0`,
  "This request exceeds your group['’]s budget",
  'Usage credits (?:are )?required for (?:this model|long context|1M context)',
  String.raw`${NAME} (?:requires|now uses) usage credits${STOP}`,
  String.raw`Credit balance (?:is )?too low${STOP}`
]

const SIZE = [
  String.raw`Prompt is too long${STOP}`,
  String.raw`Request too large(?:${STOP}| \(max | for the API['’]s )`,
  String.raw`Image was too large\.`,
  'An image in the conversation exceeds the dimension limit',
  String.raw`Image base64 size \(`,
  String.raw`\d+ images exceed the API limit`,
  'Unable to (?:resize|compress) image [—(]',
  String.raw`Image file is empty \(`,
  String.raw`PDF too large \(max `,
  String.raw`PDF is password protected\.`,
  String.raw`The PDF file was not valid${STOP}`,
  'Autocompact is thrashing'
]

const NO_ANSWER_CAME = [
  String.raw`The model(?:['’]s tool call could not be parsed| returned an empty response) \(retry also failed\)`,
  String.raw`${NAME}['’]s safeguards flagged `,
  String.raw`${NAME} can['’]t (?:help with this\. Start a new session|respond to (?:this|your last) message with )`,
  String.raw`Claude ended this conversation\.`
]

/** What a cloud session writes when it was restarted or did not start. */
const SESSION = [
  'This session restarted with no new message, and Claude ',
  "Claude couldn['’]t confirm that it could continue this session",
  "Claude['’]s questions got no answer, and in this mode ",
  "Your last message wasn['’]t answered, because this session restarted",
  'Timers that were pending when this session restarted ',
  String.raw`Claude Code didn['’]t start\.`,
  "This runner couldn['’]t (?:read|clone|use a folder) "
]

/** "What went wrong · what to do": most of the messages have this form, so one that is worded anew may have it too. */
const FORM = [String.raw`[^\n]{1,300} · (?:${API_ERROR}|(?:Please run|Run) /(?:login|status|usage-credits)|Sign in again)`]

const BEGINS = new RegExp(`^(?:${[API, LOGIN, MODEL, LIMITS, SIZE, NO_ANSWER_CAME, SESSION, FORM].flat().join('|')})`)
/** The longest of them are a refusal with its advice, and an API error with the answer of the server. */
const LONGEST = 2000
/** What the program around a cloud session writes when Claude Code has ended there. The end of a log follows. */
const CRASH = /^(?:Claude stopped unexpectedly\.|The session process (?:exited with code|failed to start|was terminated by signal|was stopped at the time limit)|Setup script failed with exit code )/
/** What a message adds when nothing goes on until the person writes again, or begins a new session. */
const OVER = [
  'Send a message to continue',
  'Please send it again',
  'You can try again by sending a new message or starting a new session',
  'Retrying will fail the same way until you fix',
  "Edit your environment['’]s setup script and start a new session",
  String.raw`Start a new session(?: \(or /clear\))? to continue`,
  "so a retry won['’]t help"
]
const FINAL = new RegExp(String.raw`^(?:Claude Code didn['’]t start|[^\n]{1,150} (?:${OVER.join('|')}))`)

/** Whether the last words of a turn are an error message of the CLI, as far as words can tell. */
export function isCliError(words: string): boolean {
  return (words.length <= LONGEST && BEGINS.test(words)) || CRASH.test(words)
}

/** Whether such a message says itself that nothing goes on. The others leave that open: an error or a limit can pass. */
export function isFinal(error: string): boolean {
  return FINAL.test(error)
}

/** What the CLI puts in the place of an answer, after an interrupted turn or where there was no text. */
export function isNoAnswer(words: string): boolean {
  return words === '' || words === 'No response requested.' || words === '(no content)'
}
