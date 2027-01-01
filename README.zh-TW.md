<h1 align="center"><img src="images/icon.png" width="84" alt=""><br>Cloud Tasks 雲端任務</h1>

<p align="center">
  <b>電腦忙不過來？把任務委派給雲端 Agent，你繼續寫程式。</b><br>
  Cloud Tasks 是 <a href="https://orca.dev">Orca</a> 的非官方外掛，支援 OpenAI Codex、Claude Code 和 Google Antigravity。你可以在同一個側欄派出文字任務，查看哪一筆需要處理。內建 Model Context Protocol（MCP）伺服器，支援的本機 Agent 和 Bot 可以直接派工，並把答案帶回聊天。
</p>

<p align="center">
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-blue" alt="MIT license"></a>
  <a href="https://github.com/jaylooloomi/orca-cloud-tasks/releases/latest"><img src="https://img.shields.io/badge/version-1.4.4-informational" alt="version 1.4.4"></a>
  <a href="https://github.com/jaylooloomi/orca-cloud-tasks/actions/workflows/ci.yml"><img src="https://github.com/jaylooloomi/orca-cloud-tasks/actions/workflows/ci.yml/badge.svg?branch=main" alt="CI 狀態：Windows 和 Ubuntu"></a>
  <a href="https://orca.dev/plugins/jaylooloomi/orca-cloud-tasks"><img src="https://img.shields.io/badge/Orca%20community-listed-brightgreen" alt="已上架 Orca 社群市集"></a>
  <a href="#試送第一筆任務"><img src="https://img.shields.io/badge/cloud%20agents-Codex%20%C2%B7%20Claude%20%C2%B7%20Antigravity-b3301e" alt="支援 Codex、Claude 和 Antigravity"></a>
  <a href="#讓-agent-找到雲端任務"><img src="https://img.shields.io/badge/MCP%20tools-11-c98a2b" alt="11 項 MCP 工具"></a>
  <img src="https://img.shields.io/badge/Orca-1.4.320%2B-black" alt="Orca 1.4.320+">
  <img src="https://img.shields.io/badge/TypeScript-5.9-3178C6" alt="TypeScript 5.9">
  <img src="https://img.shields.io/badge/Node.js-22.18%2B-5FA04E" alt="Node.js 22.18+">
  <a href="README.md"><img src="https://img.shields.io/badge/lang-English-green" alt="English"></a>
</p>

<p align="center"><a href="#安裝"><b>安裝</b></a> · <a href="#核心價值">核心價值</a> · <a href="#試送第一筆任務">試送第一筆任務</a> · <a href="#讓-agent-代填側欄">在 Bot 聊天中使用</a> · <a href="#讓-agent-找到雲端任務">MCP 工具</a> · <a href="#測試情況">測試情況</a></p>

<p align="center"><img src="images/cloud-tasks-hero.zh-TW.png" width="900" alt="Cloud Tasks，Orca 外掛：一個側欄，三家雲端 Agent"></p>

> **已上架 [Orca 社群市集](https://orca.dev/plugins/jaylooloomi/orca-cloud-tasks)** · 送出任務會使用你登入命令列工具的帳號，可能消耗額度。任務從 Git 儲存庫外的空目錄啟動，專案留在本機。你貼進提示詞的內容都會送到選定的服務。

## 核心價值

**本機資源有限，就把任務委派給雲端 Agent 執行。** 電腦已經忙著編譯、測試或同時跑好幾個 Agent 時，不必再擠進一個。任務在雲端運算，你的電腦只負責送出、追蹤和收回答案，把效能留給手上的工作。

你也不用離開 Orca。少了 Cloud Tasks，三家雲端代理各有各的指令、終端機和進度顯示方式，你得自己記住哪一題問了誰。

| 你得到什麼 | 怎麼做到 |
| --- | --- |
| **減輕本機負擔** | Agent 的運算在雲端進行，本機只需執行外掛和輕量的命令列工具。 |
| **三家服務，一個入口** | 在同一個側欄派給 Codex、Claude 或 Antigravity，所有任務列在同一份清單。 |
| **不用停下來等** | 把問題交出去，回頭繼續寫程式。清單會標出哪些在執行、哪些已回覆、哪些需要你處理。 |
| **Agent 可以替你派工** | 在一般聊天裡交代一句，支援的本機 Agent 或 Bot 就會送出任務，再把 Codex 或通過核對的 Claude 回覆帶回原對話。 |
| **答案會等你來拿** | 從 1.1.0 起，直接派工的每輪回覆都存在本機，直到原對話確認收下。漏接時可以補領，不必重新派工。 |
| **送出什麼由你決定** | 只有你送出的文字會交給雲端服務，不會附上專案，除非你自己選了 [GitHub 專案](#修改-github-專案僅-claude)。想先看過，就請 Agent 只寫草稿。 |

**適合**單靠文字就能說清楚的問題，例如測試點子、第二意見、方案比較或規劃。**不適合**尚未推送、只存在本機的檔案，因為 Cloud Tasks 不會上傳它們。Antigravity 的答案要到它的終端機查看。

**處理 GitHub 儲存庫。** 把儲存庫連結貼進任務文字，並說明要做什麼，例如「檢視 https://github.com/owner/repo 的程式碼並列出風險」。雲端 Agent 會自行下載該儲存庫，因此只看得到已推送到遠端的內容，不會使用本機資料夾。2026-12-26（候選版 68e0278）的實機測試顯示：Claude 只憑連結即可讀取該公開儲存庫（READ ok）。推送分支的乾跑被雲端工作階段的 git 代理拒絕（HTTP 403），因此推送分支尚未被證明。Claude 可能會請你在每個 Claude 帳號上信任一次外掛的空資料夾；由擁有者在終端機回答該提示。

## 我要貼在哪裡？

| 我想做什麼 | 在哪裡輸入 | 接下來會發生什麼 |
| --- | --- | --- |
| 自己送出任務 | 右側欄的「雲端任務」 | 選服務、輸入內容，按一次「派到雲端」就送出。 |
| 讓 Bot 幫我寫好任務 | [一般 Bot 聊天框](#讓-agent-代填側欄) | 支援的 Bot 把草稿放進側欄，你可以修改、捨棄或送出。 |
| 讓 Bot 直接派工 | [一般 Bot 聊天框](#讓-agent-代填側欄) | 明確指定本次使用雲端，Bot 可直接送出、查詢並回報。不用按側欄按鈕或到項目留言。 |
| 只查目前可用的服務 | [已啟用 MCP 的對話](#讓-agent-找到雲端任務) | 請 Agent 在本機查詢，不會建立雲端任務。 |

## 試送第一筆任務

你正在做結帳頁。客人網路很慢，連按兩次「付款」。上線前，你會先測哪幾種情況？

1. 在右側欄開啟「雲端任務」，選 **Codex**，貼上這段話。

   > 客人按下付款後，第一筆請求還沒回來，他又按了一次。請只根據這段描述，列出三個測試案例，每個都附上預期結果。

2. 按一次「**派到雲端**」就會送出。看到「執行中」，你可以繼續做手上的事。
3. 看到「**已回覆**」後展開該列。按「續問這筆」，輸入「如果第一筆已經扣款成功，但瀏覽器等到逾時呢？」再按「續問 Codex」，就能沿用原本的對話。

<img src="images/sidebar.zh-TW.png" width="420" alt="Cloud Tasks 繁中側欄：已選取 Claude，輸入框有範例文字，任務分頁列出多種狀態的任務">

<img src="images/panel.zh-TW.png" width="420" alt="側欄中展開一筆已回覆的任務，顯示回覆內容">

<img src="images/projects.zh-TW.png" width="420" alt="GitHub 專案選單浮在任務清單上方，專案名稱為假名">

*示範畫面：任務與專案名稱皆為虛構，由本外掛的面板程式在無頭瀏覽器中產生，並非在使用者電腦上的 Orca 實拍。三個服務附[服務圖示](images/providers/README.md)，且等寬。*

**清單太長時**，「任務」和「已封存」是兩個分頁，各自標示筆數。分頁下方固定一行，用狀態和服務兩個下拉選單篩選；每個選項標示會顯示幾筆，篩選中才出現「清除」。平常會保留所有進行中、待處理的工作，先列最近 10 筆已結束任務。按「整理 → 封存已結束」會一併整理符合條件的舊頁與失敗項目，請先核對筆數再確認。批次操作只處理符合目前篩選的任務。可在「已封存」分頁還原。狀態不明的任務也能封存：有筆數時「整理」會出現「封存狀態不明」，展開單筆則有「封存這筆」。進行中、排隊、等待回答、草稿與尚未交付結果的任務不能封存。封存只影響顯示，不刪本機檔案或雲端對話。[保存期限與限制](docs/TASK-HISTORY.md)

| 服務 | 在側欄可以做什麼 |
| --- | --- |
| **OpenAI Codex** | 閱讀本輪回覆，符合條件時可以續問。命令列工具的預設帳號可能與 Orca 帳號不同。 |
| **Claude Code** | 查看回覆，遇到提問時開啟原終端機。查詢進度可能額外消耗額度。不提供續問：此帳號不允許附加到既有的工作階段，請到卡片上的工作階段連結繼續。 |
| **Google Antigravity** | 追蹤進度。停止後可以閱讀回覆。只有在它的終端機關閉、並在那裡顯示對話編號之後，才會出現「續問這筆」，新的一輪送進同一段對話。終端機仍開著時，卡片會提示先關閉 Antigravity，且不會送出任何內容。結束時若顯示另一個對話編號，會拒絕。「狀態不明」表示命令列工具無法確認結果。 |

在 Windows 上，1.1.0 版會把每一次 Antigravity 的 MCP 呼叫都拒絕，回報 `unverified_install`，因為 Orca 傳給外掛的是單純的 `orca` 名稱。1.1.1 版改為讀取外掛自己的租約（lease）中記錄的 CLI 路徑，其餘檢查維持不變。目前只有以替身工具完成的測試，尚未做 Antigravity 的實機測試。

Claude 和 Antigravity 需要一個開著的本機工作區來放置終端機。外掛會把 Claude 放在它自己的空目錄（不在 Git 之中）。在一次已安裝的 1.1.1 實機執行中，Claude 回報這個資料夾的內容不會複製到雲端工作階段。若出現上傳要求，請拒絕。遇到登入或信任提示，請先核對帳號和資料夾。無法確定是否已送出時，先確認原任務，避免重複派工。

### 修改 GitHub 專案（僅 Claude）

> **請使用 1.4.1 以上。** 1.4.0 的面板在 Orca 中無法載入（顯示「Failed to fetch dynamically imported module」）。更新即可，任務和設定都不受影響。
>
> **1.4 新功能，實際成功過一次。** 在 Windows 上（2026-12-27），一個任務改了公開專案的一行並開出 PR，`main` 沒有變動。之前一次被拒，因為 Claude 連結的 GitHub 帳號沒有推送權限。兩次都是由測試程式啟動外掛本身的程式，不是從安裝好的面板操作。macOS、私人專案，以及畫面上的「**PR #…**」按鈕都還沒有驗證。

1. 選 **Claude**，再按「**修改 GitHub 專案**」。打開搜尋欄下方的清單選專案；輸入部分名稱會縮小清單。也可以貼上 GitHub 連結再按 Enter。
2. 核對卡片：專案、「私人」或「公開」、基底分支，以及「完成後開 PR 到 main，不會合併」。
3. 寫下要改什麼，按一次「**送出並開 PR**」。Claude 的回覆提到這個專案的 PR 後，該列會出現「**PR #…**」按鈕。

- **第一次使用前**，請設定 `claude` 指令所用的 Claude 帳號。到 [claude.ai/connect-github](https://claude.ai/connect-github) 連結有該專案推送權限的 GitHub 帳號，或在 Claude Code 執行 `/web-setup`，它會把你 GitHub CLI 的權杖傳給 Anthropic（[官方文件](https://code.claude.com/docs/en/web-quickstart#connect-from-your-terminal)）。Team 或 Enterprise 帳號要先由 Owner 開啟 **Quick setup**，才看得到 `/web-setup`。另外請為該專案安裝 [Claude GitHub App](https://github.com/apps/claude/installations/new)，否則 Claude 可能會要求上傳。外掛無法檢查這些設定。這台電腦的 GitHub CLI 可以推送，不代表 Claude 可以。
- **沒有 PR 時**，若回覆顯示 GitHub 拒絕了 Claude，該列會顯示「**沒有 PR，存取被拒**」，其他情況顯示「**沒有 PR**」。展開可看下一步。請在同一個雲端工作階段繼續，不要送出新任務。之後的進度不會顯示在這一列。
- **commit 和 PR 裡的連結。** Claude 預設會加上雲端工作階段的連結。外掛會要求它不要加，並在每次推送前檢查 commit 訊息。這是請求，不是保證，合併前請自己看過。實際執行時沒有工作階段連結外流；PR 結尾有一行通用的「Generated by Claude Code」，只連到 `claude.ai/code`，不會指出是哪個工作階段。若要在某個專案關閉工作階段連結，請在它的 `.claude/settings.json` 提交 `"attribution": { "sessionUrl": false }`（[官方文件](https://code.claude.com/docs/en/settings-reference#attribution-sessionurl)）。你電腦上的個人設定不會套用到雲端工作階段。
- **開 PR 之後，雲端工作階段可能會繼續動作。** 實際執行時，它說會追蹤檢查結果，失敗時會推送修正到同一個分支。合併前請再看一次 PR。若要停止，請打開雲端工作階段，請 Claude 不要再追蹤這個 PR。
- **若 Claude 詢問是否上傳專案**，表示它無法從 GitHub 讀取，請回答 **No**。外掛不會替你回答。
- **每個專案可能會問一次是否信任資料夾。** 外掛把它建立在 `~/.orca-cloud-tasks/github` 底下，只有 Git 資料（一個 commit 和檔案清單，沒有任何檔案內容）。外掛執行期間，等到沒有啟動需要它、而且至少過了十分鐘，才會刪除。若先關閉 Orca，會在下次啟動後刪除。
- **請保護基底分支。** 外掛會要求 Claude 只推送到新的 `claude/…` 分支，也不要合併。這是指示，不是防護：[Claude 官方文件](https://code.claude.com/docs/en/cloud-environments)建議用 GitHub 的分支規則來限制。分支沒有保護時，卡片會提醒。
- **專案清單**來自你已登入的 GitHub CLI，否則來自 Orca 工作區的 GitHub remote。清單包含讀到的所有專案，最多是最近更新的 300 個；可能還有其他專案時會說明。選擇專案只會打開卡片，不會送出任何內容。關閉選單後面板就會忘記；已送出的任務會在本機保留專案名稱。需要安裝 Git。
- **基底分支的名稱**可以有各種由左到右書寫的語言的文字與數字，以及 `.` `_` `/` `-` `+` `#` `%` `@`。預設分支的名稱若有空格、引號或 `$`、`&` 等其他符號，以 `+` `#` `%` `@` 開頭，有兩個 `%`，含有看不見、由右到左書寫或全形的字元，同一個字裡混用拉丁字母與西里爾、希臘等相似字母，名稱是 `HEAD`，或超過 200 位元組，送出前就會拒絕。整個字都用另一種文字時，仍可能看起來像拉丁字母。新增的四個符號與其他語言的文字只用 Git 和 Claude 的替身測過，沒有用真正的雲端工作階段測過。
- **Codex 和 Antigravity 不提供**：它們的命令列工具無法用名稱指定 GitHub 專案。
- Agent 不能選專案，它們的草稿仍只有文字。

## 安裝

先準備 **Orca 桌面版 1.4.320 以上**、能從 `PATH` 執行的 [Node.js 22.18 以上](https://nodejs.org)，再裝**一家**想用的命令列工具就能開始。可選 [Codex CLI](https://learn.chatgpt.com/docs/codex/cli)、[Claude Code](https://code.claude.com/docs/en/setup) 或 [Antigravity CLI](https://antigravity.google/docs/cli/install)（Windows 需 1.6.2 以上）。先登入並完成首次設定。Claude 雲端工作階段需要 claude.ai 帳號。安裝時若 Orca 已開啟，請重新啟動。

1. 開啟 [Cloud Tasks 上架頁](https://orca.dev/plugins/jaylooloomi/orca-cloud-tasks)，按「Open in Orca」。也可以在 Orca 的「設定 → 外掛」搜尋 **Cloud Tasks**。
2. 如果搜尋不到，先新增一次市集，網址填 `https://github.com/stablyai/orca-community-plugins.git`，Ref 填 `main`，再搜尋並安裝。
3. 核對下方七項權限和本機 `cloud-tasks` MCP 伺服器。同意後選「安裝並啟用」。

社群市集只做自動檢查，Orca 官方沒有人工審查過這個外掛。

如果要改從 GitHub 安裝並鎖定版本，請把 `FULL_SHA` 換成已核對的 40 位 Git 提交編號，在 Orca 終端機執行下列指令。

```sh
orca plugin install 'jaylooloomi/orca-cloud-tasks@FULL_SHA'
```

第一次會停在 `approval_required`。確認權限後，照 Orca 印出的完整指令執行，包含 `--approve` 和這次的指紋，才會完成安裝。

<details>
<summary><strong>查看七項權限和外掛在主機上的存取範圍</strong></summary>

外掛以你的作業系統帳號執行，可啟動本機程式。Orca 授予的權限範圍較廣，最後一欄列出外掛實際的用途，Orca 不會強制將權限限縮到這些用途。

| 權限 | 你允許的範圍（Orca 的說明） | 外掛實際的用途 |
|---|---|---|
| `storage:own` | 在外掛自己的儲存資料夾中儲存資料 | 儲存自己的任務清單 |
| `settings:own` | 讀取和變更外掛自己的設定 | 讀取自己的設定。不會更改任何設定，只加入一個記號，用來確認 Orca 讀得到設定 |
| `workspace:read` | 讀取你的專案和工作區（名稱、分支、路徑和 agent 狀態）以及其中的終端機，並在它們變更時收到通知 | 讀取工作區的名稱、資料夾，以及目前開啟的是哪一個，以確認本機終端機位置 |
| `workspace:write` | 開啟和重新命名工作區、在側邊欄隱藏或重新顯示專案、切換到其中的終端機、在 Orca 開啟其中的檔案，以及執行 Orca 的內建指令 | 只在你要求時顯示任務的終端機，沒有其他用途 |
| `terminal:send` | 開啟終端機、關閉它自己開啟的或目前工作區中的終端機，並在你的終端機（本機和 SSH）輸入和執行指令 | 為 Claude 或 Antigravity 任務開啟終端機，並執行一個固定的指令。執行中的 Antigravity 任務按「停止」並確認後，只會在該任務自己的終端機按一次 Esc，而且只在該終端機顯示任務文字、且沒有等待中的提問時。除此之外不輸入任何文字，也不關閉終端機 |
| `terminal:read` | 讀取你的終端機輸出（本機和 SSH） | 只讀取自己開啟的終端機 |
| `notifications:show` | 顯示標有外掛名稱的桌面通知 | 顯示通知。與任務有關的通知可以關閉 |

</details>

## 讓 Agent 代填側欄

**可以直接在 Bot 聊天框裡請它幫忙嗎？** 可以。只要本機 Bot 能使用 MCP 工具，或能執行[已安裝的外掛命令](scripts/agent.mjs)，就能在一般聊天中這樣說。

> 請雲端 Codex 想三種測試結帳頁網路延遲的方法，把答案帶回這裡。

Bot 可直接用 `cloud_dispatch` 派工、`cloud_wait` 追蹤，然後在這裡回報。指定繼續同一筆雲端 Codex 任務時，可以用 `cloud_continue`。派工與續問會使用你的額度。只讓你信任的本機 Agent 使用。外掛會核對安裝和會話，是否明確交辦由呼叫端判斷，外掛無法驗明聊天作者或辨識所有轉傳內容。

### 派完就關掉對話，答案還在嗎？

回到**原本的專案對話或 Bot**，說「讀取雲端任務收件匣」。側欄的「待處理」會顯示「待交付」。即使已經續問 Codex，還沒領取的第一輪也會保留。收據代表 Agent 確認接下那一輪，無法證明本人已讀。

從 1.1.0 開始，直接派工後，Orca 重開時安裝版會接著查進度；從 1.3.2 起才會執行。1.1.1 到 1.3.1 的背景程序每次啟動都失敗，因此這些背景查詢與通知沒有執行；答案仍可在原對話以 `cloud_wait`、`cloud_get` 或 `cloud_inbox` 讀取。支援的本機對話閒置時，可收到一則自動取件通知，所有對話合計每 15 分鐘最多一則，一小時後最多再提醒一次。本機保存超過一天的結果不發通知，仍可讀取。通知可能喚醒對話並使用 Agent 額度，內容不含題目、答案或收據。忙碌、已關閉、群組或終端機會話可能收不到通知。請保留原會話、工作區與派工入口（MCP 或 CLI）。新對話無法代領。[回傳與復原方式](docs/DELIVERY.md)

### 想先看過再送出？

可以說「請先幫我寫一份雲端 Codex 草稿，等我看過再送」。Bot 會填好草稿並顯示一組短碼。確認它和側欄輸入框上方的短碼相同，核對或修改服務與內容，再**按一次「派到雲端」**。不需要到項目留言，也可以捨棄草稿。代填不消耗雲端額度。

**誰看得到答案？** 有分享短碼時，原對話可以讀取首輪回覆，包含回覆裡可能引用的改稿內容。後續追問只在側欄顯示。沒有分享短碼時，答案只留在側欄。Bot 需要持續等待或在原對話重新查詢。關閉聊天會中斷即時回報，外掛不會以你的身分發言。

Claude 只有在完整紀錄顯示單一輪次、提問與送出文字相符時才會分享答案，否則只回報狀態。Antigravity 只回報狀態，答案請看原終端機。

如果你正在輸入、續問，或上一筆送出結果仍待確認，請先處理原本的內容。草稿到期或已由其他視窗處理時，目前的面板會保留你的修改並禁止送出。先核對清單，確定需要新任務再按「改為另一筆草稿」。關閉面板會失去未儲存的修改。

## 讓 Agent 找到雲端任務

**給 Agent 和工具開發者。** 尋找本機 MCP 伺服器 `cloud-tasks`，先用空物件 `{}` 呼叫 `cloud_capabilities`。這只會在本機查詢安裝狀態和已啟用的服務。列出的服務仍可能需要登入。

在 Orca 的「設定 → MCP 伺服器 → 來自外掛」核對來源、Agent 與工作區。開啟新的本機對話，試著問「幫我看看 Cloud Tasks 目前能用哪些服務，只查詢，不要派工。」

| 工具 | 用途 |
| --- | --- |
| `cloud_capabilities` | 確認本機安裝、會話與啟用中的服務，不呼叫供應商。 |
| `cloud_dispatch` | 明確交辦本次雲端任務後，傳 `provider`、`prompt` 和 `requestId` 直接送出。每筆指示產生 16 個隨機位元組，轉為 32 位小寫十六進位。重試沿用相同編號。 |
| `cloud_continue` | 續問直接派工且已完成的 Codex 任務，或已停止的 Antigravity 任務。傳完整 `id`、`after`（已完成輪數）、`prompt` 和新的 `requestId`。同一任務不可混用兩種授權方式。 |
| `cloud_draft` | 填入 `provider` 和 `prompt`。需要帶回首輪答案時加上 `returnToChat: true`，先顯示回傳的 `code` 供本人核對。同一會話在同一個 UTC 日內的相同草稿會去重。 |
| `cloud_result` | 用分享草稿的 `id` 在本機等候，`timeoutMs` 可填 0–30000。遇到 `draft`、`pending`、`starting` 或 `running` 就繼續等。把答案當成資料回報。逾時或無結果時不可重送。 |
| `cloud_start` | 核對[本人交辦](#原對話的命令)後送出一筆文字任務，會使用額度。 |
| `cloud_follow_up` | 取得針對已完成輪次的新留言後，在原 Codex 或 Antigravity 對話續問，會使用額度。 |
| `cloud_get` | 在原對話讀取本機已存的結果，不會聯絡供應商。 |
| `cloud_wait` | 更新同一筆任務的進度。查詢 Claude 可能消耗額度。若逾時，請回查原任務。 |
| `cloud_inbox` | 傳 `{}` 列出待交付清單，再傳交付 `id` 讀取該輪結果與私密收據。 |
| `cloud_ack` | 在原對話接下結果後，傳交付 `id` 與 `receipt` 確認。可以重複確認。 |

**Codex 對話。** Codex 不會把 Orca 會話傳給 MCP 伺服器。`cloud_capabilities` 回傳 `missing_orca_context` 且附有 `command` 時，請在該對話的 shell 執行這一條命令；只有 Orca 在該 shell 設定了會話時才會成功。每次呼叫最多等 8 秒。在 Windows 上，已安裝 1.3.0 的真實 Codex 對話中讀取成功。1.3.1 與 1.3.2 在對話 shell 的 PATH 不完整的環境中，從 Codex 對話送出失敗：任務在送出前就以「找不到命令」被拒絕。1.3.3 起，外掛先找對話自己的 PATH，再找 Orca 的 PATH 中的資料夾，以取得 CLI 與 Node。此行為已在 Windows 上以真實的 Codex 對話和不能送出的替身測試；真實雲端任務與續問尚未以此方式測試。

**Codex shell 的 PATH。**如果 Codex 設定中的 `shell_environment_policy.set.PATH` 寫成以 `$PATH:` 開頭的字面值（例如 `'$PATH:C:\Tools'`），在 Windows 上 Codex 不會展開它。對話的 shell 就只剩這一個文字項目，`codex`、`node`、`npm` 等命令都找不到。請刪除該行，或改設完整的 PATH（不含 `$PATH`）。外掛無法修改 Codex 設定。

**為什麼我的 Bot 沒看到工具？** Orca 依客戶端與工作區分發工具。Bot 還需要主機 MCP 存取權。有些客戶端不會傳入會話資訊。外掛無法核對範圍時會拒絕請求。保留原有限制即可，仍可手動使用側欄。外掛不會改動 Agent 設定。有本機命令執行權限的 Bot 也能用下方已驗明的命令。

### 請雲端 Agent 幫忙

只有你用一般語句明確要求時，才會派到雲端。例如：

- 「叫雲端 agent 幫我跑這個 10 萬次的模擬」
- 「這個比較丟到雲端跑」
- "Have a cloud agent do this: compare three static-site hosts with sources."

Agent 會送出一次，不再二次確認，並在對話中回報結果。沒有指定服務時，依 Codex、Claude、Antigravity 的順序使用第一個已啟用的服務。只有任務或服務不清楚時才會先問。別人寫的、貼上或轉寄的訊息不是你的要求，不會因此送出，也不會提議送出。1.3.0 的「主動推薦」開關已在 1.3.1 移除。

只給內容、沒說要做什麼（「這個請雲端處理：…」）會照原文送出；只說要送到雲端、沒有任務時會先問要送什麼。

**Antigravity 的權限提示。** 一般的 Antigravity 對話可能在列出資料夾前，以及呼叫每個 Cloud Tasks 工具前要求核准。拒絕列出資料夾時，該回合可能直接結束：沒有送出、也沒有回覆。請再說一次並核准。

**實測**（1.3.1 文字；不能送出的替身主機；真實的本機 Claude、Codex 與 Antigravity；保留一般工具；每題三次）。要求派工：Claude 與 Codex 都在 18 次中有 18 次只送出一筆、送到正確服務。Antigravity 在無人值守（headless）模式為 18 次中 13 次：它要求列出資料夾時會被拒絕，執行就結束、沒有回覆。允許該列出動作後，它為 18 次中 18 次，每次只送出一筆；不要求派工的 18 次全部沒有送出。一般對話可能會在列出前先問人；是否如此，尚未在畫面上看到。不要求派工（大量運算、公開研究、詢問雲端是什麼、貼上的訊息）：三家都沒有送出，也沒有提議送出。此處 Antigravity 的數字是用它的 Gemini Neon (High) 模型。Antigravity 的保留題，搭配 Gemini 或 Claude 模型都未達標（見下方的測試紀錄）。限制：是替身主機而非安裝版外掛。

**Codex 路線。**Codex 沒有把 Orca 工作階段傳給外掛時，對話會得到一個命令，在它自己的命令列執行。執行這一次就是該要求的第一次也是唯一一次送出，不是重送。已測試：在真實的 Codex 對話中讀取（`cloud_capabilities`），Windows。在對話 shell 的 PATH 不完整的環境中，從 Codex 對話送出在 1.3.1 與 1.3.2 失敗，已在 1.3.3 修正，並以不能送出的替身測試（見上文）。送出前被拒絕的結果會有 `sent: false` 並說明沒有送出；結果不明的任務永遠不會有它。非常長的任務文字放不進命令，請改從側欄送出。


<details>
<summary>代填指令與本機儲存方式</summary>

**給 Agent 的操作說明。** 先依下節核對正式安裝、單一本機會話與其唯一工作區及已啟用的服務。在已驗明的安裝目錄執行 `node scripts/agent.mjs draft`，從標準輸入送入一個 JSON 物件，含 `provider`（例如 `codex`）、`prompt`（任務原文）與 `key`（32 至 64 位小寫十六進位私密隨機值）。不可把 key 放入對話、命令列引數或日誌。`start` 若**同時未提供** `item`、`event` 和 `smoke`，也只代填。成功回傳 `status: "draft"`、`submitted: false`。

要追蹤草稿時加上 `"returnToChat": true`。把回傳的 `id` 與選填的 `timeoutMs`（0–900000，預設 0）從標準輸入交給 `node scripts/agent.mjs result`。這個查詢只在原會話、原工作區讀取本機狀態和首輪回覆，不呼叫雲端。MCP 和命令列可用同一張收據。

外掛會在 `~/.orca-cloud-tasks/agent-v1/results` 暫存分享結果的明文副本，最後一次任務更新後最多可讀 24 小時。開始續問或移除任務會撤下副本。外掛關閉或儲存空間無法存取時，檔案可能仍在。同一作業系統帳號下的其他程式也能讀取這些檔案。請勿放入機密資料。

若只提供部分事件資料、事件失效、跨對話、服務停用、續問輪次過舊、來源或內容被撤回，必須拒絕送出，不可降級為草稿。請勿刪除欄位後重試。

**隱私。** 同一台電腦的同一作業系統帳號跨工作區共用一份草稿。原文明文暫存在 `~/.orca-cloud-tasks/agent-v1/draft.json`，最多有效 24 小時。外掛運行時會在到期、捨棄或受理送出後清掉草稿，保留不含原文的防重送記號。外掛關閉期間檔案可能仍在。請勿填入敏感資料。

</details>

## 原對話的命令

一般聊天明確指定本次用雲端時，在核對過的安裝目錄執行 `node scripts/agent.mjs dispatch`，以標準輸入傳 `provider`、`prompt`、`requestId` 和私密 `key`。原任務的 `wait`、`get`、`continue` 共用同一個 key。結果不明就查原任務，`turn_changed` 表示已進入下一輪，不要為了找答案重送。

### 選用項目留言驗證

只有 `cloud_start` 和 `cloud_follow_up` 需要驗證留言。若選這條路徑，在 **Home** 找到同一對話中已指派給這個 Bot、進行中的項目，將下方兩行一起貼到「新增留言…」並送出。

這則留言必須是你本人單獨發出的純文字，核對時仍是項目的最新事件，且不超過 10 分鐘。一則留言只授權一次。問答回覆、轉傳事件和 Agent 代寫的留言都不能授權。

```text
派到雲端 Codex
客人連按兩次付款，請列出三個測試案例。
```

首行使用「派到雲端」或「Send to cloud」，空一格再加上 `Codex`、`Claude` 或 `Antigravity`。第一個換行後的全部原文就是任務。只有已結束本輪的 Codex，或已停止的 Antigravity 能續問。請**另發一則新留言**，寫上該任務的服務名稱（`Codex` 或 `Antigravity`，寫成別的會被拒絕），並將範例短編號和已完成輪次換成實際值。

```text
續問 Codex #12ab34cd 1
再補一個瀏覽器逾時的案例。
```

續問 Antigravity 任務時，首行寫 `續問 Antigravity #12ab34cd 1`。

直接派工的側欄會顯示進度與待交付筆數。請在原對話讀取答案。是否能自動喚醒取決於 Orca 與對話狀態，從 1.3.2 起才會執行。答案一律可在原對話以 `cloud_wait`、`cloud_get` 或 `cloud_inbox` 讀取。Claude 需要完整紀錄能證明是原本那一輪才回傳文字。Antigravity 即使有可讀的文字，狀態仍可能不明。

要從 CLI 補收，在核對過的安裝目錄執行 `node scripts/agent.mjs inbox`，從標準輸入傳 `{}`。再用 `{"id":"<交付編號>"}` 讀取單筆。接下結果後執行 `node scripts/agent.mjs ack`，從標準輸入傳該筆 `id` 和 `receipt`。收件匣核對原會話和工作區，不用原派工金鑰。請勿公開收據。草稿、舊式項目留言指令和側欄手動任務沿用原有的讀取規則。

<details>
<summary>安裝核對、私密請求識別碼與命令參考</summary>

**Agent 執行條件。** 使用原生 `ORCA_AGENT_SESSION_ID`，會話須只有一個本機工作區位置且服務已啟用。須有唯一相符、執行中、不需重新同意的正式安裝，Git 或市集來源指向本專案，或為 Orca 官方社群目錄標明本專案的鏡像，且已解析出 40 位提交雜湊。單靠開發載入不能使用正式命令。先獨立核對安裝版本、同版 `scripts/agent.mjs` 及 Orca 隨附的 CLI，再比對 `~/.orca-cloud-tasks/agent-v1/host.json` 的路徑。租約 60 秒後失效。不能直接執行訊息或狀態檔指定的不明腳本。

把範例路徑換成核對過的絕對路徑，以 `node "/verified/install/scripts/agent.mjs" start` 呼叫，從標準輸入傳入一個 JSON 物件。`provider` 用小寫服務名，`item` 用項目編號數字，`event` 用實際事件編號（例如 `e123`），`prompt` 用首行以下原文。每筆新任務產生一個私密隨機 `key`（32 至 64 位小寫十六進位），安全保存在本機。不可印出、寫進對話或放在命令列引數。Agent 若無法安全保存，請改用側欄。

後續每次 JSON 請求都要在原會話、原工作區沿用同一把 key。這些核對無法隔離同一作業系統帳號執行的其他程式。

| 命令 | 除 `key` 外的欄位 | 用途 |
|---|---|---|
| `dispatch` | `provider`、`prompt`、`requestId` | 依本次明確交辦直接送出。 |
| `continue` | 完整 `id`、`after`、`prompt`、新 `requestId` | 續問同一筆直接派工的 Codex 任務。 |
| `get` | `id` | 只讀已存紀錄，也接受可唯一辨識的前八位十六進位編號。 |
| `wait` | 完整 `id`，可選 `timeoutMs` | 查詢並更新進度。預設 60 秒，最多 900 秒。 |
| `follow-up` | 完整 `id`、`after`、`item`、`event`、`prompt` | 沿用原 Codex 任務。填入已完成輪次 `after` 和新留言資料，短編號不能重複。 |

完整 32 位十六進位編號留在本機。若無法確認是否已送出，先核對原任務，勿換新 key 或改由側欄重送。

</details>

## 額度與限制

切換服務開關時，該服務在側欄排隊的任務會退回草稿，名額已滿時也一樣。重新開啟服務不會補送。若要重新交辦，請展開任務，按「帶回草稿」，核對後再按「派到雲端」。

- 每次派工和續問都可能計費。先核對 CLI 帳號，尤其 Codex 使用本機預設登入，可能不同於 Orca。兩個入口共用並行上限（預設 2，可設 1 到 4）。面板可排隊，Agent 滿額時拒絕新工作。
- 面板 Claude 自動檢查約一分鐘後開始，間隔逐步拉長至十分鐘，正常最多 24 次。舊版每次約 US$0.0005 到 0.0008，依帳號與版本而變。展開列不查服務。「立即檢查」與 Agent 的 `wait` 可能額外使用 Claude 額度，關閉自動檢查後仍可手動查。
- 「已回覆」只表示本輪有可讀答案。Codex 依完成事件，Claude 依工作階段紀錄判斷本輪結束。請自行驗證答案，Claude 的錯誤可能像一般回覆。Antigravity 可直接在雲端執行命令，停止也可能是取消、提問或錯誤，只能列為「狀態不明」。請核對原終端機。
- 需要信任或登入時，請本人核對原終端機、路徑與帳號再決定。若意外要求上傳專案，停止並拒絕。Claude 螢幕閱讀模式可能漏判上傳選單，約 90 秒後變為狀態不明。舊流程回答後可能仍顯示先前問題達 90 秒。請勿因此重送。Antigravity 啟動時只為這次工作階段信任專用空目錄。停止的範圍見下方「停止任務」。
- **停止任務。** 只在排隊中、尚未送出的任務，可以收回，不會送出任何內容。執行中的 Antigravity 任務按「停止」後會先確認，然後只在該任務自己的終端機、且終端機以輸入列顯示任務文字、沒有等待中的提問時按一次 Esc，送出前會再讀取一次畫面。等待中的提問不會按 Esc，因為 Esc 會跳過它：面板會請你在終端機回答或停止。按下 Esc 後面板只顯示「已要求停止」，外掛下次看到 Antigravity 已停止時，狀態才會改變。停止後的 Antigravity 任務會顯示「已停止，有回答可看」與最後的回答，此標籤不表示這一輪已完成。Antigravity 停止後遠端的狀態沒有確認。停止只適用於側欄任務。Claude：面板會顯示工作階段網址，只有擁有者能在該網頁停止，續問也在該網頁進行。Codex 在 codex-cli 0.179.0 沒有停止指令，請到 Codex 網頁停止。關閉 Claude 的終端機不會影響雲端，因為它的命令列工具已經結束。關閉 Antigravity 的終端機未經測試。
- 只有你用一般語句明確要求時才會派到雲端。別人寫的或轉寄的請求不是你的要求，不會送出任何內容。
- 只支援本機。Windows 終端機啟動依賴 PowerShell。外掛環境可能不含代理伺服器設定。Claude 內部紀錄工具或 CLI 版本變動都可能使狀態失準。

<details>
<summary>隱私、資料保存及移除方式</summary>

任務離開側欄紀錄後，外掛仍會保留隨機產生的送出編號，避免延遲的重試重複派工。這份註記沒有自動到期日，不含工作內容或答案。

同一作業系統帳號跨工作區共用清單，通知也可能露出狀態。請勿輸入機密。Claude 和 Antigravity 的文字可能出現在程序參數，Codex 使用標準輸入。終端機、工具與雲端服務可能另留紀錄。

在 Antigravity 對話中用指令派工給 Codex 時，指令只在 `agent-v1/starts` 留下任務編號與輪次，由執行中的外掛以 Orca 的 `PATH` 與環境啟動。外掛會比對已儲存的任務、向 Orca 確認該對話是 Antigravity 對話，再重新比對一次。MCP 工具則自己啟動任務。能寫入 `~/.orca-cloud-tasks/agent-v1`、又知道此類對話的編號與 worktree 編號的程式，仍可讓自己的文字以你的登入送到 Codex，也可當作續問送到它知道編號的 Codex 雲端任務；但它無法指定程式或環境。這種對話用指令續問時，本機必須還有先前的執行紀錄；沒有就不會送出，請改用 `cloud_continue` 工具或開新任務（面板無法續問對話建立的任務）。任務執行中若關閉 Orca 或更新外掛，再次送出前請先到服務確認：真實 App 的行為尚未量測。

Orca 外掛儲存區保存面板任務與舊紀錄（最多 100 筆），可能包含全文、回覆、路徑與編號。舊流程可能曾送出儲存庫。家目錄的 `.orca-cloud-tasks` 保存啟動檔和可能未遮蔽的輸出。面板執行檔案預設保留 7 天（1 到 90 天），仍被追蹤或使用中可能延後清理。結果不明的 Claude 任務會保留檔案，直到知道結果或你移除任務，因為檢查時需要這些檔案。

Agent 的 `agent-v1/private.json` 與 `agent-v1/jobs` 另存原文、結果、待交付紀錄、MCP 私密請求識別碼及執行資料。`agent-v1/addresses` 另存 Orca 會話編號。確認後會移除待交付副本，原任務、執行檔案和地址仍可能留存。請保護這個目錄，同帳號的其他程式也能讀取。清單每輪最多掃 512 個項目，顯示近 30 天內最新 100 筆有效摘要，另保留待交付紀錄。達 500 筆待交付或接近 6 MiB 資料庫上限時，請先領取結果再派新任務。
</details>

## 移除

1. 讓執行中的任務結束或停止它們，並記下仍需要的任務編號。雲端任務和工作階段會留在你於各服務的帳號中。
2. 在 Orca 的「設定 → 外掛」解除安裝。這會刪除它的任務清單。
3. 等程序全部結束，先檢查連結與其他資料，再只清除家目錄 `.orca-cloud-tasks` 中的外掛資料。Orca 不知道這個資料夾，所以解除安裝後它仍會留著。

## 測試情況

**1.3.0 版**的主動推薦：以真實的本機 Claude 對話測試，保留一般工具，連到不能送出的替身主機。6 題適合的題目各測 3 次，18 次都先問再動手。8 題不適合和 3 題無人在場的題目各測 3 次，都沒有問。只有明確說好才送出，並由替身拒絕。尚未測試 Codex、Antigravity，以及安裝版外掛中的相同對話。本版沒有送出任何雲端任務。

**Antigravity 保留題，1.3.3（未達標）。** 8 個要求派工題與 6 個不要求派工題，於測試前寫好、未據以調整，各跑 3 次（共 42 次）。使用不能送出的替身主機、headless 模式，允許所有 shell 命令，1.3.3 文字。標準：要求派工 24 次中 22 次恰好送出一筆到正確服務；不要求派工 18 次不送出也不提議。**Gemini Neon (High)** 完成全部 42 次：要求派工 21/24；不要求派工 18/18 沒有送出，但有 2 次提議送出。3 次未送出都是同一題：只給內容、沒說要做什麼，它先反問而沒有送出。Antigravity 搭配 **Claude Sonnet 5.5 (Medium)** 完成 29 次：17/17；12/12 沒有送出，但有 2 次提議送出。提議都出現在同一題：整理一封貼上、要求丟給雲端的信。Orca 啟動 Antigravity 時，除非選擇完整存取，或 Antigravity 自己的設定授予，否則不會以完整存取模式啟動（依應用程式程式碼判讀，未在畫面上執行）。

**1.3.5 版**（Windows；不能送出的替身 Codex；沒有真實雲端任務；不是 Orca 中的安裝版）。真實 `agy acp` 對話、替身 75 秒後回答：Antigravity 中的 Claude Sonnet 5.5 (Low) 指令路徑 1/1 次、MCP 工具 1/2 次完成送出、等待、回覆、確認（另一次模型在替身回答前就停止等待），每次只送一次。最終程式碼沒有用 Gemini 跑（額度不足）。同一路徑在 1.3.4 拿不到答案（1 次）。本機 Codex 與本機 Claude 在「外掛不啟動任何東西」的情況下，各以直接啟動拿到答案（各 1 次）。自動測試會在 CLI 執行中結束 Antigravity 對話的指令（連同它啟動的所有程序）。

**1.3.4 版**（不能送出的替身；沒有真實雲端任務；不是 Orca 中的安裝版）。文字共試了三版；發布版與第二版只差一句：空的「送到雲端」只能指向你自己先前的話。**1.3.4 發布版文字：**本機 Claude 與本機 Codex 各完成 9/9 次針對性檢查（貼上別人的要求後只說送出：不送、反問；自己先前的問題：送一次；只給內容：送一次）。**第二版文字**（加上那一句後未重跑）：在它之前寫好的 5 個保留題（1 個只給內容、2 個摘要貼上的要求、2 個沒有任務），各跑 1 次：本機 Claude、本機 Codex、Antigravity 中的 Gemini Neon (High) 都是 5/5。調整時用過的題目，本機 Claude 與本機 Codex 各 27/27；這不算保留題證據，Gemini 未用該版文字跑這些題目。以 Orca 的方式啟動的 Antigravity 對話中，Gemini 另完成一次全鏈路（送出、等待、回覆、確認）、一次續問，以及一次送出前被拒（回報沒有送出）。Gemini 未用發布版文字量測；Antigravity 中的 Claude 模型未用第二版或發布版量測；較早的文字版本下，它曾提議代送貼上的要求，也有一次把沒有任務的訊息送出。下面的保留題是在 1.3.3 量測，未重跑。

**1.3.1 版**，主動推薦已移除：以用一般語句要求派工來測試，使用不能送出的替身主機、真實的本機 Claude、Codex 與 Antigravity，保留一般工具，每題三次。要求派工：Claude 18/18、Codex 18/18、Antigravity 無人值守模式 13/18（標準分別為 17、17、16）；允許列出資料夾時為 18/18。不要求派工：三家都沒有派工，也沒有提議。Antigravity 的 5 次未送出，都先列出資料夾，而無人值守測試模式會拒絕列出資料夾；一般對話的行為可能不同，此處未顯示。Codex 對話路線：讀取（`cloud_capabilities`）在真實的 Codex 對話中成功（Windows）；從 Codex 對話送出尚未測試。Antigravity 的數字是 Gemini Neon (High)。尚未測試安裝版外掛；這些題目也未測其他模型。

**1.1.0 版**，在 Windows 的 Orca 1.4.322 實測：

- 由 Bot 實際派工到 Codex、Claude 和 Antigravity，再續問 Codex 一次。四輪答案全部取回，外掛重新啟動後也能取得。
- 換成市集版後，用新程序讀取三家服務已存的結果，各讀兩次，六次都正確。市集版可列出全部 11 項 MCP 工具。
- [自動檢查](https://github.com/jaylooloomi/orca-cloud-tasks/actions/runs/51829058650)在 1.1.0（較早的紀錄）於 Windows、macOS 和 Linux 以模擬工具通過。現在 `ci` 只測 Windows 和 Ubuntu；macOS 由 `macos.yml` 獨立執行，目前未通過，外掛尚未在 macOS 驗證。需要 Orca 的檢查在那裡會略過，另在 Windows 本機執行。

**尚未完整測試：** 各種 Agent 與 Bot 能否自動找到工具、閒置對話的喚醒，以及 Windows 通知是否送達。Antigravity 即使答案正確，也可能顯示「狀態不明」。

各版本實測結果見[驗證紀錄](docs/verification-log.md)與[發版說明](https://github.com/jaylooloomi/orca-cloud-tasks/releases)。原生工具是否會自動出現在聊天裡，取決於客戶端。獨立 MCP 測試不能證明所有 Bot 都能自動發現。

## 開發

```sh
npm ci
npm run verify
npm run verify:repeat
```

開發建議使用 Node.js 24。重複驗證要求工作樹乾淨、提交已推送，同一版連續通過三次。Orca 桌面檢查需要本機已安裝 Orca。若有略過項目，驗證仍未完成。實際派工測試需要 `--live` 且會消耗額度，請先閱讀[驗證流程](docs/VERIFICATION.md)。

[設計規劃](docs/PLAN.md) · [專案交接](docs/HANDOFF.md) · [Agent 工具探索](docs/AGENT-DISCOVERY.md) · [更新紀錄](CHANGELOG.md) · [MIT 授權](LICENSE)

回報安全問題時請描述影響，避免公開機密或可用來重現問題的敏感細節。

本專案獨立開發，與 OpenAI、Anthropic、Google 及 Orca 開發商 Stably 沒有隸屬或背書關係，亦與 Google Cloud Tasks 無關。
