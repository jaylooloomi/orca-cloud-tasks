# Cloud Tasks for Orca：開發規劃

在 Orca 裡把任務送到 Claude、Codex、Antigravity 的**官方雲端**，並在同一個面板追蹤狀態、取回結果。

- 外掛代號：`cloud-tasks`（安裝後為 `jaylooloomi.cloud-tasks`）；授權 MIT；免費
- 非官方外掛，與 Anthropic、OpenAI、Google、Stably 無隸屬關係
- 驗證流程見 [VERIFICATION.md](VERIFICATION.md)

## 1. 已實測的事實（2026-12-23，Windows 10）

版本：Orca 1.4.320、codex-cli 0.179.0、Claude Code 2.1.357、agy 1.6.3。

| | Codex | Claude | Antigravity |
|---|---|---|---|
| 送出 | `codex exec --cloud --json` | `claude --cloud "<任務>"` | `agy --remote-agent -i "<任務>"` |
| 需要終端機 | 不用 | 要，否則 `--cloud requires an interactive terminal` | 要，`-p` 會報 `does not support --print yet` |
| 識別碼 | `thread.started.thread_id` | `https://claude.ai/code/session_…` | 對話 ID，離開時印出 |
| 完成訊號 | `turn.completed` 事件 | 終端機畫面 | 終端機畫面 |
| 續接 | `codex exec resume --cloud <id>`，已測 | `--teleport`，未測 | `--conversation=<id>`，已測 |
| 無效編號 | 非 0 結束，訊息說結果不明、勿自動重試 | 未測 | 未測 |

Codex 補充：
- 不指定環境時工作區唯讀；`-s workspace-write` 會被拒絕。要改檔案需用 `--env <ENV_ID>` 指定使用者自己建立的雲端環境（未測）。
- `resume` 會送出新的一輪，會消耗額度，**不能拿來輪詢狀態**。

## 2. 範圍

**v1.0 要做**
1. 側邊欄面板：選服務、選工作區、寫任務、送出、任務清單、詳細內容。
2. 狀態列顯示執行中數量；完成、失敗、需要回覆時通知。
3. 取得連結、編號、最後回覆；Codex 可續問。
4. 重開 Orca 或外掛程序重啟後，任務不遺失、不重送。
5. ~~給 agent 用的 MCP 工具~~：**已移出 v1.0**，理由見 §10.1。

**不做**：新增 Orca worker 類型、Run on 選項（擴充點尚未開放）；代為登入；自動合併 PR；自建伺服器；蒐集使用資料。

## 3. 架構

```
面板 (TSX) ──plugin.request──► worker (Node)
                                ├─ TaskStore   任務紀錄，唯一寫入者
                                ├─ Scheduler   同時執行上限、送出確認
                                └─ Provider 介面
                                     ├─ codex        子程序 + JSONL 檔
                                     ├─ claude       Orca 終端機 + 畫面解析
                                     └─ antigravity  Orca 終端機 + 畫面解析
```

Provider 介面：`detect()`、`start(task)`、`poll(task)`、`followUp?(task, text)`、`openTarget(task)`。每家獨立，一家解析失敗不影響其他家。

- **Codex**：子程序獨立執行，輸出寫入 `~/.orca-cloud-tasks/runs/`（外掛資料夾的路徑沒有文件化，見 §10.2）。worker 重啟後重讀檔案即可接回，不必重送。
- **Claude／Antigravity**：用 `terminal.create` 開終端機、`terminal.read` 讀輸出。終端機只執行固定命令（見 §10.3），純函式解析畫面，樣本存為測試資料。

## 4. 狀態

`pending`（待確認）→ `starting` → `running` → `needs_input`｜`done`｜`failed`｜`unknown`

鐵則：
1. **沒有明確完成訊號，不可標示完成。** 看不懂畫面、程序消失、讀取失敗，一律 `unknown`，並附連結讓使用者自己看。
2. **不自動重送。** 結果不明時重送可能產生兩份任務、兩份費用。
3. 每次狀態改變都記錄依據（哪個事件或哪段文字）。
4. 「不再追蹤」只移除本機紀錄，介面要寫明雲端任務可能仍在執行。

## 5. 安全與隱私

- 任務文字一律當資料：子程序用參數陣列，不經 shell。終端機只能收一行指令，因此任務內容不可直接拼進指令；須用經測試的跳脫方式或暫存檔。含 `"`、`` ` ``、`$()`、`%VAR%`、換行、中文的案例為必測。
- 不讀取、不儲存、不記錄任何權杖；登入交給各家 CLI。偵測到未登入只顯示提示。
- 遇到信任資料夾、登入、付費、條款提示：**不代答**，標為 `needs_input` 並開啟該終端機。
- 送出前顯示：哪家雲端、哪個資料夾或儲存庫、會消耗該帳號額度。
- agent 經由 MCP 送出的任務預設停在 `pending`，由使用者在面板按確認；可在設定關閉。
- 雲端回覆視為不可信內容，只顯示文字，不執行。
- 只申請用得到的權限：`workspace:read`、`terminal:send`、`terminal:read`、`workspace:write`（聚焦終端機）、`notifications:show`、`storage:own`、`settings:own`。未使用者在上架前移除。

## 5a. 實作決策（階段 1–5）

依據見 [verification-log.md](verification-log.md)。

1. **任務文字不進命令列。** Codex 經 stdin 傳入；Claude／Antigravity 把任務寫入一次性檔案，由 `launch.cjs` 讀取後以 `spawn` 參數陣列啟動 CLI。Orca 預設的 Windows 終端機是 PowerShell 5.1，已實測會破壞帶引號的參數。
2. **Windows 上 Codex 不用 detached 子程序**（detached 會遺失 stdio，已實測）。
3. **完成判定。** Codex：`turn.completed` 且有雲端編號才算 `done`；子程序結束但無完成事件為 `unknown` 或（無雲端編號）`failed`。Claude／Antigravity：v1 永不標示 `done`；畫面出現連結為 `unknown`（附連結），CLI 結束無連結為 `unknown`，執行中無連結為 `running`。
4. **連結。** Codex 的雲端頁面網址未經驗證，不顯示連結，只顯示編號。Claude 連結為 `https://claude.ai/code/session_…`（已實測）。
5. **重啟與重送。** 啟動前先存下輸出檔或終端機欄位；重啟後仍無這些欄位的 `starting` 任務標為 `unknown`，絕不重送。
6. **續問只支援 Codex**，且需任務為 `done`；使用 stdin 傳入續問內容（與 `resume --cloud` 的 stdin 形式未實機驗證）。
7. **Worker 計時器**只在有執行中任務時啟動（每 15 秒重讀），沒有任務時 worker 可以閒置。

## 10. 範圍與移出的功能

### 10.1 MCP 工具：移出 v1.0（2026-12-23）
- 清單的 `mcpServers` 欄位只有固定的 `command`／`args`／`env`；文件沒有說明 `command` 或 `args` 相對於外掛資料夾如何解析。
- 文件沒有說明 MCP 子程序如何取得外掛的 `storage:own`（`orca.storage` 只存在於 worker 內，儲存位置也未文件化）。
- 因此無法在文件化的行為下，讓 MCP 工具讀寫 worker 的任務紀錄。依規定不繞過 Orca。
- 重新考慮的條件：Orca 文件化上述兩點中任一點。

### 10.2 儲存位置
- 外掛資料夾的路徑未文件化；Codex 輸出與終端機啟動檔放在 `~/.orca-cloud-tasks/`（執行時計算，不在儲存庫中）。
- 任務紀錄本身存於 `orca.storage`（`storage:own`）。
- 一次性的任務檔在啟動器讀取後即刪除；若啟動器未執行，檔案會留在該資料夾。

### 10.3 終端機命令
- Claude／Antigravity 的命令為 `node '<launch.cjs>' '<prompt file>' <claude|antigravity>`，只含路徑與固定關鍵字。
- **需要 Node.js 在 PATH 上。** 這是對使用者的額外要求，README 會說明。

## 6. 設定

啟用的服務、同時執行上限（預設 2）、Codex 環境 ID、允許 agent 直接送出（預設關）、通知開關。

## 7. 階段與過關條件

| 階段 | 內容 | 過關條件 |
|---|---|---|
| 0 實測 | 三家 CLI 行為 | §1 完成 ✅ |
| 1 骨架 | 外掛骨架、TaskStore、狀態機、面板、`npm run verify` | L1 全過 |
| 2 Codex | 送出、追蹤、續問、重啟接回 | L1 + L2 Codex |
| 3 Claude | 終端機送出、解析連結與狀態 | L1 + L2 Claude |
| 4 Antigravity | 終端機送出、解析狀態 | L1 + L2 Antigravity |
| 5 MCP | agent 工具與確認流程 | L1 + 工具實測，或記錄移出理由 |
| 6 審查 | 未參與開發者做安全與程式碼審查 | 無未解決的高、中風險 |
| 7 發布 | README（英文、繁中）、圖示、封面、實際截圖、CHANGELOG | L4 全過 |
| 8 上架 | 標籤 `orca-plugin`、推送 `v1.0.0` | 目錄頁顯示已收錄，並可安裝 |

## 8. 風險

| 風險 | 對策 |
|---|---|
| CLI 改版，畫面格式改變 | 解析失敗只會變 `unknown`；樣本測試；README 列出已測版本 |
| 已上架版本不可更改 | 先過 L4 才推送版本標籤；修正一律發新版 |
| 只在 Windows 實測 | README 據實說明；CI 在三種系統跑 L1 |
| 額度消耗 | L2 每家每次最多 1 個小任務 |

## 9. 需要擁有者的事

- 核准外掛在本機以完整權限執行（Orca 會列出權限）。
- 選用：在各家雲端連結 GitHub、建立 Codex 環境，才能實測「改專案並開 PR」。未完成前，README 必須標示此流程未驗證。
