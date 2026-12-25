# Changelog

## 1.1.1 (2026-12-26)

- Fix Antigravity calls on Windows. Orca’s launcher passes the bare name `orca` in `ORCA_CLI_COMMAND`, which made every MCP call fail with `unverified_install`. The plugin now uses the CLI path in its own lease for that bare name, with the same checks as before. Stand-in tests cover it; a live Antigravity run after this release is still pending.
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
