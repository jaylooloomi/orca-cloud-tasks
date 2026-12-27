# 獨立審查的發現與修正

發版前有八次獨立審查和一次驗收，由沒有參與開發的人進行。第二、三、五、六、七次審查的每一項，都由第二位審查者重新核對。這裡列出全部項目（審查 136 項、驗收 11 項）、修正的 commit 和證明修正的測試。改變程式行為的修正都先有會失敗的測試，例外寫在[紀錄](verification-log.md)的「失誤」一節。

「修正」欄寫「文件」的項目沒有改程式，說明欄寫明原因或文件的位置。寫「不修改」的，是協調者決定維持現狀的項目，說明欄是理由。測試執行方式見 [VERIFICATION.md](VERIFICATION.md)。

## 第一次審查（對象 `8a36e53`，10 項）

| 編號 | 程度 | 問題 | 修正 | 測試（名稱照原文）或說明 |
|---|---|---|---|---|
| 1 | 高 | 沒有實機證據就把 Claude 與 Antigravity 顯示為 `done` | `991956e` | 「is never done, whatever the CLI reports, and never left running or waiting after its end」<br>「passes for Claude, with the end that the session itself reports」<br>Antigravity 不再有 `done`；Claude 的實機證據見紀錄（在 Orca 裡，`d0ef3ab`） |
| 2 | 中 | PowerShell 也把彎引號當成引號 | `170966c` | 「is refused for a path that a shell would still interpret」 |
| 3 | 中 | cmd.exe 終端機會執行專案裡的 `node.cmd` | `170966c`、`b4b738b` | 「works in cmd.exe, and runs nothing that lies in the project」<br>「works in PowerShell 5.1 with a "node" that looks for the real one through cmd.exe」 |
| 4 | 低 | verify 的 Orca 檢查可能啟動真正的 CLI | `12a6ca8` | 「lets no step of Orca start a CLI that is installed: each gets an empty folder, which is gone afterwards」 |
| 5 | 低 | 有測試略過，仍顯示通過 | `12a6ca8`、`a976fac` | 「names every test that was skipped, in both runners, and does not call that a pass」<br>「npm run verify:repeat does not count a run in which something was skipped as passed」 |
| 6 | 低 | 收回內容的機制壞掉時，測試會卡住而不是失敗 | `12a6ca8` | 「fails, with the name of the test, when one fails or never ends」<br>「the tests of this repository have a time limit, and the ones of this script are among them」 |
| 7 | 低 | Codex 沒有回報編號就結束時，一律顯示失敗 | `6318e00` | 「is failed when the CLI refused before it sent anything」<br>「is unknown when it ended with any other error, because a cloud task may exist」 |
| 8 | 低 | 沒有寫明信任了哪個資料夾 | 文件 | 「starts in an empty folder of its own, with settings for this session only」<br>文件：PLAN §5，README「隱私與儲存的資料」。設定檔前後相同的證據見紀錄 |
| 9 | 低 | 保留了畫面原文，可能含有電子郵件、權杖和家目錄 | `6318e00`、`b4b738b` | 「takes e-mail addresses, tokens and home folders out of a text」<br>「keeps and shows no private things of what a tool printed」<br>「an address that the terminal has cut into two rows is not kept in part」 |
| 10 | 低 | README 的 smoke 指令無法執行 | 文件 | 文件：README「開發」 |

同一次審查的其他要求：PLAN §6 移除 agent 送出的設定，補上 README.zh-TW.md 與 CHANGELOG.md，並說明 `workspace:write` 只用於顯示終端機（README「安裝」）。

## 第二次審查（對象 `3a8ee06`，66 項）

| 編號 | 程度 | 問題 | 修正 | 測試（名稱照原文）或說明 |
|---|---|---|---|---|
| AG-1 | 高 | 提問框還開著，就顯示本輪已結束 | `991956e` | 「is not finished while its question is open, also when the agent has become idle」 |
| AG-2 | 高 | 失敗的一輪在閒置後變成已結束 | `991956e` | 「is not finished after an error or a cancelled turn」 |
| AG-3 | 中 | 切換到其他對話後，採用了那段對話的回覆和編號 | `991956e`、`cda4059` | 「keeps its answer and its id when the person goes to another conversation in the same terminal」<br>「shows no answer of another conversation that is on the screen before the status says so」 |
| AG-4 | 中 | 重新開啟後的閒置被當成一輪結束 | `991956e` | 「does not count the work before its command was run again in the terminal」<br>「opens the conversation again in a new terminal, which sends nothing and finishes nothing」 |
| AG-5 | 中 | 沒有狀態資料時一直停在啟動中，並佔用名額 | `991956e`、`cda4059` | 「gives up its slot when no status arrives, and says that somebody must look」<br>「antigravity: does not need the person for ever when its prompt is gone and nothing comes after it」 |
| AG-6 | 中 | 子 agent 還在執行，暫停的主 agent 就算已結束 | `991956e` | 「has stopped after its work, shows the answer, and is never called finished」<br>不再顯示已結束；其餘見第三次審查的 evidence/N6 |
| AG-7 | 中 | 兩次狀態紀錄重疊時，遺失「執行中」 | `991956e` | 「keeps the newest state when a run before it is slower」 |
| AG-8 | 高 | 被取消的一輪顯示為已結束 | `991956e` | 「is not finished after an error or a cancelled turn」 |
| AG-9 | 中 | smoke 輸入 `/exit` 時，可能送出新的一輪 | `e61f1bb` | 「takes away what lies in the input box: Enter would send it as a new turn」<br>「does not press Enter when the box never holds the command alone」 |
| AG-10 | 低 | 回覆中的文字被當成可續接的編號 | `991956e` | 「takes no id from the words of an answer」<br>「an id is not taken from an answer, or from what the person started later」 |
| AG-11 | 低 | 電腦睡眠超過 5 分鐘後，誤判終端機已關閉 | `586ed67` | 「antigravity: a turn that still runs keeps its state and its slot until its next sign of life is late」 |
| AG-12 | 低 | 讀不到新回覆時，仍顯示舊的回覆 | `991956e` | 「does not show the answer before as the newest one」 |
| antigravity-M1 | 中 | 執行途中需要登入，卻一直顯示執行中 | `991956e` | 「needs the person when it asks to sign in during the work, and is not running then in any case」 |
| antigravity-M2 | 高（懷疑） | 達到用量上限時可能顯示已結束 | `991956e` | 「is never done, whatever the CLI reports, and never left running or waiting after its end」 |
| antigravity-M3 | 低 | 任務文字被當成工具的提問 | `991956e` | 「does not take the task text for a question」<br>「are not found in the person's own text, which the screen repeats」 |
| G1 | 高 | 檢查結果存不了時，每 5 秒就再使用一次額度 | `a619353` | 「starts no check that could not be counted」<br>「counts a check whose result could not be saved, and one that ended with the worker」 |
| G2 | 中 | 提問的任務永遠停在「需要你處理」並佔用名額 | `a619353` | 「does not need the person for ever when nobody would see the answer, and keeps the question」 |
| G3 | 中 | 確認時沒有說明會使用哪個 Claude 帳號 | `84dbafb` | 「Claude: the panel says what it gets, what it may do and who pays」<br>另見 README「三家服務」 |
| G4 | 中（不確定） | 因用量上限或登入失敗而結束，可能顯示為已結束 | `a619353`、`b228a4e` | 「is unknown, and keeps the text: You've hit your session limit · resets 3pm」<br>「is not what an answer about such errors means」 |
| G5 | 中 | 需要代理伺服器時檢查一定失敗，也不套用關閉使用資料回報的設定 | 文件 | 「passes on only a short list of variables」<br>依協調者決定只寫入文件：README「已知限制」與「隱私與儲存的資料」 |
| G6 | 低 | 手動檢查後又重新給 24 次 | `a619353` | 「gets no more than 24 automatic checks, however often the person looks」<br>「is checked once for presses during a check」 |
| G7 | 低 | Claude 新增工具後，每次檢查都啟動兩次 | `a619353` | 「denies a tool it did not know, tries once more, and remembers it for the next check」 |
| G8 | 低（不確定） | 前一輪的結束被當成新訊息的結束 | `a619353`、`b228a4e` | 「is unknown when Claude said nothing between the newest message and the end, which may be an earlier turn's」 |
| G9 | 低 | 「還有其他頁」的空白頁顯示為執行中 | `a619353` | 「but an empty page means that the session has only started, when there is no other page」 |
| claude-M1 | 中 | 連續 3 次讀不到就永遠停止，也不通知 | `a619353` | 「is tried again when it cannot be read, after three times about every hour, and the person hears of the end」 |
| claude-M2 | 中 | 一次讀不到就釋出名額，下一個任務提早開始 | `a619353` | 「keeps its slot when one check could not be read, and gives it up after three」 |
| claude-M3 | 不確定 | 背景工作還在執行，就顯示本輪已結束 | 文件 | 依協調者決定只寫入文件：README「已知限制」 |
| claude-M4 | 低至中 | 等待核准計畫時顯示執行中 | `a619353` | 「needs the person when a plan waits for their approval」 |
| LC-01 | 高 | 無法存檔時，到期的檢查不斷重複 | `a619353` | 「starts no check that could not be counted」<br>「does not get its checks back when the stored record goes back」 |
| LC-02 | 中 | 排隊中的 Codex 任務使用確認之後才設定的環境 | `84dbafb` | 「starts a queued Codex task with the environment that was confirmed, whatever the settings say later」 |
| LC-03 | 低 | 移除啟動中的 Codex 任務後，背景指令仍可能送出 | `61d6aaf`、`b4b738b` | 「is ended when it is removed before it has reached the cloud, and only then (started by the launcher)」 |
| LC-04 | 中 | 啟動時一次存檔失敗，整個外掛就停用 | `099ce26` | 「goes on by itself after Orca could not save at the start」 |
| LC-05 | 中 | 重啟後，面板要等所有到期的檢查結束 | `099ce26` | 「answers the panel at once after a restart, also when a Claude check takes long」 |
| LC-06 | 低 | 沒有送出的續問，把已結束的任務變成失敗 | `61d6aaf` | 「leave the finished turn alone when they could not be sent」<br>「do the same when that is found later, keep their text, and can be sent again」 |
| LC-07 | 高 | 電腦睡眠或時鐘改變後，Antigravity 在執行途中顯示已結束 | `991956e`、`586ed67` | 「is never done, whatever the CLI reports, and never left running or waiting after its end」<br>「the state that was written last is the newest, not the one with the latest time」 |
| LC-08 | 低 | 睡眠超過 5 分鐘後任務變成狀態不明，排隊的任務提早開始 | `586ed67` | 「codex: a turn that still runs keeps its state and its slot until its next sign of life is late」<br>「may still run when the computer slept: the next sign tells」 |
| LC-09 | 低 | 續問的要求重複時沒有保護 | `61d6aaf` | 「are found again when their request is repeated, also after their end」<br>「does not offer the text of a follow-up again that may have been sent, once its turn is there」 |
| LC-10 | 低 | 可能已經送出，卻顯示「沒有啟動」 | `61d6aaf` | 「is told apart from one that Orca could not save, and saved as soon as it can」 |
| LC-11 | 中 | 提高同時執行數後，排隊的任務沒有開始 | `099ce26` | 「queues over the limit and starts the next one when a slot is free」<br>「tells an open panel when the person changes a setting」 |
| LC-12 | 低 | 解除安裝後，檔案永遠留在家目錄 | 文件 | 文件：README「移除」。不自動刪除不認得的資料夾，因為其他份外掛也使用這個位置（PLAN §10.2） |
| LC-13 | 低 | 第 101 個任務會刪除仍可能在執行的任務 | `099ce26` | 「makes room with the tasks that ended first, never with a live, a draft or an unknown one」 |
| LC-14 | 低 | 不認得的原因代碼使面板無法顯示 | `099ce26` | 「is drawn when a later version wrote it, with a status and a reason that this one does not know」 |
| LC-15 | 低 | 時鐘往回調後，檢查和期限都停止 | `586ed67` | 「a check is due at its time, and also when it is planned further ahead than any: the clock was set back」<br>「goes on looking at unknown ones after the clock was set back」 |
| LC-16 | 低 | 檔案清理後，仍請使用者按已經不存在的按鈕 | `099ce26` | 「is told to be checked only while that is possible here」 |
| LC-17 | 低 | 當機後，已移除的任務會回來 | `099ce26` | 「does not bring back a removed task when the last write is missing」 |
| LC-18 | 低 | 兩個視窗同時按下，會開啟兩個終端機 | `61d6aaf`、`cda4059` | 「opens a conversation once when two windows ask for it at the same time」 |
| lifecycle-M1 | 中 | 最後一次檢查仍是提問時，永遠佔用名額 | `a619353` | 「does not need the person for ever either when the automatic checks are turned off」 |
| lifecycle-M2 | 中 | 儲存檔被鎖住時顯示「還沒有任務」 | `099ce26`、`9a15f82` | 「does not take a storage that cannot be read for an empty one, not even in part」<br>「never takes tasks that Orca cannot read for no tasks, and shows them as soon as it can」 |
| lifecycle-M3 | 低 | 關閉 Claude 後仍自動檢查 | `a619353` | 「makes no automatic Claude check while Claude is turned off」 |
| lifecycle-M4 | 低 | 時鐘往回調時，Antigravity 提早顯示已結束 | `991956e`、`586ed67` | 「the state that was written last is the newest, not the one with the latest time」 |
| L1 | 中 | README 說永不顯示完成，與程式不符 | 文件 | 文件：README「三家服務」與「測試情況」，PLAN §1、§5a |
| L2 | 中 | 「最多 24 次」和「啟動一次」都不正確，README 也沒有說明 | `a619353` | 「gets no more than 24 automatic checks, however often the person looks」<br>另見 README「額度」 |
| L3 | 中 | 沒有說明 Claude 可能上傳整個儲存庫，或缺少未推送的內容 | `84dbafb` | 「Claude: the panel says what it gets, what it may do and who pays」<br>「shows what the CLI says about the code that it uses」<br>另見 README「三家服務」 |
| L4 | 中 | 沒有說明 Codex 拿不到工作區的檔案 | `84dbafb`、`b4b738b` | 「Codex without an environment: the panel says what it gets, what it may do and who pays」<br>「sends the text unchanged, from an empty folder and not from the project, and reports the answer」 |
| L5 | 中 | 確認為唯讀的任務，可能以之後設定的環境啟動 | `84dbafb` | 「asks again when the environment is not the one that the person saw」 |
| L6 | 中 | 按下狀態列項目沒有反應 | `6b22226` | 「says how things are, also when notices about tasks are turned off」<br>「shows the terminal of the one task that waits for an answer there」 |
| L7 | 中 | 三家都需要 Node，缺少時卻沒有說明 | `6b22226`、`cda4059` | 「a missing Node.js is named before the person confirms, and refuses nothing」<br>「says when it finds no Node.js」 |
| L8 | 低 | 沒有說明儲存了什麼、保留多久 | 文件 | 文件：README「隱私與儲存的資料」與「移除」 |
| L9 | 低 | 任務文字會出現在程序的命令列 | 文件 | 依協調者決定只寫入文件：README「隱私與儲存的資料」 |
| L10 | 低 | 沒有說明七項權限的用途 | 文件 | 文件：README「安裝」 |
| L11 | 低 | 請使用者到終端機停止 Codex 任務，但沒有那個按鈕 | `61d6aaf` | 「is removed after a warning that fits what can still happen, and what the person can do」<br>另見 README「已知限制」 |
| L12 | 低 | 中文面板以英文顯示外掛自己的診斷 | `a619353` | 「says when the CLI has no session reader, and keeps the words of the CLI apart from ours」<br>「with a reason in our own texts, and no words of ours as if they were Claude's」 |
| listing-M1 | 高（建議） | Codex 不使用 Orca 裡選用的帳號，也沒有說明 | `84dbafb` | 「Codex without an environment: the panel says what it gets, what it may do and who pays」<br>另見 README「三家服務」 |
| listing-M2 | 低至中 | 代理伺服器設定不會傳給外掛 | 文件 | 依協調者決定不支援：README「已知限制」 |
| listing-M3 | 低 | 沒有說明外掛依賴可能改變的功能 | 文件 | 文件：README「已知限制」與「測試情況」 |
| listing-M4 | — | 沒有其他上架障礙 | 文件 | 不需要修正；標籤與主題由擁有者決定（PLAN §9） |

## 第三次審查（對象 `6b22226`，審查先前的修正，25 項）

| 編號 | 程度 | 問題 | 修正 | 測試（名稱照原文）或說明 |
|---|---|---|---|---|
| evidence/N1 | 中 | 重新開啟的對話永遠停在「需要你處理」或「執行中」 | `cda4059` | 「gives its slot back when its question is left open and the terminal closed」<br>「gives it back when the question is skipped and nothing runs after it」 |
| evidence/N2 | 低 | 沒有回答就結束的一輪，被檢查 24 次 | `b228a4e` | 「is looked at once more, then the person is told, and nothing more is spent」 |
| evidence/N3 | 低 | 一般回答的開頭像錯誤訊息，就被當成錯誤，而且不保留文字 | `b228a4e` | 「is not what an answer about such errors means」<br>「is not what a long text means that begins with an error」 |
| evidence/N4 | 低 | 檢查發現又在執行，仍顯示本輪已結束 | `9a15f82` | 「takes back that a turn has ended when a check sees that its session went on, also when no other check comes」<br>「lets a finished turn become unknown only when its session was read and has gone on」 |
| evidence/N5 | 低 | 切換對話的瞬間，存下另一段對話的回覆 | `cda4059` | 「shows no answer of another conversation that is on the screen before the status says so」<br>「shows no answer either that comes while the screen is read」<br>剩下的情況見第五次審查 |
| evidence/N6 | 低 | 子 agent 還在執行，就顯示「Antigravity 已停下來」並釋出名額 | 文件 | 沒有修正：從未在實機看過這些資料，無法確認格式。寫在 README「已知限制」 |
| evidence/N7 | 低 | 睡眠超過一小時後，執行中的任務變成沒有消息 | `9a15f82`、`cda4059` | 「still works after the computer slept for two hours, and the next one waits」 |
| evidence，被忽略的第 1 項 | 中 | 最後的回答被截短時，永遠不算結束 | `b228a4e` | 「is the answer when the end of the turn follows it, because a tool call would have its output there」<br>「has finished also when its answer is so long that the page shows only the start」 |
| evidence，被忽略的第 2 項 | 低至中 | 重新開啟後，畫面上的舊回答被當成新的詢問 | `cda4059` | 「does not take an old answer on its screen for a prompt」<br>剩下的情況見第五次審查 |
| lifecycle/N-1 | 中 | 剛寫入後的瞬間讀不到，仍顯示「還沒有任務」 | `9a15f82` | 「nor one that it could read for a moment only, when our own key was written」 |
| lifecycle/N-2 | 中 | 移除任務時，可能強制結束不相關的程式 | `b4b738b` | 「ends no program by its number: after a restart of the computer that can be any program」<br>「is ended when it is removed before it has reached the cloud, and only then (started by a shell)」 |
| lifecycle/N-3 | 低 | 回答登入問題後沒有新消息，永遠停在「需要你處理」 | `cda4059` | 「gives it back when the person has signed in and sends nothing」<br>「claude: does not need the person for ever when its prompt is gone and nothing comes after it」 |
| lifecycle/N-4 | 低 | 存檔很慢時，已送出的任務顯示為沒有送出 | `b4b738b`、`f3f16e2` | 「sends nothing after the text was taken back before its folder was there」<br>「claude: a start that Orca needs too long to save is given up, and sends nothing afterwards」 |
| lifecycle/N-5 | 低 | 仍可能開啟兩個終端機，並誤說沒有啟動 | `cda4059` | 「has one terminal, however often the person asks for it before its launcher comes」<br>「is followed in the terminal that was opened, also when Orca could not save it at once」 |
| lifecycle/N-6 | 低 | 刪除其實沒有成功，移除的任務在重啟後回來 | `9a15f82` | 「keeps the mark of a removed task until its record is really gone, whatever Orca answers」 |
| lifecycle/N-7 | 低 | 修改過的草稿被舊草稿取代 | `9a15f82` | 「but not when the text, the service or the workspace is another one by now」 |
| lifecycle/N-8 | 低 | 過時卡片上的「捨棄」移除執行中的任務，沒有警告 | `9a15f82` | 「needs the warning for every task that may still run, also when the panel did not know that yet」<br>「removes a task that may still run only when the person was warned」 |
| lifecycle，被忽略的第 1 項 | 中 | 早已送出的任務變成「失敗，沒有送出任何內容」 | `cda4059` | 「has not failed when the CLI is not found: it was sent long ago」<br>「has not failed when the CLI does not start: it was sent long ago」 |
| lifecycle，被忽略的第 2 項 | 低 | 設定檔被鎖住的瞬間，仍可能使用額度或刪除檔案 | `9a15f82`、`ae9b6b6` | 「deletes, checks and sends nothing, however long that lasts, and goes on by the settings after it」<br>「starts a waiting one only while the settings are certain」<br>第一次的修正不夠，見第四次審查的 P1 |
| lifecycle，被忽略的第 3 項 | 低 | 被拒絕的續問文字被刪除 | `be1a229` | 「keeps the text of a follow-up that was refused, also when another window has sent one」<br>剩下的情況見第五次審查 |
| security/CMD-1 | 低 | 存下殼層的提示字元（含使用者與電腦名稱），而真正的錯誤遺失 | `b4b738b` | 「the last words of a CLI are what it wrote itself, whatever the shell looks like」<br>「keeps no private things from the screen, and never the prompt of the shell, which names person and computer」 |
| security/CMD-2 | 低 | Codex 啟動時沒有檢查路徑中的特殊字元 | `b4b738b` | 「codex: is refused at once, with the reason, before anything is sent」 |
| security/CMD-3 | 低 | PATH 有相對路徑時，macOS 與 Linux 仍會執行專案裡的 `node` | `b4b738b`、`f3f16e2` | 「gives the CLI no PATH that leads into the project, where it would find a "node" or a "git"」<br>「never starts a program that lies in the project folder」<br>剩下的情況見第五次審查 |
| security，被忽略的第 1 項 | 中 | 檢查 Node 時，拒絕其實可以執行的任務 | `cda4059` | 「claude: a terminal opens also when the plugin finds no Node.js, because its PATH can be another one」 |
| 未驗證清單 | — | 存檔失敗後重試的兩個防護沒有測試 | `9a15f82` | 「the late result of a start is not written over a newer turn, a newer status or a removal」 |

## 第四次審查（對象 `be1a229`，並對照之後的版本，4 項）

| 編號 | 程度 | 問題 | 修正 | 測試（名稱照原文）或說明 |
|---|---|---|---|---|
| P1 | 必修 | 設定檔被鎖住超過 2 秒時，預設值被當成使用者的設定，因此可能刪除檔案或使用額度 | `ae9b6b6`、`f6a0b16` | 「deletes, checks and sends nothing, however long that lasts, and goes on by the settings after it」<br>「goes by the defaults when they are what the person wants, also when it did not run when they were set」<br>「are the defaults when the person went back to them」<br>做法的依據見紀錄，事實 S |
| P2 | 必修 | 移除啟動中的 Codex 任務時，程式還沒有結束就記錄為已停止 | `04558de` | 「is ended when it is removed also when taskkill fails, and only then recorded as stopped」<br>「is ended when it is removed also when there is no taskkill, and only then recorded as stopped」<br>「are kept after a CLI could not be ended, also when its launcher is gone, until the computer was started again」 |
| P3 | 必修 | 任務紀錄中的路徑受損，或資料夾被換成連結時，可能讀寫到別處 | `5b8e193` | 「is used only when it has the name of a run of this task and lies where all of them are」<br>「is not used when a link stands in its place, or in the place of the one with all of them」<br>「is the same one when Windows writes its path in another way」<br>「codex: is kept and shown as unknown, and that folder is not used」 |
| P4 | 必修 | 從未讀到設定時，仍可能發出使用者已關閉的通知 | `c6a71cc` | 「shows no notice about a task before it has read them once, and then by what it read last (off)」<br>「shows no notice about a task before it has read them once, and then by what it read last (on)」<br>其餘見驗收的 F3 |

## 第五次審查（對象 `6b22226` 到 `1d7cbe4` 的修正，13 項）

| 編號 | 程度 | 問題 | 修正 | 測試（名稱照原文）或說明 |
|---|---|---|---|---|
| process，被忽略的第 1 項 | 低 | PATH 有相對項目時，PowerShell 會執行專案裡的 `Set-Location.cmd` | `6065e60` | 「works in PowerShell 5.1, and runs nothing that lies in the project」<br>「works in cmd.exe, and runs nothing that lies in the project」<br>「works in Git Bash, and runs nothing that lies in the project」 |
| process/F1 | 低 | 無法建立執行資料夾時，顯示「無法確定是否已送出」，而且不能再續問 | `55faa1c` | 「codex: a new task has failed, because nothing was sent」<br>「codex: a follow-up was not sent either, and the next one is」 |
| states/1 | 低 | 一輪已結束後，讀不到的手動檢查會重新開始自動檢查 | `c269739` | 「whose turn ended without an answer is not checked again by itself because a check by hand could not read it」<br>「whose turn ended with a limit is not checked again by itself because a check by hand could not read it」 |
| states/2 | 低 | 沒有輸入框時，畫面上的舊回答被當成詢問 | `a30f982` | 「asks for nothing with the words of its conversation, with or without its input box ({"begun":true,"resumed":false})」<br>「does not need the person for the words of its answer while a menu is in the place of the input box」 |
| states/3 | 低 | 過時卡片上的「捨棄」會移除已結束的任務 | `952e50f` | 「discards only what is still a draft, because the person is asked nothing then」<br>「discards a draft, and no task that was one when the panel was drawn」 |
| state，有爭議的一項 | 低 | 被拒絕的續問文字，仍可能因為更新的順序而消失 | `56348e5` | 「keeps that text also when the list shows the turn of the other window before the refusal comes」 |
| state，被忽略的一項 | 低 | 沒有認出 Claude 的兩種錯誤訊息 | `d0ef3ab` | 「is unknown, and keeps the text: Your organization is out of usage credits.」<br>「is unknown, and keeps the text: Opus is experiencing high load, please use /」<br>「is not what an answer about such errors means」<br>查程式時另外找到兩種，一併補上 |
| process，被忽略的第 2 項 | 低 | 一項測試以已結束程式的編號執行 `taskkill` | `bc164fc` | 「goes on when the worker is killed, and a new worker finds the result」<br>只改測試：趁那個程式仍在執行時使用它的編號 |
| process，被忽略的第 3 項 | 低 | 啟動 Codex 之前，沒有先看任務是否已被移除 | `04558de` | 「starts no CLI whose task was removed a moment ago」 |
| process/F2 | 低 | asdf、mise 或 nodenv 只在專案中指定 Node 版本時，任務無法啟動 | `e5e6e18` | 寫在 README「已知限制」。逾時的訊息現在會提示原因 |
| process/F3 | 低 | 在 macOS 和 Linux 上以 Volta 安裝的 Claude，會改用專案自己的版本 | 文件 | 依協調者決定只寫入文件：README「已知限制」 |
| process/F4 | 低（不確定） | 家目錄本身是 Git 儲存庫時，Codex 可能使用它 | 文件 | 依協調者決定只寫入文件：README「已知限制」 |
| evidence/N5 剩下的部分 | 低 | 停下來後的 12 秒內切換對話，會存下另一段對話的回答 | 文件 | 依協調者決定只寫入文件：README「已知限制」 |

## 第六次審查（對象 `3b6d793` 到 `0e883ad` 的修正，7 項）

| 編號 | 程度 | 問題 | 修正 | 測試（名稱照原文）或說明 |
|---|---|---|---|---|
| process-files/P2-1 | 低 | Windows 不允許啟動 `taskkill` 時，啟動器中斷，Codex 繼續執行，檔案卻被刪除 | `1233c27` | 「is ended when it is removed also when taskkill may not be started, and only then recorded as stopped」<br>「is not recorded as stopped while nothing ends it, and keeps its files until it has ended (taskkill: denied)」 |
| process-files/P3-1 | 低 | 家目錄暫時沒有回應時，執行中的任務都變成狀態不明，並各發一則通知 | `11d376e` | 「codex: a task that runs stays as it is, nobody is called, and it goes on afterwards」<br>「a task that is just starting is not given up」<br>「is neither taken for a wrong one nor used while nobody can tell what is there」 |
| process-files，被忽略的第 1 項 | 低 | 家目錄暫時沒有回應時，誤以為檔案已經刪除 | `11d376e` | 「a removed task is remembered until its files have been deleted」 |
| process-files/R7-1-A | 低 | 在 PowerShell 的受限語言模式中，仍可能執行專案裡的 `node.exe` | 文件 | 依協調者決定只寫入文件：README「已知限制」 |
| settings-panel/G1 | 低 | 設定檔遺失後，使用者重新設定的值可能仍被當成讀不到 | `f6a0b16` | 「were read when one of them is not the default, also when the mark was lost and the news of it never came」<br>「reads at once what the person sets, so that it still counts after a restart」<br>提示改為「變更任一項設定，之後可以改回來」 |
| settings-panel/G2 | 低 | 資料夾暫時不能用，會使已結束的 Claude 任務重新開始自動檢查 | `5213ca6` | 「whose turn ended without an answer is still known as that after its folder could not be used for a while, and is not checked again」<br>「with automatic checks turned off is still known as that after its folder could not be used for a while, and is not checked again」<br>「keeps what is known of a turn that has ended, or that is not looked at again by itself」 |
| settings-panel/G3 | 低 | 專案和執行資料夾同時不存在時，Claude 任務顯示「無法確定是否已送出」 | `b80bdf6` | 「claude: has failed also when something else is wrong as well」<br>「codex: has failed also when something else is wrong as well」 |

## 第七次審查（對象 `0e883ad` 到 `7a30d56` 的修正，10 項）

| 編號 | 程度 | 問題 | 修正 | 測試（名稱照原文）或說明 |
|---|---|---|---|---|
| questions-settings/menu-1 | 低 | 任務文字中有 `❯` 開頭的一行時，被當成打開的選單 | `bba0c02` | 「does not wait because the text of the task holds a line with the mark of a menu」 |
| questions-settings/menu-2 | 低 | Claude 的螢幕報讀模式中，沒有認出是否上傳的詢問 | 1.0.0 不修 | 模式預設關閉。若不同形式的選單未被辨識，任務顯示「啟動中」，90 秒後轉為「狀態不明」。外掛不代答，見 README 已知限制 |
| questions-settings/menu-3 | 低 | 回答「Yes」之後，卡片最多還有 90 秒顯示已回答的問題 | 1.0.0 不修 | 只有顯示延遲，任務繼續，不會重送。見 README 已知限制 |
| questions-settings/menu-4 | 低 | 兩次檢查之間 Claude 提出另一個問題時，沒有通知 | `01e7fb8` | 「calls the person again when Claude asks something else in its cloud session, where nobody sees it」 |
| questions-settings/menu-5 | 中 | 以某些 Claude Code 錯誤訊息結束的一輪，仍顯示為已結束 | `e9d5673`、`5da604f`、`1d6ab1a` | 「is unknown, and keeps the text: There's an issue with the selected model (cl」<br>「is failed only when the message itself says so, not the text of the server behind it」 |
| questions-settings，被忽略的第 1 項 | 高 | 以登入錯誤（`Authentication error`）結束的 Claude 雲端工作階段，顯示為已結束 | `e9d5673` | 「is unknown, and keeps the text: Authentication error · This may be a tempora」 |
| questions-settings，被忽略的第 2 項 | 低 | 另外四種 Claude Code 錯誤訊息也顯示為已結束 | `e9d5673` | 「is unknown, and keeps the text: Your ANTHROPIC_API_KEY belongs to a disabled」等 |
| files-processes/B3-1 | 低 | 外掛的資料夾是連結而磁碟不在時，清理把檔案當成已刪除 | `3e0fc76` | 「takes no file for deleted while the other drive is away, and deletes them afterwards」 |
| files-processes/B3-2 | 低 | 已送出的 Claude 任務，因為專案資料夾不存在而顯示為沒有送出 | `9d11c89` | 「claude: is unknown nevertheless when the folder of this turn is there already, with a text that was taken」 |
| files-processes，被忽略的第 2 項 | 低 | 執行中的任務，檔案被刪除後一直顯示執行中，並佔用名額 | `3e0fc76` | 「codex: is unknown without its folder, calls the person once and frees its place」，三家相同 |

## 第八次審查（第 13 輪轉交的必修項目，1 項）

| 問題 | 修正 | 測試（名稱照原文）與範圍 |
|---|---|---|
| Windows 事件檔暫時無法讀取但允許刪除時，清理可能抹掉啟動器尚未讀取的停止要求 | `0030a03`，讀不到就保留，稍後重試 | 「keeps a stop request with an unread launcher record and retries after unlock」。本機已重現檔案消失。尚無編號的 Codex 可能因此繼續執行，未實測雲端送出。 |

## 驗收（對象 `13cc7d7`，11 項）

| 編號 | 程度 | 問題 | 修正 | 測試（名稱照原文）或說明 |
|---|---|---|---|---|
| F1 | 高 | 遠端沒有版本標籤，所以依 README 安裝會取得 `main` 的內容 | 合併後 | 由協調者在合併後建立標籤，不在這個 PR 處理 |
| F2 | 中 | `~/.orca-cloud-tasks` 本身是連結時，檔案會寫到連結指向的地方 | `7a30d56` | 「works behind it, and changes there only what the plugin has named」<br>維持可用，理由見下方。README「隱私與儲存的資料」有說明 |
| F3 | 中 | 曾經讀到設定後，即使現在讀不到，仍依先前的值發通知 | `f6a0b16` | 「shows no notice by what it read before once the person has turned them off and it cannot read that」<br>「that were read before do not say what the person wants once something was set that cannot be read」<br>設定變更後讀不到新的值時，不再發通知。沒有變更時沿用讀到的值，這是協調者定的規則 |
| F4 | 中 | README 的權限說明與 Orca 的核准畫面不符 | 文件 | README「安裝」的權限表並列 Orca 的說明和實際用途 |
| F5 | 低 | 外掛的名稱沒有標示非官方 | 不修改 | 清單的說明和 README 的標題都已寫明 |
| F6 | 低 | 發布的內容包含測試與文件 | 不修改 | 其中沒有機密，也方便別人驗證 |
| F7 | 低 | 啟動器只把 `EBUSY` 當成仍有程式在執行 | 不修改 | Windows 對使用中的檔案回報 `EBUSY`（紀錄，事實 Y）。`EPERM` 和 `EACCES` 是權限問題，若也當成仍在執行，啟動器可能永遠不結束 |
| F8 | 低 | 讀不到設定時，Claude 任務的狀態仍依預設值決定 | 不修改 | 只影響顯示。送出、檢查和刪除都已擋下 |
| F9 | 低 | 讀不到設定時，仍可以建立草稿 | 不修改 | 只影響草稿。送出、檢查和刪除都已擋下 |
| F10 | 低 | 有項目略過時，verify 的結束碼仍是 0；macOS 和 Linux 的 CI 不執行 Windows 專用的測試 | 不修改 | 發版以本機 Windows 的完整 verify 加上 CI 的三個系統為準 |
| F11 | 低 | CHANGELOG 對 Antigravity 狀態的說法與程式不同 | 文件 | CHANGELOG 改為「狀態不明」，並說明已停下來、請開啟終端機確認 |

**F2 的決定：`~/.orca-cloud-tasks` 本身可以是連結。** 使用者可能刻意把它移到別的磁碟。而且這個位置來自家目錄，不是來自任務紀錄，所以受損的紀錄無法改變它。外掛在其中只動自己命名的項目，旁邊的檔案不受影響。`runs` 或其中的執行資料夾被換成連結時，仍然拒絕使用（P3）。

## 在真正的 Orca 裡發現的問題（由協調者測試）

| 版本 | 程度 | 問題 | 修正 | 測試（名稱照原文）或說明 |
|---|---|---|---|---|
| `d0ef3ab` | 中 | Claude 詢問是否上傳儲存庫時，任務顯示啟動中，之後變成狀態不明，沒有說明問題 | `4e3c6ae` | 「needs the person at once when it asks whether it may upload the repository, and goes on after a Yes」<br>「has failed, and nothing was sent, after the answer No (exit 0, the question was seen)」<br>「does so also when nobody has seen that question before」<br>「is not one in the person's own text, which the screen repeats」<br>協調者以 `7a30d56` 在 Orca 裡確認已修正 |
| `3b6d793` | 低 | 工作區清單還在讀取時，選單是空的，看起來像故障 | `0e883ad` | 「says that the workspaces are being read, and offers another try when that failed」<br>讀取失敗時也會說明，並可以重試 |

## 開發者自己發現的問題

| 問題 | 修正 | 測試（名稱照原文） |
|---|---|---|
| PATH 中像 `node_modules\.bin` 的項目，會讓 PowerShell 5.1 從專案執行 `node.exe` | `b4b738b` | 「works in PowerShell 5.1, and runs nothing that lies in the project」 |
| npm 安裝的 CLI 會用 PATH 再找一次 Node，仍可能找到專案裡的檔案（由 CI 發現） | `f3f16e2` | 「gives the CLI no PATH that leads into the project, where it would find a "node" or a "git"」 |
| Codex 從專案啟動時，預設環境可能使用該專案的 GitHub 儲存庫，與確認畫面不符 | `b4b738b` | 「sends the text unchanged, from an empty folder and not from the project, and reports the answer」 |
| CLI 啟動後的錯誤被記為「無法啟動」 | `b4b738b` | 「does not take an error after the start of the CLI for a CLI that did not start」 |
| 任務紀錄中的路徑若指向別處，外掛會在那裡建立檔案 | `f3f16e2`、`5b8e193` | 「is used only when it has the name of a run of this task and lies where all of them are」 |
| 路徑含有某些文字時，Node 24.13 的 `rmSync` 在 Windows 上會讓整個程序結束，或沒有刪除也不報錯 | `170966c` | 「are deleted whatever letters their path holds」 |
| 已建立移除記號，但紀錄暫時刪不掉的任務，仍留在清單中 | `586ed67` | 「is done as soon as that is saved, also when what is left has to wait」 |
| 清單已滿時仍會啟動任務，結果卻存不了 | `61d6aaf` | 「starts nothing whose result could not be stored」 |
| Claude 第一次啟動時詢問文字樣式，沒有被認出是在等使用者 | `6318e00` | 「needs the person for the first start of the CLI, which asks for a text style」 |
| 重啟後的 worker 要晚一步才說明 CLI 如何結束 | `cda4059` | 「a worker that has just started says at once how a CLI has ended」 |

第 2 輪較早的發現（儲存格式、清理功能、`.cmd` 轉接檔等）寫在紀錄的「自我審查找到的其他問題」。

## 2026-12-26　回傳首輪答案

以 `cbbb533` 為基準，兩位獨立審查者分別核對專案規範與使用情境。以下修正均包含在 `b9156f5`。兩人唯讀複驗後均未列出未解的高、中風險。實機證據另記。

| 發現 | 修正與回歸測試 |
| --- | --- |
| Claude 網頁續談的回答可能被誤認為首答 | 僅完整單輪、原文相符的紀錄能分享。見 `claude-transcript.test.ts` 的多輪、截斷、不同原文及分頁案例。 |
| 等待期間變更服務或撤權、交接時草稿消失 | 同一份有效租約核對實際服務和收據，等待後重驗。交接時再讀一次。見 `mcp-server.test.mjs`。 |
| 共用目錄、讀不到設定、損壞紀錄與檔案清理 | 僅撤下本實例已發布的結果或清理到期檔案。設定失讀停止同步。以租約排除已失效或無法同步的結果。一筆失敗不阻斷其他結果。 |
| 服務切換後提示不準確，先前測試依賴手動檢查 | `agent-draft-integration.test.tsx` 切換三家並核對提示。只靠背景檢查取得首答，重啟後續問撤回分享。 |

## 2026-12-26　聊天直接派工與歷程

基準為 `88324b1`。兩位獨立審查者以唯讀方式複核修正後的差異，均未留下中高風險。驗證由整合端執行。

- 標準審查指出 MCP 初始化和選用技能還要求一般聊天代填。已同步兩者及入口雜湊。測試替身補齊正式入口的錯誤轉換，確認舊輪回傳 `turn_changed`。
- 需求審查重現過期收據會拿到新一輪的回答。現在僅接受同一輪，保留舊收據且不重送。續問不得混用留言和一般派工。
- 唯一封存任務重新開始時退出封存檢視，避免再封存其他項目時突然切換。待確認項目變更或讀取失敗時取消確認，無關更新不影響。清單整理不呼叫供應商。

### 2026-12-26　1.1.0 直接派工的可靠回傳

兩次獨立唯讀審查分別對照 [回傳規格](DELIVERY.md) 與驗收規範。

- 4f250db 修正 Claude 讀到網頁續問、等待期間被撤權仍回傳、舊式留言被納入直接派工。測試分別覆蓋原題、不同題與第二輪，模擬撤權後保留結果，收件匣只接受原工作區、會話和入口。合成資料驗收使用明確授權的直接派工入口。
- 4f250db 重建未完成保留、名額與最新列，跨程序記錄連續觀察時間，Codex 未定案最多追蹤一天。新增結束程序、損壞索引、寫入不可用與晚到結果的測試。原先只驗證單程序內重建服務，另加安裝版中斷驗收。
- 4f250db 將待交付列分頁，151 筆可跨頁，原 100 筆測試改核對四頁合計和同名列的唯一性。
- 60f26c7 補上死亡程序鎖回收過程再度中斷和 Antigravity 追蹤已到期兩案。前者只移除空目錄，後者不再依舊排程猜測是否仍需追蹤。

## 1.3.1 獨立審查第一輪（對象 `0de736e`，對照 `4a253cb`，3 中 3 低）

| 編號 | 程度 | 問題 | 修正 | 測試（名稱照原文）或說明 |
|---|---|---|---|---|
| M1 | 中 | Antigravity 未保存答案就停止（以及 `cli_waits`）顯示裸的「狀態不明」，沒有下一步 | `e06d3a1` | 「says what is known for the codes that can end an unknown task, and leaves the rest as the plain Unknown」 |
| M2 | 中 | 每次執行只請求一次，但 helper 在忙碌鎖下靜默放棄，1.3.0 的列之後不再補上原因 | `e06d3a1` | 「a refresh that did nothing is asked again: at most three times per row, at least a minute apart」；「a refresh that lands after a busy lock shows the reason, and then nothing more is asked」 |
| M3 | 中 | 列檔改寫失敗時，`refreshReasons` 仍刪除仍需要的原因 | `e06d3a1` | 「refreshReasons keeps the reason of a row that is still unknown, even when its rewrite fails」 |
| L1 | 低 | 原因檔寫入失敗時，列也寫不進去 | `e06d3a1` | 「a reason that cannot be written does not stop the row from being written」 |
| L2 | 低 | 外掛與核心對「已有答案」的判斷不同（零寬字元等） | `e06d3a1` | 「the feed and the helper read the same answer: whitespace and invisible characters are no answer」；「has one answer test: whitespace and invisible characters are no answer」 |
| L3 | 低 | CHANGELOG 寫「沒有服務呼叫」，但外掛觸發的 helper 可能執行本來已到期的檢查 | `e06d3a1`，只改文字 | 說明：CHANGELOG 與 TASK-HISTORY 改為「重新整理本身不呼叫服務，helper 可能執行本來已到期的檢查」。既有測試「a 1.3.0 row folder becomes … with no service call」仍通過 |

修正合併於 `0c1b602`。

## 1.3.1 獨立審查第二輪（對象 `0c1b602`，1 中 2 低、1 項文字）

| 編號 | 程度 | 問題 | 修正 | 測試（名稱照原文）或說明 |
|---|---|---|---|---|
| N1 | 中 | 手動檢查後 Claude 任務仍是「狀態不明」：保留「仍在執行」或「等待回答」的原因，前者顯示裸的「狀態不明」，後者可被封存 | `7007f2a`，狀態邏輯不變，只改顯示與封存；延伸見下方（本提交） | 「says that a manual check found the Claude task still working, and that it can be archived」；「does not archive a Claude task that a manual check found waiting for the answer, and brings it back from the archive」；「a Claude row that a manual check left unknown says that it is still working, or waits for the answer」；「never archives a task that waits for an answer, and brings an archived one back when a check finds it waiting」 |
| N2 | 低 | 每次 `pump` 在命令鎖下讀取全部列檔，3000 筆約 652 毫秒；前景指令等鎖最多 10 秒 | 不修，已知限制 | 無程式變更。列不會被修剪，數量增加時耗時會增加 |
| N3 | 低 | 每列原因最多請求三次、相隔至少一分鐘；忙碌鎖持續超過約兩分鐘時，直到列變更或外掛重新載入前，仍顯示裸的「狀態不明」 | 不修，已知限制 | TASK-HISTORY 寫明「每列最多要求三次」，與程式相符 |
| N5 | nit | `docs/SUGGEST-CLOUD.md` 標題仍寫 1.3.0；CHANGELOG 未列 `stopped_no_answer`、`followup_unsent` | 同一份文件提交 | 標題改為 1.3.0 測試、1.3.1 起預設開啟；CHANGELOG 已列全部原因 |

- 第二輪另列的 N4（第一輪的 L3，只改文字）不變。
- 未設定過開關的舊使用者，更新後預設為開啟：這是擁有者的決定（見 CHANGELOG），不是缺陷。
- N1 延伸（本提交）：自動檢查關閉或用完、問題仍未回答時，任務保持為「正在等你回答」，不能封存，也不再顯示為「沒有自動檢查」或「無法讀取結果」。做法是讓結束的那一筆保留 `claude_question` 與它的文字（`claude_checks_off` / `claude_checks_over` 不再蓋過問題），在 `src/providers/claude.ts` 的 `notLookedAtAgain` 與最後一次檢查中處理。狀態、已存的紀錄與狀態機不變；先前的 `shownReason`（`b32a5da`）已移除，它靠文字比對，仍有兩個漏洞：沒有文字的問題，以及檢查結束那一次才第一次看到的第二個問題。
- 通知：問題在 `needs_input` 時已通知一次；檢查結束時，若是同一個問題，不再通知；若是檢查結束那一次才第一次看到的問題，或是不同的第二個問題，仍會通知。
- 測試期望的改變：`does not need the person for ever when nobody would see the answer, and keeps the question` 與 `does not need the person for ever either when the automatic checks are turned off` 原本期望 `claude_checks_over` / `claude_checks_off`，現在期望 `claude_question`。原因：問題仍是該回答的事，把它標成「沒有自動檢查」是不真實的顯示。通知期望由 `['claude_question', 'claude_checks_over']` 改為 `['claude_question']`，因為同一問題只通知一次。`service.test.ts` 的「takes back that a turn has ended when a check sees that its session went on, also when no other check comes」期望的未結束通知由 1 改為 2：完成後再瀏覽器續談，若第一次看到的是未回答的問題，它也是需要處理的通知；工作中與未完成的結束仍不通知。
- 無法讀取的頁面在問題之後：顯示為「無法讀取結果」，測試 `says that the result was not readable after a question, when the next page cannot be read`。這是真的：外掛無法得知問題是否仍在，因此不宣稱它在等。（第三次審查的 H1 已推翻這個結論：問題仍保留為「正在等你回答」，見下。）
- 第一次看到的問題、第二個問題、沒有文字的問題、檢查關閉、檢查用完、無法讀取的頁面、Agent 列：見 `providers.test.ts` 的「is still waiting for the answer when checks end」、「shows and tells a question that the last automatic check is the first to see」、「shows and tells a second question of the same turn」、「says that the result was not readable after a question」，以及 `agent-command.test.mjs` 的「the reason file of a Claude row gives the code the task ends with」。
- N1 不再有已知限制。N2、N3 仍是上表所列的已知限制。

## 1.3.1 Windows CI: 「is what the launcher gets」失敗（`c7ca6cb`、`e6c251c`）

結論：失敗來自 Windows 上第一次啟動 PowerShell 的等待。測試的 10 秒等待（`patience`）在並行執行的 `npm run verify` 中接近上限；cleanup hook 的 60 秒逾時是同一次失敗的後果：失敗的測試沒有關閉它的 shell，hook 等待那個 shell 仍佔用的資料夾。同一個 commit（`e6c251c`）在 CI 失敗一次、在探測中通過一次，因此不是某個 commit 的決定性結果。

測量（全部在 Windows CI，`probe` 分支於測完後刪除）：

| 執行 | 內容 | 結果與數字 |
|---|---|---|
| CI `51939915248`（`c7ca6cb`） | 原樣 | 失敗：等待 10 秒後 `nothing was started`；`kit.ts` 的 after hook 60 秒逾時 |
| CI `51941368549`（`e6c251c`） | 原樣 | 失敗，同上 |
| CI `51938403164`（`487a0b0`）、`51937900441`（`0c1b602`） | 原樣 | 通過 |
| 探測 1（`e6c251c`，先以 PowerShell 暖身） | 量測 | 第一次啟動 2434 毫秒，之後 131 至 144 毫秒；單獨執行該檔時 769 毫秒 |
| 探測 2（`e6c251c`，無暖身） | 只加紀錄 | 通過（verify 68.5 秒）。紀錄寫在主控台，通過時不顯示，因此沒有數字 |
| 探測 3（`e6c251c`，紀錄寫入檔案） | 量測 | 通過，但並行 verify 中等待 `PROFILE in use after 6934 ms` |
| 探測 4（`e6c251c`，加暖身與「shell 留著不關」的測試） | 量測 | 暖身 `WARM 4175 ms`；暖身後同一測試 `PROFILE in use after 520 ms`。留著的 shell 使 after hook 持續 55 秒未結束（每 5 秒仍有 `ProcessWrap`），最後逾時 |

對各項假設的檢查：
- 冷啟動：是。第一次啟動慢（閒置 2.4 秒，並行時 4.2 至 6.9 秒），暖身後為 0.5 秒。
- 同一 commit 兩種結果：是，`e6c251c` 在 CI 失敗、在探測 2 通過，因此原因是時間，不是程式碼。
- 新測試造成：沒有證據。新增的測試都用假的檢查函式，不啟動任何程序；通過的執行結束後只剩 `conhost`，沒有殘留的 `powershell` 或 `node`。檔案分組與執行順序沒有改變，但我沒有測量它們對時間的影響。
- 遺留程序：只在失敗路徑出現。測試在 `create()` 中拋錯，沒有呼叫 `closeAll()`，shell 因而繼續執行，並把工作目錄留在 `cts-` 根目錄下；`rm` 無法完成，after hook 逾時。這解釋了第二個症狀。
- 環境或 PATH：沒有證據指向這些。
- 負載：並行執行其他測試檔案；探測 3 中的 CPU 抽樣失敗，沒有資料，因此負載只能由等待時間推斷。

修正（只改測試設定，不改 10 秒限制、斷言或 stand-in）：`scripts/orca-terminals.test.mjs` 在 Windows 測試前加入一次不計時的 PowerShell 啟動（`before`）。之後計時的等待測的是實際要測的啟動，在探測中為 0.5 秒。

已修正（本次）：等待失敗時，測試拋錯前的 shell 由 `orca()` 回傳的 `stop()` 在 `finally` 中結束，因此清理 hook 不再等 60 秒逾時。`kit.ts` 與 10 秒限制未改。

## 1.3.1 重複驗證後：「is ended when it is removed also when there is no taskkill」（`f5d63df` 第 3 輪）

現象：斷言 `[isRunning(cli.pid), isRunning(cli.helper)]` 應為 `[false, false]`，實際為 `[true, false]`。這是在 `stopped` 已寫入之後立刻讀取 pid 的結果。

產品做了什麼（`src/providers/scripts.ts`，`endWhenTold`）：只有在啟動器的子程序 `exit` 事件發生，且 `out.jsonl` 沒有其他程序佔用（`leftBehind`）時，才寫入 `stopped`。它不檢查 CLI 的 pid。檔案可開啟，與程序在系統中已不存在，是兩件事：程序在結束過程中會先釋放檔案 handle，程序物件仍可能在一小段時間內存在。

結論：產品保證的是「啟動器的子程序已結束、輸出檔已釋放」，不是「CLI 的 pid 已不存在」。測試的斷言比產品的保證強，測試讀得太早。失敗樣本的 `[true, false]`（CLI 仍被列出，helper 已結束）與此一致。這是最可能的解釋；失敗時我沒有抓到系統的程序狀態，因此這不是已證實的機制。產品沒有錯誤地記錄 `stopped`：檔案確實已釋放。

證據：
- 單獨執行 20/20 通過。
- 另有四個忙碌的 node 程序（以 pid 啟動，停止後確認不存在）並行，20/20 通過。
- 加入時間紀錄，30/30 通過；每次紀錄時 CLI 的 pid 已不存在。
- 本機 50 多次重複未重現。

修正（只改測試，產品不變）：在記錄之後等待 `!isRunning(cli.pid) && !isRunning(cli.helper)`，再做原本的 `[false, false]` 斷言。「程序先結束、後記錄」的斷言保留。

未做：產品註解「`stopped` 表示全部都已結束」比實際保證寬。未改程式，因為對使用者而言，檔案釋放已是需要的保證；若要改註解，另案處理。

## 1.3.1 第三次審查（`f5d63df`）：未結束問題的一條規則

審查報告：`review-1.3.1/REPORT-3-f5d63df.md`。本節處理 H1、H2，以及 L2 的測試期望；L1 見下。

規則：`src/core/unknown.ts` 的 `reasonToShow(evidence)`。從本輪最後一筆往回看，略過沒有學到 Claude 狀態的紀錄（`claude_checks_over`、`claude_checks_off`、`claude_unreadable`、`claude_no_reader`、`claude_check_slow`）；第一筆留下的若是 `claude_question`，顯示該問題與它的文字，否則顯示最後一筆（與之前相同）。回溯在本輪開始處（`created` 或 `follow_up`）停止，因此更早一輪的問題不會被算進來。面板列、摘要的 reason、代理列的 reason 檔都使用同一個函式。

| 編號 | 嚴重度 | 問題 | 修正 |
|---|---|---|---|
| H1 | 高 | 問題之後的讀取無法讀取，問題被換成 `claude_unreadable`，任務變成可封存 | 規則略過無法讀取的讀數，仍顯示問題；不可封存 |
| H2 | 高（既有資料） | 1.3.0 以 `claude_checks_over` 結束在問題上，仍顯示「無法讀取結果」且可封存 | 1.3.0 紀錄的 evidence 保留了問題條目，規則直接讀取，不需要 migration |
| L1 | 低 | 代理列還沒有 reason 檔時沒有 kind，可封存 | 未修正：沒有 reason 檔的期間仍無 kind，與第二次審查 N3 相同。讀取路徑只有 reason 檔，修正需要 helper 寫入，超出本次範圍 |
| L2 | 低 | 「not readable after a question」測試鎖定了 H1 | 測試期望已改（見下） |

改變的測試期望（都是規則的直接結果，已在本節記錄）：
- `providers.test.ts`「says that the result was not readable after a question…」改為「keeps a question shown as waiting when the next page cannot be read, and cannot archive it」：狀態 `unknown`、代碼 `claude_unreadable`、kind `waiting_answer`，單筆與批次封存都不可封存，面板的 reason 是問題文字。
- `providers.test.ts`「is not shown as waiting when the last check cannot read the page, even with text of its own」改為「is shown as waiting, with the question of its turn, when the last check cannot read the page」：kind 由 `unreadable` 改為 `waiting_answer`。這一條不只是 H1 所列的那種情況，也是同一條規則的結果。
- `scripts/agent-command.test.mjs` 的 reason 測試：問題之後的 `claude_checks_over` 與 `claude_unreadable` 現在寫入 `claude_question`。

新增測試：
- `src/core/unknown.test.ts`：無法讀取之後的問題；1.3.0 紀錄（兩種 checks 代碼）；多次連續的無法讀取；問題之後的工作中、完成、錯誤（不是等待）；更早一輪的問題（不是等待）；evidence 達到上限 `MAX_EVIDENCE` 時被截掉的問題；沒有問題時顯示最後一筆。
- `src/providers/providers.test.ts`：多次連續無法讀取後仍顯示等待，單筆與批次封存都不可封存，面板顯示問題文字；1.3.0 紀錄（兩種代碼），面板列、摘要與封存（`rowOf`、`summaryOf`、`unknownOf`）。「封存後再被找到會回來」沿用既有測試。
- `scripts/agent-command.test.mjs`：代理列的 reason 檔（問題之後的無法讀取、checks 結束、checks 關閉，以及工作中之後的無法讀取）。

未加的測試：「更早一輪的問題」在面板層沒有單獨測試，只在規則層（`unknown.test.ts`）測試；面板層需要第二輪的 follow-up，成本較高。

文字：kind 標籤改為「上次看到時正在等你回答」，下一步改為「請到瀏覽器查看，若仍在詢問就回答。」（`src/i18n.ts`、CHANGELOG、docs/TASK-HISTORY.md 同步）。

## 1.3.1 最終整合：Suggest cloud 移除與 Codex 路線

合併的分支（都以 `d15dc71` 為基礎）：
- `origin/remove-suggest-1.3.1` `7308c7f`：移除 Suggest cloud；用一般語句要求雲端派工。
- `origin/fix-codex-chat-cloud` `771bd51`：Codex 對話在 MCP 伺服器沒有 Orca 工作階段時，提供一個在對話自己的命令列執行的命令。

衝突只在兩處：`orca-plugin.json` 與 `skills/orca-cloud-tasks/scripts/run.mjs` 的釘選雜湊，以及 CHANGELOG。雜湊以 `scripts/pin-mcp.mjs` 重新產生，三處（清單、`run.mjs`、已提交的 LF 檔）一致。CHANGELOG 的 1.3.1 段落重寫。

Suggest cloud 不得回來：`git grep` 找不到 `suggestCloud`、`suggestRule`、`suggestionSwitch`、`instructionsFor` 或提議文字。留下的只有歷史文字、`docs/SUGGEST-CLOUD.md`（說明已移除）、測試「忽略舊儲存值」，以及測試確認伺服器原始碼中沒有這些名稱。「suggestion」在代理草稿（agent draft）中指另一個功能，與 Suggest cloud 無關，保留。

變更：
- 缺少 Orca 工作階段時，`missing_orca_context` 的動作文字與 `cloud_dispatch` 的說明原本有衝突：後者說「拒絕或錯誤後不要再送」，前者要求在對話的命令列執行一次。兩處現在都說明：這一次命令是該要求的第一次也是唯一一次送出，不是重送。測試：`scripts/shell-refusal.test.mjs`「after missing_orca_context the command is the first and only send…」。
- 文件：README（兩種語言）加入 Codex 路線與限制；Antigravity 13/18 的未送出原因（列出資料夾，在無人值守測試模式下被拒絕）與「一般對話可能不同，此處未顯示」。
- 沒有宣稱 macOS 的結果。

尚未測試：Codex 對話中的派工與追問；非常長的任務文字在命令中放不下（改用側欄）；安裝版外掛。

## 1.3.2：背景程序自 1.1.1 起每次啟動都失敗

起因：`scripts/agent.mjs` 的 `--delivery-pulse` 路徑使用 `dirname` 與 `basename`，但只匯入了 `join`（`0131ada` 移除匯入後起）。1.1.1、1.2.0、1.3.0、1.3.1 都有這個錯誤；1.1.0 沒有。外層的 `try` 把錯誤換成 `unavailable_or_unknown_outcome`，所以沒有任何紀錄。沒有測試執行過這個入口。

測試先行：`scripts/agent-pulse.test.mjs` 以真實子程序執行安裝版（`<home>/jaylooloomi.cloud-tasks/<treeHash>`，環境與 `src/agent-feed.ts` 相同，工作目錄為 `agent-v1`，HOME 指向暫存資料夾）。Orca CLI 以 stand-in 代替：Windows 為編譯出來的 `orca.exe`，Ubuntu 為 shell 腳本。修正前的第一個失敗：

```
AssertionError: expected exit 0, got
  [ 1, '{"error":"unavailable_or_unknown_outcome"}\n' ]
```

錯誤雜湊的測試：修正前得到 `unavailable_or_unknown_outcome`，期望 `unverified_install`。

修正匯入後，端到端測試又暴露了下列問題，都在同一次修正中處理：

1. 通知會接連送出。`pump` 每次只處理一組到期通知，但到期索引仍指向過去，舊結果會一組接一組喚醒對話。現在全域每 15 分鐘最多一則（`WAKE_SPACING`，記在資料庫的 `lastWake`）。測試「a backlog of finished results…」。
2. 一天以上未更新的未知任務，會被背景每次脈衝重新查詢一次。現在與 `capture()` 的規則相同：不再自動查詢，列保留，仍可手動查。測試「an unknown task older than a day…」。
3. 送出失敗與查詢失敗被吞掉，沒有任何紀錄。現在 `pump` 把它們變成固定種類（`orca_unavailable`、`wake_failed`、`poll_failed`，或 Refusal 的名稱），`AgentFeed` 再把種類交給 worker，由 `orca.log` 每種只記一次（`helperKind` 只接受 `[a-z_]{1,48}`，其餘為 `no_result`）。測試「a notice that the Orca CLI refuses…」與 `src/agent-feed.test.tsx` 的 `helperKind` 測試。
4. 測試夾具的問題（不是產品）：`FakeProvider` 的完成狀態缺 `code`，使 `records()` 的檢查失敗。真實的 observe 一律帶 `code`（`Reason` 型別要求），因此只修測試。

第一次執行的效果（以剛寫入的資料，以及 5 天前的資料驗證）：

- 不啟動任務、不重送。`pump` 只呼叫 `wait` 與 `agent send`；測試檢查沒有 `terminal` 呼叫，也沒有第二次通知。
- 舊的未知任務取得原因檔，且不呼叫服務；列與結果都沒有刪除（測試檢查 kv 鍵不變）。
- 通知每 15 分鐘一則，所有對話合計；每則結果最多兩則（既有規則）。
- 只通知本機保存時間（`storedAt`）在一天內的結果。超過一天的結果、沒有保存時間的舊版列，以及晚於一天的提醒都不通知；結果、列與收件匣項目保留，面板仍顯示，不標記為已確認。測試：`scripts/agent-pulse.test.mjs` 的 24 小時前後、缺少時間、週末才完成但剛保存的任務、過期提醒。
- 送出失敗後不立即重試（退避從 2 分鐘起）。

已決定（擁有者）：超過一天的結果保持安靜。以保存在本機的時間起算，不是任務開始的時間，所以電腦關機一個週末後才完成的任務，仍會通知。

1.1.1 到 1.3.1 因此沒有執行的功能（以及其他途徑）：

| 功能 | 1.1.1 到 1.3.1 的情況 | 其他途徑 |
|---|---|---|
| 代理派工的任務完成後，通知原對話來取件 | 沒有送出 | 原對話以 `cloud_inbox`、`cloud_wait` 或 `cloud_get` 讀取；結果仍在本機收件匣 |
| 代理派工任務的背景查詢（Claude 自動檢查、Codex 一天內觀察） | 沒有執行；進度只在原對話呼叫時更新 | 原對話的 `cloud_wait`、`cloud_get` |
| 舊的未知任務在代理列的原因（1.3.1 的原因檔） | 舊列沒有原因檔，顯示「狀態不明」且沒有種類 | 原對話呼叫 `cloud_get` 時寫入 |
| 中斷啟動的修復（`repair`） | 背景沒有執行；前景的 `ack` 仍會執行 | 原對話的 `ack` |
| 側欄派工的任務、面板列、封存 | 不受影響：worker 自有儲存與檢查 | 不需要 |

錯誤的驗證說明（已在文件中校正）：README（兩種語言）、`docs/DELIVERY.md`、`docs/HANDOFF.md` 原本寫出「對話閒置時會被喚醒」與「背景取回答案」。這些只在模擬主機與程序內測試中驗過；安裝版的背景程序在 1.3.2 之前從未成功執行。現已加註。

未驗證（1.3.2 的測試範圍之外）：

- 真實 Orca 中 `orca agent send` 的接受與送達，以及對話是否真的被喚醒（參數形式以 `orca agent send --help` 核對）。
- 真實的 Codex、Claude、Antigravity 在背景的查詢。
- 收件匣中既有資料的真實重放（測試用的是合成資料）。
