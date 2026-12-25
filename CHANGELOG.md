# Changelog

## 1.0.0 (unreleased)

- Send text to Codex, Claude or Antigravity from the English or Traditional Chinese sidebar. **Send to cloud** submits directly. New tasks use a dedicated empty directory without attaching a project or selecting a Codex environment.
- The local Agent command requires a verified non-development install and an in-progress Bot item in the same chat. Each launch or Codex follow-up needs a fresh standalone owner comment in the [exact format](README.md#command-for-the-original-agent), still the latest event and at most ten minutes old. Answers and forwards do not qualify. No automatic chat or MCP dispatch.
- Keep a private random key per task (32–64 lowercase hex digits) out of chat. Reuse it for get, wait and follow-up. The original Agent polls with wait and returns results to the original chat. Both routes share a concurrency limit.
- Expand panel tasks for available actions and current replies. Eligible Codex follow-ups reuse the task. Agent rows share neutral progress across workspaces without granting access to private results.
- Track status in the sidebar, status bar and notifications. A stopped Antigravity task remains unknown. Handle trust and login prompts personally. Claude checks may spend quota.
- [Verification log](docs/verification-log.md) covers offline checks and the development panel. Live validation of both routes and catalog installation remain pending.
