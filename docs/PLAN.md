# Cloud Tasks for Orca：開發規劃

在 Orca 裡把任務送到 Claude、Codex、Antigravity 的**官方雲端**，並在同一個面板追蹤狀態、取回結果。

- 外掛代號：`cloud-tasks`（安裝後為 `jaylooloomi.cloud-tasks`）；授權 MIT；免費
- 非官方外掛，與 Anthropic、OpenAI、Google、Stably 無隸屬關係
- 驗證流程見 [VERIFICATION.md](VERIFICATION.md)，證據見 [verification-log.md](verification-log.md)

## 1. 已實測的事實（2026-12-23 至 24，Windows 10）

版本：Orca 1.4.320、codex-cli 0.179.0、Claude Code 2.1.357、agy 1.6.3。

| | Codex | Claude | Antigravity |
|---|---|---|---|
| 送出 | `codex exec --cloud --json --skip-git-repo-check -`，內容走 stdin | `claude --cloud=<任務>`，單一參數 | `agy --remote-agent -i=<任務>`，單一參數 |
| 需要終端機 | 不用 | 要，否則 `--cloud requires an interactive terminal` | 要，`-p` 會報 `does not support --print yet` |
| 識別碼 | `thread.started.thread_id` | `https://claude.ai/code/session_…` | 對話 ID，只在離開時印出（狀態資料中的 ID 不能用來續接） |
| 完成訊號 | `turn.completed` 事件 | 工作階段紀錄最新一列為 `[turn ended …]` | **沒有**。狀態資料的 `idle` 只表示停下來；提問、錯誤、取消之後也會出現 |
| 提問訊號 | 無 | 最新一列為 `[Claude calls AskUserQuestion …]` 或 `[Claude calls ExitPlanMode …]` | 畫面上有提問框，或狀態資料表示在等待允許 |
| 續接 | `codex exec resume --cloud --json --skip-git-repo-check <id> -` | 無法：`--cloud=<id>` 回答 `not enabled for your account` | `agy --remote-agent --conversation=<id>`，不送出任何內容 |
| 無效編號 | 結束碼 126，訊息說結果不明、勿自動重試 | 未測；程式把讀取錯誤視為 `unknown` | 未測 |

Codex 補充：
- 不指定環境時工作區唯讀；`-s workspace-write` 會被拒絕。要改檔案需用 `--env <ENV_ID>` 指定使用者自己建立的雲端環境（參數已實作並以假 CLI 測試；沒有可用的環境，未實機驗證）。
- `resume` 會送出新的一輪，會消耗額度，**不能拿來輪詢狀態**。
- 沒有 `--skip-git-repo-check` 時，在 Codex 未信任的資料夾會直接拒絕，新任務和續問都一樣。
- 從外掛自己的空資料夾啟動，不從專案啟動。Codex 的程式寫明，預設環境會在可行時使用目前的 GitHub 專案，而確認畫面寫的是不會取得工作區的檔案。

Claude 補充：
- 讀取紀錄的方法：以 `claude -p` 啟動一次最小的模型，只允許內建工具 `mcp__claude-code-remote__list_events`。每次約 4–6 秒、$0.0005–0.0008。
- 狀態**只**由程式解析該工具的原始結果決定，不看模型自己的回答。工作階段的內容每一行都有縮排，所以只有從第一欄開始的列才算數。

Antigravity 補充：
- `--settings` 只影響這一次執行。狀態列指令會收到 `agent_state`、`conversation_id` 等資料，也含有電子郵件，因此只記錄三個欄位。
- 若起始資料夾不在本次設定的 `trustedWorkspaces`，agy 會自行把它加進使用者已儲存的設定。所以固定從外掛自己的空資料夾啟動，並只在本次設定中信任它。

## 2. 範圍

**v1.0 要做**
1. 側邊欄面板：選服務、選工作區、寫任務、送出、任務清單、詳細內容。
2. 狀態列顯示執行中數量；結束、失敗、停下來、需要回覆時通知。
3. 取得編號、最後回覆；Claude 有瀏覽器連結；Codex 可續問；Antigravity 可重新開啟對話。
4. 重開 Orca 或外掛程序重啟後，任務不遺失、不重送。
5. ~~給 agent 用的 MCP 工具~~：**已移出 v1.0**，理由見 §10.1。

**不做**：新增 Orca worker 類型、Run on 選項（擴充點尚未開放）；代為登入；自動合併 PR；自建伺服器；蒐集使用資料；從面板停止雲端任務；代理伺服器（Orca 不會把設定交給外掛）；在 1.0.0 把 Antigravity 任務顯示為已結束。

## 3. 架構

```
面板 (TSX) ──plugin.request──► worker (Node)
                                ├─ TaskStore    任務紀錄，唯一寫入者
                                ├─ TaskService  規則：確認、排隊、啟動一次、追蹤、清理
                                └─ Provider 介面
                                     ├─ codex        背景啟動器 + JSONL 檔
                                     ├─ claude       Orca 終端機 + 工作階段紀錄
                                     └─ antigravity  Orca 終端機 + 狀態資料
```

Provider 介面：`prepare`、`launch`、`withdraw`、`observe`，以及選用的 `abandon`、`watches`、`open`。每家獨立，一家解析失敗不影響其他家。Provider 只回報看到什麼，由 TaskService 決定並儲存。

每一輪都有自己的資料夾 `~/.orca-cloud-tasks/runs/<任務>-<輪次>/`，內有啟動器 `run.cjs`、任務內容（取走後刪除）、啟動器的紀錄 `events.jsonl` 和輸出。狀態所依據的一切都在這裡，所以 worker 重啟後看到的和之前完全相同。

- **啟動器** `run.cjs` 負責找出真正的執行檔、取得任務內容、啟動 CLI 一次，並記錄程序編號與結束碼。原本規劃的 `detect()` 由它取代：在真正要啟動的環境裡找，比在 worker 裡找更準。
- **Codex**：worker 執行 `run.cjs detach`，它再以 detached 方式啟動自己，並自己開檔案。worker 結束後仍會繼續，也不會出現視窗。
- **Claude／Antigravity**：以 `terminal.create` 開終端機，只執行一行固定的指令（§10.3）。外掛不會在終端機輸入任何文字。

## 4. 狀態

`pending`（待確認）→ `starting` → `running` → `needs_input`｜`done`｜`failed`｜`unknown`

介面上 `done` 顯示為「本輪已結束」：這是服務自己回報的，不代表成果正確，也不保證背景工作已經結束。

鐵則：
1. **沒有明確完成訊號，不可標示完成。** 看不懂畫面、程序消失或被強制結束、讀取失敗，一律 `unknown`，並說明該到哪裡查看。Antigravity 沒有完成訊號，所以在 1.0.0 永遠不會是 `done`。
2. **`failed` 也需要依據**：能證明沒有送出，或服務自己回報失敗。Codex 沒有回報編號就結束時，只有它自己的拒絕訊息能證明沒有送出，其他情況是 `unknown`。
3. **不自動重送。** 結果不明時重送可能產生兩份任務、兩份費用。
4. 每次狀態改變都記錄依據（原因代碼，以及移除私人資料後的文字）。
5. 「移除」只刪除本機紀錄，介面要寫明雲端任務可能仍在執行。

## 5. 安全與隱私

- 真正的 CLI 會花費額度，所以只有外掛本身與 `npm run smoke -- --live` 能啟動它。測試與探測必須指定一個資料夾，其他位置的 CLI 一律拒絕（`src/providers/clis.ts`）。
- **專案資料夾裡的程式絕不代替 CLI 或 Node 執行。** 只在 PATH 的絕對路徑中尋找，啟動 Node 前先離開專案（§10.3），並要求 `cmd.exe` 不搜尋目前資料夾。
- 任務文字一律當資料：不經 shell。含 `"`、`` ` ``、`$()`、`%VAR%`、換行、中文，以及以 `-` 開頭的案例為必測。
- Claude／Antigravity 的 CLI 只能從參數取得內容，所以執行期間，這台電腦上的其他程式看得到。README 已說明不要寫入機密。
- 不讀取、不儲存、不記錄任何權杖；登入交給各家 CLI。偵測到未登入只顯示提示。
- 遇到信任資料夾、登入、付費、條款提示：**不代答**，標為 `needs_input`，由使用者開啟該終端機處理。
- **信任的範圍**：agy 只在該次執行中信任外掛自己的空資料夾，不寫入使用者的設定（執行前後逐位元組相同，見紀錄）。Codex 使用 `--skip-git-repo-check`，因為它也從這個空資料夾啟動，那裡不是 Git 儲存庫。除此之外不略過任何確認。
- 送出前顯示：哪家雲端、哪個工作區、會取得哪些程式碼、可以做什麼、使用哪個帳號的額度。
- 使用的帳號：Codex 是 `~/.codex` 的登入，因為 Orca 不會把選用的 Codex 帳號告訴外掛。Claude 是任務啟動當下 Orca 選用的帳號，之後的檢查也用同一個。Antigravity 是 agy 自己登入的帳號。不儲存、也不顯示帳號名稱。
- 畫面文字和錯誤訊息在儲存前先移除電子郵件、權杖和家目錄名稱，也不保留殼層的提示字元和畫面的最後一列，因為其中有使用者與電腦的名稱。
- 雲端回覆視為不可信內容，只顯示純文字，不執行，也不轉成連結。
- 檢查 Claude 時，內容可能含有對模型的指示，因此只允許一個唯讀工具，並在工具回傳後立刻結束 CLI。
- 只申請用得到的權限，由 `scripts/check-permissions.mjs` 檢查是否與程式碼相符：`storage:own`、`settings:own`、`workspace:read`、`workspace:write`（只用於顯示終端機）、`terminal:send`、`terminal:read`、`notifications:show`。

## 5a. 實作決策

依據見 [verification-log.md](verification-log.md)。標示「更正」者，取代較早的決策。

**啟動**

1. **任務文字不進 shell。** Codex 經 stdin 傳入。Claude／Antigravity 由啟動器以 `--cloud=<文字>`、`-i=<文字>` 的單一參數傳入，所以 `-` 開頭的內容不會變成選項（更正：原本是獨立參數，`--dangerously-skip-permissions` 之類的內容會被當成選項）。
2. **只送一次**（更正）：啟動器和外掛都以「獨占建立檔案 `taken`」取得任務內容，只有一方能成功。原本用改名，已實測在 Windows 上會有多方同時成功。外掛收回的內容也會留下這個檔案，所以太晚才執行的啟動指令不會送出任何內容。
3. **啟動 Node 前先離開專案**（更正）：終端機從專案開始，直接執行 `node` 可能會執行專案裡的檔案。不改用 Node 的完整路徑，因為 Volta 的 `node.exe` 即使以完整路徑呼叫，仍會經由 `cmd.exe` 執行專案裡的 `node.bat`（已實測）。
4. **CLI 只拿到 PATH 中的絕對路徑**：npm 安裝的 CLI 以 `#!/usr/bin/env node` 開頭，會用 PATH 再找一次 Node。
5. **Codex 以 detached 啟動器執行**（更正）：原本的結論是「Windows 上不用 detached」，因為交給它的檔案沒有輸出。但一般子程序會隨 worker 一起結束，任務就會中斷。改由 detached 啟動器自己開檔案，兩個問題都解決。detached 的動作由啟動器自己完成：PATH 上的 `node` 可能是版本管理工具的轉接程式，以 detached 啟動它會出現一個主控台視窗，關閉視窗就會中斷任務（實機測試時發生過）。
6. **`.cmd` 轉接檔**：解析出真正的執行檔直接啟動。無法解析時，Claude／Antigravity 拒絕並說明；Codex 的參數全是常數和檢查過的編號，可以經過 shell。
7. **路徑含有殼層會解讀的字元時，三家都拒絕啟動**，並指出是哪個字元。PowerShell 把彎引號也當成引號（已逐一實測所有字元）。
8. **找不到 Node 時**：Codex 由 worker 啟動，所以立刻失敗。Claude／Antigravity 在終端機啟動，那裡的 PATH 可能不同，所以只在確認畫面提醒；啟動器 90 秒內沒有出現，就收回內容，並說明找不到 Node。
9. **外掛不以儲存的程序編號結束任何程式**：電腦重開機後，那個編號可能屬於別的程式。移除還在啟動的 Codex 任務時，外掛寫入檔案 `stop`，由啟動器結束自己的 CLI。
10. **只在自己的資料夾寫入**：任務紀錄中的路徑只是資料，不在 `runs` 之下就不寫入。

**判斷狀態**

11. **Codex**：同時有 `turn.completed` 和雲端編號才是 `done`。
12. **Claude**：最新一列是一輪的結束，而且這一輪有回答，才是 `done`。最後訊息的開頭與 CLI 的錯誤、登入或用量上限訊息相同時，是 `unknown`，並顯示文字。沒有回答就結束時，先保留名額，至少 1 分鐘後再看一次，仍然如此才算確定，並通知使用者。讀取工具截短的回答，只有在緊接著一輪的結束時才算回答。
13. **Antigravity**：停下來是 `unknown`，文字為「已停下來，請開啟終端機確認是否完成」。要連續兩次看到才算，因為步驟之間實錄到 0.3 秒的 `idle`。回覆只在確定是同一段對話時讀取，而且只在回報停下來後的 12 秒內。`cloudId` 一旦設定就不再更換。
14. **沒有消息時有期限**：啟動中的任務 90 秒；執行中或需要處理的終端機任務，連續 90 秒沒有任何可說的，就變成 `unknown` 並釋出名額；Antigravity 顯示工作中卻 1 小時沒有新資料時也一樣。電腦睡眠的時間不算在內。
15. **是否仍在執行**：啟動器每 10 秒更新一次檔案 `alive`。只看程序編號不夠，因為 Windows 很快就會把編號給別的程式。舊的記號不立刻算結束，要再等 30 秒，因為電腦可能剛從睡眠中恢復；時鐘被調整時也依此判斷。
16. **重新開啟的對話不會變成失敗**：內容早已送出，打不開時是 `unknown`，並說明原因在新的終端機裡。
17. **重啟**：啟動前先存下新一輪的資料夾。重啟時仍為 `starting` 的任務改為 `unknown`，並收回尚未取走的內容，絕不重送；若啟動器其實已經執行，下一次讀取紀錄時會找回。沒有送出的續問不影響前一輪的結果。

**額度與確認**

18. **Claude 自動檢查**：建立後 1 分鐘開始，間隔為 1、1.5、2、3、4、6、8 分鐘，之後每 10 分鐘一次。24 次是每個任務的真正上限，手動檢查不會重新計算。連續 3 次讀不到時改為約每小時一次，仍算在 24 次內。次數在檢查**之前**先存檔，存不了就不檢查。
19. **確認的內容就是啟動的內容**：Codex 環境在確認時存進任務；設定已變更時要求重新確認。Claude 的帳號無法事先得知，所以確認畫面寫明會使用啟動當下 Orca 選用的帳號。
20. **會使用額度或刪除檔案的動作，要連續兩次讀到相同的設定**（間隔 2 秒）：Orca 讀不到設定檔時會回答預設值，而且不報錯。

**儲存**

21. **讀不到不等於沒有**：Orca 讀不到儲存檔時會回答「沒有任何鍵」。外掛先確認自己的 `format` 鍵寫得進去，也讀得回來，否則顯示錯誤並重試，不顯示「還沒有任務」。
22. **上限**：Orca 每個外掛的資料上限為 5 MiB，面板上限為 512 KiB。因此最多保留 100 個任務與 4 MiB，超過時先刪除最早結束或失敗的任務。狀態不明的任務絕不自動刪除；全都不能刪除時，不再接受新任務。
23. **移除**先寫入記號，再刪除紀錄與檔案，所以中途當機也不會復原或留下檔案。可能仍在執行的任務，必須先顯示警告才能移除，過時的卡片也一樣。
24. **存檔失敗**：啟動後的結果存不了時，下一次再試，並告訴使用者無法確定是否已送出，不說「沒有啟動」。

**其他**

25. **連結**：Codex 的雲端頁面網址未經驗證，只顯示編號。
26. **狀態列項目**讓 Orca 在外掛啟用期間保持 worker 執行，因此可以每 5 秒查看一次本機檔案。Orca 沒有讓外掛開啟自己面板的方法，所以按下它會顯示一則通知；只有一個任務在終端機等待回答時，直接顯示該終端機。
27. **環境**：Orca 只把一份固定清單中的環境變數交給 worker，不含代理伺服器設定、`CODEX_HOME` 和 `CLAUDE_CONFIG_DIR`。後者由終端機中的啟動器記錄，再用於檢查。smoke 使用同一份清單。Orca 也可能改用 Bun 執行 worker，已用模擬的 CLI 在 Bun 上跑過 worker。
28. **面板的等待時間**：Orca 等待 30 秒，但 worker 會繼續。因此逾時不顯示為失敗，結果會出現在清單。

## 6. 設定

| 代號 | 內容 | 預設 |
|---|---|---|
| `maxLive` | 同時執行上限（1–4） | 2 |
| `codexEnabled`、`claudeEnabled`、`antigravityEnabled` | 提供哪些服務。關閉 Claude 後也不再自動檢查 | 開 |
| `codexEnvironment` | Codex 環境 ID；空白為唯讀，格式不正確時拒絕啟動 | 空白 |
| `claudeAutoCheck` | 自動檢查 Claude 進度 | 開 |
| `notifications` | 通知 | 開 |
| `retentionDays` | 任務結束後，本機檔案保留天數（1–90） | 7 |

「允許 agent 直接送出」已隨 MCP 工具移除。清單的設定標題只能有一種語言，所以是英文。

## 7. 階段與過關條件

| 階段 | 內容 | 過關條件 | 現況 |
|---|---|---|---|
| 0 實測 | 三家 CLI 行為 | §1 完成 | 完成 |
| 1 骨架 | 外掛骨架、TaskStore、狀態機、面板、`npm run verify` | L1 全過 | 完成 |
| 2 Codex | 送出、追蹤、續問、重啟接回 | L1 + L2 Codex | L1 通過；L2 通過（新任務在 `fb1d072`，續問在 `8a36e53`）。之後的改動只以假 CLI 測試 |
| 3 Claude | 終端機送出、讀取工作階段紀錄 | L1 + L2 Claude | L1 通過；L2 在 `fb1d072` 通過，目前的程式尚待實機測試 |
| 4 Antigravity | 終端機送出、讀取狀態資料 | L1 + L2 Antigravity | L1 通過；L2 尚未通過，目前的程式尚待實機測試 |
| 5 MCP | agent 工具與確認流程 | L1 + 工具實測，或記錄移出理由 | 已移出，見 §10.1 |
| 6 審查 | 未參與開發者做安全與程式碼審查 | 無未解決的高、中風險 | 三次審查的發現都已修正，或依協調者決定寫入 README 的已知限制；對照表見 [reviews.md](reviews.md)。`6b22226` 之後的差異正在審查 |
| 7 發布 | README（英文、繁中）、圖示、封面、實際截圖、CHANGELOG | L4 全過 | 除截圖外完成；L3、L4 需擁有者核准載入 |
| 8 上架 | 標籤 `orca-plugin`、推送 `v1.0.0` | 目錄頁顯示已收錄，並可安裝 | 未開始，由擁有者決定 |

## 8. 風險

| 風險 | 對策 |
|---|---|
| CLI 改版，輸出格式改變 | 解析失敗只會變 `unknown`；以實錄樣本測試；README 列出已測版本 |
| Claude 的讀取工具被移除或改名 | 檢查前先核對工具清單，不符就不讀，顯示 `unknown` 與連結 |
| 雲端內容假冒完成標記 | 只接受從第一欄開始、完全符合已知格式的列；含假標記的樣本為必測 |
| 已上架版本不可更改 | 先過 L4 才推送版本標籤；修正一律發新版 |
| 只在 Windows 實測 | README 據實說明；CI 在三種系統跑 L1 |
| 額度消耗 | L2 每家每次最多 1 個小任務（Codex 另加 1 次續問） |

## 9. 需要擁有者的事

- 核准外掛在本機以完整權限執行（Orca 會列出權限），才能做 L3 與截圖。
- 發布：合併、標籤 `v1.0.0`、`orca-plugin` 主題。第一次上架前先決定名稱：Google Cloud 有同名產品 Cloud Tasks，而外掛代號上架後不能更改。
- 選用：在各家雲端連結 GitHub、建立 Codex 環境，才能實測「改專案並開 PR」。README 已標示此流程未驗證。

## 10. 範圍與移出的功能

### 10.1 MCP 工具：移出 v1.0（2026-12-23）
- 清單的 `mcpServers` 欄位只有固定的 `command`／`args`／`env`；文件沒有說明 `command` 或 `args` 相對於外掛資料夾如何解析。
- 文件沒有說明 MCP 子程序如何取得外掛的 `storage:own`（`orca.storage` 只存在於 worker 內）。
- 因此無法在文件化的行為下，讓 MCP 工具讀寫 worker 的任務紀錄。依規定不繞過 Orca。
- 重新考慮的條件：Orca 文件化上述兩點中任一點。

### 10.2 儲存位置
- 任務紀錄存於 `orca.storage`（`storage:own`），包含完整的任務內容和最後的回覆。解除安裝外掛時，Orca 會刪除它。
- 啟動檔與輸出放在 `~/.orca-cloud-tasks/`，因為外掛資料夾的路徑未文件化，而且更新外掛時會被取代。解除安裝後會留下，README 已說明要自己刪除。
- 任務內容的檔案：Claude／Antigravity 在啟動 CLI 前刪除，Codex 在結束後刪除。其餘檔案在任務結束 7 天後（可設定）或移除任務時刪除。
- 只刪除本外掛認得的任務的資料夾。開發版、安裝版和 `orca plugin check` 各有自己的任務清單，但共用這個資料夾，所以「刪除沒有任務使用的資料夾」會誤刪別人的。

### 10.3 終端機命令
只含路徑與固定文字，先到啟動器自己的資料夾，再啟動 Node：

- macOS、Linux：`/bin/sh -c 'cd "$1" && exec node run.cjs' sh '<資料夾>'`
- Windows：`C:/Windows/System32/WindowsPowerShell/v1.0/powershell.exe -NoProfile -Command "Set-Location -LiteralPath '<資料夾>' -ErrorAction Stop; [Environment]::CurrentDirectory = (Get-Location).ProviderPath; node '<run.cjs>'"`

Windows 的這一行在 PowerShell 5.1、cmd.exe、Git Bash 的意思都相同。`[Environment]::CurrentDirectory` 不可省略：`Set-Location` 不會改變 PowerShell 程序本身的資料夾，而 PATH 中像 `node_modules\.bin` 這樣的項目會從那裡尋找（已實測，專案裡的 `node.exe` 會被執行）。

**需要 Node.js 在 PATH 上**，三家都一樣。README 已說明。
