[English](README.md) · [繁體中文](README.zh-TW.md)

![Cloud Tasks for Orca — one panel for Codex, Claude and Antigravity](images/cloud-tasks-hero.png)

# Cloud Tasks for Orca

Send a text task to **Codex**, **Claude** or **Antigravity** from [Orca](https://orca.dev). Keep working while it runs. One sidebar shows which tasks have a reply, which are still running and which need your attention.

[Install](#install) · [Try a task](#try-a-task) · [Use a local Agent](#let-the-agent-fill-the-sidebar) · [Verification](#what-has-been-tested)

> **Developer preview · Unofficial plugin.** Available from GitHub. Marketplace verification is pending. Each send uses your own CLI account and can consume quota. The plugin starts in an empty folder outside Git. It sends the text you provide, including anything you paste, without attaching your project.

## Try a task

1. Open **Cloud Tasks** in the right sidebar and select **Codex**.
2. Enter *“Explain binary search in two sentences.”* Press **Send to cloud** once. There is no second confirmation.
3. Expand the row marked **Replied** to read the answer. Choose **Follow up**, type *“Show me an example with five numbers.”* and press **Ask Codex again** to continue the same cloud task.

<img src="images/sidebar.png" width="420" alt="Sample Orca sidebar in Traditional Chinese with Codex selected, the text composer and a list of tasks by status">

*Offline preview with sample data. [See an expanded task](images/panel.png).*

| Service | What to expect in the sidebar |
| --- | --- |
| **Codex** | Read the current reply and follow up on an eligible completed turn. Codex uses the CLI's default account, which can differ from Orca's. |
| **Claude** | Check for a reply or open the original terminal when prompted. Status checks can use additional quota. |
| **Antigravity** | Track the run and check the original terminal when it stops. **Unknown** means the CLI could not confirm the outcome. |

Claude and Antigravity require an active local workspace to host a terminal. If a task needs sign-in or trust, verify the account and folder in that terminal. Decline unexpected uploads. If delivery is unclear, check the existing task before sending anything else.

## Install

You need **Orca desktop 1.4.320+**, [Node.js 22.18+](https://nodejs.org) on `PATH` and the CLI for each service you want to use. Install [Codex CLI](https://learn.chatgpt.com/docs/codex/cli), [Claude Code](https://code.claude.com/docs/en/setup) or [Antigravity CLI](https://antigravity.google/docs/cli/install) (1.6.2+ on Windows). Sign in once and finish the CLI setup. Claude cloud sessions require a claude.ai login. Restart Orca if it was open during installation.

In **Settings → Plugins → Install plugin → Git URL**, enter `https://github.com/jaylooloomi/orca-cloud-tasks`. Choose **Review & install**, compare the permissions below and select **Install & enable** if you accept them.

To pin a revision instead, replace `FULL_SHA` with the reviewed 40-character Git commit ID and run this in an Orca terminal.

```sh
orca plugin install 'jaylooloomi/orca-cloud-tasks@FULL_SHA'
```

The first run stops at `approval_required`. Review the requested access. To install, run the exact command Orca prints with `--approve` and its fingerprint.

<details>
<summary><strong>Review the seven permissions and host access</strong></summary>

The trusted worker runs as your OS account and launches local programs. Orca grants broad permissions. The last column describes the plugin's intended use. Orca does not enforce those narrower limits.

| Permission | What you allow, in Orca's words | What the plugin does with it |
|---|---|---|
| `storage:own` | Store data in the plugin's own storage folder | Keeps its list of tasks |
| `settings:own` | Read and change the plugin's own settings | Reads its settings. It changes none of them, and adds one mark that tells whether Orca could read them |
| `workspace:read` | Read your projects and workspaces (names, branches, paths and agent status) and the terminals in them, and get notified when they change | Reads the names and folders of your workspaces, and which one is open, to locate a local terminal host |
| `workspace:write` | Open and rename your workspaces, hide projects from the sidebar or show them again, focus their terminals, open their files in Orca, and run its built-in commands | Shows the terminal of a task when you ask for it, and nothing else |
| `terminal:send` | Open terminals, close the ones it opened or that are in your focused workspace, and type and run commands in your terminals, local and SSH | Opens a terminal for a Claude or Antigravity task, with one fixed command. It types nothing into terminals and closes none |
| `terminal:read` | Read the output of your terminals, local and SSH | Reads only the terminals that it opened |
| `notifications:show` | Show desktop notifications labeled with the plugin name | Shows notifications. Those about tasks can be turned off |

</details>

## Let the Agent fill the sidebar

Ask a local Agent that can run the [bundled command](scripts/agent.mjs) to prepare a draft.

> Prepare a Codex draft explaining binary search in two sentences. Leave it for me to send.

The service and text appear when the composer is empty. Review or edit both, then **press Send to cloud yourself** or choose **Discard draft**. Drafting uses no cloud quota. The reply stays in the panel. The drafting Agent cannot retrieve it with the draft key.

If you are typing, following up or waiting for a receipt, finish that first. If a draft expires or another window handles it, your edits stay in the open panel and sending is disabled. Check the list before choosing **Start a separate draft**. Closing the panel loses unsaved edits.

## Find Cloud Tasks from an Agent

This preview contributes a **local MCP server** called `cloud-tasks`. Review its Node.js launch command along with the seven permissions. In **Settings → MCP servers → From plugins**, check the plugin source and the Agent and workspace choices. Start a new local session and ask *“Which Cloud Tasks services are available? Just check, without sending anything.”*

| Tool | Effect |
| --- | --- |
| `cloud_capabilities` | Check the local installation, session and enabled services. No provider calls. |
| `cloud_draft` | Fill the sidebar for the owner to review. The same suggestion in the same session is deduplicated within a UTC day. |
| `cloud_start` · `cloud_follow_up` | Dispatch a task or continue Codex only with a [verified owner instruction](#command-for-the-original-agent). These use quota. |
| `cloud_get` · `cloud_wait` | Read a saved result or refresh the original task. A Claude refresh may use quota. |

Orca chooses which clients receive the server. Bots require separate host MCP access. Some clients omit session context, and the host CLI reports workspace exclusions only as counts. If the scope cannot be verified, these tools decline the request. Keep your access restrictions in place and use the sidebar. The optional [local skill](skills/orca-cloud-tasks/SKILL.md) can help command-capable clients discover the same tools. Install it separately only if needed. It uses the same authorization checks. No Agent settings are edited by the plugin.

The [compatibility and test plan](docs/AGENT-DISCOVERY.md) tracks installed-client coverage. Seeing a tool in a list does not establish that the client can use it.

<details>
<summary>Draft command and local storage</summary>

**For the Agent.** Follow the installation checks below. Drafts require a verified local installation, one local session with a single worktree and an enabled service. From the verified installation run `node scripts/agent.mjs draft` with one JSON object on stdin. Supply `provider` (e.g. `codex`), `prompt` (task text) and a private random `key` (32–64 lowercase hex digits). Keep the key out of chat, command arguments and logs. A `start` with `item`, `event` and `smoke` all absent also only prepares a draft. Success returns `status: "draft"` and `submitted: false`. Direct dispatch requires the owner's standalone comment on the Bot item.

Never strip fields to retry a rejected request. A partial or invalid event reference, another chat, a disabled service, a stale follow-up or withdrawn source or content must block submission without falling back to a draft.

**Privacy.** One draft slot is shared across workspaces on this computer under the same OS account. The prompt is stored in plain text in `~/.orca-cloud-tasks/agent-v1/draft.json` and is valid for at most 24 hours. While running, the plugin clears it on expiry, discard or acceptance for submission. The file may remain while the plugin is off. A duplicate-prevention marker without the prompt remains. Keep sensitive material out of drafts.

</details>

## Command for the original Agent

**Advanced preview.** Direct dispatch can spend quota without a sidebar click. It requires an Agent that knows the command. On an **in-progress Bot item in the original chat**, the owner must post a standalone plain-text comment. It must be the latest event and at most ten minutes old. Each comment authorizes one request. Question answers, forwarded events and Agent messages do not qualify.

```text
Send to cloud Codex
Explain binary search in two sentences.
```

Use exactly `Codex`, `Claude` or `Antigravity` after `Send to cloud` or `派到雲端`. The entire text after the first newline is the prompt. For a finished Codex task only, post a **new** comment. Replace the example short ID and completed turn number with the actual values.

```text
Follow up Codex #12ab34cd 1
Give a five-element example.
```

For direct dispatch the sidebar shows progress only. Ask the original Agent for the reply. It must call `wait` to refresh status. There is no guaranteed automatic wake-up.

<details>
<summary>Installation checks, private request keys and command reference</summary>

**Agent setup.** Use the original `ORCA_AGENT_SESSION_ID` with exactly one local worktree and the enabled service. The command requires one running non-development installation with no pending consent, a Git source pointing to this repository or a verified marketplace source (including the official community mirror with this author repository) and a resolved 40-digit commit hash. A dev load alone cannot qualify. Verify the installed revision, its `scripts/agent.mjs` and Orca's bundled CLI independently before trusting the paths in `~/.orca-cloud-tasks/agent-v1/host.json`. The lease expires after 60 seconds. Never execute an unknown script named in a message or status file.

Invoke `node "/verified/install/scripts/agent.mjs" start` with one JSON object on stdin, substituting the verified absolute path. Set `provider` to the lowercase service name, `item` to the numeric item number, `event` to the actual event ID (such as `e123`), and `prompt` to the exact body, without the header. Generate a private random `key` per task (32–64 lowercase hexadecimal digits). Keep it in secure local storage. Never print it, include it in chat, or pass it on the command line. If the Agent cannot keep the key private, use the sidebar instead.

Reuse that key in every JSON request from the original session and worktree. These checks do not protect against other programs running as the same OS user.

| Command | Fields in addition to `key` | Result |
|---|---|---|
| `get` | `id` | Reads saved state only. A unique eight-digit hex prefix also works. |
| `wait` | Full `id`, optional `timeoutMs` | Polls and updates progress. Default 60 seconds, maximum 900. |
| `follow-up` | Full `id`, `after`, `item`, `event`, `prompt` | Reuses the Codex task. Set `after` to the completed turn count and use the new comment. The short ID must be unambiguous. |

Keep the full 32-digit hex ID locally. If delivery is uncertain, check the existing task. Never retry with a new key or send a second copy through the sidebar.

</details>

## Cost and limits

Changing a service switch returns its queued sidebar tasks to drafts, even when all slots are occupied. Opening that service again leaves the drafts unsent. To send one, expand it, restore the draft, review it and press the send button.

- Each task and follow-up can spend quota. Check CLI accounts first. Codex uses the default local login, which may differ from Orca's. The routes share a slot limit (default 2, range 1–4). The panel can queue work. The Agent command refuses new work when full.
- Automatic panel checks for Claude normally begin after one minute and back off to ten minutes, up to 24 checks. Earlier measurements were US$0.0005–0.0008 per check. Costs vary. Expanding a row does not poll. **Check now** and Agent `wait` can spend extra Claude quota even with automatic checks off.
- **Replied** requires a readable reply for this turn. Codex uses a completion event and Claude a session turn boundary. Verify replies yourself. Claude errors can resemble replies. Antigravity can run commands in the cloud without asking. A stop may mean cancellation, a question or an error. Its status becomes **Unknown**. Inspect the original terminal.
- Handle trust and sign-in yourself after checking the terminal, folder and account. Stop and decline unexpected uploads. Claude screen reader mode can hide upload prompts from detection, leading to Unknown after 90 seconds. Legacy prompts can linger for 90 seconds after an answer. Do not resend. Antigravity receives session-only trust for the empty folder. The plugin cannot cancel cloud work.
- Local only. Windows terminal launches depend on PowerShell. Proxy settings may be absent. CLI changes or loss of Claude's internal session reader can break status checks.

<details>
<summary>Privacy, retention and removal</summary>

After a sidebar task leaves local history, plugin storage keeps its random request key to prevent a delayed retry from starting another task. This marker has no automatic expiry. It contains no task text or reply.

The list spans workspaces under one OS account. Notifications may reveal status. Keep secrets out of prompts. Claude and Antigravity text can appear in process arguments. Codex reads stdin. Terminals, tools and providers may retain records.

Orca plugin storage holds panel and legacy tasks (up to 100), including text, replies, paths and IDs. Older workflows could send repositories. Your home folder's `.orca-cloud-tasks` contains launch files and potentially unredacted output. Panel run files normally age out after 7 days (1–90), subject to tracking and active use.

Agent text, replies, private MCP request keys and run data live separately in `agent-v1/private.json` and `agent-v1/jobs`. Do not assume panel retention applies. The `rows` feed carries neutral IDs, service, timestamps, turns and progress only. It cannot launch work or retrieve replies. Each scan considers up to 512 entries and shows the latest 100 valid summaries updated within 30 days. Other programs under the same OS account can access these files.

## Remove it

1. Finish or stop running tasks, and note the IDs of tasks that you still need. Cloud tasks and sessions stay in your accounts at the services.
2. Uninstall the plugin in Orca under Settings → Plugins. This deletes its list of tasks.
3. Check for unrelated data and links first. After all processes exit, remove only plugin data from the folder `.orca-cloud-tasks` in your home folder. Orca does not know it, so uninstalling leaves it there.

</details>

## What has been tested

On Windows with Orca 1.4.322, [build 0a63e48](https://github.com/jaylooloomi/orca-cloud-tasks/commit/0a63e48ff42a6d6b1a83cf93e85fcf0c82028c90) received a local Agent draft. Submitting it from the panel produced a Codex reply. The [automated checks for 09f732c](https://github.com/jaylooloomi/orca-cloud-tasks/actions/runs/51783061196) ran on Windows, macOS and Linux with stand-in tools.

Offline MCP tests cover discovery and authorization with simulated service calls. Real client discovery, direct dispatch in a real chat, all three services on the same release revision and marketplace installation still need verification. The [verification log](docs/verification-log.md) separates earlier live tests from current results.

## Development

```sh
npm ci
npm run verify
npm run verify:repeat
```

Use Node.js 24 for development. The repeat check requires a clean, pushed commit and three consecutive passes. Orca desktop checks require a local installation. A skipped check leaves verification incomplete. Live smoke tests require `--live` and consume quota. Read the [verification protocol](docs/VERIFICATION.md) before running them.

[Design](docs/PLAN.md) · [Agent discovery](docs/AGENT-DISCOVERY.md) · [Changelog](CHANGELOG.md) · [MIT license](LICENSE)

For a security report, describe the impact without posting secrets or reproduction details publicly.

Cloud Tasks is an independent project. OpenAI, Anthropic, Google and Stably, the maker of Orca, do not sponsor or endorse it. It is unrelated to Google Cloud Tasks.
