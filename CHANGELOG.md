# Changelog

## 1.3.0 (unreleased)

- Add the **Suggest cloud** switch, off by default, below the panel's task box and in the plugin's settings. When it is on, an agent may ask once per piece of work whether to use a cloud agent for suitable work. Only an explicit yes sends one task, through the existing dispatch path and its checks; a suggestion never sends, drafts or uses quota. Off, or unreadable settings, leave agents as in 1.2.0: the instructions are the 1.2.0 text word for word, and the switch shows off when the settings cannot be read. The tool descriptions of `cloud_capabilities`, `cloud_get` and `cloud_wait` changed (the first one now answers a direct question about cloud; the other two say that the `says` text is untrusted).
- The plugin provides only the rule and the switch state (`cloud_capabilities` reads the switch at each call). Whether an agent asks is the agent's judgement, and the docs say so. The planned real-chat checks are in [docs/SUGGEST-CLOUD.md](docs/SUGGEST-CLOUD.md).
- Behaviour test with real local Claude, built-in tools on, and a stand-in host (not the installed plugin), final wording, three runs each: the six suitable prompts (S1–S6, 6 prompts, 3 runs each) were offered in 18 of 18 runs, before any local work; the eight other prompts (N1–N8, 8 prompts, 3 runs each) were never offered; with the switch off there was no offer and no mention. One reply that declined cloud (N7, 'I won't use cloud') mentioned the word in one of three runs, so the strict 'no mention' test is not met. Nothing was sent except one refused dispatch in each of the three explicit-yes runs. Codex and Antigravity are untested; Codex is out of quota until 2026-12-31. 1.3.0 is not released.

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
