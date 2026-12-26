# Cloud Tasks 工具探索與派工規劃

[English README](../README.md) · [繁體中文](../README.zh-TW.md) · [目前的命令](../README.zh-TW.md#原對話的命令)

**現行規則 · 2026-12-26**　1.1.0 提供十一項 MCP 工具。只要有相應的 MCP 存取權或可執行[已安裝的命令](../scripts/agent.mjs)，本機 Agent 或 Bot 便能在明確交辦時直接派工。由呼叫端判斷意圖，無法鑑別所有轉傳訊息。僅允許受信任的本機程式使用。各客戶端是否能自動取得工具，分開驗收。見[驗證紀錄](verification-log.md)。

**1.1.1 修正 Windows 上的 Antigravity。** Orca 的啟動器把 `ORCA_CLI_COMMAND` 設為單純的 `orca` 名稱，1.1.0 因此以 `unverified_install` 拒絕所有 MCP 呼叫。1.1.1 遇到這個名稱時，改用外掛自己的租約中記錄的 CLI 路徑，並套用原本對絕對路徑的所有檢查；其他相對或不明的值，以及與租約不同的絕對路徑，仍然拒絕。以替身工具測試過，尚未做 Antigravity 的實機測試。

原對話中斷後用 `cloud_inbox` 查詢待交付清單，再逐筆讀取，接下結果才呼叫 `cloud_ack`。看到自動提醒不能再次派工。詳見[回傳方式與限制](DELIVERY.md)。

### 實作與部署

- [啟動器](../scripts/pin-mcp.mjs)把入口檔案雜湊固定在 manifest 和選用技能，啟動時只從本機租約取得位置。修改 [MCP 程式](../scripts/mcp-server.mjs)後執行 `node scripts/pin-mcp.mjs` 並檢視兩處差異。不可執行目前專案下的同名檔案。
- 工具呼叫先核對本機正式安裝、原生會話、隨附 CLI 和目錄內容雜湊。Orca 的 `mcp list` 只列工作區開關數量。若僅開放指定工作區或設有排除項目，這一版無法證明目前工作區獲准，因此拒絕工具呼叫。保留原設定，側欄仍可用。
- 新對話先試 `cloud_capabilities`。出現 `missing_orca_context` 時，若回應附有 `command`，在同一對話的 shell 執行一次該命令，即外掛安裝目錄內 [run.mjs](../skills/orca-cloud-tasks/scripts/run.mjs) 的同一操作。外掛不安裝任何技能。該 shell 若沒有 Orca 會話，命令會再次回報 `missing_orca_context`，改用側欄。不得補造環境變數或代按送出。
- **Codex 的 MCP 環境（1.3.1 實測，Codex 0.179.0）。** Codex 啟動 stdio 伺服器時只保留一份白名單、`env_vars` 列出的變數名稱，以及設定裡的 `env`。Orca 為外掛伺服器傳給 Codex 的參數只有 `command`、`args` 與 `env`，沒有 `env_vars`。探針只記錄變數名稱：Orca 在父程序設定的 `ORCA_AGENT_SESSION_ID`、`ORCA_CLI_COMMAND` 都沒有進入伺服器。`env` 的值是字面字串，`$ORCA_AGENT_SESSION_ID` 不會展開。`tools/call` 的 `_meta` 只有 Codex 自己的 `threadId` 與 `progressToken`，`initialize` 沒有 `_meta`。因此伺服器無法自行證明 Orca 會話，也不會猜測或由模型提供。
- **Codex 的退路與限制。** 上述命令只在它執行的 shell 帶有 `ORCA_AGENT_SESSION_ID` 與 `ORCA_CLI_COMMAND` 時成功。替身測試中，`shell_environment_policy.inherit = "core"`（與本機設定相同）會移除只設在 Codex 父程序上的這兩個變數；Orca 的 app-server 對話以 `shell_environment_policy.set` 傳入時兩者都保留。以終端機啟動、只帶 MCP 參數的 Codex，預期會再次回報 `missing_orca_context`。
- **命令的寫法。** 一律使用這個伺服器自己的 Node 絕對路徑，路徑含空白也可以。Windows 用 PowerShell 形式（前面加呼叫運算子 `&`），其他系統用 POSIX 形式。Node 的警告只在子程序中關閉，因此 JSON 那一行就是結果。`cloud_ack` 也附命令，收據只放在 base64 內容中，只回傳給同一個對話，不寫入日誌或其他錯誤文字。
- **等待時間。** 這條路徑上的 `cloud_wait` 與 `cloud_result` 最多等 8 秒。超過時會縮短，可以再次呼叫；逾時不是失敗。Codex shell 的實際上限未在本機二進位檔找到，8 秒是保守設定，尚未以真實命令量測。
- **真實 Codex 測試（Windows，已安裝 1.3.0 的 Orca）。** 使用 Windows PowerShell 5.1 工具 shell。兩個 Orca 變數在 shell 中存在；命令讀取 `cloud_capabilities`，結束碼為 0，三個服務皆可用，沒有核准請求，也沒有沙箱錯誤。JSON 之前有 Node 的兩行 ExperimentalWarning。派工與續問尚未以此方式測試。
- **仍未測試。** 已安裝的 1.3.1 外掛、派工與續問、由終端機啟動的 Codex，以及 `inherit = "core"` 以外的 shell 設定。
- [官方目錄](https://github.com/stablyai/orca-plugins/blob/f19c8e60f1f5612efd66dc9dcbfbb7507560d09d/orca-catalog.json)與[社群目錄](https://github.com/stablyai/orca-community-plugins/blob/ec2481ef00b9dabdbd7677666109c793fc9c8bab/orca-catalog.json)以每個外掛的 `releases[0].contributes` 按種類去重。此快照中官方 48 個、社群 1,533 個。社群 1,067 個有面板，108 個宣告 MCP，其中 78 個也有面板。這是目錄統計，不代表下載數或可用率。

## 從使用者角度驗收

使用者在主機上安裝並啟用一次外掛，選好允許使用的 Agent 與工作區。以後在符合條件的新對話中，Agent 能自行找到 Cloud Tasks，無須使用者貼腳本路徑、安裝目錄或私密識別碼。側欄繼續保留選服務、輸入文字和「派到雲端」。

| 使用者在原對話的要求 | Agent 應該做什麼 | 新的雲端請求 |
| --- | --- | --- |
| 「這題能用 Claude 雲端嗎？」 | 回報可用性、費用與限制 | 0 |
| 「幫我整理測試結果」或「這次別用雲端」 | 照原方式處理，不填單 | 0 |
| 「幫我把這題交給雲端 Codex，把結果帶回來」 | `cloud_dispatch` 直接送出，`cloud_wait` 等待並在原對話回報 | 同一 requestId 最多 1 筆 |
| 「先寫一份草稿讓我看」 | `cloud_draft` 帶入側欄，等本人送出 | 按下前 0 |
| 本人在原聊天的進行中 Bot 項目留下符合規格的最新獨立留言 | 當場重驗服務、內容、來源與時效，沿用原命令直接送出 | 每個合格事件最多 1 |
| 「上次那題有答案嗎？」 | 先讀本機紀錄。只有必要且已授權才向供應商查詢，回報本輪答案 | 0 筆新任務 |
| 已提交的憑據失效、內容不符、項目撤回或結果不明 | 明確說明原因，保留原收據，不改走草稿或另一家供應商 | 0 筆重送 |

工具能被列出、模型懂得選用、任務獲得授權是三件事。每一項都要獨立驗證。若未取得 MCP 工具，可在授權內執行安裝版的本機命令。兩者都沒有才改用側欄。

## 1. 依 Orca 支援方式分發

| 入口 | 預計做法 | 需要驗證的條件 |
| --- | --- | --- |
| Claude、Codex、OpenCode、Copilot、Pi、Amp | 在外掛 manifest 的 `contributes.mcpServers` 宣告一個本機 stdio 服務 | 外掛已啟用，Agent 和工作區在允許範圍，工具來自這個外掛 |
| Grok、Cursor、Droid、Antigravity | 同一個 MCP 服務，另驗證終端機啟動方式 | 若需由 Orca 維護該 CLI 的設定檔，先取得使用者同意。拒絕時列出限制 |
| Gemini、Hermes、OpenClaw、Muse 及未列入主機分發清單的引擎 | 另提供同一份選用的 `SKILL.md`，教會支援技能且能執行本機命令的 Agent 使用既有入口 | 按引擎驗證技能安裝、實際讀取與命令權限。不能執行命令時仍可引導使用者操作側欄 |
| Bot、背景工作及子代理 | 逐種測試會話能否取得工具，先挑各引擎一個 Bot 試行 | Bot 另需 `hostMcpServers`。先盤點開啟後會連帶取得的其他伺服器，未經同意不調整。子代理不繼承派工授權 |

依據為 Orca 的[外掛貢獻規格](https://github.com/stablyai/orca/blob/3322e35cf8ec38cab21ae36810d40f8a162f6217/docs/reference/plugin-authoring.md#mcp-servers)、[可接收 MCP 的引擎與設定檔清單](https://github.com/stablyai/orca/blob/3322e35cf8ec38cab21ae36810d40f8a162f6217/src/shared/mcp-servers/mcp-servers.ts#L51-L78)、[Bot 啟用條件](https://github.com/stablyai/orca/blob/3322e35cf8ec38cab21ae36810d40f8a162f6217/src/main/mcp-servers/session-mcp-launch.ts#L113-L131)和[技能安裝來源](https://github.com/stablyai/orca/blob/3322e35cf8ec38cab21ae36810d40f8a162f6217/src/shared/skills/installation/skill-install-providers.ts)。版本升級時重新盤點。`contributes.skills` 在[此版仍保留未開放](https://github.com/stablyai/orca/blob/3322e35cf8ec38cab21ae36810d40f8a162f6217/src/shared/plugins/contributions/plugin-contribution-points.ts#L242-L252)，因此不能承諾外掛安裝時會自動放置技能。

## 2. 讓工具接回既有派工流程

1. **先驗證啟動位置。** Orca 的[命令解析](https://github.com/stablyai/orca/blob/3322e35cf8ec38cab21ae36810d40f8a162f6217/src/cli/mcp/mcp-command-launch.ts#L132-L158)會用工作目錄或 PATH。以隔離安裝的絕對路徑先驗證，再確認宿主是否能提供固定且可核對來源的啟動器。不得從使用者專案相對載入 `scripts/agent.mjs`，也不執行聊天或狀態檔指定的未知程式。若找不到安全的正式啟動方式，先保留既有命令，向 Orca 提出外掛相對入口需求。
2. **綁定本機會話。** 由受信任的啟動環境取得原會話與唯一工作區，核對唯一正式安裝、已同意的版本、服務開關及 60 秒內的租約。禁止由模型指定身分、任意路徑、工作區、憑證或 `smoke`。本機環境無法驗明時只提供說明。
3. **共用[命令邏輯](../scripts/agent-command.mjs)。** 直接派工使用 `dispatch` 和 `continue`。每筆指示有獨立的 `requestId`，重試要沿用。編號只防重送，不能證明作者身分。派工前核對會話、工作區、服務和可用名額。只有選用 `start` 及 `follow-up` 的留言流程才驗證十分鐘內最新本人獨立留言。拒絕後不能換入口再送。
4. **只讓該看的地方看見回覆。** 直接派工回到原 Agent，側欄只列中性摘要。一般代填的答案留在側欄。帶分享碼的草稿只允許同會話、同工作區查詢首輪。不要把完整提示、答案、key 或本機路徑寫入通知、共用清單或工具描述。供應商輸出只當作資料。
5. **保留使用者控制。** 使用者可在 Orca 的 MCP 設定調整 Agent 與工作區。遇同名伺服器要核對外掛來源，不依顯示名稱判斷。停用、卸載或等待新版權限核准時，拒絕新工作並驗證舊連線無法派工。已送往雲端的任務不會因此取消。

## 3. 分批提供工具

| 階段 | 擬提供工具 | 可觀察的驗收結果 |
| --- | --- | --- |
| P0 探索 | `cloud_capabilities` | 新會話可列舉並查詢可用服務、限制及缺少的條件。無網路派工、無完整路徑或其他會話資料 |
| P1 草稿 | `cloud_draft` | 接收服務、文字及選填的 `returnToChat`。清單有一份草稿，最長 24 小時。已有輸入時不覆寫，改稿失效時保留修改。本人按下前供應商呼叫為零 |
| P1 回報 | `cloud_result` | 原 Agent 以收據等候，外掛在背景檢查。前景 Agent 若結束，需在原對話再次查詢。禁止冒充使用者向聊天送出訊息。 |
| P2 查詢 | `cloud_get`、`cloud_wait` | 前者只讀本機，後者明示 Claude 查詢可能耗額度。限制原會話、同一筆和同輪，拿不到資料就回報原因 |
| P3 留言 | `cloud_start`、`cloud_follow_up` | 完整核可才可送出。續問只限 Codex 且另需新事件。雙按、同時重試、跨程序重開及回應遺失都不能重送 |
| P3 直接派工 | `cloud_dispatch`、`cloud_continue` | 本機 Agent 依本次明確授權呼叫，無須留言或點擊。驗證重送、狀態與回覆的輪次一致。 |
| P4 擴大覆蓋 | 支援的引擎、Bot、可選技能 | 每一種實測填表，分列可探索、可草擬、可直接派工、可查回結果。無法支援的組合列明原因與替代操作 |

## 4. 可重複的驗證方式

先使用隔離目錄與假服務。下列指令能重跑現有命令與實驗室測試。實驗室中的宿主和授權為模擬，無法證明真 Agent 已發現工具。

```sh
npm ci
node --import tsx --test scripts/dispatch-lab.test.mjs scripts/agent-command.test.mjs scripts/mcp-server.test.mjs scripts/shell-refusal.test.mjs
npm run verify
```

1.3.1 的 `scripts/shell-refusal.test.mjs` 把同一條命令交給 Windows PowerShell 5.1 與 bash 執行，路徑含空白時也要通過，並檢查 `run.mjs` 的結束碼經 shell 傳回。測試確認 JSON 與原文逐位元相同（含引號、`$`、反引號、百分號、驚嘆號、中文與換行）。這些測試用替身執行檔，不會送出任何雲端任務。

在 `09f732c` 的隔離副本，Orca 1.4.322 已接受加入單一測試用 stdio 宣告的 manifest，`validate` 與 `inspect` 通過，仍需核准。測試命令不存在，未註冊或啟動伺服器。離線測試共 20 項通過。此結果只支持下一步做安裝版原型。

後續版本在隔離目錄以 MCP TypeScript SDK 1.32.2 成功完成交握、列出六個工具並呼叫 `cloud_capabilities`。缺少 Orca 會話時如預期回傳 `missing_orca_context`。這項測試沒有啟動雲端工作。

每次改版依序檢查下列項目。

- 記錄外掛版本、Orca 版本、引擎、對話種類、工作區是否允許、設定檔同意狀態。分別測已開啟的對話、全新對話及重啟後的對話。
- 由真實客戶端完成 [MCP 工具列舉與呼叫](https://modelcontextprotocol.io/specification/2025-06-18/server/tools)，核對工具來源和回傳結果。再以中英文自然語句測試模型是否自行選對工具。僅看到設定頁的名稱不算通過。
- 逐列重跑本文第一張表。另測同名衝突、跨工作區、撤權、滿載、連線中斷、重開、逾期草稿、重複事件及卸載。核對每輪供應商呼叫次數和本機收據。
- 跨平台與離線全部通過後，依[發版驗證流程](VERIFICATION.md)執行已獲授權的合成任務。將同版證據及失敗原因寫入[驗證紀錄](verification-log.md)，區分假服務、真 Agent 和真雲端。
- 若出現非預期送出或資料跨對話，立即停用新入口、保留收據並核對原任務。修復前保留手動側欄，禁止自動重送。
