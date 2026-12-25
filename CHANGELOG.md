# Changelog

## 1.0.0 (2026-12-26 candidate)

- Contribute seven local MCP tools and provide an optional [Agent skill](skills/orca-cloud-tasks/SKILL.md). Verify the installed tree and the authorized scope at use time. Recognize the official community mirror when the catalog identifies this repository. Installed-client coverage is pending.

- Send text to Codex, Claude or Antigravity from the English or Traditional Chinese sidebar. **Send to cloud** submits directly. New tasks use a dedicated empty directory without attaching a project or selecting a Codex environment.
- A verified local installation can accept one sidebar draft per OS account via `draft` or a non-smoke `start` omitting both item and event. Only your **Send to cloud** press submits the visible service and text. Drafts are plain text, valid for up to 24 hours.
- Ask for a reply in the original chat with `returnToChat`. Check the sharing code before sending. The new `cloud_result` tool waits for the first response in the same session and workspace. Sidebar-only drafts and follow-ups stay private. See the [limits for each service](README.md#let-the-agent-fill-the-sidebar).
- Direct Agent dispatch requires a verified non-development install and an in-progress Bot item in the same chat. Each launch or Codex follow-up needs a fresh standalone owner comment in the [exact format](README.md#command-for-the-original-agent), still the latest event and at most ten minutes old. Answers and forwards do not qualify. Discovery alone never authorizes dispatch.
- For manual CLI dispatch, keep a private random key per task (32–64 lowercase hex digits) out of chat. Reuse it for get, wait and follow-up. The original Agent polls with wait and returns results to the original chat. Both routes share a concurrency limit.
- Expand panel tasks for available actions and current replies. Eligible Codex follow-ups reuse the task. Agent rows share neutral progress across workspaces without granting access to private results.
- Track status in the sidebar, status bar and notifications. A stopped Antigravity task remains unknown. Handle trust and login prompts personally. Claude checks may spend quota.
- [Verification log](docs/verification-log.md) covers offline checks and the development panel. Live validation of both routes and catalog installation remain pending.
