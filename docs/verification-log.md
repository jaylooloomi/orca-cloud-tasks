# 驗證紀錄

每次 L2 以上的驗證都寫在這裡。不記錄權杖、電子郵件、私人路徑或私人專案名稱。雲端任務編號只記前 8 碼。

## 2026-12-23 · 階段 0 補充實測（Windows 10，Orca 1.4.320，codex-cli 0.179.0）

### 事實 A：Codex 可以從 stdin 讀取任務文字
- 指令：`codex exec --cloud --json --skip-git-repo-check -`，任務文字經 stdin 傳入（不經 shell、不經命令列）。
- 任務內容含雙引號、反引號、`$(...)`、`%PATH%`、中文、換行。
- 結果：exit 0；`thread.started` 的 thread_id 前 8 碼 `6b2bdf8a`；最後回覆（`phase: final_answer`）含 `Linux`、本次隨機碼、以及原樣的特殊字元，沒有被展開。
- 花費：Codex 雲端 1 次（開發額度上限 3，已用 1）。
- 結論：Codex 送出採用「stdin 傳入任務文字」，不把任務文字放進命令列。

### 事實 B：Orca 終端機預設是 Windows PowerShell 5.1
- 證據：`orca terminal create --command 'echo $PSVersionTable.PSEdition'` 的輸出為 `Desktop`，`%COMSPEC%` 不被展開。
- 結論：`terminal.create` 的 `command` 會被輸入到 PowerShell 5.1。

### 事實 C：PowerShell 5.1 會破壞帶引號的任務文字
- 測試：`node script (Get-Content -Raw -LiteralPath '...prompt.txt') x`，提示含 `"`、反引號、`$(date)`、換行、中文。
- 結果：子程序收到的參數被拆開、引號遺失、還混入環境變數內容。
- 結論：**任務文字絕不放進終端機命令列。**

### 事實 D：啟動器模式可以原樣傳遞參數，且子程序仍有終端機（TTY）
- 做法：命令列只包含常數與路徑；啟動器（Node 腳本）從檔案讀取任務文字，用 `spawn(執行檔, [固定參數, 任務文字], { stdio: 'inherit' })` 啟動 CLI。
- 結果：子程序收到的參數與原文逐字元相同（含引號、反引號、`$()`、`%PATH%`、換行、中文）；`process.stdout.isTTY` 為 `true`。
- 結論：Claude（`claude --cloud`）與 Antigravity（`agy --remote-agent -i`）採用此啟動器模式。

### 事實 E：Codex 的 stdio 在 detached 子程序下會遺失（Windows）
- 測試（不會開雲端任務）：`codex exec --cloud --json --skip-git-repo-check -s workspace-write -`，此參數組合會被拒絕。
- 結果：`detached: true` 時 stderr 為空、約 300 ms 結束；`detached: false` 時 stderr 有真正錯誤訊息。
- 結論：Windows 上不使用 detached。

### 事實 F：Claude 與 Antigravity 的終端機畫面（啟動器模式，各 1 次實機）
- Claude：新空資料夾第一次執行會顯示 `Trust this folder?`（已在該空資料夾接受）。之後印出 `Created cloud session: …`、`View: https://claude.ai/code/session_…`、`Resume with: claude --teleport session_…`，CLI 隨即結束回到 shell 提示。**雲端任務的結果不會出現在終端機**。
- Antigravity：印出 `remote workspace`，執行中顯示 `Running command…`，完成後畫面出現命令輸出與隨機碼；但隨機碼也出現在使用者輸入的提示中，因此**無法只靠文字判定完成**。帳號名稱也顯示在畫面上（未記錄）。未印出對話 ID（只在 `/exit` 時印出）。
- 結論：
  - Claude：完成狀態不可見，維持 `unknown` 並附連結。
  - Antigravity：沒有可靠的完成訊號，維持 `unknown`（有終端機結束訊號時）或 `running`（CLI 仍在執行、尚無連結時）。兩者都不會是 `done`。
  - 偵測到信任提示時標為 `needs_input`，不代答（信任提示只在我建立的空資料夾中被接受）。

## 實機花費（開發額度上限：每家 3 個小任務）
| 服務 | 次數 | 結果 |
|---|---|---|
| Codex | 3 | 探測 1 次（成功）；smoke 第一次因事實 E 掛住（無法確定是否已建立雲端任務，保守計為已用）；smoke 第二次 PASS |
| Claude | 1 | 連結已建立；完成不可見（事實 F） |
| Antigravity | 1 | 回覆可見但完成不可判定（事實 F） |

Codex 已用盡開發額度，之後不再進行 Codex 實機測試；續問（`codex exec resume --cloud … -`，stdin 形式）尚未實機驗證。

## 2026-12-23 · L2 Codex（`npm run smoke -- --provider codex`，提供者層級，未經 Orca）
- 結果：**PASS**。狀態 `done`，雲端編號前綴 `6b2be4b2…`，回覆含本次隨機碼與 `Linux`。
- 範圍限制：此為提供者層級的實機測試，沒有經過 Orca 面板，所以不是 L3。
- 版本：Orca 1.4.320、codex-cli 0.179.0。
