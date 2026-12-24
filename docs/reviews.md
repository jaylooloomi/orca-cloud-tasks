# 獨立審查的發現與修正

發版前有三次獨立審查，由沒有參與開發的審查者進行。第二、三次審查的每一項，都由第二位審查者重新核對。這裡列出全部項目、修正的 commit 和證明修正的測試。每項修正都先有會失敗的測試，例外寫在[紀錄](verification-log.md)的「失誤」一節。

「修正」欄寫「文件」的項目沒有改程式，說明欄寫明原因或文件的位置。測試執行方式見 [VERIFICATION.md](VERIFICATION.md)。

## 第一次審查（對象 `8a36e53`，10 項）

| 編號 | 程度 | 問題 | 修正 | 測試（名稱照原文）或說明 |
|---|---|---|---|---|
| 1 | 高 | 沒有實機證據就把 Claude 與 Antigravity 顯示為 `done` | `991956e` | 「is never done, whatever the CLI reports, and never left running or waiting after its end」<br>「passes for Claude, with the end that the session itself reports」<br>Antigravity 不再有 `done`；Claude 的實機證據見紀錄，目前的程式尚待實機測試 |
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
| evidence/N5 | 低 | 切換對話的瞬間，存下另一段對話的回覆 | `cda4059` | 「shows no answer of another conversation that is on the screen before the status says so」<br>「shows no answer either that comes while the screen is read」 |
| evidence/N6 | 低 | 子 agent 還在執行，就顯示「Antigravity 已停下來」並釋出名額 | 文件 | 沒有修正：從未在實機看過這些資料，無法確認格式。寫在 README「已知限制」 |
| evidence/N7 | 低 | 睡眠超過一小時後，執行中的任務變成沒有消息 | `9a15f82`、`cda4059` | 「still works after the computer slept for two hours, and the next one waits」 |
| evidence，被忽略的第 1 項 | 中 | 最後的回答被截短時，永遠不算結束 | `b228a4e` | 「is the answer when the end of the turn follows it, because a tool call would have its output there」<br>「has finished also when its answer is so long that the page shows only the start」 |
| evidence，被忽略的第 2 項 | 低至中 | 重新開啟後，畫面上的舊回答被當成新的詢問 | `cda4059` | 「does not take an old answer on its screen for a prompt」 |
| lifecycle/N-1 | 中 | 剛寫入後的瞬間讀不到，仍顯示「還沒有任務」 | `9a15f82` | 「nor one that it could read for a moment only, when our own key was written」 |
| lifecycle/N-2 | 中 | 移除任務時，可能強制結束不相關的程式 | `b4b738b` | 「ends no program by its number: after a restart of the computer that can be any program」<br>「is ended when it is removed before it has reached the cloud, and only then (started by a shell)」 |
| lifecycle/N-3 | 低 | 回答登入問題後沒有新消息，永遠停在「需要你處理」 | `cda4059` | 「gives it back when the person has signed in and sends nothing」<br>「claude: does not need the person for ever when its prompt is gone and nothing comes after it」 |
| lifecycle/N-4 | 低 | 存檔很慢時，已送出的任務顯示為沒有送出 | `b4b738b`、`f3f16e2` | 「sends nothing after the text was taken back before its folder was there」<br>「claude: a start that Orca needs too long to save is given up, and sends nothing afterwards」 |
| lifecycle/N-5 | 低 | 仍可能開啟兩個終端機，並誤說沒有啟動 | `cda4059` | 「has one terminal, however often the person asks for it before its launcher comes」<br>「is followed in the terminal that was opened, also when Orca could not save it at once」 |
| lifecycle/N-6 | 低 | 刪除其實沒有成功，移除的任務在重啟後回來 | `9a15f82` | 「keeps the mark of a removed task until its record is really gone, whatever Orca answers」 |
| lifecycle/N-7 | 低 | 修改過的草稿被舊草稿取代 | `9a15f82` | 「but not when the text, the service or the workspace is another one by now」 |
| lifecycle/N-8 | 低 | 過時卡片上的「捨棄」移除執行中的任務，沒有警告 | `9a15f82` | 「needs the warning for every task that may still run, also when the panel did not know that yet」<br>「removes a task that may still run only when the person was warned」 |
| lifecycle，被忽略的第 1 項 | 中 | 早已送出的任務變成「失敗，沒有送出任何內容」 | `cda4059` | 「has not failed when the CLI is not found: it was sent long ago」<br>「has not failed when the CLI does not start: it was sent long ago」 |
| lifecycle，被忽略的第 2 項 | 低 | 設定檔被鎖住的瞬間，仍可能使用額度或刪除檔案 | `9a15f82` | 「uses no quota and deletes nothing because of wrong answers about the settings, as while their file is locked」<br>「starts a waiting one only when the settings say the same twice」 |
| lifecycle，被忽略的第 3 項 | 低 | 被拒絕的續問文字被刪除 | `be1a229` | 「keeps the text of a follow-up that was refused, also when another window has sent one」 |
| security/CMD-1 | 低 | 存下殼層的提示字元（含使用者與電腦名稱），而真正的錯誤遺失 | `b4b738b` | 「the last words of a CLI are what it wrote itself, whatever the shell looks like」<br>「keeps no private things from the screen, and never the prompt of the shell, which names person and computer」 |
| security/CMD-2 | 低 | Codex 啟動時沒有檢查路徑中的特殊字元 | `b4b738b` | 「codex: is refused at once, with the reason, before anything is sent」 |
| security/CMD-3 | 低 | PATH 有相對路徑時，macOS 與 Linux 仍會執行專案裡的 `node` | `b4b738b`、`f3f16e2` | 「gives the CLI no PATH that leads into the project, where it would find a "node" or a "git"」<br>「never starts a program that lies in the project folder」 |
| security，被忽略的第 1 項 | 中 | 檢查 Node 時，拒絕其實可以執行的任務 | `cda4059` | 「claude: a terminal opens also when the plugin finds no Node.js, because its PATH can be another one」 |
| 未驗證清單 | — | 存檔失敗後重試的兩個防護沒有測試 | `9a15f82` | 「the late result of a start is not written over a newer turn, a newer status or a removal」 |

## 開發者自己發現的問題

| 問題 | 修正 | 測試（名稱照原文） |
|---|---|---|
| PATH 中像 `node_modules\.bin` 的項目，會讓 PowerShell 5.1 從專案執行 `node.exe` | `b4b738b` | 「works in PowerShell 5.1, and runs nothing that lies in the project」 |
| npm 安裝的 CLI 會用 PATH 再找一次 Node，仍可能找到專案裡的檔案（由 CI 發現） | `f3f16e2` | 「gives the CLI no PATH that leads into the project, where it would find a "node" or a "git"」 |
| Codex 從專案啟動時，預設環境可能使用該專案的 GitHub 儲存庫，與確認畫面不符 | `b4b738b` | 「sends the text unchanged, from an empty folder and not from the project, and reports the answer」 |
| CLI 啟動後的錯誤被記為「無法啟動」 | `b4b738b` | 「does not take an error after the start of the CLI for a CLI that did not start」 |
| 任務紀錄中的路徑若指向別處，外掛會在那裡建立檔案 | `f3f16e2` | 「and writes nothing outside its own folder, wherever a stored path leads」 |
| 路徑含有某些文字時，Node 24.13 的 `rmSync` 在 Windows 上會讓整個程序結束，或沒有刪除也不報錯 | `170966c` | 「are deleted whatever letters their path holds」 |
| 已建立移除記號，但紀錄暫時刪不掉的任務，仍留在清單中 | `586ed67` | 「is done as soon as that is saved, also when what is left has to wait」 |
| 清單已滿時仍會啟動任務，結果卻存不了 | `61d6aaf` | 「starts nothing whose result could not be stored」 |
| Claude 第一次啟動時詢問文字樣式，沒有被認出是在等使用者 | `6318e00` | 「needs the person for the first start of the CLI, which asks for a text style」 |
| 重啟後的 worker 要晚一步才說明 CLI 如何結束 | `cda4059` | 「a worker that has just started says at once how a CLI has ended」 |

第 2 輪較早的發現（儲存格式、清理功能、`.cmd` 轉接檔等）寫在紀錄的「自我審查找到的其他問題」。
