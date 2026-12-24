// All texts the plugin shows, in English and Traditional Chinese. The panel follows Orca's language
// (zh* is Traditional Chinese) and tells the worker, which cannot read it. Text from a vendor is
// shown as received. The types make sure that no code lacks a text in either language.
import type { ErrorCode } from './core/service'
import { clip, type ProviderId, type ReasonCode, type TaskRecord, type TaskStatus } from './core/types'

export type Lang = 'en' | 'zh-TW'
type Both = readonly [en: string, zh: string]

export function langOf(locale: unknown): Lang {
  return typeof locale === 'string' && locale.toLowerCase().startsWith('zh') ? 'zh-TW' : 'en'
}

const pick = (lang: Lang, text: Both): string => text[lang === 'zh-TW' ? 1 : 0]

export const SERVICE_NAMES: Record<ProviderId, string> = { codex: 'Codex', claude: 'Claude', antigravity: 'Antigravity' }

const STATUS: Record<TaskStatus | 'queued', Both> = {
  pending: ['Draft', '草稿'],
  queued: ['Queued', '排隊中'],
  starting: ['Starting', '啟動中'],
  running: ['Running', '執行中'],
  needs_input: ['Needs you', '需要你處理'],
  // Not "done": the service said that its turn ended, not that the work is right.
  done: ['Turn finished', '本輪已結束'],
  failed: ['Failed', '失敗'],
  unknown: ['Unknown', '狀態不明']
}

export function statusText(lang: Lang, status: TaskStatus, queued = false): string {
  return pick(lang, STATUS[status === 'pending' && queued ? 'queued' : status] ?? STATUS.unknown)
}

const REASON: Record<ReasonCode, Both> = {
  created: ['Not sent yet.', '尚未送出。'],
  confirmed: ['Confirmed. The command-line tool is starting.', '已確認，正在啟動命令列工具。'],
  slot_free: ['A slot is free. The command-line tool is starting.', '已有空位，正在啟動命令列工具。'],
  follow_up: ['The follow-up is being sent.', '正在送出續問。'],
  node_missing: [
    'Node.js was not found on PATH. Nothing was sent. After you have installed it, start Orca again.',
    'PATH 上找不到 Node.js，沒有送出任何內容。安裝後請重新啟動 Orca。'
  ],
  cli_missing: [
    'The command-line tool of this service was not found on PATH. Nothing was sent. After you have installed it, start Orca again.',
    'PATH 上找不到這個服務的命令列工具，沒有送出任何內容。安裝後請重新啟動 Orca。'
  ],
  cli_shim: [
    'The command on PATH hands its arguments to a command shell, which is not safe for task text. Install the tool with its own installer. Nothing was sent.',
    'PATH 上的指令會把參數交給命令殼層處理，傳送任務內容不安全。請改用該工具的官方安裝程式安裝。沒有送出任何內容。'
  ],
  cli_start_failed: ['The command-line tool could not be started. Nothing was sent.', '無法啟動命令列工具，沒有送出任何內容。'],
  folder_missing: ['The workspace folder does not exist. Nothing was sent.', '工作區的資料夾不存在，沒有送出任何內容。'],
  unsafe_path: [
    'The path of your home folder has a character that cannot be passed on safely. Nothing was sent.',
    '家目錄的路徑含有無法安全傳遞的字元，沒有送出任何內容。'
  ],
  launch_failed: ['The task could not be started. Nothing was sent.', '無法啟動任務，沒有送出任何內容。'],
  launcher_silent: [
    'The task did not start in time, so it was withdrawn. Nothing was sent. If it has a terminal, that may show why. If a version manager installed Node.js (asdf, mise, nodenv, nvm), it needs a default version that also works outside the project.',
    '任務沒有及時啟動，已收回，沒有送出任何內容。若有終端機，原因可能顯示在那裡。若 Node.js 由版本管理工具安裝（asdf、mise、nodenv、nvm），需要設定在專案以外也有效的預設版本。'
  ],
  follow_up_not_sent: ['The follow-up could not be sent. The turn before it is unchanged.', '續問無法送出，前一輪的結果不受影響。'],
  launch_unclear: [
    'It is not known whether this was sent. It was not sent again. Look at the service before you send it again.',
    '無法確定是否已送出，沒有自動重送。再次送出前，請先到該服務確認。'
  ],
  restart_unconfirmed: [
    'Orca or the plugin stopped while this was being started. It was not sent again. Look at the service before you send it again.',
    '啟動途中 Orca 或外掛停止了，沒有自動重送。再次送出前，請先到該服務確認。'
  ],
  restart_unsent: [
    'Orca or the plugin stopped before the command-line tool got the text. Nothing was sent, and it was not sent again.',
    'Orca 或外掛在命令列工具取得內容前停止了，沒有送出任何內容，也沒有自動重送。'
  ],
  files_unusable: [
    'The folder that is stored for this task does not belong to it, or a link stands in its place, so this plugin does not use it. The cloud task is not affected: look at the service.',
    '這個任務所記錄的本機資料夾不屬於它，或已被換成連結，因此本外掛不使用該資料夾。雲端任務不受影響，請到該服務查看。'
  ],
  files_deleted: [
    'The files of this task on this computer have been deleted, so this plugin can no longer see how it goes on. Look at the service.',
    '這個任務在本機的檔案已被刪除，本外掛無法再得知進度，請到該服務查看。'
  ],
  terminal_asks: ['The command-line tool asks for something. Open its terminal and answer there.', '命令列工具需要你回應，請開啟終端機處理。'],
  cli_waits: [
    'The command-line tool has shown no cloud task for 90 seconds. It may be waiting for you: open its terminal.',
    '命令列工具已超過 90 秒沒有顯示雲端任務，可能正在等你操作，請開啟終端機查看。'
  ],
  cli_no_session: [
    'The command-line tool ended without showing a session. Look at claude.ai/code before you send it again.',
    '命令列工具結束了，但沒有顯示雲端工作階段。再次送出前，請先到 claude.ai/code 確認。'
  ],
  codex_running: ['Codex is working.', 'Codex 正在執行。'],
  codex_done: ['Codex finished this turn.', 'Codex 已完成這一輪。'],
  codex_refused: ['Codex refused to start this. Nothing was sent.', 'Codex 拒絕啟動，沒有送出任何內容。'],
  codex_turn_failed: ['Codex reported that this turn failed.', 'Codex 回報這一輪失敗。'],
  codex_outcome_unknown: [
    'Codex does not know whether the request went through. It was not sent again. Look at Codex before you send it again.',
    'Codex 無法確定請求是否成功，沒有自動重送。再次送出前，請先到 Codex 確認。'
  ],
  codex_ended_early: [
    'The local Codex command ended without saying that the turn finished. A cloud task may exist and may still be running. It was not sent again. Look at Codex before you send it again.',
    '本機的 Codex 指令結束了，但沒有回報本輪完成。雲端任務可能已建立，也可能仍在執行，沒有自動重送。再次送出前，請先到 Codex 確認。'
  ],
  codex_other_task: ['Codex answered for a different cloud task than this one.', 'Codex 回覆的是另一個雲端任務。'],
  claude_not_started: [
    'Claude Code uploaded nothing and started no cloud session. Nothing was sent. It uploads a repository only after you have answered Yes in its terminal.',
    'Claude Code 沒有上傳任何內容，也沒有建立雲端工作階段，任務沒有送出。你在終端機回答「Yes」之後，它才會上傳儲存庫。'
  ],
  claude_created: ['The cloud session was created and is checked from time to time.', '雲端工作階段已建立，會定時檢查進度。'],
  claude_working: ['Claude was still working at the last check.', '上次檢查時 Claude 仍在執行。'],
  claude_question: ['Claude waits for your answer. Give it in the browser.', 'Claude 正在等你回答，請在瀏覽器回覆。'],
  claude_turn_ended: ['Claude finished this turn.', 'Claude 已完成這一輪。'],
  claude_stopped: ['This turn was stopped or failed.', '這一輪已被停止或失敗。'],
  claude_turn_error: [
    'This turn of Claude has ended, and its last message looks like an error or a limit. Open the session in the browser.',
    'Claude 這一輪已結束，最後的訊息看起來像是錯誤或用量上限，請在瀏覽器開啟工作階段。'
  ],
  claude_unclear_end: [
    'A turn of Claude has ended without an answer to the newest message. Open the session in the browser.',
    'Claude 有一輪已結束，但最新的訊息還沒有回答，請在瀏覽器開啟工作階段。'
  ],
  claude_no_answer: [
    'The last turn of Claude ended without an answer. There are no more automatic checks. Open the session in the browser.',
    'Claude 最後一輪結束時沒有回答，不再自動檢查，請在瀏覽器開啟工作階段。'
  ],
  claude_unreadable: ['The session could not be read.', '無法讀取這個工作階段。'],
  claude_no_reader: [
    'The Claude command-line tool did not offer to read its sessions: it is signed out, or this plugin does not know its version. To sign in, use the account that started this task (claude auth login).',
    'Claude 命令列工具無法讀取工作階段：可能已登出，或本外掛不支援這個版本。若要登入，請使用啟動此任務的帳號（claude auth login）。'
  ],
  claude_check_slow: ['The check took longer than a minute and was ended.', '檢查超過一分鐘沒有結果，已中止。'],
  claude_checks_off: ['The session was started. Automatic checks are off.', '工作階段已啟動。自動檢查已關閉。'],
  claude_checks_over: [
    'All automatic checks were made, and none of them saw the end of this turn.',
    '自動檢查次數已用完，仍未看到這一輪結束。'
  ],
  agy_working: ['Antigravity is working.', 'Antigravity 正在執行。'],
  agy_question: ['Antigravity waits for your answer in the terminal.', 'Antigravity 正在終端機等你回答。'],
  agy_stopped: ['Antigravity has stopped. Open its terminal to see whether it is finished.', 'Antigravity 已停下來。請開啟終端機確認是否完成。'],
  agy_silent: ['There is no news from Antigravity. Open its terminal to see what it does.', '沒有收到 Antigravity 的狀態。請開啟終端機查看。'],
  agy_error: ['Antigravity reports an error. Open its terminal.', 'Antigravity 回報錯誤，請開啟終端機查看。'],
  agy_closed: [
    'The terminal no longer shows this conversation. The remote agent may still be working.',
    '終端機已不再顯示這段對話，遠端 agent 可能仍在執行。'
  ],
  agy_not_reopened: [
    'The conversation could not be opened again. Its new terminal shows why. What was sent before is not affected.',
    '無法重新開啟這段對話，原因請看新的終端機。先前送出的內容不受影響。'
  ]
}

/** `because` is the reason behind it, if there is one. */
export function reasonText(lang: Lang, code: ReasonCode, because?: ReasonCode): string {
  const text = pick(lang, REASON[code] ?? [`Noted by another version of this plugin: ${code}`, `由本外掛的其他版本記錄：${code}`])
  return because === undefined ? text : `${text} ${reasonText(lang, because)}`
}

/** After these the person can look themselves. */
const LOOK: ReadonlySet<ReasonCode> = new Set<ReasonCode>(['claude_unreadable', 'claude_no_reader', 'claude_check_slow', 'claude_checks_off', 'claude_checks_over'])

/** What to do next after a Claude check, or undefined. A check needs the files that a clean-up deletes. */
export function adviceText(lang: Lang, code: ReasonCode, canCheck: boolean): string | undefined {
  if (!LOOK.has(code)) return undefined
  return ui(lang, canCheck ? 'lookAgain' : 'filesGone')
}

const ERROR: Record<ErrorCode, Both> = {
  prompt_size: ['Write a task of 1 to 8000 characters.', '任務內容須為 1 到 8000 個字元。'],
  prompt_characters: ['The task holds a character that cannot be sent (NUL).', '任務內容含有無法傳送的字元（NUL）。'],
  prompt_is_session: [
    'This is only the address or id of a Claude session, and Claude would open that session instead of starting a task. Write what to do.',
    '內容只有 Claude 工作階段的網址或編號，Claude 會開啟該工作階段而不是建立任務。請寫出要做的事。'
  ],
  prompt_is_command: [
    'Antigravity runs text that starts with "/" or "!" as a command on this computer. Start with another character.',
    'Antigravity 會把「/」或「!」開頭的內容當成本機指令執行，請改用其他字元開頭。'
  ],
  not_found: ['This task no longer exists.', '這個任務已不存在。'],
  unknown_service: ['Choose a service.', '請選擇服務。'],
  service_disabled: ['This service is turned off in the plugin settings.', '這個服務已在外掛設定中關閉。'],
  no_workspace: ['Choose a workspace on this computer.', '請選擇這台電腦上的工作區。'],
  bad_environment: ['The Codex environment id in the plugin settings is not valid. Correct or clear it.', '外掛設定中的 Codex 環境 ID 格式不正確，請修正或清空。'],
  settings_changed: [
    'The settings have changed since you saw this. Look at it again, then confirm.',
    '設定在顯示之後已變更，請重新確認內容後再送出。'
  ],
  not_supported: ['This service has no follow-up here. Go on in the browser or the terminal.', '這個服務無法在此續問，請在瀏覽器或終端機繼續。'],
  not_done: ['A follow-up is possible once the turn has finished.', '本輪結束後才能續問。'],
  turn_changed: ['This task has had another follow-up since you saw it. Look at it before you send yours.', '這個任務在顯示之後已有另一則續問，請先查看再送出。'],
  task_changed: ['This task has changed since you saw it. Look at it again, then remove it.', '這個任務在顯示之後已有變化，請先查看再移除。'],
  busy: ['All slots are in use. Wait for a task to finish.', '執行名額已滿，請等其他任務結束。'],
  too_many: [
    'The list is full of tasks that are open or unknown. Remove some of them first.',
    '清單已滿，而且都是尚未結束或狀態不明的任務，請先移除一些。'
  ],
  storage_failed: ['Orca could not save this, so nothing was started.', 'Orca 無法儲存，因此沒有啟動任何任務。'],
  settings_unread: [
    'Orca cannot read the settings of this plugin, so nothing was sent. Try again in a moment. If it stays like this, change one of the settings. You can change it back afterwards.',
    'Orca 讀不到本外掛的設定，因此沒有送出任何內容。請稍後再試；若一直如此，請到外掛設定變更任一項設定，之後可以改回來。'
  ],
  launch_unsaved: [
    'It is not known whether this was sent: Orca could not save what came after the start. Wait for the list to show it, or look at the service, before you send it again.',
    '無法確定是否已送出：Orca 無法儲存啟動後的結果。再次送出前，請等清單更新，或先到該服務確認。'
  ],
  internal: ['Something went wrong in the plugin. Look at its log in Settings.', '外掛發生錯誤，請到設定查看記錄。']
}

export function errorText(lang: Lang, code: ErrorCode): string {
  return pick(lang, ERROR[code] ?? ERROR.internal)
}

const UI = {
  title: ['Cloud Tasks', '雲端任務'],
  unofficial: ['Unofficial. Not affiliated with Anthropic, OpenAI, Google or Stably.', '非官方外掛，與 Anthropic、OpenAI、Google、Stably 無隸屬關係。'],
  problem: ['That did not work', '無法完成'],
  loading: ['Loading tasks', '正在載入任務'],
  loadFailed: ['The tasks could not be loaded.', '無法載入任務。'],
  tryAgain: ['Try again', '重試'],
  settingsUnread: ['The settings of this plugin could not be read', '讀不到本外掛的設定'],
  settingsUnreadHelp: [
    'Until Orca can read them, nothing is sent, nothing is checked or deleted by itself, and you may get no notifications about tasks. What you see here about the settings can be the defaults or out of date. If it stays like this, change one of the settings. You can change it back afterwards.',
    '在 Orca 讀到設定之前，不會送出任務，也不會自動檢查或刪除，而且可能不會發出任務通知。這裡顯示的可能是預設值或較早的設定。若一直如此，請到外掛設定變更任一項設定，之後可以改回來。'
  ],
  newTask: ['New task', '新任務'],
  service: ['Service', '服務'],
  workspace: ['Workspace', '工作區'],
  loadingPlaces: ['Loading…', '讀取中…'],
  placesFailed: ['The workspaces could not be read.', '讀不到工作區。'],
  noWorkspaces: ['Open a workspace on this computer first.', '請先在這台電腦開啟一個工作區。'],
  allDisabled: ['All services are turned off in the plugin settings.', '所有服務都已在外掛設定中關閉。'],
  task: ['Task', '任務內容'],
  taskHint: ['What should the cloud agent do?', '要請雲端 agent 做什麼？'],
  review: ['Review', '下一步：確認'],
  beforeSending: ['Before it is sent', '送出前請確認'],
  goesTo: ['Goes to', '送往'],
  account: ['Account', '帳號'],
  codexAccount: [
    'Uses the quota of the Codex login of this computer (~/.codex), not of the Codex account that is selected in Orca.',
    '使用這台電腦預設的 Codex 登入（~/.codex）的額度，不是 Orca 裡選用的 Codex 帳號。'
  ],
  claudeAccount: [
    'Uses the quota of the Claude account that is selected in Orca when the task starts. A task that waits in the queue can start under another account than now.',
    '使用任務啟動當下 Orca 選用的 Claude 帳號的額度。排隊中的任務啟動時，帳號可能與現在不同。'
  ],
  agyAccount: ['Uses the quota of the account that agy is signed in to.', '使用 agy 所登入帳號的額度。'],
  codeAccess: ['Code', '程式碼'],
  codexEnvironment: ['Codex environment', 'Codex 環境'],
  codexReadOnly: ['None: the task is read-only', '未設定：任務為唯讀'],
  codexReadOnlyHelp: [
    'Codex can only answer; it cannot change files. To let it work on a project, create an environment at Codex and put its id into the settings of this plugin.',
    'Codex 只能回答，不能修改檔案。若要讓它處理專案，請先在 Codex 建立雲端環境，再把環境 ID 填入本外掛的設定。'
  ],
  codexNoCode: ['None. Codex does not get the files of this workspace.', '無。Codex 不會取得這個工作區的檔案。'],
  codexCode: ['The repositories of this environment, not the workspace above.', '使用這個環境設定的儲存庫，不是上方的工作區。'],
  codexInvalid: ['The id in the settings is not valid', '設定中的 ID 格式不正確'],
  claudeCode: [
    'Claude Code clones this repository from GitHub, without what you have not pushed. Or it uploads the repository from this computer: the history of all branches, and uncommitted changes to tracked files. Without a Git repository the session starts empty.',
    'Claude Code 會從 GitHub 複製這個儲存庫，不含尚未推送的內容；或從這台電腦上傳整個儲存庫，包含所有分支的歷史，以及已追蹤檔案的未提交變更。若不是 Git 儲存庫，則從空的環境開始。'
  ],
  agyCode: [
    'None. The remote agent does not get the files of this workspace; its terminal opens there.',
    '不會取得此工作區的檔案，只在此開啟終端機。'
  ],
  // Its changelog: since 1.5.26 both permission presets of remote agents go ahead; 1.5.14 added the plan mode.
  agyPermissions: [
    'Remote agents run commands in the cloud without asking. To see a plan first, set "Agent Mode" to plan in Antigravity (/config).',
    '遠端 agent 會在雲端直接執行指令，不會先詢問。若要先看計畫，請在 Antigravity 的 /config 將「Agent Mode」設為 plan。'
  ],
  noNode: [
    'Node.js was not found on the PATH that Orca gave this plugin. Without it this task cannot start. After you have installed it, start Orca again.',
    '在 Orca 提供給外掛的 PATH 上找不到 Node.js，這個任務無法啟動。安裝後請重新啟動 Orca。'
  ],
  noNodeHere: [
    'Node.js was not found on the PATH that Orca gave this plugin. If your terminal finds none either, the task cannot start: it is withdrawn after 90 seconds, and nothing is sent.',
    '在 Orca 提供給外掛的 PATH 上找不到 Node.js。若終端機也找不到，任務就無法啟動：90 秒後會收回，不會送出任何內容。'
  ],
  checksOn: ['Automatic; each check uses a little more quota.', '自動檢查，每次會多用一點額度。'],
  checksOff: ['Off. Only when you press "Check now".', '已關閉，只在你按「立即檢查」時進行。'],
  checks: ['Progress checks', '進度檢查'],
  confirm: ['Confirm and send', '確認送出'],
  discard: ['Discard', '捨棄'],
  emptyTitle: ['No tasks yet', '還沒有任務'],
  emptyBody: ['Choose a service, write a task and review it. Nothing is sent before you confirm.', '選擇服務、寫下任務並確認。確認之前不會送出任何內容。'],
  tasks: ['Tasks', '任務'],
  created: ['Created', '建立'],
  checked: ['Last check', '上次檢查'],
  nextCheck: ['Next check', '下次檢查'],
  checkNow: ['Check now', '立即檢查'],
  checking: ['Checking', '檢查中'],
  openBrowser: ['Open in browser', '在瀏覽器開啟'],
  openTerminal: ['Open terminal', '開啟終端機'],
  followUp: ['Follow up', '續問'],
  followUpLabel: ['Follow-up', '續問內容'],
  followUpNote: ['Starts a new turn and uses quota.', '會開始新的一輪，並使用額度。'],
  sendFollowUp: ['Send', '送出'],
  cancel: ['Cancel', '取消'],
  details: ['Details', '詳細內容'],
  hide: ['Hide details', '收合'],
  reply: ['Reply', '回覆'],
  replyNote: ['Text from the cloud. Nothing in it is run.', '來自雲端的文字，其中的內容不會被執行。'],
  fullTask: ['Full text of the task', '完整任務內容'],
  latestFollowUp: ['Latest follow-up', '最近一次續問'],
  writeAgain: ['Use this text again', '再次使用這段內容'],
  history: ['History', '歷程'],
  cloudId: ['Cloud id', '雲端編號'],
  copyToNew: ['Copy into a new task', '複製到新任務'],
  remove: ['Remove', '移除'],
  removeTitle: ['Remove this task from the list?', '要從清單移除這個任務嗎？'],
  removeLive: [
    'This does not stop the cloud task: it may keep running and use quota. Stop it in the browser or the terminal.',
    '這不會停止雲端任務，它可能繼續執行並使用額度。請到瀏覽器或終端機停止它。'
  ],
  removeCodex: [
    'This does not stop the cloud task: it may keep running and use quota. This plugin cannot open or stop Codex tasks: look for it in Codex itself.',
    '這不會停止雲端任務，它可能繼續執行並使用額度。本外掛無法開啟或停止 Codex 任務，請到 Codex 處理。'
  ],
  removeStarting: [
    'This tries to end the local Codex command. It is not certain whether the task was already sent: if it was, it keeps running and uses quota. Look at Codex.',
    '這會嘗試結束本機的 Codex 指令，但無法確定任務是否已經送出。若已送出，它會繼續執行並使用額度，請到 Codex 確認。'
  ],
  removeBody: ['Only the entry and the files on this computer are deleted.', '只會刪除這台電腦上的紀錄與檔案。'],
  removeConfirm: ['Remove from the list', '從清單移除'],
  terminalGone: ['The terminal is no longer there.', '終端機已不存在。'],
  resumed: ['The conversation is opening in a new terminal.', '正在新的終端機開啟這段對話。'],
  sawNothing: ['Nothing new.', '沒有新的變化。'],
  lookAgain: ['Press "Check now", or open the session in the browser.', '請按「立即檢查」，或在瀏覽器開啟工作階段。'],
  filesGone: [
    'Its files on this computer were deleted, so it can no longer be checked here. Open the session in the browser.',
    '這個任務在本機的檔案已刪除，無法再從這裡檢查。請在瀏覽器開啟工作階段。'
  ],
  goesOn: ['This takes longer than usual and goes on. The list will show the result.', '需要的時間比平常久，仍在進行中，結果會顯示在清單。']
} satisfies Record<string, Both>

export type UiKey = keyof typeof UI

export function ui(lang: Lang, key: UiKey): string {
  return pick(lang, UI[key])
}

/** Texts with numbers in them. */
export const counted = {
  live: (lang: Lang, live: number, max: number): string => pick(lang, [`${live} of ${max} running`, `執行中 ${live} / ${max}`]),
  turn: (lang: Lang, n: number): string => pick(lang, [`Turn ${n}`, `第 ${n} 輪`]),
  replyOfTurn: (lang: Lang, n: number): string => pick(lang, [`Reply to turn ${n}`, `第 ${n} 輪的回覆`]),
  hidden: (lang: Lang, n: number): string =>
    pick(lang, [
      `${n} on SSH hosts or in WSL ${n === 1 ? 'is' : 'are'} not listed: tasks start on this computer.`,
      `另有 ${n} 個位於 SSH 主機或 WSL，未列出：任務只能從這台電腦啟動。`
    ]),
  unreadable: (lang: Lang, n: number): string =>
    pick(lang, [
      `${n} stored ${n === 1 ? 'task has' : 'tasks have'} a form that this version cannot read. Nothing was deleted, but they are not in this list.`,
      `有 ${n} 個已儲存的任務無法由這個版本讀取，因此不在清單中，資料並未刪除。`
    ]),
  characters: (lang: Lang, n: number): string => pick(lang, [`${n} of 8000 characters`, `${n} / 8000 字元`])
}

/** Status bar item, command answer and notifications: drawn by the worker. */
export const worker = {
  bar: (lang: Lang, live: number, waiting: number): string =>
    waiting > 0
      ? pick(lang, [`Cloud ${live} · ${waiting} need${waiting === 1 ? 's' : ''} you`, `雲端 ${live} · ${waiting} 個需要你`])
      : pick(lang, [`Cloud ${live}`, `雲端 ${live}`]),
  /** For a place that does not name the plugin. */
  named: (lang: Lang, text: string): string => pick(lang, [`Cloud Tasks: ${text}`, `Cloud Tasks：${text}`]),
  summary: (lang: Lang, live: number, waiting: number, queued: number): string =>
    pick(lang, [
      `${live} running (${waiting} waiting for you), ${queued} queued. The list is in the Cloud Tasks panel.`,
      `執行中 ${live} 個（其中 ${waiting} 個需要你處理），排隊 ${queued} 個。清單在「Cloud Tasks」面板。`
    ]),
  notice: (lang: Lang, { provider, prompt, status, evidence }: TaskRecord): { title: string; body: string } => {
    const name = `Cloud Tasks · ${SERVICE_NAMES[provider]}`
    const task = clip(prompt.replace(/\s+/g, ' '), 120)
    const { code, because } = evidence.at(-1)!
    // The status alone would not say what to do, or would tell of the turn before.
    if (status === 'unknown' || code === 'follow_up_not_sent') {
      return { title: name, body: [reasonText(lang, code, because), adviceText(lang, code, true), task].filter(Boolean).join('\n') }
    }
    return { title: `${name}: ${statusText(lang, status)}`, body: task }
  }
}
