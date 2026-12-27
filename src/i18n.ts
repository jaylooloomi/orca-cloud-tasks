// All texts the plugin shows, in English and Traditional Chinese. The panel follows Orca's language
// (zh* is Traditional Chinese) and tells the worker, which cannot read it. Text from a vendor is
// shown as received. The types make sure that no code lacks a text in either language.
import { stoppedWithAnswer } from './core/agy-answer'
import type { ProviderId, ReasonCode, TaskRecord, TaskStatus } from './core/types'
import type { UnknownKind } from './core/unknown'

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

/** What is known about an unknown task. `other` keeps the plain Unknown. */
const WHY: Record<UnknownKind, Both> = {
  closed: ['Terminal closed', '終端機已關閉'],
  silent: ['No activity for a while', '很久沒有動靜'],
  unreadable: ['Result not readable', '無法讀取結果'],
  unsent: ['Not sure it was sent', '不確定是否已送出'],
  restart: ['Restarted before sending', '重新啟動前尚未送出'],
  error: ['Stopped with an error', '發生錯誤停止'],
  stopped_no_answer: ['Stopped, no answer found', '已停止，沒有取得答案'],
  followup_unsent: ['Follow-up not sent', '續問未送出'],
  unchecked: ['Not checked automatically', '沒有自動檢查'],
  still_working: ['Still working at the last check', '上次檢查時仍在執行'],
  waiting_answer: ['Was waiting for your answer when last seen', '上次看到時正在等你回答'],
  other: STATUS.unknown
}

/** The next step for an unknown task, or undefined when the plain status is all there is. */
const NEXT: Record<UnknownKind, Both | undefined> = {
  closed: ['Check its terminal or session. The plugin cannot tell whether the turn finished.', '請查看它的終端機或對話；外掛無法判斷這一輪是否已完成。'],
  silent: ['Check its terminal or session. The plugin has not sent anything again.', '請查看它的終端機或對話。外掛沒有重新送出任何內容。'],
  unreadable: ['Check the service page. The plugin could not read the result.', '請到服務網頁確認結果，外掛無法讀取。'],
  unsent: ['Check the service page first. Do not send it again.', '請先到服務網頁確認，不要重新送出。'],
  restart: ['Nothing was handed to the service. Whether to send it again is your choice.', '沒有交給服務。是否重新送出由你決定。'],
  error: ['Check its terminal or session. It stopped with an error, and the plugin cannot tell whether the work was done.', '請查看它的終端機或對話。它因錯誤停止，外掛無法判斷工作是否已完成。'],
  stopped_no_answer: ['Open its terminal to see what it did. The plugin cannot tell whether it finished.', '請開啟它的終端機，看它做了什麼。外掛無法判斷是否已完成。'],
  followup_unsent: ['Nothing was handed to the service. The turn before it is unchanged.', '沒有交給服務，前一輪的結果不受影響。'],
  unchecked: ['Automatic checks are off, so the plugin will not look again. Check the session yourself.', '自動檢查已關閉，外掛不會再查看。請自行到工作階段確認。'],
  // The plugin does not check again by itself: press check again, or open the session.
  still_working: ['The plugin does not check again by itself. Press Check now, or open the session.', '外掛不會自行再查。請按「立即檢查」，或打開這個工作階段。'],
  waiting_answer: ['Check it in the browser and answer if it still asks.', '請到瀏覽器查看，若仍在詢問就回答。'],
  other: undefined
}

export function statusText(lang: Lang, status: TaskStatus, queued = false, stoppedAnswer = false, why?: UnknownKind): string {
  // Only an Antigravity stop with its answer (core/agy-answer.ts). The stored status stays unknown.
  if (status === 'unknown' && stoppedAnswer) return pick(lang, ['Stopped, answer available', '已停止，有答案'])
  if (status === 'unknown' && why) return pick(lang, WHY[why])
  return pick(lang, STATUS[status === 'pending' && queued ? 'queued' : status] ?? STATUS.unknown)
}

export function unknownNext(lang: Lang, why: UnknownKind | undefined): string | undefined {
  const text = why ? NEXT[why] : undefined
  return text === undefined ? undefined : pick(lang, text)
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
  project_changed: [
    'The GitHub project is not as it was shown to you: its name, base branch or visibility changed. Nothing was sent. Pick it again and check it.',
    'GitHub 專案與你看到的不同：名稱、基底分支或公開狀態已改變，沒有送出任何內容。請重新選擇並核對。'
  ],
  project_branch: [
    'The base branch of the GitHub project now has a name that the plugin does not support. Nothing was sent. The README says which names work.',
    'GitHub 專案現在的基底分支名稱不受支援，沒有送出任何內容。可用的名稱請見 README。'
  ],
  project_unreadable: ['The project could not be read from GitHub. Nothing was sent.', '無法從 GitHub 讀取這個專案，沒有送出任何內容。'],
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
  claude_wants_upload: [
    'Claude asks to upload the project, so it cannot read it from GitHub with this account. Open its terminal and answer No. Then install the Claude GitHub App for this repository (github.com/apps/claude) and check that GitHub is connected to the Claude account you use here. This plugin does not answer for you.',
    'Claude 詢問是否上傳專案，表示它無法用這個帳號從 GitHub 讀取。請開啟終端機回答 No，再為這個專案安裝 Claude GitHub App（github.com/apps/claude），並確認 GitHub 連結的是你在這裡使用的 Claude 帳號。外掛不會替你回答。'
  ],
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
  codex_cut_off: [
    'The local run was cut off before Codex said anything. The cloud may or may not have received the task. It was not sent again. Look at Codex before you send it again.',
    '本機的執行在 Codex 回報任何內容前就被中斷了，雲端可能已收到任務，也可能沒有。沒有自動重送。再次送出前，請先到 Codex 確認。'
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
  agy_other_conversation: [
    'Antigravity ended in another conversation than the one that was continued. Open its terminal to see which one.',
    'Antigravity 結束時顯示的是另一個對話，不是續問的那個。請開啟終端機查看。'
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

const UI = {
  textOnly: ['Text only · no files', '只送文字 · 不傳專案'],
  pickProject: ['Change a GitHub project', '修改 GitHub 專案'],
  searchHint: ['Search or paste a link', '搜尋，或貼上 GitHub 連結'],
  searchProject: ['Search your projects or paste a link', '搜尋專案，或貼上 GitHub 連結'],
  noProject: ['No project', '不選專案'],
  changeProject: ['Change', '換一個'],
  readingProjects: ['Reading your GitHub projects…', '正在讀取你的 GitHub 專案…'],
  readingProject: ['Reading the project…', '正在讀取專案…'],
  projectOptional: ['Optional. Without a project, Claude only gets your text.', '可以不選。不選專案時，Claude 只會收到文字。'],
  listProjects: ['GitHub projects', 'GitHub 專案'],
  noList: ['The list could not be read', '無法讀取清單'],
  pasteInstead: ['Paste its GitHub link instead.', '請改貼 GitHub 連結。'],
  fromWorkspaces: ['GitHub CLI not signed in: only projects of your Orca workspaces are listed. You can paste a link.', 'GitHub CLI 未登入，只列出 Orca 工作區裡的專案。也可以貼上連結。'],
  partialProjects: ['Only your most recent projects are listed. For another one, paste its link.', '只列出最近更新的專案，其他專案請貼上連結。'],
  useLink: ['Use', '使用'],
  privateProject: ['Private', '私人'],
  publicProject: ['Public', '公開'],
  unknownInList: ['visibility unknown', '不知是否私人'],
  unknownProject: ['Private or public: unknown', '無法得知是否私人'],
  appNote: [
    'Claude pushes with its own GitHub connection: connect it at claude.ai/connect-github, or with /web-setup in Claude Code (in a company account, an admin may have to turn on Quick setup first). That GitHub account needs push rights here, and the project needs the Claude GitHub App. This plugin cannot check either one: the GitHub CLI on this computer says nothing about them.',
    'Claude 用它自己的 GitHub 連結推送：到 claude.ai/connect-github 連結，或在 Claude Code 執行 /web-setup（公司帳號可能要先由管理員開啟 Quick setup）。連結的 GitHub 帳號要有這個專案的推送權限，專案也要安裝 Claude GitHub App。外掛無法檢查這兩件事，這台電腦的 GitHub CLI 登入也不能證明。'
  ],
  afterNote: [
    'Afterwards, the cloud session may go on pushing fixes to its pull request. The pull request may end with a general “Generated by Claude Code” line.',
    '開 PR 之後，雲端工作階段可能會繼續推送修正到它的 PR。PR 結尾可能有一行通用的「Generated by Claude Code」。'
  ],
  connectOpen: ['Check Claude’s GitHub connection', '檢查 Claude 的 GitHub 連結'],
  appOpen: ['Check the GitHub App', '檢查 GitHub App'],
  asksNote: ['Its terminal may ask whether you trust the folder: it holds no project files. If it asks to upload, answer No.', '終端機可能會問是否信任資料夾，裡面沒有專案檔案。若問要不要上傳，請回答 No。'],
  sendProject: ['Send and open a PR', '送出並開 PR'],
  sendsProject: ['Only your text is sent', '只送出你的文字'],
  openPull: ['Open pull request', '開啟 PR'],
  noPull: [
    'No pull request, and the answer shows no refused access. Read the answer first. If the change is made, ask in the same cloud session to push it and open the pull request. Do not send a new task. This row does not follow what happens there.',
    '沒有 PR，回覆也沒有顯示是權限被拒。請先看回覆；如果已經改好，就在同一個雲端工作階段請 Claude 推送並開 PR，不要送出新任務。之後的進度不會顯示在這一列。'
  ],
  noPullAccess: [
    'No pull request: GitHub refused Claude access. Read the answer to see what was done. Connect GitHub at claude.ai/connect-github, or with /web-setup in Claude Code, with an account that may push to this project. Then ask in the same cloud session to go on. Do not send a new task. This row does not follow what happens there.',
    '沒有 PR：GitHub 拒絕了 Claude 的存取。做到哪裡請看回覆。請到 claude.ai/connect-github，或在 Claude Code 執行 /web-setup，連結有這個專案推送權限的 GitHub 帳號，再到同一個雲端工作階段請 Claude 繼續，不要送出新任務。之後的進度不會顯示在這一列。'
  ],
  noPullPush: [
    'No pull request: GitHub refused Claude’s push. Read the answer to see what was done. Connect GitHub at claude.ai/connect-github, or with /web-setup in Claude Code, with an account that may push to this project. Then ask in the same cloud session to go on. Do not send a new task. This row does not follow what happens there.',
    '沒有 PR：GitHub 拒絕了 Claude 的推送。做到哪裡請看回覆。請到 claude.ai/connect-github，或在 Claude Code 執行 /web-setup，連結有這個專案推送權限的 GitHub 帳號，再到同一個雲端工作階段請 Claude 繼續，不要送出新任務。之後的進度不會顯示在這一列。'
  ],
  noPullRow: ['No PR', '沒有 PR'],
  noPullAccessRow: ['No PR, access refused', '沒有 PR，存取被拒'],
  sessionOpen: ['Open the cloud session', '開啟雲端工作階段'],
  git_missing: ['Git was not found. Install it and start Orca again.', '找不到 Git，請安裝後重新啟動 Orca。'],
  project_not_supported: ['Only Claude can change a GitHub project from here.', '目前只有 Claude 能從這裡修改 GitHub 專案。'],
  project_not_found: ['GitHub shows no such project to this computer’s account.', '這台電腦登入的 GitHub 帳號看不到這個專案。'],
  project_read_only: ['The account of the GitHub CLI on this computer cannot push to this project.', '這台電腦的 GitHub CLI 登入帳號沒有這個專案的寫入權限。'],
  project_archived: ['This project is archived, so it cannot be changed.', '這個專案已封存，無法修改。'],
  project_branch: ['Base branch name not supported. Nothing was sent. The README says which names work.', '不支援這個基底分支的名稱，沒有送出。可用的名稱請見 README。'],
  project_unreadable: ['GitHub could not be read. Nothing was sent. Try again.', '無法讀取 GitHub，沒有送出任何內容，請再試一次。'],
  project_changed: ['The project changed since it was shown. Nothing was sent. Check it again.', '專案資料已改變，沒有送出，請重新核對。'],
  suggested: ['Agent draft · Source unverified. Review the text and service.', 'Agent 草稿來源未驗證，請核對服務與文字。'],
  shareFirst: ['Check this draft. The first reply may quote your edits and will be shared with chat', '請核對草稿。首輪回覆可能引用你的修改，將分享給原對話'],
  shareClaude: ['Only a verified first reply is shared. It may quote your edits. Chat', '只分享可核實的首輪回覆，可能包含你的修改。原對話'],
  shareStatus: ['Only status is shared with chat', '僅分享狀態給原對話'],
  waitingDraft: ['An Agent draft is waiting. Finish your current draft first.', '有一份 Agent 草稿，請先處理目前的內容。'],
  loadDraft: ['Load draft', '載入草稿'],
  discardDraft: ['Discard draft', '捨棄草稿'],
  noDraft: ['This draft is no longer available. Nothing was sent here.', '這份草稿已失效，本次未送出。'],
  staleDraft: ['Draft unavailable. Your edits are here. Check the task list before sending a new copy.', '原草稿已失效，已保留你的修改。請先核對清單，避免重複送出。'],
  draftCleared: ['Draft discarded. Nothing was sent.', '已捨棄草稿，未送出。'],
  pendingReceipt: ['Retry uses the previous request. Check the list first.', '重試會沿用上次送出編號，請先核對清單。'],
  separate: ['Start a separate draft', '改為另一筆草稿'],
  received: ['Found the previous task', '已查到上次任務'],
  pick: ['Select service', '選擇服務'],
  task: ['New task', '新任務'],
  prompt: ['What should the cloud agent do?', '想請雲端做什麼？'],
  send: ['Send to cloud', '派到雲端'],
  sending: ['Sending…', '送出中…'],
  submitted: ['Task added. See its status below.', '已加入清單，請查看下方狀態。'],
  continued: ['Follow-up added to the same task.', '已在同一筆任務續問。'],
  follow: ['Follow up', '續問這筆'],
  followLabel: ['Follow-up', '續問內容'],
  followSend: ['Ask Codex again', '續問 Codex'],
  followSendAgy: ['Send to Antigravity again', '再次續問 Antigravity'],
  closeCliFirst: ['To follow up here, close Antigravity in its terminal first.', '要在這裡續問，請先在終端機關閉 Antigravity。'],
  noConversationId: [
    'Antigravity did not print its conversation id when it closed, so follow-up is not offered here. Open its terminal to continue by hand.',
    'Antigravity 關閉時沒有顯示對話編號，這裡無法續問。請開啟終端機手動繼續。'
  ],
  claudeNoFollowUp: ['Claude cannot take a follow-up here. Continue in its session:', 'Claude 無法在此續問，請到該工作階段繼續：'],
  same: ['Same cloud task', '沿用原任務'],
  cancel: ['Cancel follow-up', '取消續問'],
  inspect: ['Open original terminal', '開啟原終端機'],
  gone: ['The original terminal is unavailable.', '原終端機已無法開啟。'],
  uncertain: ['Delivery is uncertain. Check the list before sending anything else.', '尚未確認是否送出，請先查看清單，避免重複派工。'],
  changed: ['This task has changed. Check the current status first.', '任務已更新，請先查看最新狀態。'],
  unavailable: ['Service unavailable. Check that it is enabled.', '服務無法使用，請確認已啟用。'],
  unsafe: ['A local terminal or an empty folder outside a project is unavailable. Nothing was sent.', '無法取得本機終端機或獨立空目錄，沒有送出。'],
  disabled: ['No cloud services are enabled.', '沒有已啟用的雲端服務。'],
  busy: ['All slots are in use. Try later.', '目前執行中的任務已滿，請稍後再試。'],
  invalid: ['Enter task text without CLI commands or session links.', '請輸入任務文字，避免使用命令或工作階段連結。'],
  agent: ['Return to the original chat for details or a follow-up.', '請回原對話查看內容或續問。'],
  legacy: ['Earlier version · status only. This task will not be sent again.', '舊版任務只顯示狀態，不會再送出。'],
  query: ['Only check the status of', '請只查這筆的狀態，不要重送'],
  notAgain: ['Do not send it again.', ''],
  refresh: ['Refresh list', '重新讀取清單'],
  restore: ['Restore draft', '帶回草稿'],
  keep: ['Keep your current draft first.', '請先保留或清空目前的草稿。'],
  restored: ['Draft restored. Nothing was sent.', '已帶回草稿，尚未送出。'],
  quota: ['Check now (uses quota)', '立即檢查（消耗額度）'],
  stop: ['Stop', '停止'],
  stopAsk: ['Stop this turn? Esc is sent once to its terminal. The status changes only when the plugin next sees that Antigravity has stopped.', '要停止這一輪嗎？會在它的終端機按一次 Esc。外掛下次看到 Antigravity 已停止時，狀態才會改變。'],
  stopConfirm: ['Confirm stop', '確認停止'],
  keepRunning: ['Keep running', '繼續執行'],
  stopRequested: ['Stop requested. The status changes when the plugin next sees that Antigravity has stopped.', '已要求停止。外掛下次看到 Antigravity 已停止時，狀態才會改變。'],
  stopInTerminal: ['Antigravity is waiting for an answer. Answer it or stop it in its terminal. The plugin does not send Esc here, because Esc would skip the question.', 'Antigravity 正在等你回答。請在它的終端機回答或停止；外掛在這裡不會按 Esc，因為 Esc 會跳過這個問題。'],
  stopNotSent: ['Not sent: the terminal does not show this task now, so nothing was typed.', '未送出：終端機目前看不到這個任務，因此沒有輸入任何內容。'],
  stopPage: ['Open the Claude page and stop it there. Only the owner can stop it there; closing this terminal does not.', '請開啟 Claude 頁面並在那裡停止。只有擁有者能在那裡停止；關閉這個終端機不會停止。'],
  stopOpen: ['Open the Claude page', '開啟 Claude 頁面'],
  stopOwner: ['This plugin cannot stop this service. Stop it on the service\'s own page. Closing a terminal does not stop it.', '本外掛無法停止這個服務。請到該服務的網頁停止。關閉終端機不會停止它。'],
  withdraw: ['Withdraw', '收回'],
  withdrawAsk: ['Withdraw this queued task? Nothing has been sent, so nothing is stopped in the cloud.', '要收回這個排隊中的任務嗎？尚未送出，雲端沒有任何東西會被停止。'],
  withdrawConfirm: ['Confirm withdraw', '確認收回'],
  check: ['Check now', '立即檢查'],
  unavailableDetail: ['Details unavailable. Reopen to retry.', '無法讀取詳情，請收合再展開。'],
  waitingReply: ['Reading details…', '讀取詳情中…'],
  agyStoppedAnswer: [
    'Stopped, answer available. The terminal does not confirm that the turn is finished.',
    '已停止，有回答可看。終端機無法確認這一輪是否已完成。'
  ],
  title: ['Cloud Tasks', '雲端任務'],
  loading: ['Loading tasks', '正在載入任務'],
  historyTasks: ['Tasks', '任務'],
  listTabs: ['Task lists', '任務清單'],
  statusFilter: ['Status', '狀態'],
  serviceFilter: ['Service', '服務'],
  filteredCount: ['{n} of {total}', '{total} 筆中的 {n} 筆'],
  batchFiltered: ['Batch actions apply only to the filtered matches.', '批次操作只處理符合目前篩選的任務。'],
  listEmpty: ['No tasks in this list', '這個清單沒有任務'],
  manageList: ['Organize', '整理'],
  allStatuses: ['All statuses', '全部狀態'],
  historyActive: ['In progress', '進行中'],
  historyAttention: ['Needs attention', '待處理'],
  historyEnded: ['Finished', '已結束'],
  historyFailed: ['Failed', '失敗'],
  anyService: ['All services', '全部服務'],
  resetList: ['Clear', '清除'],
  noMatches: ['No matching tasks', '沒有符合的任務'],
  archiveOne: ['Archive task', '封存這筆'],
  restoreOne: ['Restore task', '還原這筆'],
  archiveBatch: ['Archive finished', '封存已結束'],
  restoreBatch: ['Restore matches', '還原符合項目'],
  confirmArchive: ['Confirm archive', '確認封存'],
  archiveNote: ['Includes older matches. Moves rows only. You can restore them while retained.', '包含未展開的舊紀錄。只從清單收起，保留期間可還原。'],
  archiveUnknown: ['Archive unknown', '封存狀態不明'],
  agentStoppedAnswer: ['The answer is in the original chat.', '答案在原本的對話中。'],
  archiveCancel: ['Cancel', '取消'],
  archivedList: ['Archived', '已封存'],
  hiddenAttention: ['Hidden tasks needing attention', '未顯示的待處理任務'],
  earlier: ['Show more', '顯示更多'],
  previousPage: ['Previous', '上一頁'],
  nextPage: ['Next', '下一頁'],
  empty: ['No cloud tasks yet', '目前沒有雲端任務'],
  failedList: ['Unable to read tasks', '無法讀取任務'],
  stale: ['Not updated', '尚未更新'],
  fallback: ['Task', '任務'],
  waiting: ['Needs you', '待你確認'],
  answered: ['Replied', '已回覆'],
  delivering: ['Awaiting pickup', '待交付'],
  recover: ['Ask the original chat to read its Cloud Tasks inbox. Do not resend.', '請在原對話說「讀取雲端任務收件匣」。不用重新派工。'],
  ended: ['Turn ended', '本輪結束'],
  loadFailed: ['The tasks could not be loaded.', '無法載入任務。'],
  lookAgain: ['Check the session in the browser.', '請在瀏覽器查看工作階段。'],
  filesGone: [
    'Its files on this computer were deleted, so it can no longer be checked here. Open the session in the browser.',
    '這個任務在本機的檔案已刪除，無法再從這裡檢查。請在瀏覽器開啟工作階段。'
  ]
} satisfies Record<string, Both>

export function ui(lang: Lang, key: keyof typeof UI): string {
  return pick(lang, UI[key])
}

/** The picker, and what a project send does with the branch that it is about. */
export const project = {
  /** What the closed list holds. */
  choose: (lang: Lang, n: number): string => pick(lang, n ? [`Choose a project (${n})`, `選擇專案（${n}）`] : ['No projects', '沒有專案']),
  matches: (lang: Lang, n: number): string => pick(lang, n ? [`${n} match${n === 1 ? '' : 'es'}`, `${n} 個符合`] : ['No match', '找不到符合的專案']),
  enter: (lang: Lang, name: string): string => pick(lang, [`Press Enter to choose ${name}`, `按 Enter 選擇 ${name}`]),
  plan: (lang: Lang, branch: string): string =>
    pick(lang, [`New branch from ${branch}. Opens a pull request into ${branch}, does not merge.`, `從 ${branch} 開新分支，完成後開 PR 到 ${branch}，不會合併。`]),
  /** The rule not to push to the base branch is only text for Claude: its Git access is not limited to new branches. */
  unguarded: (lang: Lang, branch: string, known: boolean): string =>
    pick(lang, known
      ? [`GitHub does not protect ${branch}. Claude is told not to push to it, but only a branch rule on GitHub can prevent it.`, `GitHub 沒有保護 ${branch}。外掛會要求 Claude 不要推送到它，但只有 GitHub 的分支規則能真正阻止。`]
      : [`It is not known whether GitHub protects ${branch}. Claude is told not to push to it, but only a branch rule on GitHub can prevent it.`, `無法得知 GitHub 是否保護 ${branch}。外掛會要求 Claude 不要推送到它，但只有 GitHub 的分支規則能真正阻止。`])
}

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
  notice: (lang: Lang, record: TaskRecord): { title: string; body: string } => {
    const { provider, status, evidence } = record
    const name = `Cloud Tasks · ${SERVICE_NAMES[provider]}`
    const task = pick(lang, ['See the Cloud Tasks panel.', '請在「雲端任務」查看進度。'])
    const { code, because } = evidence.at(-1)!
    // The status alone would not say what to do, or would tell of the turn before.
    if (status === 'unknown' || code === 'follow_up_not_sent') {
      const answered = stoppedWithAnswer({ provider, status, reason: evidence.at(-1), reply: record.lastReply, replyTurn: record.replyTurn, turns: record.turns })
      return {
        title: answered ? `${name}: ${statusText(lang, 'unknown', false, true)}` : name,
        body: [reasonText(lang, code, because), adviceText(lang, code, true), task].filter(Boolean).join('\n')
      }
    }
    return { title: `${name}: ${statusText(lang, status)}`, body: task }
  }
}
