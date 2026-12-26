# Changelog

## 1.3.1 (2026-12-26)

- Archive tasks whose status is unknown. Expanded, **Archive task** works for them, and **Archived** restores them. **Organize → Archive unknown · N** appears only when N > 0 and follows the same confirmation and filter rules as **Archive finished**. Running, starting, queued, waiting, draft and undelivered tasks cannot be archived. Archiving only moves rows: it never stops, deletes, checks or sends anything.
- A plain re-check that changes nothing does not bring an archived task back. New progress or a follow-up does.
- An unknown task says what is known instead of a bare **Unknown**: terminal closed, no activity for a while, result not readable, not sure it was sent, restarted before sending, stopped with an error, stopped without an answer found, follow-up not sent, or not checked automatically. After a manual check, a Claude task still working at the last check shows **Still working at the last check** (上次檢查時仍在執行). When a question is still open, it shows **Was waiting for your answer when last seen** (上次看到時正在等你回答), whether automatic checks were turned off, used up, or a later reading could not be read. Its next step: check it in the browser and answer if it still asks. A task like this cannot be archived. If an archived task is found waiting by a check, it returns to the list by itself. An unreadable page, or an answer that has arrived, is never taken for a question. Each comes with its next step in the expanded view. Tasks started by an agent get this too; their reason is a single enumerated code in a file of its own, and rows written by 1.3.0 are refreshed by the helper. The refresh itself calls no service; the helper may also run a check that was already due, as it did before.
- **Needs attention** no longer counts an Antigravity task that stopped with its answer already in the chat. One with an undelivered result still counts. Its label and follow-up are unchanged.
- **Suggest cloud is on by default.** After this update, agents may ask in new chats, at most once per piece of work, and nothing is sent without your yes. Turn it off in the panel or in the plugin's settings; off means agents never ask. An off you set before the update stays off. A setting that was never stored counts as on.
- Settings that Orca cannot read or has lost, and a missing or stale agent lease, still count as off, for agents and in the panel.
- Antigravity normally sees only tool names, not the rule text, so **Antigravity may not ask on its own**. Asking it directly for cloud work is not changed by this release. Codex is not tested for the suggestion.
- Claude's MCP text is unchanged from 1.3.0, so the 1.3.0 test result applies: six suitable prompts were offered before local work in 18 of 18 runs, and eight unsuitable and three unattended prompts were never offered. Tested with a stand-in host that cannot send, not with the installed plugin.

- Codex chats: the MCP server could not see the Orca session. Codex starts stdio servers with a cleared environment: only its own list of system variables, the names in `env_vars`, and the `env` table. Orca passes no `env_vars` for plugin servers, and an `env` value is a literal string, so no value can be passed through. Tested with Codex 0.179.0 by a probe that logged only variable names. The MCP `initialize` carries no `_meta`, and `tools/call` carries only Codex's own `threadId` and `progressToken`, so the session cannot be proven from the protocol.
- When the context is missing, `missing_orca_context` now includes one `command` for the same operation: the plugin's own `scripts/run.mjs` in the chat's shell, which may have the Orca variables. The path comes from the verified install, the request text goes as base64 on stdin, and no skill is installed. `cloud_ack` gets no command, so a receipt never appears in the refusal.
- Limit: the command works only where that shell has `ORCA_AGENT_SESSION_ID` and `ORCA_CLI_COMMAND`. In a stand-in test, Codex with `shell_environment_policy.inherit = "core"` (the setting on the tester's machine) dropped both from a Codex process that had them, while Orca's app-server thread settings kept them. A terminal-started Codex with only the MCP arguments is expected to get `missing_orca_context` again. Codex may need approval for the command, and its sandbox may block Orca. Not tested with the installed plugin.
- No setting, sign-in, trusted folder or permission changed. Tested on Windows only; no macOS claim.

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
