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

## 待辦（尚未驗證）
- Claude 與 Antigravity 的完成訊號是否可見於終端機畫面：未驗證。在證實前，兩家的完成狀態一律維持 `unknown`，並附上連結。
