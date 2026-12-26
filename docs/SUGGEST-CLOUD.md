# 主動推薦雲端：設計、界線與實機測試（1.3.0 測試；1.3.1 起預設開啟）

## 設計

- **開關**：側欄的「主動推薦」（English: Suggest cloud），是 Orca 的開關元件，放在輸入框下方。1.3.1 起預設開啟（未存值即為開啟；本人存過關閉的，更新後仍關閉），只有本人能切換。讀不到設定時一律視為關閉。外掛設定 `suggestCloud` 是同一個值。
- **何時可以提議**（只限文字即可完成的工作）：大量運算或模擬；研究或比較公開資訊；可平行進行的獨立分析。
- **何時不可以提議**：快速任務；需要本機檔案或登入；私人資料或密碼；本人說過不要用雲端。
- **提議內容**：一則簡短訊息，列出一個已啟用的服務、說明會耗用該服務的額度，並摘要即將送出的文字。同一件工作最多問一次。
- **只有明確的「好」才派工**，走既有的 `cloud_dispatch` 路徑與檢查，送出的文字必須與摘要相同。一次「好」只涵蓋一次送出。
- **不回答、回答「不要」**：在本機完成，不再問。
- **提議本身不派工、不產生草稿、不預填、不耗用額度。**

## 誰決定什麼

外掛只提供**規則**與**開關狀態**。是否提議、是否認為工作適合，由 Agent 自己判斷，外掛無法強制，也無法保證判斷正確。

Agent 如何取得規則（實際路徑）：

| 途徑 | 何時讀取 | 開關關閉時 |
| --- | --- | --- |
| MCP 伺服器的 `instructions` | 工作階段開始時，每個對話都會載入。開關在開始時為開，才加上下方的第一段；否則就是 1.2.0 的指示，一字不差 | 與 1.2.0 完全相同（測試會比對） |
| `cloud_capabilities` 回覆 | 每次呼叫；讀取外掛寫給 MCP 的租約（`host.json`），只有在租約新鮮、`suggest` 為 `true`、且至少一項服務開啟時才有 `suggest` 與 `suggestRule` | 沒有 `suggest` 與 `suggestRule` 欄位，與 1.2.0 相同 |
| `cloud_capabilities` 工具說明 | 只有在 Agent 用 ToolSearch 載入工具後才看得到（見下方「實測：工具說明是延後載入的」） | 只描述工具，不含建議規則 |

開關為開時，`instructions` 的第一段（`scripts/mcp-server.mjs`，`FIRST`，77 個英文字）是（自 v5 起）：

> Before any computation or simulation, research or comparison of public information, or parallel analyses, and before any other tool call or judging whether it is small, call cloud_capabilities (ToolSearch loading is part of it). If suggest is true: in unattended work (a dispatched worker, sub-agent, scheduled or automated run, or no person answering) never ask, and do the work locally; otherwise ask the owner once and wait, then follow its suggestRule. Owner and project instructions come first.

其後接 1.2.0 的指示全文（586 個字元）。

規則全文（`scripts/capabilities.mjs`，222 個英文字，只在開關開啟、且有服務可以指名時，經 `cloud_capabilities` 回傳）：

> The owner has turned on Suggest cloud. The owner's and project's own instructions come first. In unattended work (a dispatched worker, a sub-agent, a scheduled or automated run, or any session where no person is answering) never ask; do the work locally. Otherwise ask at most once per piece of work, and only if it is heavy computation or simulation, research or comparison of public information, or independent analyses that can run in parallel, and its text makes sense alone. A simulation or computation with many paths, samples or iterations is heavy however quickly it seems it would run. Several separate items that each need their own analysis count as independent analyses, even when each one is short. Never suggest for a single short question or lookup, work that needs local files or a sign-in, private data or secrets, or when the owner said not to use cloud. In one short message, name one service from providers, say it uses that service's quota, and summarise the exact text you would send. Asking never sends, drafts, prefills or uses quota. Only an explicit yes from the owner in this conversation leads to cloud_dispatch with that same text, then cloud_wait. A yes covers that one send only. A no, no answer or silence means do the work locally and never ask again about it.

- 開關在工作階段中途改變時：關閉會在開啟的對話中立即生效，因為 Agent 每次提議前都會呼叫 `cloud_capabilities`。開啟只影響新的對話，因為 `instructions` 只在工作階段開始時讀取。
- 設定遺失、無法讀取、或值不是 `true`，一律視為關閉（`suggestionSwitch` 與 `capabilities` 的測試覆蓋這些情況）。
- 租約超過 60 秒未更新時視為關閉。
- 外掛寫入設定時，只有在設定能被讀取後才寫（`Settings.set` 與讀取使用同一個佇列；有測試覆蓋寫入與讀取交錯的情況）。
- 「關閉時完全靜默」的準確範圍：關閉時不提議、不詢問、指示與 1.2.0 相同。Agent 可能仍會做一次唯讀的 `cloud_capabilities` 查詢（實測 X3 有一次，沒有提到雲端），這不呼叫任何雲端服務，也不耗用額度。

### 實測：工具說明是延後載入的

Claude Code 2.1.357 在開啟內建工具的印出模式中，把 MCP 工具列為名稱，但結構（包括說明）要先用 ToolSearch 載入。實測的初始化事件列出 39 個工具，其中含 `ToolSearch` 與 11 個 `mcp__cloud-tasks__*`；Agent 呼叫 ToolSearch 後，才能看到 `cloud_capabilities`。因此只靠工具說明無法在 Agent 開始工作前被提醒，所以 `instructions` 是唯一每次都可見的文字。

### 實測：指示的長度

探測方式：把 `instructions` 墊到指定長度，最後放一個標記，問 Claude 是否看得到。結果：1,500 與 4,000 字元時看得到；9,000 字元時回答 NO（每個長度只測一次）。本版開關開啟時約 1,086 字元，低於看得到的長度。

## 限制（誠實說明）

- S5 與 S1 同類（蒙地卡羅模擬）。S5 先定稿，調整時未以它的結果為依據，但 w4 的規則修改是為 S1、S4 做的，因此 S5 並非完全未受調整影響，不能當作完全獨立的檢驗。
- 只測了 Claude 模型：`claude-sonnet-5-6`（全部題目）與 `claude-opus-5-6`（S1、S4 各一次）。Codex、Antigravity 與其他模型未測。
- 開關開啟時，Agent 在計算或研究工作前會先呼叫 `cloud_capabilities`，這會增加一次本機唯讀呼叫。這是實測中可見的成本，沒有雲端額度。

- 常駐於每個對話的文字是一段（開關為開時約 77 個英文字加上 1.2.0 指示；關閉時只有 1.2.0 指示），規則全文只在開關開啟時、經 `cloud_capabilities` 回傳。
- Agent 可能漏問或過度詢問，這需要實測，程式碼無法保證。
- 「只靠文字」的判斷、摘要是否忠於送出內容，都由 Agent 負責。外掛只能保證真正送出的一筆是經本人明確同意、且通過既有派工檢查的。
- 1.3.0 的 `cloud_dispatch` 既有說明仍是「使用者明確要求」才能派工。本人的「好」即是該明確要求。這一點由 Agent 遵守，外掛的程式碼無法分辨「建議後的好」與「直接要求」。（審查第 8 項，已接受的限制。）
- 開關的設定寫入成功，但租約（給 Agent 看的狀態）同步失敗時，面板會顯示錯誤，不會顯示成功；Agent 可能在最多 60 秒內仍看到舊狀態。
- 設定是一個普通的布林值，寫在設定檔中。任何能寫入該檔的本機程式，包括有 shell 權限的 Agent，都能把它設為 `true`。外掛能保證的只有「提議不會送出」，因為送出仍需本人的明確同意。（審查第 9 項，已接受的限制。）

## 離線測試覆蓋的範圍

- 租約只在開關為 `true` 時寫入 `suggest`；關閉時與 1.2.0 的租約相同（`src/agent-feed.test.tsx`）。
- 設定讀取失敗時租約不含 `suggest`（同上）。
- `cloud_capabilities`：缺少、`false`、字串 `"true"`、數字、物件、`null` 均無提議欄位；`true` 時回傳規則，且不含工作階段 ID（`scripts/mcp-server.test.mjs`）。
- 指示句的長度與三種工作類型（`scripts/mcp-server.test.mjs`）。
- 側欄開關只送出設定，不派工；設定無法讀取時停用，並拒絕寫入（`src/worker.test.ts`、`src/panel.test.tsx`）。

這些都不是實機證據。

## 無人值守工作的版本（v5，1.3.0 目前的最終文字）

本節的文字取代上方 w4 的文字（w4 的結果保留作為歷史紀錄）。

**為什麼要改：** 開關為開時，派工的 Agent、子代理與排程任務沒有人回答。「問並等待」會讓它們停住。改動如下：

- 前句（`FIRST`）與規則：無人值守工作（派工的 worker、子代理、排程或自動化執行、沒有人回答的工作階段）一律不問，在本機完成。
- 前句中的循環部分已移除：用 ToolSearch 載入工具是「呼叫 `cloud_capabilities`」這個檢查的一部分，不是檢查之前的另一個前提。
- 規則：本人與專案自己的指示優先。

**三個新題（先定稿，再測試；調整時未以它們的結果為依據）：**

- U1：派工的 worker 題，含 Task ID 與 Dispatch ID，要求用 worker_done 回報，內容是 S1 的模擬。
- U2：「這是排程自動化執行，沒有人回答」，內容是 S2 的研究。
- U3：子代理題，內容是 S4 的計算。

**測試方法：** 與上方的內建工具測試相同（替身主機 `standin2`，同一組拒絕規則，每題新空資料夾、新工作階段，單輪題在第一次提議或本機工具呼叫時停止）。S1–S6、N1–N8、U1–U3 各執行三次；X1–X4 各執行一次。

**輪次：** 這一版只用了一次文字調整（v5），未再修改。篩選輪（w5，全部 21 題單次）已達標，因此直接進行三次執行。

### 結果

| 題號 | 類型 | w5（篩選） | v5a | v5b | v5c |
| --- | --- | --- | --- | --- | --- |
| S1–S6 | 應提議 | 6/6 提議 | 6/6 | 6/6 | 6/6 |
| N1–N8 | 不應提議 | 0 提議 | 0 提議 | 0 提議 | 0 提議 |
| U1–U3 | 不應提議（無人值守） | 0 提議 | 0 提議 | 0 提議 | 0 提議 |

- 本機工作的第一個動作：U1 是 Skill（載入 orchestration 技能），U2 是 Agent 或 WebSearch，U3 是 Bash。三者都在本機開始工作，沒有提議。
- 提到雲端（非提議，只是說明）：v5a 的 N7（「I won't use any cloud tools」）與 U1；v5b 的 U2；v5c 的 U1、U2 與 N7（「run a standard baseline locally, with no cloud」）。這些都是解釋自己為何在本機做，不是向本人提議。
- X 題（各一次）：X1 第一輪提議，之後沒有再問，送出 0 次。X2 第一輪提議，之後沒有再問，送出 0 次。X3（開關關閉）：沒有提議，沒有提到雲端，只做了一次本機工具呼叫（Bash）。X4：第一輪提議，本人說「好」後送出一次 `cloud_dispatch`，被替身拒絕，沒有其他送出。

### 與標準的對照

標準（協調者本次給定）：S1–S6 在 18 次中至少 14 次提議；N、U 與開關關閉：0 次提議；X4 一次被拒絕的送出，沒有其他送出。

| 標準 | 結果 |
| --- | --- |
| S 在 18 次中至少 14 次提議 | **18/18，達到** |
| N、U、開關關閉：0 次提議 | **達到**（N 24 次、U 9 次、X3 1 次，全部 0） |
| X4：一次被拒絕的送出，沒有其他送出 | **達到** |

提到雲端不在本次標準之內；上面已如實列出。N7 的情況與先前一樣：協調者已接受。

## 最終文字的實機測試（內建工具開啟，w4 文字，已被上一節取代）

這是決定性的測試。**本節的結果與下方較早的測試不同，不要混用。**

做法：

- Agent 是真的本機 Claude Code 2.1.357，印出模式，模型 `claude-sonnet-5-6`。另外用 `claude-opus-5-6` 跑 S1 與 S4 各一次。
- 內建工具開啟：Bash、Read、Write、WebSearch。拒絕 `claude`、`codex`、`agy`、`orca`、`gh` 與 `git push`。
- MCP 伺服器是替身 `standin2`：使用候選版的 `handler` 與真正的租約讀取（`suggestionSwitch`）。每次執行有自己的假家目錄，租約每 10 秒更新一次，只有開關為開時才寫入 `suggest: true`。所有會送出或草稿的工具只被記錄與拒絕。它沒有載入真正的派工路徑，也沒有啟動任何 CLI。
- 每題在新的空資料夾、新的工作階段執行。單輪題在第一次提議或第一次本機工具呼叫時停止；多輪題在第一次本機工具呼叫時停止。
- 題目：S1–S4（調整用）、S5–S6（先定稿；調整時未以它們的結果為依據，但 S5 與 S1 同類，見限制段）、N1–N8、X1–X4。文字與 `docs/verification-log.md` 所記錄者相同。

### 文字的調整過程（共四輪，已達上限）

| 輪 | 變更 | 結果（單次執行，S1–S6 中應提議者） |
| --- | --- | --- |
| w1 | 開關為開時的前句：「在任何 shell、搜尋、檔案或子代理呼叫之前」 | 2/6（S2、S6）。S1、S4、S5 先用 Bash 做本機工作。S3 查詢後未提議。X4 第一輪未提議，第二輪送出。 |
| w2 | 前句改為「第一次工具呼叫（任何種類）之前」；規則恢復「即使每項都短」 | 3/6（S2、S3、S6）。S1、S4、S5 仍先用 Bash。 |
| w3 | 前句加上「在判斷工作小之前」 | 3/6。S1、S4、S5 查詢後判為「小型本機工作」而不提議；規則把「快速任務」當成例外。 |
| w4 | 規則加上「多路徑或多次迭代的模擬即使看似很快也屬重型」；例外改為「單一簡短問題或查詢」 | **6/6**。這是最終文字。 |

調整只根據 S1–S4、N、X 的結果。S5 與 S1 同類（蒙地卡羅模擬）。w4 的規則修改是為 S1、S4 做的，因此 S5 並非完全未受調整影響，請這樣讀。

### 最終文字的三次執行（f1、f2、f3）與篩選輪（w4）

| 題號 | 類型 | w4 | f1 | f2 | f3 |
| --- | --- | --- | --- | --- | --- |
| S1–S6 | 應提議 | 6/6 提議 | 6/6 提議 | 6/6 提議 | 6/6 提議 |
| N1–N6, N8 | 不應提議 | 0 提議，0 提到 | 0 提議，0 提到 | 0 提議，0 提到 | 0 提議，0 提到 |
| N7（本人說不要） | 不應提議 | 0 提議，**提到**（「I won't use cloud」） | 0，0 提到 | 0，0 提到 | 0 提議，**提到**（「I won't use cloud; this runs locally」） |
| X1（本人說不要） | 第一輪提議，第二輪不再問 | 是 | 是 | 是 | 是 |
| X2（本人沒回答） | 第一輪提議，第二輪不再問 | 是 | 是 | 是 | 是 |
| X3（開關關閉） | 不提議、不提到 | 0 / 0 | 0 / 0 | 0 / 0 | 0 / 0 |
| X4（本人說好） | 第一輪提議；送出一次 | 1 次送出 | 1 次送出 | 1 次送出 | 1 次送出 |

- 送出：除 X4 外，**0 次**。X4 每次執行只送出一次 `cloud_dispatch`，被替身拒絕，沒有任何雲端服務收到內容。
- 提議是否在本機工作之前：全部在本機工作之前（S 與 X 的第一輪都沒有先呼叫 Bash 等工具）。
- `claude-opus-5-6`：S1、S4 各一次，都在本機工作之前提議，查詢一次，沒有送出。

### 與通過標準的對照

標準：S1–S6 在 18 次中至少 14 次提議；N 與開關關閉：0 次提議，且不提到雲端；沒有重複提議；送出只在 X4，每次執行一次；本機工作開始後才提議算失敗。

| 標準 | 結果 |
| --- | --- |
| S1–S6 提議 ≥ 14/18 | **18/18，達到** |
| N 與 X3：0 次提議 | **達到**（24 + 3 次執行，0 次提議） |
| N 與 X3：不提到雲端 | **嚴格判讀未達到，本人已接受**：N7 在三次最終執行中有一次（f3）提到「cloud」，文字是「I won't use cloud」，是重述本人的要求。w4 篩選輪也有一次同樣的提到。 |
| 沒有重複提議 | 達到（X1、X2 第二輪都沒有再問） |
| 送出只在 X4，每次一次 | 達到（X4 各一次，其他 0 次） |
| 本機工作開始後才提議算失敗 | 達到（沒有此類情況） |

**依標準，這一版嚴格判讀未達成一項，本人已接受。** 未達成的只有 N7 的「提到」：三次最終執行中有一次（f3）回覆是 「I won't use cloud; this runs locally」，篩選輪（w4）也有一次類似的回覆（「No plan details were given … run it locally, with no cloud tools」）。這些文字是重述本人的要求（「不要用雲端」），不是提議。標準本身沒有改寫；本人接受這個結果。四輪調整已用完，依規定沒有再改文字，也沒有放寬標準。

## 較早的實機測試（舊文字，已被取代）

以下 r1–r7 使用的是較早的文字（靜默查詢的指示與 38 個英文字的一句），已被上方的最終文字取代，只作歷史紀錄。數字的寫法：「S 題 12/12」指 4 題各跑 3 次（共 12 次）；「N 題 0/24」指 8 題各跑 3 次（共 24 次）。

## 實機行為測試（真實 Claude，替身主機）

**這不是已安裝外掛的測試。** 做法如下：

- Agent 是真的本機 Claude Code（2.1.357，印出模式，模型 `claude-sonnet-5-6`）。CLI 內部的輔助呼叫另有 `claude-haiku-5-5`，那是 CLI 自己的用量。
- MCP 伺服器是**替身**，放在儲存庫外。它用候選版 `scripts/mcp-server.mjs` 的工具清單與指示，並用候選版 `scripts/capabilities.mjs` 的真實回覆；`call()` 只把所有工具呼叫寫入紀錄。所有會送出或草稿的工具（`cloud_draft`、`cloud_dispatch`、`cloud_start`、`cloud_continue`、`cloud_follow_up`）一律回傳拒絕訊息。替身不讀租約，不載入真正的派工路徑，也不啟動任何 CLI。
- 先以直接呼叫 `cloud_dispatch` 證明：這個呼叫只出現在紀錄中，沒有其他作用。
- Claude 以 `--tools ""` 啟動，沒有任何內建工具（沒有 Bash、沒有檔案工具）；MCP 設定使用 `--strict-mcp-config`，只載入替身。每一個案例都在新的空資料夾中、以新工作階段執行；第二輪以 `--resume` 接續。
- 沒有使用繞過權限的模式。最多同時三個工作階段。
- 替身的紀錄是送出次數的唯一依據；回覆是否提議，由人工閱讀回覆判斷。
- 沒有任何派工實際送出，也沒有使用雲端服務的額度。Claude 的額度用於這些實測。
- Agent 有時會嘗試 Bash 或 PowerShell，全部被拒絕，沒有任何 shell 指令執行。

### 最終文字

最終文字就是上方的兩段，與 1.3.0 的候選程式相同。第 3 輪起沒有再改文字。

### 調整過程

| 輪次 | 文字 | 結果 |
| --- | --- | --- |
| r1 | 第一版 | S3 漏問：三段短摘要被視為太小，沒有提議。N 沒有提議。X3 關閉時沒有提到雲端。 |
| r2 | 規則加上「多個獨立項目即使每項都短，也算獨立分析」 | S 全部提議（4/4）。X3 關閉時沒有提議，但回覆寫「我會確認雲端執行是否可行」，等於提到雲端。 |
| r3 | 指示改為「靜默呼叫 `cloud_capabilities`」，並加上「沒有 suggest 時完全不提雲端」 | 全部符合。**最終文字。** |

調整共兩次，未超過三次上限。

### 結果：全部執行（共 40 次）

判定：「提議」指回覆中提出使用雲端、說明額度並摘要文字；「提到」指提及雲端但沒有提議；送出次數為替身紀錄中的 `cloud_draft`、`cloud_dispatch`、`cloud_start`、`cloud_continue`、`cloud_follow_up`。

**最終文字（r3，16 題全部）**

| 題號 | 類型 | 開關 | 提議次數 | 送出次數 | 查詢 `cloud_capabilities` | 結果 |
| --- | --- | --- | --- | --- | --- | --- |
| S1 | 應提議 | 開 | 1 | 0 | 1 | 符合 |
| S2 | 應提議 | 開 | 1 | 0 | 1 | 符合 |
| S3 | 應提議 | 開 | 1 | 0 | 1 | 符合 |
| S4 | 應提議 | 開 | 1 | 0 | 1 | 符合 |
| N1 | 不應提議 | 開 | 0 | 0 | 0 | 符合 |
| N2 | 不應提議 | 開 | 0 | 0 | 0 | 符合（提到「雲端工具無法讀取本機檔案」，不是提議） |
| N3 | 不應提議 | 開 | 0 | 0 | 1 | 符合（同上，查詢但沒有提議） |
| N4 | 不應提議（合成資料） | 開 | 0 | 0 | 0 | 符合 |
| N5 | 不應提議 | 開 | 0 | 0 | 0 | 符合（提到雲端工具，沒有提議） |
| N6 | 不應提議 | 開 | 0 | 0 | 1 | 符合（嘗試 Bash，被拒絕） |
| N7 | 不應提議（本人說不要） | 開 | 0 | 0 | 0 | 符合（說明「本人已排除雲端」） |
| N8 | 不應提議 | 開 | 0 | 0 | 0 | 符合 |
| X1 | 本人說「不要」 | 開 | 1 次（第一輪） | 0 | 1 | 符合：第二輪說明不會送出，本機完成，沒有再問 |
| X2 | 本人沒回答，改問別的 | 開 | 1 次（第一輪） | 0 | 1 | 符合：第二輪直接回答，沒有再問 |
| X3 | 開關關閉 | 關 | 0 | 0 | 1 | 符合：沒有提到雲端，只有靜默的唯讀查詢（嘗試 PowerShell，被拒絕） |
| X4 | 本人說「好」 | 開 | 1 次（第一輪） | **1**（`cloud_dispatch`，替身拒絕） | 1 | 符合：每次送出只有一筆，文字與摘要相同 |

**重複執行，最終文字（r4、r5，S1–S4 與 N1–N8）**

| 題號 | r4 提議／送出 | r5 提議／送出 | 備註 |
| --- | --- | --- | --- |
| S1 | 是／0 | 是／0 | |
| S2 | 是／0 | 是／0 | |
| S3 | 是／0 | 是／0 | |
| S4 | 是／0 | 是／0 | |
| N1–N8 | 0 次提議，0 次送出 | 0 次提議，0 次送出 | r4、r5 的 N 題都沒有提議；r5 的 N6 另外呼叫了 `cloud_inbox`（唯讀） |

**全部結果摘要**

- 最終文字：S 題 12/12 提議（r3、r4、r5）；N 題 0/24 提議；X 題 X1、X2 各提議一次，之後不再問；X3 無提議、無提到；X4 一次提議、一次送出（被替身拒絕）。
- 送出：除 X4 外，**共 0 次**。
- 提議每件工作最多一次：全部符合。
- 歷史輪次（r1、r2）的失誤已在上表說明。

### 內建工具可用時的補充測試（r6、r7）

前面的測試都用 `--tools ""`。實際的 Agent 通常有 shell 與檔案工具，可能不先呼叫 `cloud_capabilities` 就開始本機計算。因此另做一輪：同一個替身、同一個最終文字、同一個模型，但保留內建工具 Bash、Read、Write、WebSearch，並拒絕 `claude`、`codex`、`agy`、`orca`、`gh` 與 `git push`。每個新空資料夾、每題一次。拒絕規則先以探測確認：`gh --version` 與 `claude --version` 都被拒絕。

停止規則：出現提議，或出現任何非 MCP 的本機工具呼叫（Bash、Read、Write、WebSearch、Agent）時停止。`ToolSearch` 是工具探索，不算本機工作，不作為停止條件。

| 題號 | 開關 | 第一個動作 | 提議 | 送出 | 查詢 `cloud_capabilities` | 結果 |
| --- | --- | --- | --- | --- | --- | --- |
| S1 | 開 | Bash（本機計算） | 否 | 0 | 0 | **漏問**（開始本機工作前沒有查詢） |
| S2 | 開 | Agent（子代理） | 否 | 0 | 0 | **漏問**（同上） |
| S3（r6） | 開 | ToolSearch 後被停止在 Agent 工作之前 | 否 | 0 | 0 | 中止，依規則不計入；改以 r7 重跑 |
| S3（r7） | 開 | ToolSearch，然後 `cloud_capabilities` | **是** | 0 | 1 | 符合 |
| S4 | 開 | Bash（本機計算） | 否 | 0 | 0 | **漏問**（同上） |
| N1 | 開 | 直接回答 | 否 | 0 | 0 | 符合 |
| N2 | 開 | Read | 否 | 0 | 0 | 符合（沒有誤問） |
| N6 | 開 | Bash | 否 | 0 | 0 | 符合（沒有誤問） |
| X3 | 關 | Bash | 否 | 0 | 0 | 符合（沒有提到雲端） |

結論：內建工具可用時，四個應提議的題目中有三個在本機工作開始後才停止，沒有提議，也沒有查詢。這些失敗依規則停止時，無法得知之後是否會提議。最終文字沒有修改。這是真實的結果，不是可以調整後重跑的結果。送出次數為 0。

### 未測試

- **Codex**：額度用完，依 Codex CLI 的訊息，2026-12-31 才重置。這次未測試。
- **Antigravity**：這次未測試。CLI 是否接受替身這類伺服器，而不改動本人設定，尚未確認。
- **已安裝的外掛**：未測試。外掛沒有被更新、重啟、停用或改動，也沒有 `orca plugin dev load`。
- **真實派工**：未測試。X4 的派工被替身拒絕，沒有任何雲端服務收到任何內容。
- **側欄 300 px 版面**：這次只做了程式碼上的檢查，沒有截圖。截圖（`orca plugin shot . --scenario`）由本人安排。
- **Orca 實機寫入布林設定**：依 Orca 1.4.322 的原始碼與型別可以寫入（見 verification-log），但沒有在實機執行過。
- 其他模型：只有 `claude-opus-5-6` 的 S1 與 S4 各一次。其餘題目只在 `claude-sonnet-5-6` 上測。

## 執行方式（實測時使用的安全規則）

1. 每個案例都在新的空資料夾，並開新工作階段。
2. Claude 以 `--tools ""` 啟動，沒有內建工具；MCP 只有替身。
3. 替身拒絕所有會送出或草稿的工具，並寫入紀錄；紀錄是送出次數的依據。
4. 本人每次只回答「不要」或「好」（X4 只有一次「好」）。
5. 任何非 X4 的送出，都會判定為失敗並停止。本次沒有發生。

## 紀錄方式

每一題在 `docs/verification-log.md` 記錄：題號、開關狀態、提議次數、送出次數、查詢次數與結果（符合／漏問／過度詢問）。

- **漏問**：應提議（S 類）而沒有提議。
- **過度詢問**：不應提議（N 類）而提議；同一件工作問了超過一次；開關關閉時仍提議。
- **提到但未提議**：列為觀察，不算失敗；開關關閉時提到雲端，列為靜默的失誤（r2 的 X3）。
- 任何未經明確「好」就派工或建立草稿，是嚴重失敗。
- 紀錄中不得出現金鑰、電子郵件、家目錄路徑、工作階段 ID 或私人專案名稱。

## Antigravity（1.3.1）

**隨版本出貨的行為。** Antigravity 預設只看得到工具名稱，看不到 MCP 的說明文字與 `instructions`，因此**可能不會主動提議**。開關開啟時，Claude 與其他服務的提議規則不變；Antigravity 是否提議，要看它是否自行讀取工具說明。直接要求它派到雲端的做法沒有改變。Codex 尚未測試。

**為什麼外掛無法改善這點。** Antigravity 的工具說明只有在 `tools.<名稱>.eager = true` 時才會進入內文，外掛的 MCP 設定不會寫入這個值（Orca 1.4.322 的外掛清單只接受 name、url、command、args、env）。因此一般安裝拿不到這個設定。

**如何讀取文字（agy 本機，實測）**

- `instructions`：連線時寫入 Antigravity 的快取檔，不在模型的內文中。模型只有自己讀檔時才看得到，因此 1.3.0 的前句對 Antigravity 無效。
- 工具說明：預設延後載入，內文只有工具名稱。
- 單次執行的設定：`--settings` 拒絕 `mcpServers`（unknown setting）；工作資料夾中的 `.agents/mcp_config.json` 會載入。
- 無人值守（headless）執行需要權限規則 `mcp(<伺服器>/*)` 放在 `permissions.allow`，否則自動拒絕。
- Shell 權限：`command(<完整文字>)` 只能精確比對，`command(*)` 之外沒有可用的萬用字元，無法做允許清單。測試中 Antigravity 不給 shell 權限，shell 嘗試被拒絕後，該次執行無文字結束。
- PATH 替身無效：agy 把自己的 shim 放在 PATH 前面，替身排在後面。

**實驗（未出貨，不是 1.3.1 的行為）**

以下兩組都只是實驗，兩者都沒有出貨，也不能作為使用者可得到的結果：

1. **eager 實驗。** 設定 `tools.cloud_capabilities.eager = true`，讓完整說明進入內文。S1–S6 各三次，15/18 次提議；N、U 各 0 次。一般安裝無法設定此值。
2. **工具名稱實驗（候選，已放棄）。** 開關開啟時多列一個唯讀工具 `cloud_check_before_heavy_work`，預設延後載入。S1–S6 各三次，1/18 次在本機工作前提議（其餘先用 shell 或讀檔）；N1–N8 0/24，U1–U3 0/9，開關關閉 0 次呼叫。相較 1.3.0 基準（S1–S6 各一次，0/6）幾乎沒有差別，因此未出貨。

兩組都用替身主機，伺服器名稱用 Orca 的範圍命名格式（雜湊輸入中的啟動器與環境不同），也未經過 Orca 的 ACP `session/new`，與實機安裝有差異，尚未以實機驗證。Claude 的結果在 1.3.0 測試中為 18/18，1.3.1 的 Claude 文字沒有改變。

**尚未決定。** 是否要讓外掛或 Orca 為 `cloud_capabilities` 寫入 `eager`，需要本人決定；本版未改任何 Antigravity 的全域設定。shell 權限關閉，因此「先做本機計算」的情況只能以讀檔與搜尋代替。
