// UI strings. English and Traditional Chinese; the panel picks by Orca's locale (zh* -> zh-TW).
// Vendor text is never translated here: it is shown as received.

export type Lang = 'en' | 'zh-TW'

interface Strings {
  title: string
  unofficial: string
  runningCount: (running: number, max: number) => string
  noticeTitle: string
  newTask: string
  service: string
  folder: string
  folderPlaceholder: string
  terminalProviderNote: string
  prompt: string
  createDraft: string
  emptyTitle: string
  emptyBody: string
  turns: (n: number) => string
  cloudId: string
  confirmWarning: string
  confirm: string
  refresh: string
  openLink: string
  followUp: string
  followUpLabel: string
  sendFollowUp: string
  forget: string
}

const EN: Strings = {
  title: 'Cloud Tasks',
  unofficial: 'Unofficial. Not affiliated with Anthropic, OpenAI, Google or Stably.',
  runningCount: (running, max) => `${running} / ${max} running`,
  noticeTitle: 'Could not do that',
  newTask: 'New task',
  service: 'Cloud service',
  folder: 'Folder (Codex)',
  folderPlaceholder: 'Absolute path to a Git folder',
  terminalProviderNote: 'Claude and Antigravity open in a terminal of the focused workspace. Status may show as unknown.',
  prompt: 'Task',
  createDraft: 'Save as draft',
  emptyTitle: 'No tasks yet',
  emptyBody: 'Write a task, save it as a draft, then confirm it to send it to the cloud.',
  turns: (n) => `turn ${n}`,
  cloudId: 'Cloud id',
  confirmWarning: 'Confirming sends this task to the {provider} cloud and uses quota on your account.',
  confirm: 'Confirm and send',
  refresh: 'Check now',
  openLink: 'Open in browser',
  followUp: 'Follow up',
  followUpLabel: 'Follow-up message',
  sendFollowUp: 'Send follow-up',
  forget: 'Remove from list'
}

const ZH: Strings = {
  title: '雲端任務',
  unofficial: '非官方外掛，與 Anthropic、OpenAI、Google、Stably 無隸屬關係。',
  runningCount: (running, max) => `執行中 ${running} / ${max}`,
  noticeTitle: '無法完成',
  newTask: '新任務',
  service: '雲端服務',
  folder: '資料夾（Codex）',
  folderPlaceholder: 'Git 資料夾的完整路徑',
  terminalProviderNote: 'Claude 與 Antigravity 會在目前工作區的終端機中開啟。狀態可能顯示為未知。',
  prompt: '任務內容',
  createDraft: '存為草稿',
  emptyTitle: '還沒有任務',
  emptyBody: '寫好任務、存成草稿，再按確認送到雲端。',
  turns: (n) => `第 ${n} 輪`,
  cloudId: '雲端編號',
  confirmWarning: '確認後，任務會送到 {provider} 雲端，並使用你帳號的額度。',
  confirm: '確認送出',
  refresh: '立即檢查',
  openLink: '在瀏覽器開啟',
  followUp: '續問',
  followUpLabel: '續問內容',
  sendFollowUp: '送出續問',
  forget: '從清單移除'
}

export function strings(lang: Lang): Strings {
  return lang === 'zh-TW' ? ZH : EN
}

export function statusLabel(lang: Lang, status: string, queued: boolean): string {
  const en: Record<string, string> = {
    pending: queued ? 'Queued' : 'Draft',
    starting: 'Starting',
    running: 'Running',
    needs_input: 'Needs you',
    done: 'Done',
    failed: 'Failed',
    unknown: 'Unknown: check the link'
  }
  const zh: Record<string, string> = {
    pending: queued ? '排隊中' : '草稿',
    starting: '啟動中',
    running: '執行中',
    needs_input: '需要你處理',
    done: '已完成',
    failed: '失敗',
    unknown: '未知：請到連結確認'
  }
  return (lang === 'zh-TW' ? zh : en)[status] ?? status
}

const ERRORS: Record<string, { en: string; zh: string }> = {
  invalid_input: { en: 'Check the task text and folder, then try again.', zh: '請檢查任務內容與資料夾後再試。' },
  provider_unavailable: { en: 'This service is not available in this version.', zh: '此版本尚不支援這個服務。' },
  not_supported: { en: 'This service does not support that action.', zh: '這個服務不支援此操作。' },
  not_done: { en: 'Follow-up is only possible after the task is done.', zh: '任務完成後才能續問。' },
  busy: { en: 'All running slots are in use. Wait for one to finish.', zh: '執行名額已滿，請等待其他任務完成。' },
  not_found: { en: 'That task no longer exists.', zh: '找不到這個任務。' }
}

export function errorText(lang: Lang, code: string | undefined, fallback: string): string {
  const hit = code ? ERRORS[code] : undefined
  if (hit) return lang === 'zh-TW' ? hit.zh : hit.en
  return fallback
}
