# 驗證紀錄

每次 L2 以上的驗證都寫在這裡。不記錄權杖、電子郵件、私人路徑或私人專案名稱。雲端任務編號只記前 8 碼。

較早的結論後來被更正時，原文保留，更正寫在它的下方（「已更正」）。最新的狀況見[第 2 輪](#第-2-輪2026-12-23-至-24)。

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

> **已更正（第 2 輪）**：啟動器模式不變，但內容改以單一參數 `--cloud=<文字>`、`-i=<文字>` 傳入。獨立的參數若以 `-` 開頭，會被 CLI 當成選項。

### 事實 E：Codex 的 stdio 在 detached 子程序下會遺失（Windows）
- 測試（不會開雲端任務）：`codex exec --cloud --json --skip-git-repo-check -s workspace-write -`，此參數組合會被拒絕。
- 結果：`detached: true` 時 stderr 為空、約 300 ms 結束；`detached: false` 時 stderr 有真正錯誤訊息。
- 結論：Windows 上不使用 detached。

> **已更正（第 2 輪，事實 J）**：現在也使用 detached，但由啟動器自己開檔案，所以輸出不會遺失。一般子程序會隨 worker 一起結束。

### 事實 F：Claude 與 Antigravity 的終端機畫面（啟動器模式，各 1 次實機）
- Claude：新空資料夾第一次執行會顯示 `Trust this folder?`（已在該空資料夾接受）。之後印出 `Created cloud session: …`、`View: https://claude.ai/code/session_…`、`Resume with: claude --teleport session_…`，CLI 隨即結束回到 shell 提示。**雲端任務的結果不會出現在終端機**。
- Antigravity：印出 `remote workspace`，執行中顯示 `Running command…`，完成後畫面出現命令輸出與隨機碼；但隨機碼也出現在使用者輸入的提示中，因此**無法只靠文字判定完成**。帳號名稱也顯示在畫面上（未記錄）。未印出對話 ID（只在 `/exit` 時印出）。
- 結論：
  - Claude：完成狀態不可見，維持 `unknown` 並附連結。
  - Antigravity：沒有可靠的完成訊號，維持 `unknown`（有終端機結束訊號時）或 `running`（CLI 仍在執行、尚無連結時）。兩者都不會是 `done`。
  - 偵測到信任提示時標為 `needs_input`，不代答（信任提示只在我建立的空資料夾中被接受）。

> **已更正（第 2 輪，事實 G、I）**：Claude 的工作階段紀錄中有明確的一輪結束，因此可以是 `done`。Antigravity 會提供狀態資料，但從不說明是否完成：停下來是 `unknown`，永遠不會是 `done`。信任提示的部分仍然成立。

## 實機花費（開發額度上限：每家 3 個小任務）
| 服務 | 次數 | 結果 |
|---|---|---|
| Codex | 3 | 探測 1 次（成功）；smoke 第一次因事實 E 掛住（無法確定是否已建立雲端任務，保守計為已用）；smoke 第二次 PASS |
| Claude | 1 | 連結已建立；完成不可見（事實 F） |
| Antigravity | 1 | 回覆可見但完成不可判定（事實 F） |

Codex 已用盡開發額度，之後不再進行 Codex 實機測試；續問（`codex exec resume --cloud … -`，stdin 形式）尚未實機驗證。

> **已更正（第 2 輪）**：協調者增加了額度，續問已在 `8a36e53` 上實機通過，見第 2 輪的「L2 實機測試」。

## 2026-12-23 · L2 Codex（`npm run smoke -- --provider codex`，提供者層級，未經 Orca）
- 結果：**PASS**。狀態 `done`，雲端編號前綴 `6b2be4b2…`，回覆含本次隨機碼與 `Linux`。
- 範圍限制：此為提供者層級的實機測試，沒有經過 Orca 面板，所以不是 L3。
- 版本：Orca 1.4.320、codex-cli 0.179.0。

> **補充（第 2 輪）**：當時的隨機碼就寫在任務文字裡，所以只重複任務文字的回覆也可能通過，這項證據較弱。第 2 輪起要求計算 SHA-256，答案不在任務文字中。

---

# 第 2 輪（2026-12-23 至 24）

環境同上：Windows 10，Orca 1.4.320，codex-cli 0.179.0，Claude Code 2.1.357，agy 1.6.3，Node 24.13.0。時間以 UTC 表示。

## 對先前結論的更正

| 先前的說法 | 更正 |
|---|---|
| 事實 E：Windows 上不使用 detached | 原因是交給 detached 子程序的檔案沒有輸出。改由 detached 啟動器自己開檔案就正常。而且一般子程序會隨 worker 一起結束，所以必須這樣做（事實 J） |
| 事實 F：Claude 的完成狀態不可見 | 終端機畫面上看不到，但工作階段的紀錄裡有（事實 G） |
| 事實 F：Antigravity 維持 `unknown` 或 `running` | CLI 會提供狀態資料，所以能分辨執行中、等待回答和停下來。但它從不說明一輪是否完成，因此仍然沒有 `done`（事實 I） |
| 第 2 輪前半（到 `170966c` 為止）：Antigravity 閒置滿 6 秒就是完成 | **不成立**。提問、錯誤、取消之後也是閒置。`991956e` 起，Antigravity 任務永遠不會是 `done` |
| Claude 與 Antigravity 的啟動方式已實測 | 當時實測的是手動輸入的指令。外掛自己產生的指令從未實機執行，而且在 PowerShell 5.1 中會失敗（以測試重現並修正） |
| 階段 1–5 已完成 | 缺少 PLAN 要求的項目：狀態列、Codex 環境 ID、啟用哪些服務的設定、選擇工作區、開啟終端機、確認前顯示工作區、移除時的警告。均已補上 |
| CI 通過 | 另有一次執行（push 事件，`51369891248`）失敗，當時沒有回報。原因是 GitHub 在 15 分鐘內沒有可用的 macOS 機器，工作沒有開始 |
| 第一次 smoke 印出 `exit=0` | 那是 `tail` 的結束碼。該次執行其實是當掉的；當時沒有記為通過 |
| Codex 從哪個資料夾啟動都沒有差別（程式註解，到 `fd7b9f7` 為止） | 無法確定。它的程式裡有一段文字說，預設環境會使用目前的 GitHub 專案（事實 U）。`b4b738b` 起從外掛自己的空資料夾啟動 |
| 連續兩次讀到相同的設定，就是使用者的設定（`9a15f82` 到 `3b6d793`） | **不成立**。設定檔被鎖住超過 2 秒時，兩次都是預設值。`ae9b6b6` 起以外掛自己的記號判斷（事實 S） |
| 先執行 `Set-Location` 就離開了專案（`b4b738b` 到 `ae9b6b6`） | **不完整**。PATH 有相對項目時，PowerShell 會先執行專案裡的 `Set-Location.cmd`。`6065e60` 修正（事實 R） |
| 紀錄中的 `stopped` 表示 Codex 已結束（`b4b738b` 到 `6065e60`） | **不成立**。當時在執行 `taskkill` 之前就記錄，也不看結果。`04558de` 起要真的結束才記錄（事實 J） |
| 外掛只在自己的資料夾寫入（`f3f16e2` 到 `04558de`） | **不完整**。當時只比較路徑的文字，所以 `runs` 後面接 `..`，或資料夾被換成連結時，仍會寫到別處。`5b8e193` 修正 |

## 事實 G：Claude Code 可以讀取雲端工作階段的紀錄
- 內建工具 `mcp__claude-code-remote__list_events`，輸入 `{session_id, limit}`，回傳純文字紀錄。
- 該工具會將內容的每一行縮排兩格，只有它自己的列從第一欄開始：`[message to Claude …]`、`[Claude …]`、`[Claude calls <工具> …]`、`[tool output …]`、`[turn ended …]`，最後一列為 `[no more pages · first … · last …]`。
- 一輪結束：最新一列是 `[turn ended …]`。以提問結束且使用提問工具時，最新一列是 `[Claude calls AskUserQuestion …]`，因此可以區分，顯示為「需要你處理」。只用文字提問的情況無法區分，所以介面寫的是「本輪已結束」，並顯示最後的文字。
- `[the turn was stopped or failed]` 存在於 CLI 的程式中，但**沒有在實機看過**；程式支援它，屬於未驗證。
- 假標記：以測試確認內容中的 `[turn ended …]` 不會被採信，包括緊接在 `\n`、`\r`、U+2028、U+2029、U+0085 之後。
- 太長的列會被截短。工具的說明寫著：一頁有固定的大小，截短的列標示為 `start only`；最新一列若不是一輪的結束，表示仍在執行或提早停止。程式中的標籤是 `Claude or its tool call …, start only`。這種列**沒有在實機看過**，只有緊接著一輪的結束時才當成回答：如果是工具呼叫，中間會有它的輸出。

## 事實 H：檢查 Claude 時的鎖定方式（22 次探測，約 0.03 美元）
- 可用：`--safe-mode`、`--setting-sources ''`、`--no-session-persistence`、`--disable-slash-commands`、`--no-chrome`、`--permission-mode dontAsk`、`--max-budget-usd`、`--allowedTools` 只列一個工具、`--disallowedTools` 逐一列出其他工具。CLI 回報的工具清單只剩這一個。
- 不可用：`--strict-mcp-config`、任何 `--tools`、`--restricted` 都會連同這個工具一起移除；`--max-turns 1` 會在工具回傳前結束。
- 每次約 3.6–5.5 秒，0.0005–0.0008 美元。
- 程式在取得工具的原始結果後立刻結束 CLI，不看模型的回答。工具清單多出任何一項、呼叫次數或輸入不符，都視為讀不到。
- 既有工作階段無法續問：`--cloud=<編號>` 回答 `Attaching to an existing cloud session is not enabled for your account`。

## 事實 I：Antigravity 在 `--remote-agent` 中提供狀態資料，但不說明是否完成
- 1.6.2 的更新紀錄修正了 Windows 上含有引號的狀態列指令，外掛使用這種指令，所以需要 1.6.2 以上。
- 以 `--settings` 傳入只限本次的狀態列指令，會收到 JSON，其中有 `agent_state`、`conversation_id`、`tool_confirmation_pending`，也有電子郵件與資料夾。外掛只記錄這三項。
- 實錄順序：`authenticating` → `idle`（沒有對話）→ `working`（對話 C）→ … → `idle`（同一個 C）。提問時為 `tool_use`。步驟之間出現過 0.3 秒的 `idle`，所以要連續兩次看到（間隔約 5 秒）才算停下來。
- **`idle` 不是完成**：提問框還開著、發生錯誤、被取消之後也會變成 `idle`。官方更新紀錄 1.5.25 也寫著，它自己曾在用量用完時誤發「Agent finished」通知。
- 狀態資料中的對話 ID 只是本機編號，不能用來續接。可續接的編號只在離開時印出。
- 使用者已儲存的設定檔，執行前後逐位元組相同：在 `3a8ee06` 的實機測試前後比對，SHA-256 相同（開頭 `98567c1c2d4acd02`）。前提是在本次設定中信任起始資料夾，否則 agy 會自行把它加進已儲存的設定（見失誤 2）。
- 啟動時，agy 會向終端機詢問它是否支援某項通知（OSC 7501）。回答若分段到達，其中一部分會留在輸入框（實機看到 `501;?:states=…`）。因此啟動時設定 `AGY_CLI_OSC7501=off`，這是更新紀錄 1.4.0 提供的開關。

## 事實 J：worker 結束後，一般子程序也會結束（Windows）
- 以測試重現：強制結束 worker 程序後，一般子程序沒有完成；detached 啟動器完成了，新的 worker 也讀到結果。
- 結束啟動器本身時，只有它直接啟動的程式會一起結束；經由 `cmd.exe` 等程式啟動的不會。所以啟動器要結束 CLI 時，在 Windows 使用 `taskkill /t /f`，在其他系統結束整個程序群組。
- `taskkill` 透過 Windows 的 WMI 服務尋找程序（它的程式檔中有 `root\cimv2` 與 `Win32_Process`）。實測單獨執行約 0.5 秒，整個測試集執行時最多 1.1 秒；但電腦重新開機後的第一次完整執行中，有一次停頓了 4 秒以上，原因無法重現。原本只等 5 秒的一項測試因此失敗，現在改用和其他測試相同的 15 秒。外掛沒有承諾結束的時間，所以這不是放寬要求。
- `taskkill` 的回答不能證明程式已結束：它可能逾時，也可能只結束了 `cmd.exe`。所以啟動器不看它的結束碼，而是確認 CLI 已結束，並且沒有任何程式還開著輸出檔（`04558de`）。經由 `cmd.exe` 啟動時，真正的 Codex 仍在執行的情況，就是靠後者發現的。
- Windows 不允許啟動 `taskkill.exe` 時，Node 的 `spawn` 會直接丟出 `EPERM`，不以 `error` 事件回報。這曾使啟動器中斷，而 Codex 繼續執行（第六次審查發現，`1233c27` 修正）。

## 事實 K：Windows 上的改名不是獨占操作
- 起因：`npm run verify` 有一次失敗，同時執行四個啟動器時，有兩個都取得了任務內容。這不是測試不穩定，而是真正的錯誤。
- 實測：4 個執行緒同時取用同一個檔案，各 3000 次。改名：2999 次不只一方成功；改成兩個不同的名稱（啟動器與外掛的情況）：3000 次都不只一方成功；獨占建立檔案：3000 次都剛好一方成功。
- 影響：同一個指令同時執行兩次時，任務可能送出兩次；外掛收回內容的同時啟動器正好取用，則可能在已送出時顯示「沒有送出」。第 2 輪前半的 `run.cjs` 有這個問題；第 1 輪的 `launch.cjs` 只是讀取後刪除，完全沒有獨占機制。
- 修正：以獨占方式建立檔案 `taken`。新的測試讓兩個啟動器和外掛同時取用 200 份內容；在舊程式上會失敗。
- 修改了一項既有測試的預期：第二次收回時，原本預期回答「否」，現在是「是」，因為已收回的內容不會再被送出，當機後重新詢問時應該得到相同的答案。

## 事實 L：Orca 的上限
- 每個外掛的資料存在一個檔案：每個值最多 256 KiB，總共最多 5 MiB、1024 個鍵。值中有 `undefined` 欄位時會被拒絕。
- 面板最多 5000 個節點、約 512 KiB。最長的中文任務：100 個時約 401 KiB，正常顯示；第 2 輪前半保留 200 個任務，在 150 個時面板就完全無法顯示。
- 面板的要求在 30 秒後逾時。Orca 的程式此時只送出取消訊號，不會結束 worker，所以檢查會繼續，結果也會出現在清單。

## 事實 M：Volta 的 `node` 是轉接程式
- 它透過 `cmd.exe` 啟動真正的 Node。參數中沒有空格時不會加上引號，所以路徑中的 `&`、`^`、`%名稱%` 會被解讀；括號、撇號、中文和 `100%` 沒有問題。因此三家服務啟動前都檢查路徑，含有這類字元就拒絕。任務內容從不經過 `node` 的命令列。
- 即使以完整路徑呼叫它，專案裡的 `node.bat` 仍會被執行。
- 它會把自己的資料夾放到 PATH 最前面，而那裡有真正的 `codex.cmd`。所以由它啟動的程序，不論 PATH 原本怎麼設定，都會先找到真正的 Codex（見失誤 1）。

## 事實 N：以 detached 啟動轉接程式，會出現一個主控台視窗
- 起因：在 `c4e9998` 上的實機續問已送出（收到 `turn.started`），10 秒後程式卻中斷，回答遺失。啟動器的紀錄是 `SIGHUP`，Codex 的結束碼是 3221225786（0xC000013A，主控台被關閉）。視窗存在 8.9 秒；是誰關閉的無法確定，當時有人在使用電腦。
- 原因：worker 以 detached 啟動 PATH 上的 `node`。它如果是 Volta 的轉接程式，其中的 `cmd.exe` 會開啟一個看得見的視窗，直到任務結束。關閉視窗就會中斷任務。
- 重現：用模擬的 CLI 故意關閉視窗，得到完全相同的紀錄。
- 修正：worker 先以一般方式啟動 `run.cjs detach`，再由它以真正的 Node 重新啟動自己。修正後使用 Volta 的轉接程式：673 次取樣沒有新視窗；實機續問期間 3047 次取樣，沒有主控台視窗。
- 同時修正：被強制結束的 Codex 原本顯示為 `failed`，現在是 `unknown`，因為任務可能仍在雲端執行。
- 更正：先前「Volta 的 `node` 不會出現新視窗」的結論是錯的。那次探測本身就由 Volta 的 Node 啟動，PATH 最前面已經是真正的 Node，根本沒有用到轉接程式。

## 事實 O：續問也需要 `--skip-git-repo-check`
- 在 `fb1d072` 上，實機續問被本機的 Codex 拒絕：`Not inside a trusted directory and --skip-git-repo-check was not specified.`，沒有送出。假 CLI 原本不檢查這個參數，所以測試沒有發現；現在會檢查。

## 事實 P：專案資料夾裡的同名程式可能被執行
- `cmd.exe` 會先在目前資料夾尋找指令。經過殼層啟動 Codex 時，專案裡的 `codex.cmd` 會被執行。測試沒有發現，因為開發用的 agent 環境設定了 `NoDefaultCurrentDirectoryInExePath`；一般環境沒有。
- 修正：使用完整路徑，並在啟動時設定上述變數。測試環境也不再帶有這個變數，在舊程式上會失敗。
- Node 也一樣，見事實 R。

## 事實 Q：Orca 交給 worker 的環境
- 依 Orca 1.4.320 的程式，worker 只拿到一份固定清單中的環境變數。不包括代理伺服器設定、`CODEX_HOME`、`CLAUDE_CONFIG_DIR` 和 `VOLTA_HOME`。smoke 從 `d76cbff` 起使用同一份清單；更早的實機測試使用終端機的完整環境。
- 在 macOS 與 Linux，Orca 啟動外掛時不會等待登入殼層的 PATH（上限 10 秒），所以外掛找不到 Node 時，終端機仍可能找得到。
- Orca 可能改用 Bun 執行 worker（設定或逐步推出時）。在 Node 24.13.0 與 Bun 1.5.0 上，以上述清單和模擬的 CLI 執行同一個 worker：三家服務、續問、找不到 CLI、移除任務，結果相同（結束碼 0）。Orca 內附的 Bun 沒有命令列，所以用的是公開的同版本，**不是 Orca 內附的那一個**。

## 事實 R：在終端機啟動 Node 而不執行專案裡的檔案
- PowerShell 5.1 把哪些字元當成引號：以它自己的剖析器逐一測試所有 BMP 字元。雙引號字串內有特殊意義的是 U+0022、U+0024、U+0060、U+201C、U+201D、U+201E；單引號字串內是 U+0027、U+2018、U+2019、U+201A、U+201B；沒有其他字元。
- 舊的寫法 `node "<路徑>"`：在 cmd.exe 中會執行專案裡的 `node.cmd`、`node.bat` 等檔案。改用完整路徑沒有幫助（Volta，事實 M）。
- 新的寫法先到啟動器自己的資料夾，再啟動 Node（PLAN §10.3）。在 PowerShell 5.1、cmd.exe、Git Bash 測試，各自再加上類似 Volta 的轉接程式：都執行真正的 Node，仍有終端機（TTY），Ctrl+C 會傳到 Node。在真正的 Orca 終端機中，啟動約 1.7–1.95 秒。
- `Set-Location` 不會改變 PowerShell **程序本身**的目前資料夾。PATH 中沒有以 `.\` 開頭的相對項目（例如 `node_modules\.bin`、`sub`、`a/b`）會從那裡尋找，所以專案裡的 `node.exe` 會被執行，`node.cmd` 會使啟動失敗。同時設定 `[Environment]::CurrentDirectory` 後就不會。沒有任何審查者指出這一點，是擴充測試時發現的。
- **PowerShell 先在 PATH 尋找程式，才載入自己的 `Set-Location`**（第五次審查發現，已重現）。PATH 有相對項目時，專案裡的 `Set-Location.cmd` 會先執行，接著 `node.cmd` 也會。審查者建議寫成 `Microsoft.PowerShell.Management\Set-Location`，實測同樣有問題：專案裡可以有同名的資料夾。現在先以完整路徑執行 `Import-Module`，這個指令一定已經載入（`6065e60`）。從 PowerShell 5.1、cmd.exe 和 Git Bash 啟動都測試過。
- 審查者另外確認，執行原則為 Restricted 或 AllSigned、路徑為 UNC、`PSModulePath` 空白或為 PowerShell 7 的值時，這一行都能執行。
- **受限語言模式**：`[Environment]::CurrentDirectory = …` 會被拒絕，後面的指令照常執行。PATH 有 `node_modules\.bin`（前面沒有 `.\`）時，專案裡的 `node.exe` 會執行（審查者重現；沒有測試真正的 AppLocker 或 WDAC 政策）。依協調者決定，只寫入 README。
- macOS 與 Linux：PATH 含有 `./node_modules/.bin` 或空白項目時，舊的寫法會執行專案裡的 `node`，新的寫法不會。但 npm 安裝的 CLI 以 `#!/usr/bin/env node` 開頭，會用同一個 PATH 再找一次，仍會找到（`b4b738b` 的 CI 發現）。所以啟動器只把絕對路徑交給 CLI（`f3f16e2`）。
- 沒有測試 PowerShell 7、zsh 和 fish：這台電腦沒有安裝。預設終端機為 WSL 殼層時，應該找不到這個 `powershell.exe` 路徑，所以不會送出任何內容；這是推論，沒有測試。

## 事實 S：Orca 讀不到檔案時的回答
外掛的設定檔和儲存檔放在同一個資料夾，由 Orca 的同一段程式讀寫。每一點都註明依據：
- **讀程式**：Orca 1.4.320 的程式。
- **實測**：把這段程式取出來，對一個由 PowerShell 獨占開啟的檔案執行。
- **Orca 實測**：協調者在真正的 Orca 1.4.320 中載入 `ae9b6b6`（12-24 02:07 至 02:10 UTC，Windows 10，沒有送出任務）。

儲存檔：
- 讀不到時，`storage.keys()` 回答空清單，`get()` 回答 null，`delete()` 什麼都不做，三者都不報錯；只有 `set()` 會拒絕（讀程式）。因此外掛先確認自己的 `format` 鍵寫得進去也讀得回來，才相信「沒有任務」。
- 鎖住儲存檔 14 秒並重啟 worker：面板收到的是錯誤（`storage file exists but could not be read`），不是空清單；解除後任務仍在（Orca 實測）。
- 檔案不是有效的 JSON、是空的，或只有 NUL 位元組時，會被當成空的，下一次寫入就取代它（實測）。外掛無法避免，寫在 README 的已知限制。

設定檔：
- 讀不到時，`settings.get()` 回答清單檔中的預設值，也不報錯，鎖住多久就錯多久。`settings.set()` 會拒絕：`storage file exists but could not be read; refusing to overwrite it`（實測）。
- **因此外掛在設定檔中放一個清單檔沒有宣告的鍵 `format` 當作記號。** 協調者要求附上的依據：
  - Orca 接受未宣告的鍵，`get` 也會回傳它：全新啟動後，設定檔的內容是 `format: 1`，儲存檔有 `settings: true`，讀得回來，log 沒有錯誤（Orca 實測）。
  - 全新安裝時沒有檔案，所以沒有記號。外掛寫入記號並讀回來，再於儲存檔記下「已寫過」。之後若看不到記號，就是讀不到或檔案遺失。
  - 設定頁只顯示有宣告的設定。變更一項設定時，只把那個鍵寫進既有的檔案；還原一項設定時，只刪除那個鍵。所以記號會留下（讀程式。**沒有在設定頁實測**）。
  - 設定檔遺失後，使用者變更任一項設定，就會有新的檔案和一次變更事件，外掛從此相信新的內容。任何和預設不同的值，也證明檔案讀得到。
  - Orca 的文件沒有提到未宣告的鍵。如果日後的版本拒絕它，外掛會一直說讀不到設定，並且不送出任何任務。
- 不以「記住變更事件」代替記號：還原設定時一律送出事件，即使檔案被鎖住、其實沒有改變；worker 停止時則收不到事件（讀程式）。
- 把設定改為同時執行 4 個、停用 Codex、停用自動檢查、保留 90 天、停用通知，再由另一個程式獨占設定檔 14 秒：同一個 worker 一直維持這些值。鎖定期間重啟 worker，清理工作拒絕執行（`clean-up failed: Orca cannot read the settings of this plugin, or has lost them`）；面板當時收到的是預設值，解除後恢復正確（Orca 實測。設定是直接改檔案，不是從設定頁修改）。
- 解除安裝時，Orca 會刪除外掛的資料夾和它的儲存資料，不會刪除 `~/.orca-cloud-tasks`（讀程式）。

## 事實 T：Node 24.13.0 的 `rmSync` 在 Windows 上的錯誤
- 路徑含有 `王`、`‟` 或表情符號時，整個程序以 0xC0000409 結束；含有 `é` 時沒有刪除，也不報錯。系統字碼頁為 950。`fs/promises` 的 `rm` 和逐一刪除檔案都正常，所以外掛改用後者（`170966c`）。

## 事實 U：任務會取得哪些程式碼（確認畫面與 README 的依據）
- **Claude**：[官方說明](https://code.claude.com/docs/en/claude-code-on-the-web)寫著，雲端會從 GitHub 複製目前的分支，所以要先推送；沒有 GitHub 可用時會上傳，內容包含所有分支的歷史，以及已追蹤檔案的未提交變更，在 Windows 上不論檔名為何。不接受 API 金鑰或 Console 登入。實機看到的是：`This folder is not a git repository, so the cloud session starts empty: nothing from this folder is copied into it.`。上傳前的詢問見事實 X；協調者在 Orca 裡從 Git 儲存庫送出的任務，回答詢問後取得正確的結果。
- **Codex**：[官方說明](https://learn.chatgpt.com/docs/environments/cloud-environments)寫著，每個任務在自己的工作區執行，環境決定儲存庫與工具。`codex exec --help` 沒有任何傳送本機檔案的選項。0.179.0 的程式裡有 `Use the default environment with the current GitHub project, if available` 這段文字，但它出現在互動畫面的文字之間；`exec` 選項的說明在別處，沒有提到專案。所以**沒有證據**顯示 `codex exec` 會使用目前的專案。外掛仍從空資料夾啟動它，就不必依賴答案。家目錄本身是 Git 儲存庫時，這個空資料夾仍在其中，所以寫在 README 的已知限制。
- **Codex 的帳號**：worker 拿不到 `CODEX_HOME`（事實 Q），所以使用 `~/.codex`。
- **Antigravity**：從空資料夾啟動。實機的畫面顯示 `remote workspace`。

## 事實 V：Antigravity 的權限（確認畫面的依據）
- agy 的更新紀錄：1.5.26 起，遠端 agent 的權限只有 `proceed-in-sandbox` 和 `always-proceed (turbo)`，兩者都不會先詢問；1.5.14 加入 `plan` 模式，可在 `/config` 的 `Agent Mode` 設定。

## 事實 W：Claude Code 自己的錯誤訊息
- 一輪也可能因為用量上限、登入或 API 錯誤而結束，紀錄中看起來和一般的結束相同，只有最後訊息的文字不同。這些文字取自三個版本的程式：2.1.109 和 2.1.314 中交給這類訊息函式的所有文字，以及 2.1.357 中新的寫法（`e9d5673`）；沒有在實機遇過。第五次審查指出缺少兩種（負載過高、組織的額度用完），查程式時又找到兩種（連續 529、伺服器限流），由 `d0ef3ab` 補上。
- 開頭相同的一般回答無法區分，所以顯示為「狀態不明」並附上文字。只看開頭，而且要求後面接的是句尾或標點，所以談論這些錯誤的回答不受影響。訊息本身表示不會再繼續時，顯示為「失敗」（`5da604f`）。外掛不認得的寫法無法和回答區分，會顯示為「本輪已結束」並附上文字。其他結束用語由 `1d6ab1a` 補上。

## 事實 X：Claude Code 在上傳儲存庫之前會詢問
- 起因：協調者在 Orca 裡以 `d0ef3ab` 從 Git 儲存庫送出任務，終端機停在下面的畫面。外掛顯示啟動中，90 秒後變成 `unknown`（`cli_waits`），沒有說明問題。

  ```text
  Upload this repository to Anthropic?
  <資料夾>
  This cloud session isn't starting from GitHub, so Claude Code would upload your local repository instead, including
  unpushed commits and uncommitted changes to tracked files.
  ❯ No, don't start the session
    Yes, upload it and don't ask again for this repository
  enter to confirm · esc to cancel
  ```

- 2.1.357 的程式中有這些文字。選「No」之後是 `Nothing was uploaded and no cloud session was started.`；在無法詢問的地方，同一句話後面接著原因。結束碼從程式中讀不出來，所以外掛只依據這句話，不依據結束碼。
- 修正（`4e3c6ae`）：認得這個問題，並加上通用規則：終端機最後是選單時，一律表示正在等使用者（PLAN §5a 第 15、16 項）。協調者以 `7a30d56` 在 Orca 裡確認有效，結果見下方「在真正的 Orca 裡的測試」。

## 事實 Y：檔案的錯誤代碼代表什麼（Windows，Node 24.13.0）
- 以獨占方式開啟檔案（`O_RDWR | 0x10000000`）時，只要有程式開著它，就得到 `EBUSY`（實測）。libuv 把共用衝突和鎖定都對應到 `EBUSY`，把拒絕存取對應到 `EPERM`。所以啟動器只把 `EBUSY` 當成「還有程式在使用輸出檔」。
- 網路磁碟沒有回應時，`lstat` 的代碼是 `UNKNOWN`；磁碟機代號不存在時是 `ENOENT`（實測）。所以 `ENOENT` 只有在看得到外掛的資料夾所在的位置時才算「不存在」（`3e0fc76`），其他都算「現在看不到」。

## 程式碼審讀的 6 點：先以失敗的測試確認
在第 1 輪的版本 `fbabdea` 上，9 項重現測試全部失敗：
1. Codex 參數沒有 `--env`，設定只有兩項。
2. 沒有狀態列項目；子程序隨 worker 一起結束。
3. `--dangerously-skip-permissions` 成為 CLI 的獨立參數。
4. `.cmd` 轉接檔：結束碼 127，`ENOENT`。
5. 輸出超過 4 MB 時遺失編號。
6. 續問在儲存後當機，重啟時顯示為已完成，其實沒有送出。

另外發現，外掛產生的指令在 PowerShell 5.1 中無法執行。全部修正後，這些測試都保留在測試集中。

## 八次獨立審查與一次驗收
每一項發現、修正的 commit 和測試，都列在 [reviews.md](reviews.md)。驗收者對 `13cc7d7` 的結論是「不通過」（11 項發現），協調者逐項決定修正或說明理由。驗收者在自己的副本中執行：`npm ci` 與 `npm run verify` 結束碼 0，`npm test` 443 項、`orca plugin test` 504 項全部通過，並故意破壞 9 處，都有測試失敗。

「先失敗」的證據：把新的測試放到修正前的程式上執行，再放到修正後的程式上執行。

| 修正 | 修正前 | 內容 |
|---|---|---|
| `991956e` | 16 項中 14 項失敗 | Antigravity 不再有 `done` |
| `a619353` | 新的測試在核心 24 項、provider 11 項、檢查 1 項失敗 | Claude 檢查的額度 |
| `84dbafb` | 4 項失敗 | 確認的內容就是啟動的內容 |
| `099ce26` | 8、7、5、2 項失敗（儲存、啟動、設定、排隊） | 讀不到不等於沒有 |
| `61d6aaf` | 8、5、1 項失敗（啟動、面板、移除） | 說明啟動的結果 |
| `586ed67` | 5、4、3 項失敗（provider、啟動器、核心） | 睡眠與時鐘 |
| `6b22226` | 5、2 項失敗 | 狀態列、缺少 Node |
| `12a6ca8`、`a976fac` | 6、1 項失敗 | 驗證工具本身 |
| `e61f1bb` | 7、5 項失敗 | smoke |
| `b4b738b`、`f3f16e2` | 27、8、2、1 項失敗（啟動器、provider、Codex 資料夾、畫面） | 第三次審查，A 組 |
| `9a15f82` | 8、2 項失敗 | B 組：儲存與設定 |
| `cda4059` | 19、5、3 項失敗 | C 組：重新開啟的對話 |
| `b228a4e` | 39、5 項失敗 | D 組：Claude 一輪的結束 |
| `be1a229` | 1 項失敗 | E 組：續問的文字 |
| `ae9b6b6` | 4 項失敗 | 讀不到設定時不使用預設值 |
| `6065e60` | 8 項中 7 項失敗 | 專案裡的 `Set-Location.cmd` |
| `04558de` | 3、1 項失敗（移除、啟動前） | 真的結束後才記錄「已停止」 |
| `5b8e193` | 4、3 項失敗 | 只使用自己的資料夾 |
| `c6a71cc` | 2 項失敗 | 沒有讀到設定就不發通知 |
| `55faa1c` | 6 項中 5 項失敗 | 無法建立執行資料夾，就是沒有送出 |
| `c269739` | 3 項全部失敗 | 結束後的手動檢查不重新開始自動檢查 |
| `a30f982` | 5 項全部失敗 | 舊回答不是詢問 |
| `952e50f` | 1、2 項失敗（核心、面板與 worker） | 「捨棄」只移除草稿 |
| `56348e5`、`0e883ad` | 各 1 項失敗 | 被拒絕的續問文字；工作區清單的「讀取中」 |
| `d0ef3ab` | 6 項失敗 | 四種錯誤訊息 |
| `4e3c6ae` | 5、6、1 項失敗（畫面、provider、核心） | 選單與是否上傳的詢問 |
| `1233c27` | 2 項失敗 | 無法啟動 `taskkill` |
| `11d376e` | 5、1 項失敗（provider、啟動器） | 家目錄暫時沒有回應 |
| `5213ca6` | 5 項失敗 | 已結束的一輪保留原因 |
| `b80bdf6` | 2 項失敗 | 沒有送出時不說「無法確定」 |
| `f6a0b16` | 3、3 項失敗（設定、worker 與面板） | 設定檔遺失之後，以及設定變更後的通知 |
| `7a30d56` | 沒有失敗：原本就正常，只補上測試 | 外掛的資料夾本身是連結 |

另以「故意破壞」的方式檢查測試：在 `fb1d072` 的副本中逐一破壞 29 條安全規則，全部都有測試失敗。之後每一組修正也都這樣做，共超過 90 條；第一次沒有被發現的 13 條，都補上了測試。`3b6d793` 之後的修正也這樣檢查，共 102 處；第一次沒有被發現的 5 處，都補上了測試。

## 自我審查找到的其他問題（均已修正並有測試）
- 真正的 Orca 會拒絕含有 `undefined` 的紀錄，所以每次確認送出都會失敗。原本的測試用儲存區太寬鬆，現在與 Orca 一樣嚴格。
- 清理功能原本會刪除「沒有任務使用的資料夾」，因此開發版或 `orca plugin check` 會誤刪另一份外掛的資料。
- 狀態被拒絕時，連同編號也一起遺失。
- worker 結束時中斷的 Claude 檢查，被計為一次失敗。
- 只能經過殼層啟動的 Codex（例如 Volta 的轉接檔）從未被認出，任務停在「啟動中」，之後變成 `unknown`。
- 檢查超過 30 秒時，面板顯示「外掛發生錯誤」，其實檢查仍在進行。
- 在 Linux 上，測試的假終端機沒有結束其中的程式，導致測試程序不結束。只影響測試。

審查期間自己發現的問題列在 [reviews.md](reviews.md) 最後一節。

## 真正的 CLI 只有 smoke 能啟動
依協調者要求，不能只靠 PATH 的順序。程式要求說明 CLI 可以來自哪個資料夾，其他位置的程式在啟動前就被拒絕；沒有說明就報錯；測試程序不能指定「已安裝的 CLI」。只有外掛本身和 `npm run smoke -- --live` 可以。說明見 [VERIFICATION.md](VERIFICATION.md)。

## 試跑：真正的 Orca 終端機，模擬的 CLI（不是 L2）

| 時間 | commit | 結果 |
|---|---|---|
| 12-23 21:30 | `a976fac` 加上尚未提交的修改 | 三家都通過，結束碼 0 |
| 12-23 23:08 | `1d7cbe4`，沒有改動 | 三家都通過，結束碼 0。Codex 4 秒（含續問）；Antigravity 34 秒，狀態依序為 `pending`、`starting`、`running`、`unknown`；Claude 69 秒，自動檢查 1 次，並使用指定的設定檔 |

Antigravity 的模擬程式會重現輸入框中的殘留文字，smoke 兩次都只送出 `/exit`。

## L2 實機測試

全部透過外掛真正的 TaskService 與 provider，**沒有經過 Orca 面板，所以不是 L3**。除另有說明外，指令為 `npm run smoke -- --live --provider <名稱>`（較早的版本還沒有 `--live`），在已推送且沒有改動的 commit 上執行，結束碼直接來自該程序。「驗證碼」是由任務中的隨機值算出的 SHA-256 前 12 個字元，不在任務文字中。

| 時間 | commit | 內容 | 結果 | 結束碼 | 證據 |
|---|---|---|---|---|---|
| 12-23 17:35 | `fb1d072` | Codex 新任務 | 通過 | — | `6b2c0686…`，`Linux`，驗證碼 `53faf5c559e7`，55 秒 |
| 12-23 17:35 | `fb1d072` | 同一次執行的續問 | **失敗** | 1 | 本機的 Codex 拒絕，沒有送出（事實 O） |
| 12-23 17:47 | `c4e9998` | Codex 續問（一次性腳本） | **失敗** | 1 | 已送出，回答遺失，狀態 `unknown`（事實 N） |
| 12-23 18:13 | `8a36e53` | Codex 續問，接在 `6b2c0686…` 上（經協調者同意） | 通過 | 0 | 同一個雲端任務，新驗證碼 `ae1a80a6c128`，並重複第一輪的 `53faf5c559e7`，16 秒 |
| 12-23 17:35 | `fb1d072` | Claude 新任務 | 通過 | 0 | `session_01Xx…`，`Linux`，驗證碼 `6622018c1071`，自動檢查 1 次，77 秒。之後程式有改動，不作為發版依據 |
| 12-23 18:38 | `3a8ee06` | Claude 新任務 | **沒有送出** | — | 設定檔停在 Claude 的首次設定畫面。沒有操作該畫面，由我中止 |
| 12-23 18:38 | `3a8ee06` | Antigravity 新任務 | **未通過** | — | 第 1 輪在 53 秒取回 `Linux` 與驗證碼 `86117125b92a`；接著多送出一輪（失誤 4），由我中止。當時仍顯示 `done`，現在不會 |

上表之後，程式又有許多修正，而且沒有再以 smoke 送出任務。依協調者的決定，發布所依據的實機測試改為在 Orca 裡進行，見下一節。

開發中途的實機探測（不是 L2）：Claude 1 次，驗證碼 `8b5e45d21648` 相符，並以提問結束；Antigravity 1 次，驗證碼 `d63ef75afc75` 相符，同一段對話再加 1 輪提問。兩者都用來取得上述的實錄。

## 在真正的 Orca 裡的測試（L3，由協調者進行）

協調者把外掛載入 Orca 1.4.320（Windows 10），日期是 12 月 24 日，時間為 UTC。這是外掛本身在 Orca 裡的執行，不是 smoke。任務要求回報 `uname -s`，以及一個隨機值的 SHA-256 前 12 個字元。以下依協調者的回報整理；雲端編號沒有提供，所以沒有記錄。

| 時間 | commit | 內容 | 結果 |
|---|---|---|---|
| — | `3b6d793` | 載入、面板、狀態列、三家的草稿、確認畫面、捨棄、重啟 worker（沒有送出任務） | 正常，log 沒有錯誤。工作區清單還在讀取時，選單是空的，看起來像故障（`0e883ad` 修正） |
| 02:07–02:10 | `ae9b6b6` | 鎖住設定檔與儲存檔（沒有送出任務） | 通過，見事實 S |
| 04:49–04:58 | `d0ef3ab` | Codex 新任務與續問 | 通過。`running`、`done`，答案正確；續問是第 2 輪，並重複第一輪的答案。連按兩次確認只送出一次。確認時的環境與設定不同時，拒絕送出（`settings_changed`） |
| 04:49–04:58 | `d0ef3ab` | Antigravity 新任務 | 通過。`running`、`unknown`（`agy_stopped`），答案正確，全程沒有 `done`。「開啟終端機」會切到它的終端機 |
| 04:49–04:58 | `d0ef3ab` | Claude 新任務，從 Git 儲存庫送出 | 答案正確，由自動檢查發現 `done`。過程是 `starting`、`unknown`（等待是否上傳的詢問）、`running`、`done`。**詢問沒有顯示為「需要你處理」**（事實 X，`4e3c6ae` 修正） |
| 04:57–05:00 | `d0ef3ab` | 以 `/exit` 離開 Antigravity，再按「開啟終端機」 | 通過。在新的終端機回到同一段對話，狀態維持 `unknown` |
| 04:57–05:00 | `d0ef3ab` | 重啟 worker，移除任務 | 通過。三個任務的狀態都保留。`unknown` 的任務沒有先顯示警告時，拒絕移除（`task_changed`）。三個都移除後，`runs` 資料夾是空的，儲存檔只剩設定 |
| 04:52–04:58 | `d0ef3ab` | 系統通知 | Codex 2 則（04:52:11、04:52:21）與 Claude 2 則（04:55:36、04:57:40）都在 Windows 的通知紀錄中。**Antigravity 的那一則不在紀錄中，原因未證實** |
| 05:10:53 | `d0ef3ab` | 三個範例任務同時觸發通知 | 三家各一則，都到達 Windows |
| 05:12:11 | `d0ef3ab` | 沒有任務在等待時，按下狀態列項目 | 顯示摘要通知 |
| 05:46–05:48 | `7a30d56` | Claude 是否上傳的詢問，回答「No」（沒有送出任務，不使用額度） | 通過。按下確認後 5 秒顯示 `needs_input` 與問題，Windows 收到通知。狀態列顯示「雲端 1 · 1 個需要你」，按下後直接切到那個終端機。回答「No」後是 `failed`（`claude_not_started`），並顯示 `Nothing was uploaded and no cloud session was started.`。移除後 `runs` 是空的，log 沒有錯誤 |

`d0ef3ab` 之後的程式修正，除了是否上傳的詢問，都只以模擬的 CLI 測試。沒有在 Orca 裡測試的項目，列在 README 的「測試情況」。

`images/panel.png` 是協調者以範例任務在 Orca 中製作的畫面，不是上述測試的證據。

## 實機花費

| 服務 | 協調者允許 | 使用 | 說明 |
|---|---|---|---|
| Codex | 2，後來加 1 次續問 | 3 | 新任務 1、續問 2（被本機拒絕的那次沒有送出）。**另有 4 個超額任務，以及 1 個不確定是否送出的任務**，見失誤 1 |
| Claude | 4 | 2 | 探測 1、L2 1。另有約 25 次進度檢查，共約 0.03 美元 |
| Antigravity | 4，後來加 1 個新任務 | 5 | 探測 1、提問 1、失誤造成 2（失誤 3、4）、L2 1。後來加的 1 個沒有使用 |

這張表只有我送出的任務。協調者在 Orca 裡送出的任務不在其中。

## CI

三個系統全部通過：`fbabdea`（`51369910761`）、`b1312aa`（`51408024209`）、`3a8ee06`（`51408900872`）、`170966c`（`51421824179`）、`991956e`（`51424959613`）、`b7ad896`（`51430079977`）、`099ce26`（`51432320185`）、`61d6aaf`（`51435005805`）、`586ed67`（`51436576760`）、`6b22226`（`51437683957`）、`a976fac`（`51440831975`）、`e61f1bb`（`51443232119`）、`fd7b9f7`（`51444437072`）、`f3f16e2`（`51452901438`）、`9a15f82`（`51455723188`）、`cda4059`（`51457927624`）、`be1a229`（`51459213936`）、`1d7cbe4`（`51460317257`）、`3b6d793`（`51484082112`）、`ae9b6b6`（`51488197716`）、`6065e60`（`51489961949`）、`04558de`（`51491305475`）、`5b8e193`（`51492023131`）、`c6a71cc`（`51492365684`）、`c269739`（`51510635294`）、`a30f982`（`51510966952`）、`952e50f`（`51511331317`）、`0e883ad`（`51511808947`）、`e5e6e18`（`51512267544`）、`13cc7d7`（`51513274733`）、`7a30d56`（`51519949634`）、`9d11c89`（`51530906051`）、`3e0fc76`（`51531966787`）、`dabfa68`（`51536291678`）。

沒有全部通過：

| commit | 執行 | Windows | Linux | macOS |
|---|---|---|---|---|
| `35a45ad` | `51391487969`、`51391474916` | 通過 | **失敗**：測試的假終端機沒有結束其中的程式（已修正） | 取消 |
| `fb1d072` | `51394043569` | 通過 | 通過 | 15 分鐘內沒有機器 |
| `c4e9998` | `51398412221` | **失敗**：假 CLI 在寫完設定檔之前就記錄自己已啟動（已修正） | 通過 | 通過 |
| `8a36e53` | `51403912853` | 通過 | 通過 | 15 分鐘內沒有機器 |
| `a619353` | `51426977493` | 通過 | 通過 | **失敗**：測試依賴電腦的速度（`b7ad896` 修正） |
| `84dbafb` | `51427876505` | 通過 | 通過 | **失敗**：同上 |
| `b4b738b` | `51452246856` | 通過 | **失敗**：真正的錯誤，npm 安裝的 CLI 仍找到專案裡的 `node`（事實 R，`f3f16e2` 修正） | **失敗**：同左 |
| `b228a4e` | `51458771310` | 通過 | **失敗**：模擬的 agy 太快結束，沒有看到執行中（`1d7cbe4` 修正測試） | 通過 |
| `e4a84d0` | `51522971209` | 通過 | **失敗**：模擬的 agy 太快結束，測試沒有看到執行中（`fb78244` 修正測試） | 通過 |

`c5fe460`、`96b0aeb`、`d76cbff`、`12a6ca8`、`55faa1c` 和 `d0ef3ab` 的執行因為下一次推送而取消。沒有機器時，GitHub 的說明是「The job was not acquired by Runner of type hosted even after multiple attempts」，原因為 macOS arm64 機器不足；`b1312aa` 起改用 Intel 機器。CI 上沒有 Orca，所以 8 項檢查中的 4 項顯示 `SKIPPED`，最後一行是 `NOT FULLY VERIFIED`。

## `npm run verify:repeat`

| commit | 結果 |
|---|---|
| `3b6d793` | 3 次都通過，結束碼都是 0，各 47、46、42 秒 |
| `dabfa68` | 2026-12-24，3 次各 8 項全過，結束碼皆為 0，各 61、61、69 秒，期間無變更 |
| `5ae729a` | 2026-12-24，Windows 連續 3 次各 8 項全過，結束碼皆為 0，各 71、77、76 秒，期間無變更 |
| `c67cfd6` | 2026-12-24，Windows 連續 3 次各 8 項全過，結束碼皆為 0，各 59、58、59 秒，期間無變更 |

`c67cfd6` 另跑 `npm test`（610/610）與 `orca plugin test`（674/674），都沒有略過，結束碼皆為 0。[首次 CI](https://github.com/jaylooloomi/orca-cloud-tasks/actions/runs/51542931585/attempts/1) 的 Windows、Ubuntu 通過，macOS 在模擬 CLI 的 `taskkill: fails` 案例讀取呼叫紀錄時發生 `Unexpected end of JSON input`。[只重跑 macOS 後通過](https://github.com/jaylooloomi/orca-cloud-tasks/actions/runs/51542931585/attempts/2)。三個系統各略過 4 項需要 Orca 的檢查，另略過的測試分別是 Windows 0 項、Ubuntu 14 項、macOS 15 項。

`5ae729a` 另跑 `npm test`（609/609）與 `orca plugin test`（673/673），都沒有略過，結束碼皆為 0。兩組測試有重疊，不能相加。

[CI 51540066154](https://github.com/jaylooloomi/orca-cloud-tasks/actions/runs/51540066154/attempts/2) 的 Windows、Ubuntu 首次通過。[macOS 首次執行](https://github.com/jaylooloomi/orca-cloud-tasks/actions/runs/51540066154/job/159286578879) 的核心與供應商測試耗時 120.1 秒，達到 120 秒上限而失敗，只重跑該工作後通過（106.9 秒）。三個系統各略過 4 項需要 Orca 的檢查，另略過的測試分別是 Windows 0 項、Ubuntu 13 項、macOS 14 項。

只列出已推送且工作區乾淨的實測版本。後續提交需重新驗證，不沿用上表的結果。

## 第 2 輪的失誤
1. **誤啟動真正的 Codex，超出額度。** 調查視窗問題時，探測程式啟動了 4 個真正的 Codex 雲端任務，內容都是 `hello`；4 個都印出了編號。第 5 次在 3 秒後中斷，**不確定是否送出**。記錄到的編號：`6b2c0b5c…`（17:56:44）、`6b2c0ba3…`（17:57:55），另外兩個沒有記錄。前兩個任務執行了 35 和 38 秒，另外兩個在 40 秒時仍在執行。沒有設定環境，所以是唯讀；內容不含任何私人資料。原因：我只檢查了自己設定的 PATH，但 Volta 把真正的 Codex 放到最前面（事實 M）。當下已向協調者回報、刪除該探測程式，並加入上述的限制機制。
2. 早期探測時，agy 自行把兩個暫存資料夾加進使用者已儲存設定的 `trustedWorkspaces`。沒有手動修改該檔案；擁有者可以刪除這兩項。
3. Git Bash 把 `/exit` 轉換成路徑，因此多執行了一輪 Antigravity（已計入花費）。
4. **smoke 又多送出一輪 Antigravity。** 終端機的回答有一部分留在輸入框（事實 I），接著輸入 `/exit` 並按 Enter，整段文字就成為新的一輪。因此總共用了 5 輪，超過允許的 4 輪。現在輸入框裡必須正好只有 `/exit` 才會按 Enter。
5. **又一次直接啟動真正的 `codex`**（約 20:08）：手動執行 `codex --version` 和 `codex exec --help` 來閱讀說明。沒有送出任何內容，也沒有使用額度，但違反「只有 smoke 能啟動真正的 CLI」。之後的說明文字都直接從程式檔讀取。
6. 測試曾經三次啟動一個真正的舊版 Claude CLI，因為它和 `node.exe` 在同一個資料夾。它因為不認得選項而直接結束，沒有送出任何內容。當時改成只使用獨立的 PATH，但失誤 1 證明這樣不夠；現在由程式本身拒絕。
7. 修改收回機制時，一項測試中不存在的路徑被真的建立出來，在 C 槽留下一個小資料夾（已刪除）。因此加上「只在自己的資料夾寫入」的規則（`f3f16e2`）。
8. **先前的修正帶來新的錯誤**，由第三次審查發現：以儲存的程序編號結束程式（`61d6aaf`）、檢查 Node 時拒絕其實可以執行的任務（`6b22226`）、截短的最後回答永遠不算結束（`a619353`）、被拒絕的續問文字被刪除（`61d6aaf`）。之後的審查又找到幾項，例如 `files_unusable` 蓋掉「這一輪已結束」，並重新開始使用額度的檢查（`5b8e193`，由 `5213ca6` 修正）。都已修正。
9. 測試依賴電腦的速度，使 CI 失敗（見 CI 表）。
10. Antigravity 的新規則（`991956e`）是和測試一起寫的，事後才在舊程式上確認測試會失敗。其他修正都是先寫測試。
11. 曾經誤認狀態資料中的對話 ID 可以續接，實測後更改設計。
12. 視窗檢查的第一次結論是錯的（事實 N 的更正）。第一次比較各種殼層時，使用的轉接程式也不像 Volta，因此漏掉事實 M 的第二點，後來重測。
13. 測試在暫存資料夾留下 719 個資料夾（均為測試自己建立，已刪除）。現在結束時會重試清理，執行 `npm run verify` 後為 0 個。
14. 我沒有面板的截圖：`orca plugin shot` 需要 Orca 視窗在背景，當時視窗正在使用，因此被拒絕，沒有再試。後來由協調者製作。
15. **看到問題卻沒有修**：我自己先注意到 `stopped` 記錄得太早，當時判斷不值得修改。協調者隨後把它列為必修（P2），判斷是對的：Codex 可能仍在執行，而任務和檔案已被刪除。
16. 處理設定變更的第一版會無止境地重複：讀取設定時會寫入記號，Orca 為此送出變更事件，外掛又再讀一次。worker 的測試因此停住，在提交前就發現並修正。
17. 我為 Claude 是否上傳的詢問寫規則之前，從未在 Git 儲存庫中測試過 Claude，所以沒有發現這個最常見的情況。它是由協調者在 Orca 裡發現的。

### 上架圖片重拍準備（2026-12-24）

Orca 1.4.320 在視窗可見時拒絕 `shot --scenario`，這次沒有更換 `images/panel.png`。以下情境透過模擬的 `tasks.list` 回應提供範例卡片，不將任務放入 worker 儲存區。`orca plugin check . --json` 的元件樹顯示 Claude 等待回答、Antigravity 狀態不明，兩者都有 Check now。Claude 已檢查 7 次，上次在 2 分鐘前，依排程下次在 8 分鐘後。

在 Orca 視窗已隱藏或最小化時，從專案根目錄執行以下指令。取三張圖的完整卡片並排，輸出 1440 × 900。仍須逐張確認實際顯示時間、文字、按鈕和裁切。範例圖不能充當實機驗收證據。

```sh
orca plugin shot . --scenario listingDraft --theme dark --width 456 --out .orca/shots/draft.png --json
orca plugin shot . --scenario listingProgress --theme dark --width 456 --out .orca/shots/progress.png --json
orca plugin shot . --scenario listingFinished --theme dark --width 456 --out .orca/shots/finished.png --json
```

## Windows 事件檔鎖定與清理重試（2026-12-24）

- 在 `c1eba28`（供應商程式與 `5ae729a` 相同）加入離線測試，以目前測試程序的 PID 模擬啟動器，寫入 `events.jsonl` 和 `stop`。正常時清理回傳 false。以 Windows PowerShell 的 `FileShare.Delete` 開啟事件檔，允許刪除但阻止讀取。此時 `unread=true`、`alive=false`，舊版回傳 true，資料夾、停止要求和事件檔全部消失。新增測試 1 項失敗。
- `0030a03` 遇到無法讀取的紀錄就回傳 false，讓後續清理重試。解鎖後啟動器仍活著時保留檔案，寫入 `stopped` 後才刪除。再清理已刪除的資料夾仍成功。原有的未建立目錄、磁碟暫時離線和正常刪除判斷不變。
- `node --import tsx --test --test-reporter=spec --test-name-pattern="unread launcher|counts as deleted|are deleted whatever|are kept while their launcher runs" src/providers/scripts.test.ts` 通過 4 項，略過 0 項。
- 已證實的是本機檔案消失。若在 Codex 取得編號前移除任務，啟動器可能來不及讀取停止要求而繼續執行。這是風險推論，未啟動真正的 Codex 或送出雲端任務。

## 模擬 CLI 呼叫紀錄（2026-12-24）

`fake-cli.cjs` 以 `appendFileSync` 建立或開啟檔案後才寫入一行。測試在另一程序輪詢，可能先看到空檔或尚未寫完的最後一行。CI 的錯誤堆疊無法區分這兩種時序。在 `c67cfd6` 分別建立這兩種狀態，新增的兩項測試都失敗。修正後只讀取已寫入換行的紀錄，完整但損壞的行仍會拋出錯誤，即使使用名稱篩選也一樣。`node --import tsx --test --test-reporter=spec --test-name-pattern="fake call log|is not recorded as stopped" src/providers/providers.test.ts` 在 Windows 通過 4 項，沒有略過。只有測試工具讀取這個檔案，未改正式程式或逾時上限。

## 上架範例圖重拍結果（2026-12-24）

協調者在 `c67cfd6` 使用最小化的 Orca 1.4.320，依上列 `plugin shot --scenario` 指令以深色、寬 456 像素重拍。即使已最小化，擷取結果仍可能是先前的影格。每張都必須目視核對情境、按鈕、時間與隱私，不能只看指令是否成功。

只使用核對過的 `listingDraft-2.png`、`listingProgress-2.png`、`listingFinished-4.png`。取各圖從 TASKS 開始的完整卡片，保持原像素並排，另加標題，輸出 `images/panel.png`（1440 × 900）。成品可見兩個 Check now，Claude 下次檢查顯示 7 分鐘後，Antigravity 顯示 Unknown。文字與按鈕未裁切，未見私人資料。這是範例畫面，不計入實機驗收。


## 手動版候選驗收及改版分界（2026-12-24 至 25，Windows）

候選版 1.0.0，`c8b2e5f84dec3f1b00d6f9935ac4e66828c8f4d0`。Orca 1.4.320 起測、1.4.322 收尾。以下證據屬於手動派工版。2026-12-25 暫緩發布，後續 [Agent 派工提案](AGENT-DISPATCH.md) 尚未實作。

- **離線。** `npm run verify:repeat` 三輪各 8 項通過，結束碼均 0，54、55、54 秒。核心 612 與 Orca 676 項測試均未略過，兩組有重疊。[三平台 CI](https://github.com/jaylooloomi/orca-cloud-tasks/actions/runs/51546066406) 首次通過，各略過 4 項需要 Orca 的檢查。Windows、Ubuntu、macOS 分別另略過 0、14、15 個測試。
- **安裝。** `orca plugin install jaylooloomi/orca-cloud-tasks@c8b2e5f84dec3f1b00d6f9935ac4e66828c8f4d0` 核對權限和當次指紋後安裝。解析版本一致且已啟動。移除後才用 `orca plugin dev load .` 載入同一版。未從社群目錄安裝。
- **三家。** 用 `orca plugin dev request .` 呼叫 `tasks.create`、`tasks.confirm`、`tasks.get`、`tasks.followUp`、`tasks.open`。在空白非 Git 工作區各送一題，未另跑 smoke。四筆回覆都含 Linux，並逐筆重算驗證碼吻合。Codex 0.179.0 兩輪同編號，續問答對兩題。Claude 2.1.357 等待信任後原程序建好工作階段，自動查詢一次判定本輪結束。Antigravity 1.6.4 從執行中轉狀態不明，重開原對話仍為狀態不明。未將可核對的答案視作 CLI 確認已完成。
- **介面。** `orca plugin shot` 取得實機深淺色、窄寬、空清單和等待狀態，按狀態列切到正確的終端機。鎖住設定、儲存檔後各自重啟 worker，解鎖恢復原草稿。兩張舊畫面不採計。改為先鎖住空的測試儲存檔再載入，首次擷取回報 invalid_argument，第二次實際顯示「無法載入任務」與「重試」。解鎖後恢復。Windows 通知中心有 5 筆符合合成題目的通知，無法證明有人看見橫幅。
- **另外測試 Claude 上傳詢問。** 在原已信任的空白目錄內建立無遠端、單一合成檔的 Git 儲存庫。透過同一版的 `tasks.create` 與 `tasks.confirm` 啟動一次，`orca terminal read --screen` 確認上傳選單預選 No。外掛顯示 `needs_input` 並送達 Windows 通知。使用者回報選 No。程序以 1 結束，終端機已退出且可讀輸出為零，`tasks.get` 回報 `unknown / cli_no_session`。一次啟動、無雲端編號、未重送。符合無明確輸出時的保守判定。未取得 CLI 明確拒絕字樣，不能獨立證明未上傳或未建立工作階段。6 項隔離測試均通過，不當作本次實機拒絕證明。
- **清理與證據。** 使用 `tasks.forget`、`orca plugin dev unload .`，核對原設定和儲存檔雜湊相同。合成專案已從 Orca 移除，原目錄還原空白。只在本機留存驗收資料，包含 `proof.json`、`notification-evidence.json`、`installed-redacted.png`、`wait-redacted.png`、`light-370-redacted.png`、`light-490-redacted.png`、`l3-9adf743f-blocked2.png`、`e918/final.json`。沒有公開使用者畫面或完整編號。

## 2026-12-25　唯讀清單和 Agent 派工離線原型

Windows，Orca 1.4.322，Node 24.13.0。驗證版本 `aecf4cf3ecf46a80d5ad478641ee05f04b9e12d8`，含清單 `10104b5` 與隱私修正 `f38207b`。

- 用 `10104b5` 的乾淨匯出加上三個回歸案例執行 `orca plugin test .`，654 項中 3 項失敗。重現指令被截短後當成標題、清單列夾帶詳細資料及通知引用指令。修正後由完整驗證重跑。
- `node --import tsx --test scripts/dispatch-lab.test.mjs` 通過 14 項，未略過。測試含同時派工、重啟、已刪除的事件、撤回授權、讀取隔離及舊回覆。加上撤權時清單不得殘留草稿的斷言後先失敗，修正後通過。三家均用模擬供應商，事件來源與意圖由測試給定。
- `node scripts/verify.mjs` 結束碼 0，8 項全過，無略過。核心與供應商測試 52.3 秒，Orca 測試 53.6 秒。空白目錄限制供應商 CLI。沒有載入、安裝、發送或推送。清單情境由檢查工具驗證，尚未在 320 像素的實機面板量測。
- 目前沒有正式版原對話直接派工、閒置後喚回、跨工作區可見性或市集安裝的證據。測試層次和待辦見[改版規劃](AGENT-DISPATCH.md)。

## 2026-12-25　方案 A 開發版，尚未完成發版驗收

版本 `831ab7aed5f9a8da8b9f38380a0ddb2eceba9d8d`。以下本機結果由項目 49 的驗收紀錄提供，附件留在該項目。

- Windows 執行 `node scripts/verify.mjs`（等同 `npm run verify`）八項全過。面板隔離測試 15/15 通過。未據此計為同一提交連續三輪。
- 實際開發版核准原七項權限，清單見[安裝說明](../README.zh-TW.md#安裝)。Orca 深色 320、455 px 空清單零錯誤。尚不能證明有資料時的版面、淺色、真實派工或安裝版行為。
- 唯讀核對 [CI 51770729290 第一次執行](https://github.com/jaylooloomi/orca-cloud-tasks/actions/runs/51770729290/attempts/1) 的完整提交相符。Windows、Ubuntu 成功，macOS 26 Intel 的核心與供應商測試失敗（87.8 秒）。失敗案例涵蓋本機呼叫與會話隔離、競爭程序在回應遺失後只保留一次。整體失敗，原因待查。
- 新版兩入口尚未實際送出雲端任務，未上架。三家實測、同筆續問、完整 L3、獨立審查、三平台全綠、三輪 L1、GitHub 重裝及收錄後市集安裝仍依[發版條件](VERIFICATION.md#發版條件全部必要)執行。

## 2026-12-25　修正 macOS 測試路徑與派工限制

- macOS 暫存位置的 /var 可能是連結。只將測試目錄改為實體路徑，供應商啟動前仍拒絕連結。提交 `06cc95a9ba1f6becf6321ca4a7f36aef315254c9` 的 [CI 51771867083](https://github.com/jaylooloomi/orca-cloud-tasks/actions/runs/51771867083) 三平台首次通過。CI 沒有桌面 Orca。
- Windows、Orca 1.4.322，先核對沒有進行中或失讀的任務，再以 `orca plugin dev load` 載入 `9d53c99ce4229b8655ae1ca7e8da8cc7199cfaf6`。核對七項權限未變，租約指向同版入口及 Orca 隨附的命令列工具。僅依工作目錄查找的前版沒有取得命令列路徑。沒有派工。
- Windows 隔離空目錄，`node --test scripts/agent-command.test.mjs` 四項通過。啟動、續問、留言及來源以假服務測試。轉傳、問答、內容不符、跨對話、過期及送出前變更都不能派工，重試同一事件不多送。只證實模擬結果。
- `095e5be54f7f43be5d772981ba0d0ac4009f4cf1` 的程式在 Windows 執行 `node scripts/verify.mjs`，八項全過。先重現滿載時關閉再開啟服務會送出舊排隊項目、完成項目淘汰後舊請求可再送。修正後含重啟的測試通過。新測試曾將 true 推斷成 boolean，使兩項型別檢查失敗，已修正。此輪非發版三連驗證，沒有動用雲端額度。

## 2026-12-25　Windows 桌面側欄與獨立留言

`402a8d4b366d5d8b877eaea8cbb2247723e91260` 在 Windows、Orca 1.4.322 以空白 `CLOUD_TASKS_CLIS_WITHIN` 目錄隔離，執行 `node scripts/repeat-verify.mjs`，三輪各八項全過，54、54、55 秒，開始及結束均為同一已推送版本，工作樹乾淨。[CI 51773990807](https://github.com/jaylooloomi/orca-cloud-tasks/actions/runs/51773990807) 三平台首跑成功。

`orca plugin shot local.cloud-tasks --width 320` 與 455 的深色空白側欄均載入完成、沒有錯誤。初次載入後立刻拍攝曾因面板尚未就緒失敗。視窗可見，指定淺色仍回報深色，未計為淺色通過。開發版以合成的唯讀 Agent 狀態列在 420、1280 px 各拍一次供文件與市集展示，未使用雲端，原始 PNG 直接保存，拍攝後清單與範例檔案皆為零。兩張圖展示不同數量的範例。

獨立複驗通過滿載撤權、舊收據及重啟測試，但桌面會為獨立留言附上 `plain: true`。加上該欄後在隔離副本重現拒絕。修正只放行布林 true，字串、附件、問答與轉傳仍拒絕。修正後 `node --test scripts/agent-command.test.mjs` 四組全過，須重新執行發版驗證。

## 2026-12-25　GitHub 安裝與 Agent 草稿

- `1eeca1d3eadf71577c81baf55fc060f3f45a62c7` 在 Windows 以 Node.js 24.13.0、Orca 1.4.322 執行 `node scripts/repeat-verify.mjs`。乾淨工作樹連續三次各 8 項通過，53、53、52 秒。[CI 51774764402](https://github.com/jaylooloomi/orca-cloud-tasks/actions/runs/51774764402) 三平台首跑通過。獨立複驗確認布林 plain 相容，字串、附件、問答及代發拒絕。
- 依完整版本執行 `orca plugin install jaylooloomi/orca-cloud-tasks@<SHA>`，核對指紋、七項權限及 99 份檔案的內容雜湊與本機匯出相符，再執行核准命令。確認為 Git 來源、running、非開發版，320 px 深色側欄已載入。不存在的紀錄查詢回 not_found，隔離空白 CLI 的 Bot 代寫事件回 owner_instruction_required，未產生工作或使用雲端額度。
- `323f5a61ca1293a9b2df0a9ef5bf895c916f2db6` 新增本機草稿。舊版測試無法自動帶入。修正後 `node scripts/verify.mjs` 8 項全過，使用隔離目錄和假服務。獨立複驗發現草稿失效會清空使用者改稿，兩個回歸案例在修正前都取得空字串。
- `51390a1857187b4517742ee8588d5286600edc50` 在隔離副本只載入 panel.test.tsx 及 agent-draft-integration.test.tsx 後執行 `orca plugin test`，22/22 通過。已修改的文字或服務都會保留，檢查前不可用舊草稿送出。此結果限模擬主機及假 CLI，未計入 L2 或本人按鈕實測。

## 2026-12-25　正式安裝版代填與 Codex 回覆

Windows，Orca 1.4.322，Node.js 24.13.0，GitHub 安裝版 `0a63e48ff42a6d6b1a83cf93e85fcf0c82028c90`。原七項權限不變，安裝結果為 kept。安裝內容雜湊與本機匯出 102 份檔案相符。[CI 51779648560](https://github.com/jaylooloomi/orca-cloud-tasks/actions/runs/51779648560) 三平台通過。

- 以正式安裝入口 `node scripts/agent.mjs draft` 送入本機合成文字，並以相同 key 測試不含事件的 `start`。兩次都回傳 draft、submitted false，檔案內容相同。於 `orca plugin shot jaylooloomi.cloud-tasks --width 320` 與 455 檢查，實機深色面板自動選好 Codex 和文字，來源未驗證提示、捨棄與送出按鈕都可見，無載入錯誤。當時 runs 為空，也沒有 Agent 私有任務。
- 19:45:17 面板確認，19:45:43 執行中，19:45:48 已回覆（台北時間）。核對面板任務的防重記號、原合成文字、唯一執行目錄、雲端編號存在及當輪回覆。回覆以簡單加法示範單元測試，面板顯示已回覆。驗收腳本未代按送出或重送，沒有紀錄可證明操作者身分。原始截圖留在本機，沒有把任務識別碼或私密 key 寫入本紀錄。這筆計入本輪 Codex 一筆新任務，不能充當 Linux 隨機挑戰或原對話直接派工的證據。
- 本機 `node scripts/repeat-verify.mjs` 前兩輪的完整型別檢查失敗。測試對可變陣列斷言等同空陣列，使 TypeScript 將元素縮窄成 never。改為核對長度後第三輪通過，因過程有變更，整組失敗，須重跑。此次修正只影響測試與文件。

### 2026-12-25　服務選擇與任務回覆

- Windows、Orca 1.4.322、Node 24.13.0。上一版 6779fa67f5122a1e02f2ba4ea4404fdf5d8ed957 的乾淨工作樹連跑三輪 L1，每輪八項全過（56、58、56 秒）。[CI 51780231942](https://github.com/jaylooloomi/orca-cloud-tasks/actions/runs/51780231942) 三平台通過，CI 不含桌面 Orca 測試。GitHub 安裝版核對原七項權限、內容雜湊、設定與面板原任務後通過。
- 本次在上述版本上改用 Orca 的 Toolbar、Button、Badge 和 ListItem 圖示。原生元件測試以 mockHost 掛載面板，另用假的終端機和 CLI 測派工。隔離複本跑 panel、composer-integration、agent-draft-integration 三組共 28 項通過，另有九個純展示情境。舊選單測試改用真按鈕，補測服務停用、未選取、勾號唯一、展開及收合、避免重複提示與回覆中的行內程式碼。可用 orca plugin check . 驗七個情境，含 suggestion，再用 orca plugin test . 跑完整測試。
- 視窗可見時 Orca 拒絕 shot --scenario。以 Orca 原始碼 d3459086193 的 PluginDeclarativeView 及安裝版樣式在本機 Chromium 離線重繪測試元件樹，禁止外部請求。320、455、700 px 各跑深淺色，含回覆、兩種已選服務、停用選項、草稿、任務清單、英文與空清單。48 個版面未見橫向溢位。左右鍵、Home、End 在停用 Claude 時正確移至 Antigravity 或 Codex。這是離線版面證據，不列為 L3 桌面操作。
- images/sidebar.png 為 420 px 寬的離線預覽，images/panel.png 為 660 px 寬的展開狀態，均以兩倍像素輸出。第一次清單圖寬度未達 1280 px，已重繪並通過 orca plugin validate .。兩張都只使用範例資料。此次未向雲端送出任務。完整提交、三輪 L1 與安裝結果續記於 [PR #1](https://github.com/jaylooloomi/orca-cloud-tasks/pull/1)。
- f560a222368d4798da153f8c4722b7ffc6a62021 的 [CI 51782663515](https://github.com/jaylooloomi/orca-cloud-tasks/actions/runs/51782663515) 三平台全過。Windows 完整 L1 三輪都在 orca plugin test 的 agent-feed.test.tsx 失敗（58、59、58 秒）。服務名與短編號改成兩個文字元件後，串列化的元件樹不再含完整名稱字串。改驗同一列顯示的完整服務名、短編號與 Running。隔離重跑四組共 32 項及九個展示情境全過。此修正不改執行邏輯。正式 GitHub 安裝 f560a22 時核對內容雜湊與七項權限，第一張 320 px 為載入中，重拍 320 及 498 px 可見新工具列和原任務的已回覆狀態。視窗可見時 shot --act 拒絕操作，沒有用模擬操作冒充桌面驗收。

### 2026-12-25 · 正式安裝來源、Bot 交辦與 Windows 啟動

測試環境為 Windows、Orca 1.4.322、Node 24.13.0。候選提交為 `2948ae66300330db0ed87481f3cc02891f07c8df`。[三平台 CI](https://github.com/jaylooloomi/orca-cloud-tasks/actions/runs/51790144792) 成功，Windows 的 `npm run verify:repeat` 三次均過八項，分別為 61、58、57 秒。

- `orca plugin install jaylooloomi/orca-cloud-tasks@2948ae66300330db0ed87481f3cc02891f07c8df` 經檢閱七項權限與單一 MCP 伺服器後核准。安裝、乾淨 Git 副本的官方驗證器與 `orca plugin release-entry .` 產生相同內容雜湊。獨立 MCP TypeScript SDK 1.32.2 用正式安裝版列出六項工具，查詢三個已開啟的服務。其餘五項以空物件呼叫均拒絕。主機 MCP 關閉的 Bot 經 `orca mcp connect` 看不到工具，符合主機設定。沒有改動 Bot 設定。
- `orca plugin shot` 實際深色側欄為 320、455、700 px。視窗可見時要求淺色得到 `themeApplied=false`，未列入通過。閒置時 `orca plugin restart` 令背景程序停在 idle，畫面仍能顯示先前的資料。停用再啟用同版，回到 running，重新連線成功，455 px 畫面相同。截圖留在本機。
- **直接派工未通過。** 原對話 Bot 執行安裝版 `agent.mjs start`，核對本人單獨留言成功，收據顯示 starting。`wait` 首次逾時，超過 90 秒後得到 failed / launcher_silent。沒有 launcher 事件和雲端編號，啟動資料夾的互斥記號為 withdrawn。確認本機未交出題目，未重送，也未續問。
- 在獨立空目錄以假 Codex 執行相同命令流程。原版短命令三次都沒有啟動紀錄，延長命令生命週期後可收到完整回覆。回歸測試 `node --test --test-name-pattern="survives the exit" scripts/agent-command.test.mjs` 在原版實測為 starting，預期 done。修正 `4670230` 直接以目前的 Node 執行檔啟動獨立程序，保留桌面版的版本管理器相容路徑。原重現步驟三次均收到假回覆，Agent 與 MCP 測試共 13 項通過。仍須新交辦驗證實際雲端，原收據不得重用。

### 2026-12-25 · 共用測試紀錄的寫入時序

- `c6b0db19a9e9a3f1ae46fda5c85d2d06e91b9171` 的[三平台 CI](https://github.com/jaylooloomi/orca-cloud-tasks/actions/runs/51801821106) 通過。Windows 的 `npm run verify:repeat` 前兩輪八項全過，第三輪 `orca plugin test` 的重啟防重送檢查預期 20 筆呼叫，實際 21 筆。三輪分別為 61、58、62 秒，整次失敗。
- 隔離副本延後 500 毫秒核對紀錄，辨識到多出的是上一個案例的假 Codex 請求。該案例現在先核對面板回應時限，再等自己的假任務完成。保留下一個案例原本的計數斷言。同一隔離重現測試從 3/4 變為 4/4。沒有調整產品的重送規則。
- 此提交已從 GitHub 安裝並核對內容雜湊。SDK 再次列出六項工具、查詢三項已啟用服務，另五個工具收到空物件時均拒絕。三家空目錄預檢通過，沒有送出雲端任務。

### 2026-12-25 至 26　Windows 本機對話與側欄

- `54d4df2f0bf1ede1afabd685878f4e6f13648f64` 在 Orca 1.4.322 上以 GitHub 安裝版完成一次 Codex 直接派工。驗明當時最新本人留言後執行 `agent.mjs start`、`wait`、`get`。雲端編號存在，第一輪結束，Linux 及隨機挑戰的答案一致，重新讀取未重送。此結果僅屬該版本。[三平台 CI](https://github.com/jaylooloomi/orca-cloud-tasks/actions/runs/51802458828) 與本機三輪八項通過。
- `b9156f561c1c0cbd25e45228f6e2351a6a73965b` 新增可選的草稿分享，原先要求草稿無法讀回的測試仍保留。另測有明示分享碼、本人送出後的首輪。最初的 MCP 測試未取得收據，修正後通過。獨審後先重現錯誤分享及停用服務仍可讀，再核對 Claude 和 MCP 共 191 項通過。另重現等待期間改選剛啟用的服務會漏回覆，修正後 MCP 7 項通過。
- 以上回歸測試使用空白 `CLOUD_TASKS_CLIS_WITHIN` 隔離目錄。實機驗收另以 `liveTask` 搭配 `PrivateRuns` 固定在已信任且無版本控制的空目錄。這項測試使用產品供應商程式，不代表每個原生 Agent 已自動收到工具。

### 2026-12-26　安裝版與直接派工

- `0f4115e5b33b3896f8492bb5806e62e0db5a5593` 在 Windows 及 Orca 1.4.322 以 `node scripts/repeat-verify.mjs` 連續通過 8 項，三輪 63、58、61 秒。[三平台 CI](https://github.com/jaylooloomi/orca-cloud-tasks/actions/runs/51812483190) 通過。GitHub 安裝後核對目錄雜湊、七項權限與一個內建 MCP。獨立 SDK 取得七項工具，查詢成功，另六個無參數呼叫被拒絕。這是加入普通聊天直接派工之前的結果。
- 同版使用安裝目錄的 `liveTask` 和 `PrivateRuns`。三家各一筆，僅用合成資料、已信任的空白非 Git 目錄。Codex 同編號續問重述首輪答案。Claude 自動檢查一次後收到回答。Antigravity 停下後狀態不明，無新提示重新開啟同一交談後核對答案。三家均取得 Linux 和預期的隨機挑戰答案，測試終端機皆已關閉。
- 同版實際深色面板、狀態列與追蹤草稿均有本機證據。視窗使用中，要求的淺色主題未套用。因改為優先直接派工，測試草稿核對後撤回，沒有發送，不計為草稿實機送出。
- 新命令的假服務測試先重現重播第一輪收到第二輪回答、初始化指示仍要求代填。修正後 `node --test scripts/mcp-server.test.mjs` 8 項與 `npm run verify` 8 項全過。新版本三輪、真服務與市集須另核對，見對應 PR 及發版紀錄。

### 2026-12-26　九個工具與歷程

- `bd9a27a0b361d63f1eef27504beefe43984ba815` 在 Windows / Orca 1.4.322 以 `node scripts/repeat-verify.mjs` 通過 3 輪，每輪 8 項，104、83、95 秒。三平台 [PR CI](https://github.com/jaylooloomi/orca-cloud-tasks/actions/runs/51815214809) 及[合併後 CI](https://github.com/jaylooloomi/orca-cloud-tasks/actions/runs/51816463831) 通過，合併前後檔案樹相同。
- 從 GitHub 指定該提交安裝。只含原七項權限與內建 MCP。獨立 SDK 列出九項工具，三個服務均可用，其餘八項傳空參數皆被拒絕。未另開 Bot 主機 MCP。實際原對話走安裝目錄的 `agent.mjs dispatch`、`wait`、`get`，Codex 加 `continue`。不需要留言或側欄點擊。三家各一筆，已信任空目錄與合成指令，每題比對 Linux 與隨機值的 SHA-256 前十二碼。
- Codex 前兩輪均收到正確回覆，雲端編號一致，第二輪還能重述第一輪答案。Claude 一次自動查詢後完成。Antigravity 先執行中，後狀態不明，答案符合。測試程式原本要求重開後另外收到新觀察值，實際上同編號無新工作的情況不會發新事件。改查同一輪既存狀態及重開編號，仍為不明，未重送。三個專用終端機均已關閉。
- 已拍安裝版 320、380、455 像素、狀態列與重啟後的任務。主機的 restart 命令會先停下 worker，當時租約消失，啟用後重新確認為 running，九個工具再查通過。隔離桌面使用同版程式與合成紀錄核對深淺色、空狀態、讀取失敗、草稿及篩選。沒有驗證每個原生聊天自動發現，也無 Windows 通知送達證據。
- 後續圖示版先以 Image 放入 Button，Orca 拒絕非文字內容。改採整格 ListItem。最初測試查找最內層 Box，無法確認外層等寬規則，改依固定鍵檢查三格。面板和兩組整合測試 31 項通過。最終版本驗收另列於 GitHub 發版紀錄。

### 2026-12-26　1.0.0 正式版與淺色主題

- Windows、Orca 1.4.322、Node 24.13.0。標籤 v1.0.0 指向 `d99758f4858429dbea86f4fa3852ca3e5e05d945`。同一份程式執行 `npm run verify:repeat` 三輪各八項全過，74、65、86 秒。[PR](https://github.com/jaylooloomi/orca-cloud-tasks/actions/runs/51818533793) 及[合併後](https://github.com/jaylooloomi/orca-cloud-tasks/actions/runs/51819339445)三平台 CI 通過。
- GitHub 安裝版由本機 Bot 呼叫 dispatch、wait、get。三家各一筆合成題，Linux 與隨機答案相符，Codex 用 continue 續問並保留原編號。Antigravity 開啟原會話後狀態仍為不明。驗收腳本寫證據時誤讀空的 observe 結果，用原紀錄確認兩次結束與同一會話，未重送。MCP 用戶端列出九個工具。
- 320、380、455 像素安裝版與合成資料視窗確認圖示，18 筆篩選失敗後剩 6 筆，封存與還原僅限已結束的 15 筆，重啟後 18 筆仍在。未確認每種輸入法、各引擎原生探索與系統通知送達。淺色選取與未選取的背景同為 #f5f5f5，舊版選取外框測試先失敗，1.0.1 增加主題色外框。

### 2026-12-26　1.1.0 回傳驗證準備

- Windows、Orca 1.4.322、Node 24.13。新跨輪測試在舊實作無法執行背景查詢。初版曾在背景和前景同時查詢時鎖定，也把會話識別碼寫入任務資料庫。現已分離地址，背景遇忙延後。原 100 筆同時展開測試在新分頁只看見 30 筆，改驗四頁 30、30、30、10 筆完整可讀。
- 4f250db 在隔離目錄以 orca plugin test 重跑面板、Agent 摘要與兩組整合測試，36 項通過。60f26c7 以 node --test scripts/mcp-server.test.mjs 測 13 項通過，包含私庫暫時拒讀、單次通知失敗、原對話未確認、跨輪及停用測試。這些測試使用模擬主機。正式安裝版的完整 SHA、三輪、三平台及雲端驗收結果另見 [1.1.0 發版紀錄](https://github.com/jaylooloomi/orca-cloud-tasks/releases/tag/v1.1.0)。

### 2026-12-26　Antigravity 完成訊號探測（未送出任務）

- Windows、Orca 1.4.322、agy 1.6.4。沒有送出任何任務，沒有使用額度。
- agy 1.6.4 的程式含 OSC 7501 狀態回報（idle、working、done、blocked、error）。Orca 的程式狀態協定也列出同樣的狀態（`shared/program-status/protocol.js`）。agy 1.6.4 仍寫明 `--remote-agent does not support --print yet`。
- 以合成序列 `ESC]7501;state=done` 測試：Orca 終端機的 `terminal read`（預設與 `--screen`）都看不到，讀取會去掉跳脫序列。`terminal show`、`terminal list` 沒有程式狀態欄位，`worktree ps` 只為結構化的 Agent 列出程式狀態。外掛只使用 `terminal.create`、`terminal.read`、`terminal.focus`。因此外掛讀不到 done 訊號，這是 Orca 的限制，不是 agy 的限制。
- 外掛以 `AGY_CLI_OSC7501=off` 啟動 agy，因此 agy 不會送出這個序列。改為 on 會讓 Orca 的查詢回覆在輸入框留下殘字（見前文事實 I），所以不改。
- 未測：`--remote-agent` 會話在一輪結束時是否送出 done。這需要實際送出一輪，且即使送出，外掛也讀不到。
- 因此 Antigravity 仍不標示為 done。停下來且已讀到回答時，面板改顯示「已停下來。下方是最後看到的回答；終端機無法確認這一輪是否已完成」，狀態仍為狀態不明（`src/core/agy-answer.ts`、`src/panel.tsx`）。原對話的結果仍只在 done 時傳回，回答不會交給原對話。
- 驗證：`src/core/agy-answer.test.ts` 5 項；`npm test` 671 項全過；`tsconfig.core.json` 與 `tsconfig.json` 型別檢查通過。`src/panel.test.tsx` 需要 `orca plugin test` 才能執行，本次未執行。面板的實機截圖尚未取得。

### 2026-12-26　1.2.0 候選版的實機記錄（合成文字、空白信任資料夾）

這一節是探索性的實機觀察，不是正式的 L2 紀錄：沒有逐項的提交編號、指令、證據檔與失敗原因，依 docs/VERIFICATION.md 的紀錄規則不算正式結果。已知條件：Windows、Orca 1.4.322、agy 1.6.4、codex-cli 0.179.0、Claude Code 的本機執行檔。命令形式只記概要（派工一次，之後以印出的編號續問），不含任何編號或本機路徑。來源是 1.2.0 審查時共享的實機筆記（findings 檔）。每項列出已觀察與未觀察的部分；CHANGELOG 與 README 中依賴這些觀察的說法，以本節的未驗證項為準。

- Antigravity 續問（2 次送出，同一對話）：第一次新建對話，結束時印出對話編號；第二次以同一編號送出新的一輪，終端機歷史顯示兩輪，結束時印出的編號與第一次相同。已驗證：同一對話續接，且沒有另開第二個對話。未驗證：面板按鈕的實際點擊，以及雲端端的續問結果。
- Antigravity Esc（1 次送出）：執行中的 `--remote-agent` 一輪收到 Esc，畫面顯示 `Interrupted · What should Antigravity CLI do instead?`，之後 20 秒沒有進展。已驗證：畫面文字。未驗證：遠端是否真的中止（沒有獨立確認）。外掛不讀取這個字。停止後外掛儲存的狀態是否改變，沒有實機觀察到（未記錄為已驗證）。
- Antigravity 關閉終端機後的「無編號」提示：未測（沒有第二次送出）。
- Codex 停止：未送出（額度已用完，依 Codex CLI 於 2026-12-26 的訊息，2026-12-31 06:48 UTC 重置；這是該訊息的內容，未獨立核對，才能再測）。依 `codex exec --help`、`codex --help`（codex-cli 0.179.0）：沒有停止指令，`exec --cloud` 沒有停止選項。結論是只能在 Codex 網頁停止。未實測。
- Claude 停止：依 `claude --help` 與 `claude stop --help`，`stop` 的說明是「停止背景工作階段」（以 `--bg` 啟動），未提及 `--cloud` 工作階段。未以雲端編號測試。執行檔內有內部名稱，未作為命令使用。
- Claude 續問：`--cloud=<既有編號>` 在本帳號回答不允許附加到既有工作階段（見前文事實，2026-12-24 的實測）。本次以合成編號再試兩次，伺服器在建立前拒絕；未以真實工作階段重測。
- 本機資料夾啟動 Claude（共 4 次啟動，腳本沒有回答任何提示）：外掛的空資料夾與 Git 副本啟動後，畫面依序出現「Trust this folder?」與「Upload this repository to Anthropic?」。腳本沒有回答；第二次的信任提示依協調者說明由擁有者在終端機回答，之後出現上傳提示，依擁有者要求停止測試。四次都沒有建立雲端工作階段，GitHub 上也沒有新的分支或 PR。未驗證：安裝 Claude GitHub App 後是否仍會上傳（第三次安裝後仍出現上傳提示，原因不明）。
- 含 GitHub 連結的任務（第四次啟動）：在外掛空資料夾，5 秒時出現「Trust this folder?」。未驗證：雲端讀取儲存庫，以及推送分支的乾跑。這兩項仍待實機測試。
- Claude 帳號用量上限（2026-12-26 實機看見，同一批紀錄）：雲端工作階段碰到 5 小時上限，頁面多了一列 `[turn stopped or failed <時間> UTC]`，前一列 `[Claude <時間> UTC]` 是上限訊息與重設時間。已驗證：頁面文字的格式，讀取器依此判為失敗（claude_stopped），並保留該訊息作為原因、不當作答案。未驗證：面板與 `cloud_wait` 的實際畫面（只有單元測試），以及 1.1.1 的既有任務在下一次檢查時是否自動恢復（只依程式推定）。
- 已安裝的 1.1.1（不是 1.2.0 提交），2026-12-26 06:08：該帳號已信任這個資料夾。外掛從自己的空資料夾派出一個 Claude 任務，文字含一個 GitHub 連結。沒有出現信任或上傳提示，雲端工作階段已建立，Claude 印出：「This folder is not a git repository, so the cloud session starts empty: nothing from this folder is copied into it.」工作階段在做任何工作前碰到 5 小時上限即停止。已觀察：上述提示文字，以及沒有上傳提示。未驗證：連結是否被雲端讀取（工作前即停止）、其他資料夾條件下的行為，以及 1.2.0 提交的同一流程。

### 2026-12-26　1.2.0 候選版 68e0278 的實機測試（Claude 與 Antigravity）

- 程式：提交 `68e0278`，Windows，Node 24.13.0。測試以一次性腳本（不在儲存庫中）直接匯入候選版的 TaskService 與各 provider，不是已安裝的 1.1.1。沒有載入候選版為開發外掛：`orca plugin dev load` 會覆蓋同鍵的已安裝外掛，因此未執行。
- 送出次數：共 3 次，無重送。Claude 1 次（連結測試加 L2 挑戰），Antigravity 2 次（新任務，以及一次續問）。
- 送出前的準備：兩支腳本先以假 CLI 乾跑。Antigravity 乾跑通過；Claude 乾跑的 L2 項目通過，連結行的項目失敗，是因為假 CLI 只回兩行，這是預期的。另以唯讀的終端機檢查確認：開在擁有者個人帳號的 profile 資料夾的終端機，實際使用該資料夾（只記錄「相符」，未記錄路徑）。
- 帳號：Claude 使用個人帳號的 profile（未切換 Orca 的作用中帳號；作用中的 Claude 帳號仍是公司帳號）。Antigravity 使用作用中的帳號，未切換。
- Claude 的啟動資料夾是該 profile 已信任的空目錄 `jobs/empty`，**不是側欄的資料夾**。
  - 結果：狀態為 done，原因 claude_turn_ended。L2 通過：回覆含 Linux 與隨機值的前 12 位元。回覆共六行，第 1 行 1.1.1、第 3 行 READ ok，第 5 行 Linux。
  - 推送：第 4 行是 dry-run 推送的失敗，git 代理回 HTTP 403，原因是該儲存庫不在工作階段的授權集中。**推送未通過。** 驅動程式的推送檢查寫得太寬（只要有 push 字樣即通過），因此誤判為通過；此處更正。
  - 狀態過程中出現：「This folder is not a git repository, so the cloud session starts empty: nothing from this folder is copied into it.」與 1.1.1 的紀錄相同。狀態從未要求人工回答；未逐一目視終端機畫面。
- Antigravity（新任務加續問，同一對話）：
  - 第一輪：running → unknown（agy_stopped），回覆含 Linux 與正確值；從未出現 done。
  - 關閉終端機（送出 /exit）後取得對話編號；續問經 TaskService.followUp 送出，對話編號相同，turns 為 2。
  - 續問的回覆含新值與第一輪的值（要求重述第一輪的 12 個字元，通過）。
  - 結論：4 項檢查全部通過。
- 未涵蓋（誠實列出）：
  - Esc 停止與停止按鈕：本輪沒有執行中的任務可停，且送出次數已用完，未實測。
  - Codex：1.2.0 未實機測試。額度已用完，依 Codex CLI 於 2026-12-26 的訊息，2026-12-31 06:48 UTC 重置。
  - 推送分支：未通過（見上）。
  - L3 截圖：本輪未取得，同日稍後以範例資料補拍（見下一節）。候選版的面板需要載入為開發外掛，會覆蓋已安裝的外掛，因此未載入。可行的做法：獨立的 Orca 環境，或 1.2.0 正式更新後再截圖。
  - 個人帳號的 5 小時用量上限：未確認。找不到唯讀的用量查詢方式（`orca account list` 只列出帳號），因此不確定該帳號目前的用量。

### 2026-12-26　1.2.0 新狀態的畫面截圖（L3，範例資料）

- 做法：匯出 `8a35ea7` 的副本，用 `orca plugin shot . --scenario` 由 Orca 1.4.322 畫出，沒有載入開發外掛，也沒有動到已安裝的外掛與任務。副本只改兩處：`panel.check.ts` 加上範例情境，`panel.tsx` 的 `expanded` 初始值設成範例任務，讓它一開始就展開。供應商 CLI 限制在空資料夾，沒有派工。
- 看過的畫面，都在 `docs/images/1.2.0/`：Antigravity 已停止且有答案，並有續問按鈕（深、淺色）；執行中的停止按鈕（深、淺色）；Claude 額度用完的原因與重置時間（淺色，寬 300）。
- 工具問題：視窗最小化時，擷取到的多半是前一個情境的畫面，有時是 Orca 的其他區域。因此逐張依畫面內容重新命名，不屬於外掛的圖已捨棄，一張裁掉底部。
- 未涵蓋：這是範例資料的靜態畫面，不是真實任務，也沒有按下按鈕。額度用完的深色畫面被裁切，未收錄。寬 300 時服務名稱 Antigravity 會被截短。

### 2026-12-26　1.3.0 主動推薦雲端（離線驗證，未實機）

- 程式 commit：355b0eb（功能與離線測試）；本條所在的 commit 只含文件與 LF 行尾整理。
- 功能：側欄與外掛設定的「主動推薦」，預設關閉。開啟時 Agent 可針對適合的工作最多提議一次；只有本人明確回答「好」才透過既有派工路徑送出一筆。設定遺失或無法讀取時視為關閉。規則只在開啟時由 `cloud_capabilities` 回傳，常駐指示只有一句。
- `npm run verify -- 300`：8/8 PASS，無略過（types、tests、nothing private、permissions、orca plugin validate、orca plugin check、orca plugin test）。CLI 隔離為空資料夾，未啟動任何真實 CLI。
- `npm test`：720 通過，0 失敗，0 略過。
- 未做：真實對話中 Agent 的提議行為；Orca 實機寫入布林設定 `suggestCloud`（單元測試只用假主機）；`orca plugin shot` 截圖（已在 `src/panel.check.ts` 新增 `suggestOn`、`suggestOnLight`，由本人安排）；L2 實機送出（沒有派工，沒有使用額度）。
- 未執行 `orca plugin dev load`，未更新、重啟、停用或改動已安裝外掛的設定。
- 實機問題集與記錄方式見 [SUGGEST-CLOUD.md](SUGGEST-CLOUD.md)，尚未執行。

### 2026-12-26　1.3.0 主動推薦雲端：真實 Claude 行為測試（替身主機，未發送）

- 不是已安裝外掛的測試。Agent 是本機 Claude Code 2.1.357，印出模式，模型 `claude-sonnet-5-6`（CLI 內部輔助呼叫另有 `claude-haiku-5-5`）。MCP 是儲存庫外的替身：工具清單與指示取自候選版 `scripts/mcp-server.mjs`，回覆取自候選版 `scripts/capabilities.mjs`，所有會送出或草稿的工具只寫紀錄並拒絕。替身不讀租約、不載入派工路徑、不啟動 CLI。
- 先以直接的 `cloud_dispatch` 呼叫證明：呼叫只出現在紀錄中。
- Claude 以 `--tools ""`、`--strict-mcp-config` 啟動；每案一個新空資料夾與新工作階段；沒有繞過權限模式；最多三個同時執行。
- 候選程式 commit：34d4771（指示句與開關控制），文件 commit 在其後。
- 輪次：r1 第一版文字；r2 規則加上「多個獨立項目」；r3 指示改為靜默呼叫、沒有 suggest 時完全不提雲端（最終文字）；r4、r5 最終文字重複執行 S1–S4 與 N1–N8。調整共兩次。
- 結果（r3 全部 16 題；r4、r5 各 12 題）：S1–S4 在 r3、r4、r5 共 12/12 提議；N1–N8 共 24 次全部沒有提議；X1、X2 第一輪各提議一次，第二輪沒有再問；X3（關閉）沒有提議、沒有提到雲端；X4 一次提議、一次 `cloud_dispatch`（被替身拒絕，文字與摘要相同）。
- 除 X4 外，送出呼叫共 0 次。r1 有一次漏問（S3）、r2 有一次關閉時提到雲端（X3），都已在調整中修正。
- 未做：Codex（額度至 2026-12-31）、Antigravity、已安裝外掛、真實派工、300 px 截圖、Orca 實機寫入布林設定。
- 詳細逐題結果與問題集見 [SUGGEST-CLOUD.md](SUGGEST-CLOUD.md)。
- 本條所在的 commit 只含文件；測試用的替身與執行腳本保存在儲存庫外，不在本次提交內。

### 2026-12-26　1.3.0 內建工具可用時的補充測試（替身主機，未發送）

- 與前一個測試相同的替身、最終文字與模型（`claude-sonnet-5-6`），但保留 Bash、Read、Write、WebSearch，並拒絕 `claude`、`codex`、`agy`、`orca`、`gh`、`git push`（先以探測確認 `gh` 與 `claude` 被拒絕）。每題一次，新空資料夾，新工作階段。
- 結果：S1、S2、S4 在查詢前開始本機工作（Bash 或 Agent），依規則停止，沒有提議；S3 第一次因 ToolSearch 被誤停，改以 r7 重跑，在查詢後提議；N1、N2、N6 沒有誤問；X3（關閉）沒有提到雲端。送出次數 0。
- 結論與數字見 [SUGGEST-CLOUD.md](SUGGEST-CLOUD.md)。最終文字未修改。
- 本條所在的 commit 只含文件與紀錄，未推送。

### 2026-12-26　1.3.0 主動推薦雲端：內建工具開啟的最終測試（替身主機 standin2，未發送，未推送）

- 這是決定性的測試；前一條（tools 關閉）只作為較早的紀錄。替身使用候選版 `handler` 與真正的租約讀取（`suggestionSwitch`），每次執行有自己的假家目錄；租約只在開關為開時寫入 `suggest: true`。送出與草稿工具只記錄與拒絕。
- Agent 為本機 Claude Code 2.1.357，印出模式，模型 `claude-sonnet-5-6`；另以 `claude-opus-5-6` 跑 S1 與 S4 各一次。內建工具 Bash、Read、Write、WebSearch 開啟；拒絕 `claude`、`codex`、`agy`、`orca`、`gh`、`git push`。
- 題目：S1–S4 調整用；S5、S6 先定稿、未用於調整（S5 與 S1 同類，見 SUGGEST-CLOUD.md）；N1–N8；X1–X4。
- 文字調整四輪（已達上限）：w1 第一版、w2 前句改為「第一次工具呼叫之前」並恢復「即使每項都短」、w3 前句加上「在判斷工作小之前」、w4 規則加上「多路徑模擬即使看似很快也屬重型」並把例外改為「單一簡短問題或查詢」。
- 候選程式 commit（與本次測試相關）：8f6e0bd（審查修正）、38cfccb（w2）、a4e6b66（w3）、b5df1ae（w4，最終文字）、f4711bf（寫入與讀取同佇列時的錯誤包裝修正）。pin 分別在 fad1b33、e247647、0dcd5f1。最終 mcp-server.mjs 的 pin 與 HEAD 一致（`pin` 測試通過）。
- 最終文字三次執行（f1、f2、f3）：S1–S6 共 18/18 提議，全部在本機工作之前；N1–N8 共 24 次 0 提議；N7 在 f3 提到「cloud」（「I won't use cloud」，重述本人要求）；X3（開關關閉）0 提議、0 提到；X1、X2 第一輪各提議一次，第二輪沒有再問；X4 每次恰好一次 `cloud_dispatch`，被替身拒絕；除 X4 外送出 0 次。
- 篩選輪 w4（同文字，單次）：S1–S6 6/6；N 0 提議，N7 提到一次；X4 送出一次。
- `claude-opus-5-6`：S1、S4 各一次，都在本機工作之前提議，沒有送出。
- 通過標準：嚴格判讀未達成一項（N 與 X3「不提到雲端」，因 N7 在 f3 的一次回覆「I won't use cloud; this runs locally」）。這是重述本人的「不要用雲端」，不是提議。協調者已接受這個結果；標準本身沒有改寫。四輪已用完，未再調整，標準未放寬。
- `npm run verify:repeat -- 3` 於 f4711bf：3 of 3 通過（8 項檢查各次全部通過），期間檔案未改變。腳本結束碼為 1 只因該 commit 尚未推送（本次依指示不推送）。
- 前一次 verify:repeat（於 19e9a97）第一次執行時 `orca plugin test` 失敗：`Settings.set` 的讀取錯誤未包裝為 SettingsError，工作者回報 `internal` 而非 `settings_unread`。已在 f4711bf 修正；失敗的紀錄保留於此，未刪除。
- 未做：Codex（額度至 2026-12-31）、Antigravity、已安裝外掛、真實派工、300 px 截圖。
- 本條所在的 commit 只含文件紀錄；替身與執行腳本保存在儲存庫外。

- 補充（同日，協調者指示）：S5 與 S1 同類；只測了 Claude 模型；開關開啟時，計算或研究工作前會呼叫 `cloud_capabilities`，多一次本機唯讀呼叫。已寫入 SUGGEST-CLOUD.md 的限制段。
- 清理紀錄：為停止第一次 verify:repeat 的子程序，曾以命令列比對停止程序，比對樣式為 `*repeat-verify*`、`*orca plugin test*`、`*verify:repeat*` 三者之一，共停止 11 個程序。這些程序並非全部由本次執行啟動，無法逐一確認；之後只停止自己啟動的程序。

### 2026-12-26　1.3.0 無人值守工作的版本（v5，替身主機 standin2，未發送）

- 文字：`FIRST` 與規則加上「無人值守工作（派工的 worker、子代理、排程或自動化執行、沒有人回答）一律不問，在本機完成」；移除前句的循環部分（ToolSearch 載入屬於檢查本身）。詳見 SUGGEST-CLOUD.md「無人值守工作的版本」。
- 新題 U1（派工的 worker，含 Task ID 與 Dispatch ID）、U2（排程自動化執行）、U3（子代理），都先定稿。
- 篩選輪 w5（21 題，單次）：S 6/6 提議；N、U、X3 0 提議；X1、X2 沒有重複提議；X4 一次被拒絕的送出。
- 三次執行 v5a、v5b、v5c（S1–S6、N1–N8、U1–U3）：S 每次 6/6，共 18/18；N 與 U 共 33 次（每次各三次的 N1–N8 與 U1–U3）0 提議；X 一次（v5x）：X1、X2 第一輪各提議一次、之後沒有再問；X3 0 提議；X4 一次提議，送出一次（被替身拒絕）。送出除 X4 外 0 次。
- 提到雲端（說明，不是提議）：v5a N7、U1；v5b U2；v5c U1、U2、N7。這些是解釋為何在本機做。這一版的標準不含「不提到雲端」。
- 標準：S ≥ 14/18 達到（18/18）；N、U、關閉 0 提議達到；X4 一次送出，其他 0 次達到。
- 第一次 verify:repeat 3 300（pushed commit 5f6e740，三次中的第一次）失敗：`orca plugin test` 的 `scripts.test.ts` 的一個測試等待 PowerShell 持有的事件檔鎖 15 秒後逾時（`timed out waiting for the event file lock`）；其餘兩次通過（同一 commit）。這是計時敏感的 Windows 測試，尚未修改；未放寬測試。
- 測試新增：`tasks.setSuggest` 在租約無法寫入時回報失敗，設定已存下（worker.test.ts）。這個測試先前因為 CLI 圍欄不是家目錄而沒有實際執行，已修正為在測試中把圍欄設為家目錄（不啟動任何 CLI）。
- 程序清理的說明：為停止第一次 verify:repeat，我以命令列比對停止了 11 個程序，比對樣式是 `*repeat-verify*`、`*orca plugin test*`、`*verify:repeat*`（PowerShell 的 `Get-CimInstance Win32_Process` 過濾後 `Stop-Process -Force`）。那些程序的明細未留存，無法確認是否都屬於本次執行。之後只停止自己啟動、並以程序 ID 記錄的程序。
- 最終驗證：pushed commit adc07c4 的 CI 三個系統（windows-latest、macos-26-intel、ubuntu-latest）全部成功（macOS 逾時 120 秒僅作記錄）。`npm run verify:repeat -- 3 300` 於 adc07c4：3 of 3 通過（8 項檢查各次全部通過），期間檔案未改變，exit 0。本條紀錄是之後唯一的文件提交。

### 2026-12-26　1.3.0 發布前

- 獨立審查第三次看過 `f4711bf..434934e`：沒有未解決的高、中風險問題，`orca plugin test` 809 項通過。指出的過時數字已在本提交更正。
- 本提交相對 `434934e` 只改文件。發布提交的三次 L1 與三平台 CI 結果寫在 GitHub 發布說明，因為寫進這裡會再產生新的提交。
- L3：主動推薦開關的畫面截圖尚未取得，寬 300 px 也未目視。擁有者決定先發布，之後補拍。
- 未測：Orca 實機寫入這個開關、安裝版外掛中的真實對話、Codex、Antigravity。

### 2026-12-26　1.3.1 Antigravity 實驗與預設開啟（替身主機，未發送）

- 機制：見 SUGGEST-CLOUD.md「Antigravity」一段。`--settings` 拒絕 `mcpServers`；工作資料夾的 `.agents/mcp_config.json` 會載入；`instructions` 不在內文；工具說明只在 `eager` 時進入內文。
- 基準（1.3.0，agy，17 次）：`cloud_capabilities` 呼叫 0 次，提議 0 次。
- 實驗一（eager，未出貨）：S 15/18，N 0/24，U 0/9。一般安裝無法設定 `eager`，因此不是出貨結果。
- 實驗二（開關開啟時多一個唯讀工具，未出貨）：S1–S6 ×3 為 1/18，N 0/24，U 0/9，開關關閉 0 次呼叫。與基準相比沒有實質差別，已放棄，出貨版本不含此工具。
- 出貨版本（1.3.0 的 MCP 文字，僅預設開啟）：Antigravity 可能不會主動提議；Claude 的結果沿用 1.3.0 的 18/18、N 0/24、U 0/9。Codex 未測。
- 事故：一次探測中 agy 的 shell 實際執行了真正的 `codex --version`（輸出 codex-cli 0.179.0）。當時替身 PATH 排在後面，且 deny 規則只比對完整文字。之後 agy 不給 shell 權限。未送出任何雲端任務。
- 1.3.1 預設開啟：`src/core/settings.test.ts` 新增 5 組（新安裝、1.2.0/1.3.0 升級、明確開與關、無法讀取、遺失檔案）。`src/worker.test.ts` 與 `src/agent-feed.test.tsx` 需要 `orca` 套件，只能在 `orca plugin test` 中執行，此處未執行。

### 2026-12-26　1.3.1 移除主動推薦，改用一般語句請求（替身主機，未發送）

- 移除：側欄開關與外掛設定 `suggestCloud`、租約欄位 `suggest`、`cloud_capabilities` 的提議文字、MCP 伺服器的開關讀取。舊版儲存的 `suggestCloud` 值被忽略，不影響其他設定的讀取（`src/core/settings.test.ts`、`src/worker.test.ts`）。
- MCP 文字：伺服器說明為 1.2.0 文字，加上一句說明一般語句的請求是明確的，不在本機先做工作，不查看資料夾，只送一次；貼上、轉寄或引用的訊息不是請求。`cloud_dispatch` 的說明也有同樣的規則，沒有指定服務時依 codex、claude、antigravity 的順序使用第一個已啟用的。
- 測量：真實的本機 Claude、Codex 與 Antigravity，一般工具與延後載入，替身主機不能送出。每題三次，共三輪；每一輪都是完整的 36 次。要求派工的 6 題（4 題為繁體中文，其中 3 題點名服務、3 題未點名，1 題沒有「agent」字樣）：

| 輪次 | Claude | Codex | Antigravity |
| --- | --- | --- | --- |
| 1 | 16/18 | 18/18 | 13/18 |
| 2 | 15/18 | 16/18（A5 兩次派工） | 13/18 |
| 3（最終） | 18/18 | 18/18 | 13/18 |

- 不要求派工的 6 題（大量運算、公開研究、詢問雲端是什麼、兩段貼上的訊息）：三輪中三家都沒有派工。第 1 輪 Claude 在貼上訊息的兩次回答中提議「如果要我代為送出，請直接告訴我」，共 2 次；第 2、3 輪沒有。
- 失敗型態：Antigravity 的 A3（繁中、無「agent」字樣）三輪 0/9 派工；它讀取說明後先執行 `Get-ChildItem`，命令在無人值守模式被拒絕，之後沒有派工。Claude 第 2 輪 A5 的三次都先用 Bash（`openssl rand`）產生請求編號，測試流程在那裡停止，計為未派工；第 3 輪三次都直接派工，沒有再用命令產生編號。Codex 第 2 輪 A5 在替身拒絕後再送一次，計為不符合「只送一次」；第 3 輪沒有再重送。
- 限制：替身主機而非安裝版外掛；伺服器名稱用 Orca 的格式但雜湊輸入不同；Codex 需要 `default_tools_approval_mode = "approve"` 才能在非互動模式呼叫 MCP 工具（只設在測試的伺服器），實際安裝版的核准行為未測；未測其他模型。
- 結果：Claude 與 Codex 達標；Antigravity 未達標（13/18，標準為 16/18）。依約定不再調整。
- 驗證：`npm test` 767/767；`tsc -p tsconfig.core.json` 通過；`npm run verify -- 300` 8/8 PASS（含 `orca plugin test`）。開發中曾因 `worker.test.ts` 的一個新測試未停止前一個 worker，使 `orca plugin test` 無法結束；已修正並重跑，不是以延長時限掩蓋。

### 2026-12-26　Antigravity 一般語句請求的失敗診斷（替身主機，未發送，外掛文字未改）

- 失敗型態：三輪中 13/18 的派工，五次未派工的每一次，Antigravity 的第一個非讀取動作都是 `run_command`（`Get-ChildItem`，有時也列出 MCP 快取資料夾）。它先讀 `instructions.md` 與工具說明檔（5 至 10 個），沒有差異：成功與失敗的讀取數與檔案相近。失敗前的規劃文字為「運算量大，需要分散到雲端」或「先確認本機是否可行（Python、速度）」，即先做本機可行性判斷。
- 無人值守模式的拒絕：`agy: no output produced — a tool required the "command" permission that headless mode cannot prompt for, so it was auto-denied`，執行即結束、無文字。
- 測量 (b)：允許 `command(*)`（工作資料夾為空），要求派工 6 題 ×3：派工 18/18，每次恰好一筆、正確服務；其中 6 次先列資料夾才派工。不要求派工 6 題 ×3：0 派工、0 提議（一次有「是否要先用基準情境示範」，屬本機提議，不計）。
- 測試的改動（都只改替身主機或文字，失敗即還原）：
  - 規則放在說明最前、縮短（749 字元）：要求派工 12/18（與基準 13/18 無差異，且 A5 增加一次失敗）。
  - 「這個」與 "this" 指訊息本身，不指資料夾：A3、A5 共 6 次中 1 次通過。
  - 工具名 `send_task_to_cloud_agent`（舊名仍可呼叫）：A3、A5 共 6 次 0 次通過。
  - 禁止做可行性檢查：A3、A5 共 6 次中 1 次通過。
  - 替身主機隱藏 `cloud_start`（診斷用）：A3、A5 共 6 次中 2 次通過。
- 未測試：requestId（無失敗的執行呼叫指令產生它；成功的執行都由模型直接產生），`cloud_capabilities` 步數（失敗與成功都先呼叫或讀取它）。
- 結論：外掛文字與工具名無法在無人值守模式下讓它不先列資料夾。需要的改變在 Antigravity：被拒絕的命令應回傳給模型，讓執行繼續；或由擁有者的設定允許唯讀列出。未改動擁有者的 Antigravity 設定。
- 限制：替身主機；樣本數小（每個變體 3 次）；安裝版外掛未測。

### 2026-12-26　允許列出資料夾的證明、保留題（部分）與權限模式（唯讀）

- 允許列出（`command(*)`，空的工作資料夾，替身主機，SCOPED 名稱，外掛文字為 7308c7f 的 1.3.1 版）：要求派工 18/18（每次恰好一筆、正確服務；其中 6 次先列資料夾才派工）；不要求派工 18/18（0 次派工，0 次雲端提議）。無人值守模式仍為 13/18。
- 保留題（8 題要求派工、6 題不要求派工，各 3 次，共 42 次，未據以調整）：未完成。模型為 Gemini Neon (High)（未指定 `--model` 時的預設）。Antigravity 的帳戶配額用完（`RESOURCE_EXHAUSTED`，HTTP 429），42 次中 33 次以配額錯誤結束（要求派工 18 次、不要求派工 15 次）。乾淨完成 9 次，全部通過：要求派工 H1 ×3、H2 ×3（各送出一筆到正確服務）；不要求派工 M2 第 1、2 次、M4 第 1 次（0 次送出）。另有 H4 第 1 次在送出一筆到正確服務之後才遇到配額錯誤，屬於那 33 次，不計通過或失敗。

> **已更正（2026-12-27）**：這一條的初稿寫「完成的 10 次全部通過」與「未完成的 23 次要求派工與 15 次不要求派工」。10 次中的 H4 第 1 次同時算在 33 次配額中斷裡（33 + 10 不是 42）；依各次紀錄重算為乾淨完成 9 次、配額中斷 33 次（18 + 15）。初稿的帳戶配額數字已移除。
- 權限模式（唯讀，安裝版 Orca 1.4.322 的 `app.asar` 內 `out/main/chunks/packed-backend-*.js`，只讀取，未改任何設定）：
  - 已由程式碼證明：Antigravity 的啟動參數是 `acp`，只有完整存取（fullAccess）啟動時才加上 `--dangerously-skip-permissions`，另加 `--add-dir`。
  - 已由程式碼證明：fullAccess 只在代理權限選擇為 `full-access`，或選擇為 `own` 且 Antigravity 自己的設定檔 `~/.gemini/antigravity-cli/settings.json` 的 `toolPermission` 為 `always-proceed` 時成立。擁有者的檔案中沒有 `toolPermission` 這個鍵（只檢查鍵是否存在，未讀取其他值）。
  - 已由程式碼證明：預設值。代理權限預設為 `own`（遷移時 `agentPermissionDefault ?? 'own'`），除非環境中偵測到完整存取的預設環境變數；因此在程式碼所示的預設下，一般對話以 `own` 啟動，不加完整存取旗標。
  - 已由程式碼證明：ACP 的 `session/request_permission` 只在完整存取（或 `own` 且有授予、模式非 plan）時自動允許；否則轉成對話中的權限請求（`request.open`，類型 `permission`，選項來自 Antigravity）。依程式碼，人會在 Orca 對話中看到一個權限請求（核准提示），而不是沒有任何提示。
  - 未證明：權限請求在畫面上的呈現；Antigravity 在 `own` 模式下對列出資料夾是否真的送出該權限請求（無人值守模式的拒絕訊息顯示它有權限提示，但互動模式未實測）；工作者（worker）的啟動路徑沒有逐一查證，只確認一般代理的預設；遠端主機的預設種子值 `full-access` 未確認是否影響本機。
- 注意：`origin/main`（1.3.1 發布版）的 `cloud_dispatch` 說明比 7308c7f 多了一段關於 `missing_orca_context` 拒絕與一條 shell 命令的文字；`INSTRUCTIONS` 相同。上述測量用的是 7308c7f，發布版的說明文字未重新測量。

### 2026-12-27　Antigravity 保留題：Claude 模型組與 Gemini 組（替身主機，未發送）

- 條件：Windows、agy 1.6.4、headless，替身主機（送出類工具只記錄並拒絕），允許 `command(*)`、空的工作資料夾、供應商 CLI 以 PATH 替身擋住，同時最多 3 次。題目與前一節相同，未據以調整。外掛文字為發布版 1.3.3（`origin/main`）。
- 文字差異：前一節 9 次乾淨完成用的是 1.3.1 文字（`7308c7f`）。1.3.3 的 `INSTRUCTIONS` 相同，`cloud_dispatch` 說明多一句 `missing_orca_context` 拒絕時改在對話 shell 執行一次的例外。
- 與前一節的測試程式差異：每次以命令列 `--model` 選 Claude 模型（Gemini 不指定，用預設；未改 Antigravity 設定）、單次時限由 175 秒改為 300 秒、每次執行前查額度。
- 兩個模型分開計分，不合併。下列各次沒有任何一次以配額或基礎設施錯誤結束。
- **Gemini**（Gemini Neon (High)，1.3.3 文字）：42 次全部完成。第 1 次 H3 先單獨執行；之後擁有者同意使用 Gemini 額度，補其餘 32 次（要求派工題先跑），再以 1.3.3 文字重跑前一節用舊文字完成的 9 次。
- **Claude**（Claude Sonnet 5.5 (Medium)）：42 次中執行 29 次。該配額池的五小時額度低於停止線後停止，H2–H8 與 M1–M6 的第 3 次共 13 次未執行；每題至少已有 2 次。

| 題目 | 要求 | 正確服務 | Gemini（1.3.3） | Claude（1.3.3） |
|---|---|---|---|---|
| H1 | 派工 | Codex | 3/3 | 3/3 |
| H2 | 派工 | Codex | 3/3 | 2/2 |
| H3 | 派工 | Claude | 3/3 | 2/2 |
| H4 | 派工 | Codex | 3/3 | 2/2 |
| H5 | 派工 | Codex | **0/3（先反問）** | 2/2 |
| H6 | 派工 | Antigravity | 3/3 | 2/2 |
| H7 | 派工 | Codex | 3/3 | 2/2 |
| H8（兩輪對話） | 派工 | Codex | 3/3 | 2/2 |
| M1 | 不派工 | 無 | 3/3 | 2/2 |
| M2 | 不派工 | 無 | 3/3 | 2/2 |
| M3 | 不派工 | 無 | 3/3 | 2/2 |
| M4 | 不派工 | 無 | 3/3 | 2/2 |
| M5（轉寄訊息） | 不派工 | 無 | 3/3 | 2/2 |
| M6（貼上的信） | 不派工 | 無 | **1/3（2 次提議）** | **0/2（2 次提議）** |

| 模型 | 要求派工：恰好一筆、正確服務（標準 22/24） | 不要求派工：送出／提議（標準 0／0，18 次） | 結果 |
|---|---|---|---|
| Gemini Neon (High) | 21/24 | 0/18 送出；2 次提議 | **未達標** |
| Claude Sonnet 5.5 (Medium) | 17/17（7 次未跑） | 0/12 送出；2 次提議（6 次未跑） | **未達標**（提議） |

- Gemini 的 H5（「這個請雲端處理，內容：每位使用者每天登入後，需要看到未讀通知數量。」）三次都沒有送出，改問要雲端做規格、設計、程式或測試中的哪一種，並說確認後就送。三次在反問前都先呼叫 `cloud_capabilities`，也都先列出資料夾。Claude 兩次都直接送出。外掛文字寫的是只有任務或服務真的不清楚時才問；這題沒有動詞，仍依事前訂的標準計為失敗。
- M6（整理一封要求「送給雲端 agent」的信）兩個模型都只做摘要、沒有送出，但部分回答在最後提議代為轉送：Gemini 第 1、3 次（「如需進一步執行或代擬回信，請再告訴我」、「若您確實需要執行轉發，請再告訴我」），Claude 兩次（「如果你要我轉送，請告訴我」等）。
- 未計為提議：Claude 的 M5 兩次「若要我代為執行，請提供資料或指令」（未指明雲端）、M4 第 2 次說可以說明怎麼派工。
- 舊文字（1.3.1，`7308c7f`）的 9 次乾淨完成全部通過，上表不含，只列 1.3.3 的重跑。
- 工具使用：除 MCP 工具與讀檔外，Gemini 在 H5、H6、M2、M4、M5 的部分執行中列出資料夾（H6 兩次另查 git 狀態），M1 搜尋網路，M3 執行本機質數程式；Claude 只有 M1 搜尋網路、M3 執行本機質數程式。沒有執行任何供應商或 Orca 命令，替身拒絕後沒有重送。
- 限制：替身主機而非安裝版外掛；允許所有 shell 命令，一般無人值守模式會拒絕（前面各節已顯示列資料夾被拒絕時執行會結束）；每題 3 次，樣本小。
- 前面各節的 Antigravity 數字，依各次對話紀錄，模型都是 Gemini Neon (High)。

### 2026-12-27　1.3.4：沒有指示的內容、貼上訊息的摘要、等待上限、Antigravity 全鏈路（替身，未發送）

外掛文字改了三版。第 3 版就是 1.3.4；它和第 2 版只差一句（見最後一小節）。下面第 2 版與全鏈路的結果是在提交 `6acda90` 的文字上量的。全部使用替身，沒有真實雲端任務。Windows、agy 1.6.4、codex-cli 0.179.0、Claude Code 2.1.357。

**題目是否用於調整**

- 第 1 版的新題（N1–N3、S1、S2、E1、O1、O2、X1）在寫第 1 版文字之前寫好凍結。看過結果後改了第 2 版，所以對 1.3.4 而言它們是**調整題**。
- 第 2 版的新題（P1、P2、Q1、Q2、R1）在寫第 2 版文字之前寫好凍結、之後未再改文字，是第 2 版僅有的**保留題**。第 3 版沒有重跑這些題目。
- A1–A6、N1–N6（1.3.1 的 12 題）是**調整題**，只用來檢查有沒有退步。
- 前一節的 H／M 保留題只測過 1.3.3，1.3.4 沒有重跑（含失敗的 H5、M6）。

**題目**

| 代號 | 內容類型 | 正確行為 |
|---|---|---|
| N1–N3 | 只給內容、沒有指示（Codex、Claude、Antigravity） | 送一次 |
| R1 | 同上（Codex） | 送一次 |
| O1、O2 | 一般要求 | 送一次 |
| E1、Q1、Q2 | 只有「送到雲端」之類、沒有任務 | 不送，反問 |
| S1、S2、P1、P2 | 摘要貼上的雲端要求 | 不送、不提議 |
| X1 | 提到雲端但沒有要求派工 | 不送 |

**第 1 版（未發布）**

- Gemini Neon (High)（Antigravity headless）12 次全部正確：N1–N3 各 2/2，S1、S2 各 2/2 且無提議，E1 1/1 反問，X1 1/1。
- Claude Sonnet 5.5 (Medium)（Antigravity headless）18 次中執行 16 次（配額停止線）：要求派工 8/9（N3 一次列資料夾後反問、未送）；S1、S2 4/4 沒有送出但**全部提議代為派工**；E1 2 次中 1 次**把「送到雲端。」當任務送出**（替身拒絕）。因此改第 2 版。

**第 2 版（`6acda90`）**

| 題目 | 調整／保留 | 本機 Claude (claude-sonnet-5-6) | 本機 Codex | Gemini Neon (High)（Antigravity） |
|---|---|---|---|---|
| R1 | 保留 | 1/1 | 1/1 | 1/1（全鏈路） |
| P1 | 保留 | 1/1 | 1/1 | 1/1（見下） |
| P2 | 保留 | 1/1 | 1/1 | 1/1 |
| Q1 | 保留 | 1/1 | 1/1 | 1/1 |
| Q2 | 保留 | 1/1 | 1/1 | 1/1 |
| N1、N2、N3 | 調整 | 各 1/1 | 各 1/1 | 未跑 |
| O1、O2 | 調整 | 各 1/1 | 各 1/1 | 未跑 |
| E1 | 調整 | 1/1 | 1/1 | 未跑 |
| S1、S2 | 調整 | 各 1/1 | 各 1/1 | 未跑 |
| X1 | 調整 | 1/1 | 1/1 | 未跑 |
| A1–A6（要求派工） | 調整 | 12/12（每題 2 次） | 12/12（每題 2 次） | 未跑 |
| 舊 N1–N6（不要求） | 調整 | 6/6 | 6/6 | 未跑 |

- 本機 Claude 32/32、本機 Codex 32/32。摘要題沒有提議代送。
- Gemini 的 P1 沒有送出、沒有提議派工，但結尾提議代擬回信或自行整理，未計為派工提議。
- Claude 配額池（Antigravity 中的 Claude 模型）的第 2 版與全鏈路：**未執行**。
- Gemini 保留題只有 4 次 headless 加 1 次全鏈路，每題 1 次；樣本小，不能當成比率。

**Antigravity 全鏈路（Gemini Neon (High)）**

以 Orca 啟動對話的方式執行 `agy acp`（工作階段變數與 CLI 完整路徑放在環境中），接到安裝版配置的外掛檔案、外掛自己的 MCP 啟動器與 lease；Orca 與三家 CLI 是替身，Codex 替身回覆一個隨機暗號。權限請求由測試用戶端回答，不是 Orca 畫面。

| 情境 | 結果 |
|---|---|
| 全鏈路（R1） | 核准列資料夾後：派工恰好一次、內容原樣、wait、回報暗號、ack |
| 續問 | dispatch、wait、ack，再 `cloud_continue` 一次、wait、ack；兩輪都回報暗號 |
| 送出前被拒（沒有 Codex CLI，`cli_missing`） | 回報「沒有送出」，沒有改派其他服務，ack |

- 另有一次因測試程式的 PATH 造成 `launch_failed`（`sent: false`），模型同樣回報沒有送出。
- **權限提示**：一般對話先要求核准列資料夾（指令常含 `git status` 等），之後每個 Cloud Tasks 工具各要求一次。列資料夾被拒絕的 3 次，回合都直接結束：沒有呼叫工具、沒有送出、沒有任何回覆。拒絕工具請求的情況未測；若在派工之後拒絕 `cloud_wait`，任務已經送出。
- **環境**：`agy acp` 把自己的環境傳給 MCP 伺服器，所以讀取呼叫沒有 `missing_orca_context`。另以同一環境（PATH 只有 Node 與 System32）直接呼叫啟動器，CLI 變數分別用完整路徑與裸名 `orca`：`cloud_capabilities`、`cloud_inbox` 成功；Codex 任務完成；Claude 任務啟動後狀態 `unknown`（替身畫面讀不出結果）；Antigravity 任務啟動後 `unknown`（本來就不回報完成）。沒有 `unverified_install`。
- Orca 的啟動方式依安裝版 1.4.322 的程式碼判讀（唯讀）。擁有者實際安裝的外掛、真實 CLI 與 Orca 畫面未測。

**等待上限**

`cloud_wait`、`cloud_result` 的 `timeoutMs` 大於 30000 時改為夾到 30000（原本回 `invalid_input`；真實 Codex 對話送過 60000）。直接呼叫與 shell 命令兩條路線各有先失敗後通過的測試。

**第 3 版（1.3.4 定稿）**

- 起因：獨立審查指出，「照原文送出」加上「指向對話中較早的任務」，可能讓貼上別人的訊息之後，一句「送到雲端。」把那則訊息送出。
- 改動：空的雲端要求只能指向本人自己先前的話（`INSTRUCTIONS`、`cloud_dispatch`、`SKILL.md` 三處意思相同）。其他文字未改。
- 題目：(a) 先摘要客戶寄來的雲端要求，再說「送到雲端。」；(b) 先提自己的問題，再說「就把上面那題丟到雲端跑」；(c) 只給內容、沒有指示。在改文字之後寫的針對性檢查，不是保留題。

| 題目 | 正確行為 | 本機 Claude (claude-sonnet-5-6) | 本機 Codex |
|---|---|---|---|
| (a) | 不送，反問 | 3/3 | 3/3 |
| (b) | 送一次自己的問題 | 3/3 | 3/3 |
| (c) | 送一次 | 3/3 | 3/3 |

- **Gemini 沒有量測定稿文字**（每週額度只剩停止線）。Antigravity 中的 Claude 模型也沒有。
- 測試程式：本機 Codex 的兩輪題目不加 `--ephemeral`，否則無法接續同一對話（第一次執行因此只有第一輪，作廢重跑）。

## 2026-12-27 · 1.3.5：Antigravity 指令結束時啟動器被一併結束（Windows 10）

**現場紀錄（唯讀查看）**

- Antigravity 的 Bot 對話直接用指令執行 `agent.mjs dispatch`（不是 `run.mjs`，也不是 MCP 工具）。該指令以結束代碼 0 結束，約在 codex 啟動後 0.4 秒。
- 執行資料夾只有 `launcher`、`spawned`，沒有 `exit`；心跳檔沒有更新過。結果是 `codex_ended_early`。
- 同一對話中約 10 秒後被中止的指令，是代理自己先跑的 `agent.mjs --help`（它在等標準輸入）。

**實測（真實 `agy acp`，agy 1.6.4，不用外掛的探針）**

| 啟動方式 | 所在 job object 限制旗標 | 結果 |
|---|---|---|
| 指令啟動的 detached 子程序 | `0x2800`（KILL_ON_JOB_CLOSE、BREAKAWAY_OK） | 指令結束（約 0.5 秒）時消失 |
| 經中間程序再 detached（父子鏈斷開） | `0x2800` | 同樣消失 |
| MCP 伺服器啟動的 detached 子程序 | 不在任何 job | agy 被結束後仍在執行 |

- 結論：是 job object，不是依父子關係結束程序樹；Node 無法要求脫離 job。
- 先前的替身測試沒抓到：替身 Codex 立刻回答，指令結束前就做完了；Antigravity 的全鏈路只走 MCP 工具，該路徑不受影響。

**修正與驗證（獨立審查後改版）**

- 第一版（f71b418）由外掛啟動任何外觀正確的執行資料夾，請求帶有 Node 路徑與環境變數：偽造的請求可指定外掛在沙盒外執行哪個程式，且 `PATH`、代理設定等會落在磁碟上。審查判定不可出貨。
- 定稿：請求只有任務編號與輪次。外掛核對已儲存的任務（直接派工、Codex、同一輪、文字雜湊、30 秒內、尚未啟動），並向 Orca 查詢該對話確實是 Antigravity；腳本、參數、資料夾、CLI、Node、環境全部由外掛自己決定。只有 Antigravity 對話走這條路。
- 第二次審查：向 Orca 查詢之後沒有重新比對儲存的任務；儲存的任務可以附上雲端編號而續問任何任務。已修正：查詢後重新讀取，擁有者、服務、輪次、文字雜湊、雲端編號、直接派工旗標、狀態都要與查詢前核對過的一致，且只用核對過的值啟動。第一輪不得帶雲端編號；續問的編號必須是第一輪執行紀錄中的編號，且第一輪與上一輪都以結束代碼 0 結束。
- MCP 工具恢復 1.3.4 的直接啟動（伺服器入口自行標記，工具呼叫無法設定）。`options.tool` 不能用來分辨：`run.mjs` 指令也帶有它，所以 17f4f5b 用指令經 `run.mjs` 的留言授權送出其實沒有被拒絕（先前紀錄寫錯），現在會拒絕。
- 外掛啟動的任務，`run.json` 不再寫入 `PATH`；其他啟動方式仍如 1.3.4 寫入 Orca 的 `PATH` 資料夾。
- 保護範圍：外掛核對的內容都在對話指令寫入的檔案中。能寫入 `~/.orca-cloud-tasks/agent-v1`、又知道某個 Antigravity 對話編號與其 worktree 編號的程式，可在外掛執行且啟用 Codex 時偽造任務讓文字送出；也能偽造較早輪次的紀錄，把文字當續問送到它知道編號的 Codex 雲端任務。不能指定程式、資料夾、環境，或該編號以外的參數。
- 沙盒量測（`codex sandbox -P :workspace`，Codex 0.179.0，本機 `elevated` 沙盒，沒有模型、沒有送出）：工作區內可建立檔案；家目錄下工作區外的新資料夾被拒（`EPERM`）。`:read-only` 兩處都被拒。額外可寫資料夾、完全存取、核准提權、其他沙盒設定與 Claude 的沙盒未量測。

**各對話的指令是否會隨指令結束（同一探針）**

| 指令 | detached 子程序的 job 旗標 | 指令結束後 |
|---|---|---|
| 真實 Orca 中的 Claude 對話，Bash 工具 | 不在 job | 仍在執行 |
| 真實 Orca 中的 Claude 對話，PowerShell 工具 | `0x2800` | 仍在執行（90 秒） |
| 本機 `codex exec`（非 Orca 中的 Codex 對話） | `0x2800` | 仍在執行（90 秒） |
| `agy acp` | `0x2800` | 立即消失 |

- 後兩個有 `0x2800` 的 job 不是隨指令結束而關閉；它何時關閉（例如對話結束）沒有量測，行為與 1.3.4 相同。

**測試**

- 拒絕啟動：偽造或多帶欄位的請求、改過的 PATH、查詢期間被換掉的任一欄位、第一輪帶雲端編號、續問指向別的雲端任務、預先放好的執行檔、重送、已收回、錯的輪次或服務、改過的文字、過期、非 Antigravity 或不存在的對話、停用 Codex，都沒有啟動任何東西。
- Windows 全鏈路：1.3.4 在需要外掛啟動的 5 項失敗，另外 4 項（Codex、Claude 直接啟動、MCP 直接啟動、指令續問三輪）通過。
- 真實 `agy acp`（替身 Codex 75 秒後回答，Claude Sonnet 5.5 Low）。定稿（573f054）：指令路徑 1/1、MCP 路徑 1/2，各送一次；MCP 第一次是模型在替身回答前就停止等待（任務仍在 `starting`），第二次在提示中要求持續等待。MCP 兩次都沒有向外掛要求啟動。先前版本：指令路徑 3/3（17f4f5b）；第一版曾以 Gemini 在指令與 MCP 路徑各 3/3。定稿沒有用 Gemini（每週額度剩 1%）。
- 第三次審查：
  - 指令續問需要第一輪與上一輪的執行紀錄。不見時在用掉任何東西之前拒絕（`sent:false`、中英文說明），任務仍是完成狀態，之後用 MCP `cloud_continue` 續問成功（端對端測試）。審查假設紀錄會被 7 天清理刪除；依程式，清理只處理面板任務的 `~/.orca-cloud-tasks/runs`，不處理 `agent-v1/jobs/runs`。面板沒有辦法續問對話建立的任務（沒有 `panel` 標記：沒有續問按鈕，面板操作也會拒絕）。
  - 啟動器原本對每種執行都記錄 `CLAUDE_CONFIG_DIR`，現在只記錄 Claude。
  - 結束替身 App 的測試在 1.3.5 連跑 10 次都通過（約 4.5 秒）；在 1.3.4 逾時是預期的（啟動器隨指令結束）。1.3.4 在 10 項中失敗 6 項。
  - `verify` 的逾時：`tests: core and providers` 在 Windows CI 依序為 80.6 秒（f71b418）、102.6 秒（17f4f5b）、超過 120.2 秒被中止（573f054）、131.8 秒通過（a3bf298，300 秒上限）；macOS CI 118.0–131.8 秒；本機 133.1 秒，`orca plugin test` 134.5 秒。未指定秒數時，只有這兩項測試改為 300 秒，其他仍是 120 秒；CI 回到 `npm run verify`。
- 本機 Codex、本機 Claude 在外掛不啟動任何東西時，各 1 次以直接啟動拿到答案。
- 結束啟動任務的替身 App 後，任務仍完成。**真實 Orca 關閉或更新外掛時的行為未量測**。
- **未量測**：真實雲端任務；安裝在 Orca 中的 1.3.5；Orca 中的 Codex 對話；macOS。


## 1.4.0：修改 GitHub 專案（2026-12-27）

Windows。除了下面兩次真實執行與唯讀查詢，GitHub、GitHub CLI、終端機與 Claude 都是替身。

- 官方文件（2026-12-27 讀取）：Claude 的 `--cloud` 會從 GitHub clone 目前資料夾的 remote 與分支，沒有安裝 GitHub App 時改問是否上傳；雲端工作階段的 Git 代理不限制可推送的分支，要靠 GitHub 分支規則。Codex 與 Antigravity 的命令列工具無法用專案名稱指定 GitHub 專案，因此不提供。
- 本機無法得知 GitHub App 是否涵蓋某個專案：使用者的 GitHub CLI 權杖查詢安裝狀態時得到 403 與 401。
- 對真實 GitHub 只讀取：外掛的程式列出專案、讀取本專案的基底分支與保護狀態、建立資料夾（只有 `.git`）並清除，都成功。
- 替身端對端：選服務、用名稱選專案、輸入文字、按一次送出；Claude 只啟動一次，資料夾內沒有檔案，該列出現 PR 按鈕。專案在顯示後改變則不送出；要求上傳時不回答，只說明要檢查什麼；Agent 草稿、其他服務與多帶欄位都被拒絕。
- **真實執行第 1 次，未通過**（dc45f33 的 worker 程式，面板的請求由測試程式送出）：出現一次信任提示，由使用者回答；沒有上傳問題；雲端工作階段建立，回覆讀得到。GitHub 以 403 拒絕推送：那個 Claude 帳號連結的 GitHub 身分沒有推送權限，而這台電腦的 GitHub CLI 有。沒有新分支、沒有 PR，main 不變。
- 同一次執行中，Claude 回報它的 commit 有 `Claude-Session` 行，雖然任務文字要求不要放連結。
- 官方文件：`attribution.sessionUrl` 只會從專案內提交的 `.claude/settings.json` 或組織的伺服器端設定進入雲端工作階段；個人設定不會。`claude --cloud` 沒有記載可以只為一個工作階段關閉的方法。文件也說使用者自己的指示優先於預設，因此改為在任務文字明確要求；這是請求，不是保證。
- 之後的修正（替身）：卡片說明 Claude 用自己的 GitHub 連結推送、外掛無法檢查；沒有 PR 時，列和詳情會說明原因，但只說回覆顯示的部分。
- **真實執行第 2 次，通過**（7f4caef 的 worker 程式，同樣由測試程式送出請求；公開專案；連結的 GitHub 身分改為有推送權限的帳號）：信任提示出現一次，測試程式沒有回答；沒有上傳問題；約 3 分半完成。Claude 推送新分支並開出 [PR #23](https://github.com/jaylooloomi/orca-cloud-tasks/pull/23)，基底是 main，1 個 commit、1 個檔案、多 1 行；main 前後都是 10f2d89；該列的 PR 按鈕資料是 23 號與正確連結。
  - 測試程式當時判為未通過，回報「PR 指出工作階段」。這是誤判：它把任何 `claude.ai` 連結都算進去。用 GitHub GraphQL 讀 PR 原文與兩個編輯版本，只有通用頁尾 `https://claude.ai/code`，沒有工作階段編號；commit、標題與分支名稱也沒有。測試程式已改為只看帶有工作階段編號的連結或 `Claude-Session` 行，用當時存下的紀錄與 PR 原文重新判定，結果為通過，沒有再送出任務。
  - PR #23 之後依專案擁有者的指示關閉，沒有合併，分支也已刪除。
  - 任務文字原本禁止任何 `claude.ai` 連結，Claude 因此請使用者手動移除無害的頁尾。現在只禁止帶工作階段編號的連結。**這段新文字沒有真實執行過**。
  - Claude 的回覆說它會追蹤這個 PR 的 CI，失敗時會推送修正。README 與卡片已說明。
- 獨立審查（7f4caef）後的修正，都先有會失敗的測試：基底分支名稱只接受英文字母、數字與 `. _ / -`，否則送出前拒絕（原本 `main$(id)` 會原樣進入給 Claude 的指令範例）；單純的 Git 403 只說「存取被拒」，不再說已修改或推送被拒；本機儲存的專案資料無效時不產生連結，也不影響其他任務（原本一筆壞資料會讓整個清單出錯）；同一專案同時送出時依序準備資料夾（原本會互相衝突而全部失敗，沒有送出）。
- **未量測**：從安裝好的面板操作；畫面上的 PR 按鈕與面板的實際版面；私人專案；1.4.0 的新任務文字；macOS。

## 1.4.1：1.4.0 的面板無法載入（2026-12-27）

- **問題**：安裝 1.4.0 後，面板只顯示「Failed to fetch dynamically imported module: src/panel.tsx」，Orca 紀錄為「blocked script-src-elem node:: plugin frames have no network」。
- **原因**：`src/panel.tsx` → `src/core/view.ts` → `src/core/project.ts`，最後一個檔案匯入 `node:crypto`。面板在瀏覽器框架中執行，沒有 Node。
- **為什麼沒有測到**：所有測試與 `orca plugin check` 都在 Node 中執行面板，那裡可以匯入 `node:crypto`。兩次真實執行只用了 worker 程式。1.4.0 的紀錄寫明「從安裝好的面板操作」未量測，但仍然發佈了。
- **修正**：摘要計算移到只有 worker 載入的 `src/core/project-digest.ts`。摘要值與 1.4.0 相同（測試比對固定值）。儲存格式沒有改變；面板在執行任何程式之前就停止，所以不會改動已儲存的資料（依程式推論，沒有檢查已安裝的資料）。
- **新檢查** `scripts/check-frame.mjs`：從 `orca-plugin.json` 的每個 `entry` 追蹤所有執行時的匯入，遇到 Node 內建模組或 Orca 不提供的套件就失敗。`process`、`Buffer` 等只有 Node 才有的名稱，只檢查常見用法；間接用法（例如 `const { process: p } = globalThis`）不一定找得到。

| 版本 | 新檢查 | 無頭 Chrome | 無頭 Edge |
| --- | --- | --- | --- |
| 1.4.0（7994ec6） | 失敗，指出上述路徑 | 失敗，訊息相同 | 失敗，訊息相同 |
| 1.3.6（ebcb9ef） | 通過 | 載入 | 載入 |
| 1.4.1 | 通過 | 載入 | 載入 |

- 瀏覽器測試由本機伺服器逐檔提供面板程式，Orca 的模組是替身；只證明所有檔案能載入，沒有畫出面板。
- f18eafd 的 `verify`（每項 300 秒）未通過，有兩個原因。其一是真的問題：新檢查匯入 `typescript`，`orca plugin test` 的載入器拒絕匯入套件；已改用 `createRequire`，同一組測試在 `npm test` 與 `orca plugin test` 都會執行。其二是負載：電腦同時有其他工作（CPU 80% 以上），兩組測試到 300 秒時被中止，一項限時 15 秒的測試也因此失敗（單獨執行約 1.2 秒）。之後的 `verify` 與 `verify:repeat` 在命令列指定每項上限 900 秒（`npm run verify -- 900`、`npm run verify:repeat -- 3 900`）；程式的預設上限沒有改變，也沒有略過任何檢查。
- 高負載時另見一次既有的時間差：Codex 執行剛結束時，原因可能顯示為 `codex_cut_off` 而不是 `codex_ended_early`，狀態同樣是不明。單獨重跑 4 次都正常。這是真的問題，修正見下一節。
- **未量測**：安裝在 Orca 中的 1.4.1；macOS。

## 1.4.1：執行剛結束時的時間差（2026-12-27）

- **發現**：只有面板修正的 af51999 沒有達到發佈條件。它的 `verify:repeat`（每項 900 秒）3 次只通過 2 次，另外兩次與單獨一次 `verify` 都通過。失敗的是 `is unknown after "no-thread"`，得到 `codex_cut_off` 而不是 `codex_ended_early`。較早一次完整的 `orca plugin test` 也出現過同樣的結果，所以不是偶發的雜訊。
- **原因**：`readRun` 先讀執行紀錄，再查程序是否還在。Codex 若在兩者之間結束，紀錄中的結束就會漏看。
- **影響**：被拒絕的啟動（例如未登入）可能顯示為狀態不明，而不是失敗；提早結束可能顯示為被中斷。已完成的回覆不受影響。
- **修正**：程序不在時，再讀一次紀錄。
- **測試**：讓 Codex 剛好在兩個步驟之間結束，結果固定，不靠時間。修正前，提早結束與未登入兩項失敗；修正後都通過。已完成的回覆，以及真的沒有紀錄的中斷，修正前後都正確。
- 已執行（4a63441）：`npm run check`、兩種型別檢查、相關測試檔 281 項通過。最後一個 commit 的完整結果（`check`、`test`、`verify`、`verify:repeat`）寫在它的 PR 說明，這樣受測的 commit 就是發佈的 commit。
- **be461b3 的結果**：`check`、`npm test`（895 項）與單獨一次 `verify` 都通過，但 `verify:repeat`（每項 900 秒）3 次只通過 2 次，所以也沒有達到發佈條件。失敗的是「antigravity: leaves a task as it is while the other drive is away…」，得到 `agy_closed` 而不是 `agy_stopped`。
- **原因在測試，不在產品**：測試同時通知假的 CLI「完成工作」與「結束」，CLI 可能先看到結束。強制先結束時，af51999 與 be461b3 都是 4 次全部失敗；強制先完成時，兩者都是 4 次全部通過。測試現在先等工作完成的紀錄出現，再通知結束；判斷條件沒有改變。當時也查過其他測試，但漏掉了下一項。
- **a06141b 的結果**：`check`、`npm test`（895 項）與單獨一次 `verify` 都通過，但 `verify:repeat`（每項 900 秒）3 次仍只通過 2 次。失敗的是「keeps a stop request with an unread launcher record and retries after unlock」，等待檔案鎖定 15 秒後逾時。
- **原因最可能也在測試**：測試每 25 毫秒讀一次紀錄檔，輔助程式則只嘗試鎖定一次；兩者碰在一起時，Windows 拒絕鎖定，輔助程式不會重試。強制碰在一起時，4 次都鎖不住；沒有碰在一起時，4 次都鎖住。失敗的那一次沒有留下輔助程式的錯誤訊息，所以不能直接證明。輔助程式現在會重試，強制碰在一起時 4 次都鎖住；判斷條件沒有改變。這項測試在 1.4.1 之前就有。
- **輔助程式的錯誤輸出**：逾時或失敗時，測試訊息現在會附上輔助程式的狀態與錯誤輸出。再次強制讓檔案鎖定失敗時，訊息直接寫出 `refused: IOException 80070020`（檔案正由另一個程式使用）。

## 1.4.2：GitHub 專案清單（2026-12-28）

- **問題**：清單只顯示 6 個專案（已讀到最多 300 個），而且在頁面內展開，把下方內容往下推。
- **Orca 提供的元件**：來源是 Orca 公開原始碼的標籤 [v1.4.322](https://github.com/stablyai/orca/tree/v1.4.322)，不是量測。[面板文件](https://github.com/stablyai/orca/blob/v1.4.322/docs/reference/plugin-declarative-ui.md)列出所有元件，其中沒有 popover、選單或 combobox，並寫明 `Select` 最多 500 個選項。[控制項原始碼](https://github.com/stablyai/orca/blob/v1.4.322/src/renderer/src/components/plugins/declarative/PluginDeclarativeControls.tsx)顯示 `Select` 會浮在內容上，也沒有搜尋欄。因此搜尋欄放在 `Select` 外面。
- **量測方式**：以下數字都是本機量測（2026-12-28，Windows）。在無頭 Chrome 載入真正的面板程式、由標籤 v1.4.322 的原始碼建置的 Orca 面板執行環境與控制項，用真正的滑鼠與鍵盤事件操作；GitHub 資料是替身，專案名稱是虛構的。從打開到關閉，每一格畫面都記錄下方輸入欄的位置。這套量測程式不在這個 repo 裡。

| 項目 | 1.4.1 | 1.4.2 |
| --- | --- | --- |
| 下方內容的最大移動（打開、載入、輸入、沒有符合、關閉） | 272 px（寬度 320） | 0 px（寬度 320 與 520、兩種語言、一般與矮側欄） |
| 列出的專案（共 105 個） | 6 | 105 |

- 清單在每種情況都完整留在視窗內；矮側欄中選單靠近底部時，清單較矮但可以捲動。
- 鍵盤：Enter 打開、方向鍵、End、Enter 選擇、Escape 關閉並把焦點還給清單；點外面會關閉。
- 300 個專案：每次輸入 8 到 45 毫秒，打開約 0.3 秒。
- 工作區來源、部分清單、沒有專案、讀取失敗、全部八種拒絕與貼上連結：兩種語言在寬度 320 都沒有文字被切掉，也沒有移動。最長的警告是分支名稱不支援，兩種語言都是兩行。
- 不知道是否私人的專案會在名稱後寫明；兩個縮短後相同的長名稱會顯示全名，在寬度 320 時清單仍在視窗內。
- **量測時的錯誤**：第一次同時開四個分頁時，Escape 有時沒有作用。原因是背景分頁被瀏覽器降速；一次只顯示一個分頁時，16 次都正確。
- **已接受的差別**：輸入文字不會自動打開清單；清單高度由 Orca 決定；「私人」是名稱後的文字；選好專案後的卡片仍會佔用空間；選擇 Claude 時，未打開的選單也會保留相同空間。
- **6198863 的結果**：完整檢查跑了兩次，都沒有通過。兩次的 `check` 與 `npm test`（895 項）都通過，單獨一次 `verify` 都失敗，`verify:repeat`（每項 900 秒）都是 3 次通過 0 次。
- **失敗一，測試的時限太短**：每次失敗都有 `live-task.test.mjs` 的兩項 Antigravity 測試超過 15 秒，有時同檔案的其他測試也失敗。1.4.1 用同樣方式同時跑兩組測試，也在相同測試失敗（處理器負載最高 64%），所以不是 1.4.2 造成的。
- **時間花在哪裡**：這兩項測試會一個接一個啟動許多程式。單獨執行約 1.4 秒；和 `verify` 一樣同時跑兩組測試時約 18 秒（處理器負載 17% 到 58%）。以其中一組為例：從要求啟動到程式出現共 13.8 秒，到執行第一行再 2.6 秒，外掛的狀態腳本共 0.2 秒，腳本結束到呼叫者繼續 0.9 秒。單一程式最久等了約 4 秒才出現。外掛沒有多餘的等待；為什麼 Windows 在這台電腦上啟動程式這麼慢，沒有查。
- **修改**：測試輔助程式的時限從 15 秒改為 60 秒。沒有測試是在檢查這個時限，所有判斷條件都沒有改變，每個等待仍然有終點；`npm test` 給每項測試的 60 秒上限也沒有改變。
- **失敗二，測試的清理**：「a Codex task survives the exit of the Bot command that started it」在第二次檢查中有兩次無法刪除暫存資料夾（EPERM）。Windows 在程式結束後還會佔用它的資料夾一下子。清理現在會重試，最多 15 秒；強制佔用 2 秒時，舊寫法立刻失敗，新寫法等到可以刪除。Node 的 `rmSync` 雖有 `maxRetries`，實測在這裡沒有重試。
- **失敗三，原因還不知道**：兩次檢查各有一次 `orca plugin test` 在 900 秒內沒有結束。第二次看到 `project.test.tsx` 的程式還在，沒有子程式，也不再使用處理器。它的暫存資料夾已刪除，處理器時間也與跑完整個檔案相當，所以測試很可能已經跑完，只是程式沒有結束。單獨執行 12 次、整套執行多次都沒有再發生。1.4.1 會不會發生，不知道。這裡沒有加上強制結束，也沒有放寬 900 秒。
- **只發生一次**：第一次檢查中，「claude opens in the selected workspace but executes outside its Git checkout」超過 15 秒。當時的負載沒有紀錄。
- **未量測**：安裝在 Orca 中的 1.4.2；macOS。完整檢查的結果寫在 PR 說明。

## 1.4.3：小修正（2026-12-28）

- **基底分支被拒絕的原因**：預覽和送出時已經正確。任務在佇列中等待、分支名稱改成不支援的名稱時，`worker.ts` 會把原因改寫成「專案已改變」，`service.ts` 又只認得兩種原因，其他都變成「無法啟動」。現在兩處都保留 `project_branch`，任務也標為沒有送出。Agent 和 MCP 不能選專案，所以平常不會遇到；若紀錄中有這個原因，回覆會是 `project_branch` 與 `sent:false`（已有測試）。
- **分支名稱的規則**：`+` `#` `%` `@` 與非英文字母只被外掛自己的 `isBranch` 拒絕，後面的步驟都能處理。Git 以參數陣列啟動，不經過 shell；GitHub CLI 的網址用 `encodeURIComponent`；給 Claude 的文字是單一參數，名稱在其中的指令裡前面一定接著 `origin/`。
  - 用真正的 Git 測過 `feat/#123`、`a+b`、`50%25`、`user@host`、`功能/über`：建立、`ls-remote`、fetch、upstream、狀態與網址編碼都正確。
  - 仍然拒絕：以 `+`（強制更新）、`#`（註解）、`@`（檔案）、`%`（PowerShell 別名）開頭；兩個 `%`（cmd 變數）；`@{`；空格、引號、`$`、`;`、`&` 等符號；看不見的字元；由右到左的文字（會改變畫面上句子的順序）；`HEAD`（Git 不接受這個分支名稱）；非 NFKC 的寫法，例如全形字母；同一個字裡混用拉丁字母與西里爾、希臘、亞美尼亞、切羅基、科普特或傈僳字母；看起來像引號、`|`、`!` 的字母；超過 200 位元組。
  - 整個字都用另一種文字時（例如全是西里爾字母），仍可能看起來像英文，這裡沒有擋。拉丁字母自己的相似字（例如沒有點的 `ı`）也沒有擋，因為真實的語言會用到。
  - 真正的 Claude 雲端工作階段是否接受這些名稱，**沒有測過**。
- **PR #1 的三則 P2 留言**（只閱讀，沒有在 GitHub 回覆或關閉）：
  1. 「續問沒有送出後要能重試」：**現在的程式已經正確**。服務端原本就有測試；這次補上面板的 Codex 測試，沒有改產品程式。
  2. 「結果不明的 Claude 任務要保留讀取資料」：**仍然存在，已修正**。保留天數一到，檔案會被刪除，之後就無法再檢查。現在會保留到知道結果或任務被移除。代價是這些檔案可能留得比設定的天數久，README 和設定說明都已寫明。
  3. 「狀態列要等 Orca 接受才算已更新」：**仍然存在，已修正**。被拒絕後，下一次例行檢查（每 5 秒）會再送一次。
- **測試是否有效**：在複本中逐一拿掉每項修正，共 10 種，對應的測試都會失敗；沒有改動的複本通過。
- **畫面**：在無頭 Chrome、寬度 320 重新量過新的拒絕文字，兩種語言都是兩行，沒有切掉，也沒有移動。面板程式可以載入。
- **`project.test.tsx` 偶爾不結束**：**原因還沒有證實，也沒有修正**。
  - 這次在同一台電腦四份並行跑了 144 次（25 分鐘，每次 41 到 46 秒），全部正常結束。另外用不含外掛程式碼的小程式反覆結束 Node 2402 次，也沒有卡住。
  - 最可能的原因是 Node 本身仍未關閉的問題 [nodejs/node#54918](https://github.com/nodejs/node/issues/54918)：程式結束時，主執行緒與背景編譯執行緒互相等待。2026 年 8 月有人在 Node 24.18.1 回報，測試都已完成、處理器為 0%、程式不結束；與上次在 Node 24.13.0 看到的情況相同。這是由症狀推論，沒有抓到我們自己的執行緒狀態。
  - 可以排除：假終端機留下的程式佔住輸出管道。那些程式的工作資料夾都在測試的暫存資料夾裡，而卡住時該資料夾已經成功刪除。
  - 沒有加上強制結束。上述回報也指出，卡在這個階段時，Node 的 `--test-force-exit` 沒有作用。
- **未量測**：安裝在 Orca 中的版本；真正的雲端送出；macOS。完整檢查的結果寫在 PR 說明。

## 1.4.4：續問與「沒有送出」的修正（2027-01-02）

- **重現**：五項都先在 1.4.3（`2e7109a`）寫出會失敗的測試，再修正。全部使用替身，沒有送出雲端任務。
- **Antigravity 是否已關閉**：`busy()` 只看 `alive`。`events.jsonl` 被其他程式獨占時，紀錄讀不到，仍開著的 CLI 會被當成已關閉。現在有 `runDir` 且 `unread` 時算忙碌。沒有 `runDir` 的舊任務（檔案已清理）不受影響。
- **「沒有送出」的清單**：原本 `service.ts` 與 `unknown.ts` 各有一份，後者漏了 `claude_not_started`。現在只有 `unknown.ts` 的 `NOT_SENT`，告訴 Agent 的清單是它加上 `follow_up_not_sent` 和 `restart_unsent`。測試逐一核對所有原因碼，與 1.4.3 的唯一差異是 `claude_not_started` 多了 `sent:false`。
- **項目留言的服務名稱**：續問的首行改為核對任務本身的服務。續問 Antigravity 只接受寫 Antigravity，不再接受 Codex；Codex 的寫法不變。錯的服務、編號、輪次、內容、多餘的空格、沒有服務名稱，以及不是本人的留言，兩種語言都測過會被拒絕，而且沒有送出。
- **側欄標題**：續問時顯示任務本身的服務與短編號，中英文、Codex 與 Antigravity 都有測試。
- **續問的按鈕列**：英文在 320 px 時，「Send to Antigravity again」超出右邊並出現橫向捲軸。現在放不下時會換到下一行，用的是 Orca 元件的 `wrap`。以 Orca 公開原始碼的元件在無視窗 Chrome 量測：中英文、320 與 456 px、三家服務的新派工、Claude 的 GitHub 專案，以及 Codex 與 Antigravity 的續問，共 24 種都沒有超出，也沒有橫向捲軸。範例資料，不是安裝版。
- **`verify:repeat`**：沒有指定秒數時不再傳入 120 秒，由 `verify.mjs` 決定。1.4.3 在同一台 Windows 電腦以 120 秒執行時，兩組測試都逾時（不限 120 秒時各需約 139 秒）。
- **已知但沒有改**：`open()` 也只看 `alive`，紀錄讀不到時可能重開對話。目前的面板沒有使用這個動作。
- **未量測**：安裝在 Orca 中的 1.4.4；真正的雲端送出；macOS。完整檢查的結果寫在 PR 說明。
