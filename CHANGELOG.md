# Changelog

## 1.0.0 (unreleased)

- Send text to Codex, Claude or Antigravity from the English or Traditional Chinese sidebar. **Send to cloud** submits directly. New tasks use a dedicated empty directory without attaching a project or selecting a Codex environment.
- An authorized Agent in the original local Orca chat can invoke the bundled Node.js 22.18+ command for an explicit cloud request. It must check progress and return the result in that chat. No automatic MCP dispatch or chat monitoring.
- Expand panel tasks for available actions and current replies. Eligible Codex follow-ups reuse the task. Agent rows share neutral progress across workspaces without granting access to private results.
- Track status in the sidebar, status bar and notifications. A stopped Antigravity task remains unknown. Handle trust and login prompts personally. Claude checks may spend quota.
- [Verification log](docs/verification-log.md) covers offline checks and the development panel. Live validation of both routes and catalog installation remain pending.
