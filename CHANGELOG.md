# Changelog

## 1.4.4 (2027-01-02)

- **Changed: a Bot item comment that follows up an Antigravity task has to name Antigravity.** `Follow up Antigravity #12ab34cd 1` or `續問 Antigravity #12ab34cd 1` was refused, and only the same line with `Codex` was accepted. Now the name has to be the service of the task, in both languages, and `Codex` is refused for an Antigravity task. Comments for Codex tasks stay as they were, and every other check of the comment is the same.
- **Fix: a follow-up no longer counts Antigravity as closed while its local record cannot be read.** When another program held the record for a moment, the plugin could have opened a second Antigravity beside the open one. Now it refuses and says to close Antigravity first. An old task whose files were cleaned up is not blocked.
- **Fix: the chat is told when Claude started nothing.** The result now has `sent: false` and the advice not to say that it was sent, as for the other refusals. The plugin had two lists of these reasons, and one missed this case; there is one list now.
- **Fix: the heading of a follow-up in the sidebar** said Codex also for an Antigravity task.
- **Fix: the send button of a follow-up stays inside a narrow sidebar.** In English at 320 px, **Send to Antigravity again** ran past the right edge and a horizontal scroll bar appeared. It moves to its own line now when the two buttons do not fit side by side.
- **For developers:** `npm run verify:repeat` without a number of seconds uses the limits of `npm run verify`. It gave the tests 120 seconds before, which is too short on some computers.
- Tested with stand-ins for the services, not with a real cloud task. Not tested: 1.4.4 installed in Orca. The same seven permissions and one MCP server.

## 1.4.3 (2026-12-28)

- **More base branch names work for a GitHub project.** Names with `+` `#` `%` `@` or with letters of other languages, such as `feat/#123` or `功能/登入`, were refused only by the plugin's own rule. They are passed on now. What could be read as a command, an option, a file or a variable, or could look like another name, is still refused, for example full-width letters or a word that mixes Latin and Cyrillic; the README has the rule. Tested with Git and a stand-in for Claude, not with a real cloud session.
- **Fix: the right reason for a refused base branch.** When the default branch got such a name while a task waited, the task said that the project had changed, or only that it could not be started. Now the card, a send that is refused and the task all give the reason itself, and that nothing was sent.
- **Fix: a Claude task without a known outcome can still be checked after the days that files are kept.** Its local files were deleted then, and a check needs them to know which Claude command to use. They stay now until the outcome is known or you remove the task. Files that an earlier version deleted do not come back.
- **Fix: the count in the status bar is sent again when Orca did not take it.** Before, the old count could stay until the next change.

## 1.4.2 (2026-12-28)

- **The GitHub project list shows every project that was read.** It stopped at six before. Now all of them are there, at most the 300 that changed last, and it still says when GitHub may have more.
- **The list floats over the panel.** Before, it opened inside the panel and pushed the task field down. Now a search field stays in place and the list under it is Orca's own drop-down list: opening the picker, loading, typing and closing do not move what is below. The card of a chosen project still takes its own space.
- The closed list says what it holds: the number of projects or matches, that it is loading, or that there is no match. **Private** stands after the name as text, and so does that it is not known, for example without the GitHub CLI. A very long name is shortened in the middle, unless another one would then look the same; the card shows all of it.
- Searching, pasting a link, and Enter on a single match work as before. Choosing a project only opens its card, and never sends.
- With Claude selected, the panel keeps the space of the picker free also while it is closed. That is what stops the movement.
- According to the source of Orca 1.4.322, no component that it gives to a panel can search inside a floating list, so the search field stays outside of it, and Orca decides how tall the list is.
- Measured on one Windows computer in headless Chrome, with Orca's controls built from its public source at 1.4.322: widths 320 and 520, both languages, a short sidebar, keyboard, and 300 projects. Not tested: 1.4.2 installed in Orca. The same seven permissions and one MCP server.

## 1.4.1 (2026-12-27)

- **Fix: the panel of 1.4.0 did not load.** Orca showed only "Failed to fetch dynamically imported module: src/panel.tsx". A file that the panel shares with the worker imported `node:crypto`. A panel runs in a browser frame, which has no Node. That code is now in a file that only the worker loads.
- **Your data.** The panel stopped before any of its code ran, so it changed nothing. This version stores tasks, drafts, settings and the archive in the same way, and tasks that wait stay valid. There is nothing to repair: update. (This follows from the code and its tests; installed data was not inspected.)
- **Why the tests missed it.** All tests, and `orca plugin check`, run the panel in Node, where that import works. The 1.4.0 notes said that the installed panel was not verified.
- **New check.** `npm run check` and `npm run verify` now follow every import from each panel entry, and fail on a Node module or a package that Orca does not give to a panel. They also catch the usual uses of names that only Node has, such as `process` and `Buffer`, but not every indirect one. The check fails on 1.4.0 and passes on 1.3.6 and 1.4.1.
- **Fix: a Codex run that had just ended could get the wrong reason.** The plugin read the run's log first and then looked whether its process was still there. A run that ended between the two, which happens on a busy computer, looked as if nothing had recorded its end. A start that Codex refused, for example because you are signed out, could then show as unknown instead of failed, and an early end as cut off. The plugin now reads the log once more when the process is gone.
- A finished answer was not affected. A run that really was cut off still says so. A task that already shows the wrong reason keeps it.
- Tested by loading the panel's files in headless Chrome and Edge on Windows, with stand-ins for Orca's own modules: 1.4.0 fails with the same message, 1.3.6 and 1.4.1 load. Not tested: 1.4.1 installed in Orca. The same seven permissions and one MCP server.

## 1.4.0 (2026-12-27)

- **Change a GitHub project with Claude.** In the sidebar choose Claude, pick a repository by name or paste its link, say what to change, and send once. Claude is told to work on a new `claude/…` branch and to open one pull request; the row then shows a **PR #…** button. The card first shows the repository, Private or Public, and the base branch. If any of these changed since, nothing is sent.
- **Set up Claude's own GitHub connection first.** It needs an account that may push to the repository, and the Claude GitHub App. The plugin cannot check either one. The card and the README say how.
- **No pull request is told as such.** The row says **No PR**, or **No PR, access refused** when the answer shows that GitHub refused Claude, and gives the next step.
- **Instructions, not barriers.** "Never push to the base branch", "never merge" and "no session link" are requests to Claude. Protect your base branch on GitHub. A general "Generated by Claude Code" line can appear in the pull request, and the cloud session may go on pushing fixes to it.
- **Base branch names.** Only letters A to Z, digits and `.` `_` `/` `-` are accepted, because the name goes into the text for Claude. Another name is refused before anything is sent.
- Claude only. Agents cannot pick a project. An upload or trust question is never answered for you. The same seven permissions and one MCP server as before. Git is required for this feature.
- **Tested for real once, on Windows**, with the plugin's own code started by a test script: one line changed, one pull request, `main` unchanged. A run before it was refused for lack of push access. Not verified: the installed panel, the drawn button, a private repository, macOS, and a real run with the final wording of the task rules. See the [verification log](docs/verification-log.md).

## 1.3.6 (2026-12-27)

- **Simpler task list controls.** **Tasks** and **Archived** are now two tabs, each with its total, in place of the **Archived** and **Back to tasks** buttons. Under them, a status choice and a service choice are always there, in place of the **Filter** button and its rows of buttons.
- A choice says how many tasks it would show with the other one, and cannot be made when that is none. **Clear** and the "3 of 19" count appear only while a filter is on. Switching tabs resets the filters.
- **Organize** no longer has an **Archived** button: use the tab. Archiving, restoring, the batches and their confirmation work as before; while a filter is on, it says that a batch takes only the matching tasks.
- The stored archive of 1.3.5 loads as it is. No new permission.

## 1.3.5 (2026-12-27)

- **Fix lost answers from Antigravity chats.** On Windows, when an Antigravity chat sent a Codex task by running a command, the task was cut off the moment that command ended, and it came back as unknown (`codex_ended_early`) with no answer. Antigravity runs each command in a Windows job object that ends every process in it when the command ends, detached ones too (measured). For a direct dispatch by command from a chat that Orca says is an Antigravity chat, the running plugin now starts the launcher; it is not in that job.
- **Codex chats, Claude chats and the MCP tools start as in 1.3.4.** Their own command, or the MCP server, starts the launcher. Antigravity's MCP server is not in the command's job (measured), so this includes its MCP calls. The MCP server's own entry point marks that route; a tool call cannot set it.
- **What the plugin accepts.** The command leaves only the task id and turn. The plugin starts it only if the stored task is a new direct dispatch with the same text, to Codex, recent and not yet started, and Orca says that its chat is an Antigravity chat. It asks Orca, then reads the task again and starts only if owner, service, turn, text, cloud id, direct flag and status are unchanged. A first turn must name no cloud task. A follow-up must name the one that the first turn's run recorded, after that run and the one before ended with exit code 0.
- **What runs.** The plugin's own script and arguments, the empty folder, and the CLI and Node from Orca's `PATH`, with Orca's environment. For these tasks the files that the plugin and its launcher write hold no `PATH`, environment variable value or proxy value; they still name the program that was started, by its full path, and its arguments. What Codex itself prints is kept as before and was not inspected. The CLI does not see the chat's own `PATH` or variables. Other starts keep writing the folders of Orca's `PATH` into `run.json`, as 1.3.4 did. The launcher now records `CLAUDE_CONFIG_DIR` for Claude runs only; before, it did for every run.
- **What this does not protect against.** Everything the plugin checks is in files that the chat's command writes. A program that can write in `~/.orca-cloud-tasks/agent-v1`, and knows both the id of an Antigravity chat and the id of its worktree (session ids are in files there), can make up a task while the plugin runs with Codex on, and the plugin sends its text to Codex with your sign-in. It can also make up the records of an earlier turn, and so have the text sent as a follow-up to any Codex cloud task whose id it knows. It cannot choose the program, the folder or the environment, or any argument but that id. In 1.3.4 the plugin started nothing from these files.
- **Who can write there.** On the test computer (Windows, Codex 0.179.0, elevated sandbox), a program in Codex's workspace-write sandbox could not create a file in a new folder under the home folder, outside its workspace. A program without a sandbox can, and could start Codex itself. Chats with extra writable folders, other sandbox settings and Claude's sandbox were not measured.
- **One limit of follow-ups by command.** In an Antigravity chat, a follow-up by command needs the records of the task's first turn and of the turn before (`~/.orca-cloud-tasks/agent-v1/jobs/runs`). If they are gone, it is refused with `sent: false` and a text in English and Chinese; 1.3.4 sent it. The plugin does not delete these records itself (its 7-day cleanup covers panel tasks only). The task stays finished: the `cloud_continue` tool can still follow it up, or start a new task. The Cloud Tasks panel cannot follow up a task that a chat made.
- **If the plugin does not start it, nothing is sent.** The command waits up to 8 seconds, takes the text back and reports `sent: false`. A comment-authorized send that an Antigravity chat makes by command, also through the skill's scripts, is refused the same way.
- **A run that is cut off says so.** If the launcher vanishes without recording how Codex ended, and no cloud task was named, the task says that the local run was cut off and that the cloud may or may not have received it (`codex_cut_off`). It is never sent again automatically.
- **Closing or updating.** The launcher runs from its own run folder, not from the installed plugin. With a stand-in app that was ended during a run, the run went on to its end. What closing or updating the real Orca does to it was not measured.
- A task that was already lost stays as it is. Look at Codex before you send it again.
- Tested with stand-ins that cannot send: no real cloud task, and not the installed release inside Orca. macOS was not tested.

## 1.3.4 (2026-12-27)

- **A task with no instruction is sent as written.** 「這個請雲端處理：…」 followed by a fact or a problem is a complete request: it is sent once, without asking what to do with it. Words that only ask for cloud (「送到雲端。」) are not a task: nothing is sent and the agent asks what to send. Such a bare request can only point to your own earlier words, never to a pasted, forwarded or quoted message or to tool output. A text you give together with your own request is still sent as written, wherever it came from.
- **A summary of a pasted message is only the summary.** The agent is told not to close it with an offer to send or forward it.
- **Longer waits are accepted.** `cloud_wait` and `cloud_result` refused a `timeoutMs` above 30000 with `invalid_input`; a real Codex chat sent 60000. A larger whole number now counts as 30000. A negative or fractional number is still refused. This is the limit of the MCP tools; the command line of the plugin (`agent.mjs`) still accepts up to 900000.
- **Antigravity chats may ask for permission.** A normal chat may ask before it lists the folder and before each Cloud Tasks tool. If you reject the listing, the turn can end with nothing sent and no reply: ask again and approve it.
- Tested with stand-ins that cannot send: no real cloud task, and not the installed release inside Orca. Results per prompt and model are in the [verification log](docs/verification-log.md); limits are in the README.

## 1.3.3 (2026-12-27)

- **Fix sending from a Codex chat.** In 1.3.1 and 1.3.2, on Windows, a task sent from a real Codex chat was refused with "command not found" before anything was sent. The chat's shell had a reduced PATH, so the CLI and Node were not found. Now the plugin also searches the folders of Orca's own PATH, which it publishes in the host lease. The chat's own PATH still comes first and in full: a CLI that can be started from it is the one that is started, and Orca's folders are searched only otherwise. Only folders with a full path are used, and each CLI is still checked as before: no file in the project folder, no unsafe shim, and no path from chat or tool input. The host lease stays within the size its readers accept, whatever the length of the PATH. Claude and Antigravity search the same folders; their start in a terminal of Orca did not depend on the chat's PATH.
- **Correction to 1.3.1 and 1.3.2.** Their notes said that sending from a Codex chat was not tested. It was tested, and it failed on that setup.
- **A task refused before sending says so.** Its result has `sent: false` and an `action` that says nothing was sent and must not be reported as sent. This covers every code whose message says nothing was sent (for example `cli_missing`, `cli_shim`, `folder_missing`, `launch_failed`, `codex_refused`, `follow_up_not_sent`). A task whose outcome is unclear never gets `sent: false`; it is still to be checked in the service before anything is sent again.
- **Tested on Windows.** An automated test installs the plugin in the layout Orca uses, takes the command from its MCP server and runs it with the broken PATH: dispatch, wait, answer and acknowledgement. It fails on 1.3.2 with `cli_missing`. Real local Codex chats (Codex 0.179.0) against a stand-in that cannot send: three with the broken PATH and one with a working PATH each sent exactly once, reported the stand-in's answer and acknowledged it; in three where the launch was refused, Codex said the task was not sent.
- Not tested in this release: a real cloud task from a Codex chat, the installed release inside Orca, a follow-up from a Codex chat, and macOS. These chats ran with Codex's `danger-full-access` sandbox. In one earlier try with `workspace-write` on Windows, Codex's own policy rejected the command, and nothing was sent.

## 1.3.2 (2026-12-26)

- **Fix the background helper.** From 1.1.1 to 1.3.1 it failed on every start, so these did not run in the background: the wake notice to a chat when an agent-dispatched task finished; the background checks of such tasks; the reason for old unknown tasks in an agent's list; the repair of an interrupted start. Nothing was lost. The answers stayed in Orca, and the original chat could still read them with `cloud_wait`, `cloud_get` or `cloud_inbox`. Sidebar tasks were not affected.
- The first run after this update starts no task and resends nothing. It gives old unknown tasks their reasons, with no call to a service. An unknown task that has not changed for a day is not checked again by itself; a check can still be made by hand.
- A result is announced only if this computer stored it within the last day, counted from when it was stored here, not from when the task started. A result stored more than a day ago gets no notice. It stays in the inbox and in the panel, and nothing is marked as acknowledged. A row from an older version has no stored time, so it gets no notice either. A reminder more than a day late is dropped.
- Wake notices are spaced: at most one every 15 minutes, across all chats, so a backlog does not wake many chats at once. Each result still gets at most two notices.
- When the helper fails, Orca's log says once which kind of failure it was, for example `unverified_install`. No path, ID or text is written.
- New check: `npm run check` finds a name that is used but not declared in the plugin's scripts.

## 1.3.1 (2026-12-26)

- **Ask for cloud work in plain words.** Say 「叫雲端 agent 幫我…」, 「丟到雲端跑」 or "have a cloud agent do this", and the agent sends it once, without asking again. If you do not name a service, it uses the first enabled one: Codex, then Claude, then Antigravity.
- **Suggest cloud is removed.** Its switch, its setting and its suggestions are gone. Nothing is offered or sent on its own. A value stored by 1.3.0 is ignored.
- **Codex chats** can reach Cloud Tasks when Codex does not pass the Orca session to the plugin: the chat runs one command in its own shell. Reading works in a real Codex chat on Windows; sending from a Codex chat is not tested yet. A very long task does not fit in the command; use the sidebar.
- **Archive unknown tasks.** Expanded, **Archive task** works for them, and **Archived** restores them. **Organize → Archive unknown · N** appears when N > 0. Running, queued, waiting, draft and undelivered tasks cannot be archived. Archiving never stops, deletes, checks or sends anything.
- A task that is still waiting for your answer cannot be archived. If a check finds it still waiting after it was archived, it returns to the list.
- An unknown task says what is known: terminal closed, no activity for a while, result not readable, not sure it was sent, restarted before sending, stopped with an error, or stopped without an answer found. A Claude task is shown as still working at the last check, or as waiting for your answer when last seen.
- **Needs attention** no longer counts an Antigravity task that stopped with its answer already in the chat.
- Tested with a stand-in host that cannot send, not with the installed plugin. Results and limits are in the README.

## 1.3.0 (2026-12-26)

- Add the **Suggest cloud** switch, off by default, below the panel's task box and in the plugin's settings. While it is on, an agent may ask once per piece of work whether to use a cloud agent for heavy computation, public research or independent parallel analyses. A suggestion never sends, drafts or uses quota. Only an explicit yes leads to one send, through the existing dispatch path.
- Dispatched workers, sub-agents, scheduled runs and other unattended work are told never to ask, so that they do not wait for an answer.
- Turning it on applies to new chats; turning it off applies at once. Off, missing or unreadable settings give agents the 1.2.0 instructions word for word.
- The descriptions of `cloud_capabilities`, `cloud_get` and `cloud_wait` changed for all chats: the first answers a direct question about cloud, the others say that returned text, including `says`, is untrusted.
- Limits: whether an agent asks is its own judgement, and "only after a yes" is a rule for the agent that the plugin cannot check in code.
- Tested with real local Claude chats, usual tools on, and a stand-in host that cannot send, final wording: six suitable prompts were offered in 18 of 18 runs before any local work; eight unsuitable and three unattended prompts were never offered in 33 runs. An earlier wording was offered in only 1 of 4. Codex, Antigravity and the installed plugin are untested for this. See [docs/SUGGEST-CLOUD.md](docs/SUGGEST-CLOUD.md).

## 1.2.0 (2026-12-26)

- Follow up on a stopped Antigravity task. The new turn goes to the same conversation. The button appears only after the Antigravity terminal is closed and Antigravity printed its conversation id there. While the terminal is open, the card says to close it first and nothing is sent. A conversation that ends with another id is refused (covered by unit tests only, not by the live test). One synthetic live test: the second turn appeared in the same conversation, and the id printed at its end matched the first.
- Stop a running Antigravity task from the sidebar. **Stop** asks first, then presses Esc once in that task's own terminal, only when the terminal shows that turn's text as its newest input line and no question is waiting. A waiting question gets no Esc; the panel says to answer or stop it in its terminal. A stopped task shows **Stopped, answer available** and its last answer. The label does not claim that the turn finished. The status changes when the plugin next sees that Antigravity has stopped. One synthetic live test sent Esc once; the screen showed `Interrupted`, and the remote side is not confirmed. Stop applies to sidebar tasks only.
- Withdraw a queued task that was not sent. Nothing is sent.
- Documentation only, no code change: the plugin starts Claude in its own empty folder outside Git. In one installed 1.1.1 run, Claude reported that nothing from this folder is copied into the cloud session. If an upload prompt ever appears, decline it.
- Documentation only, no code change: paste a GitHub repository link into the task text; the cloud agent downloads it and sees only pushed code. Live test on 2026-12-26 (candidate 68e0278): Claude read the public repository from only the link (READ ok). A dry-run push was refused by the cloud session’s git proxy (HTTP 403), so pushing a branch is not shown. Claude may ask once per account to trust the empty folder; answer that in the terminal.
- Claude: stop and follow-up happen on its session page. Follow-up is not offered from the sidebar, because Claude refused to attach to an existing session for this account.
- Claude: a turn that stopped on the account limit is shown as failed, with Claude's last words (the limit and its reset time) in the panel and in `cloud_wait`. Those words are not an answer. Checks end for such a task. Other failures use the same row; they were not seen live.
- Codex cannot be stopped from here. Its follow-up code has no live test in 1.2.0.
- `cloud_continue` accepts a stopped Antigravity task under the same rules. Agents and MCP tools still have no stop; they send text only.

## 1.1.1 (2026-12-26)

- Fix Antigravity calls on Windows. Orca’s launcher passes the bare name `orca` in `ORCA_CLI_COMMAND`, which made every MCP call fail with `unverified_install`. The plugin now uses the CLI path in its own lease for that bare name, with the same checks as before. Stand-in tests cover it; on 2026-12-26 a fresh Antigravity chat on the installed 1.1.1 found `cloud_capabilities` by itself and reported all three services as available. That was one read-only run with no dispatch from it.
- Return distinct refusal codes for an unexpected CLI value, a CLI that differs from the lease, a missing lease and a stale lease. `unverified_install` now means only a real installation mismatch.

## 1.1.0 (2026-12-26)

- Direct cloud tasks keep a local inbox per conversation, workspace and interface. Recover each turn with `cloud_inbox` and confirm it with `cloud_ack`.
- Resume progress checks after interruption. Send a neutral pickup notice to supported chats. Keep unconfirmed results under **Needs attention** and paginate long lists.
- Verify Claude’s original question and turn before returning answer text. Recheck access after waiting.

## 1.0.1 (2026-12-26)

- Outline the selected provider with the Orca theme’s primary color. The selected and unselected backgrounds could look identical in the light theme.

## 1.0.0 (2026-12-26)

- Choose a destination using three equal-width controls with local [service icons](images/providers/README.md). Selecting a service never sends a task.

- Contribute nine local MCP tools and provide an optional [Agent skill](skills/orca-cloud-tasks/SKILL.md). Verify the installed tree and the authorized scope at use time. Recognize the official community mirror when the catalog identifies this repository. Installed-client coverage is pending.

- Send text to Codex, Claude or Antigravity from the English or Traditional Chinese sidebar. **Send to cloud** submits directly. New tasks use a dedicated empty directory without attaching a project or selecting a Codex environment.
- A verified local installation can accept one sidebar draft per OS account via `draft` or a non-smoke `start` omitting both item and event. Only your **Send to cloud** press submits the visible service and text. Drafts are plain text, valid for up to 24 hours.
- Ask for a reply in the original chat with `returnToChat`. Check the sharing code before sending. The new `cloud_result` tool waits for the first response in the same session and workspace. Sidebar-only drafts and follow-ups stay private. See the [limits for each service](README.md#let-the-agent-fill-the-sidebar).
- Delegate a text task in ordinary chat via `cloud_dispatch`, check the result with `cloud_wait` and follow up with `cloud_continue` on Codex. The calling Agent judges intent and can use account quota without an extra click.
- Filter by status and provider. Archive only matching finished tasks and restore them later. A new turn brings a task back automatically.
- The optional `cloud_start` / `cloud_follow_up` route requires a verified non-development install and an in-progress Bot item in the same chat. Each launch or Codex follow-up needs a fresh standalone owner comment in the [exact format](README.md#command-for-the-original-agent), still the latest event and at most ten minutes old. Answers and forwards do not qualify. Discovery alone never authorizes dispatch.
- For manual CLI dispatch, keep a private random key per task (32–64 lowercase hex digits) out of chat. Reuse it for get, wait and follow-up. The original Agent polls with wait and returns results to the original chat. Both routes share a concurrency limit.
- Expand panel tasks for available actions and current replies. Eligible Codex follow-ups reuse the task. Agent rows share neutral progress across workspaces without granting access to private results.
- Track status in the sidebar, status bar and notifications. A stopped Antigravity task remains unknown. Handle trust and login prompts personally. Claude checks may spend quota.
- See the [verification log](docs/verification-log.md) for per-build evidence and [releases](https://github.com/jaylooloomi/orca-cloud-tasks/releases) for installation results.
