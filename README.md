# Cloud Tasks for Orca (unofficial)

Send tasks to the **Claude**, **Codex** and **Antigravity** cloud agents from Orca, and follow them in one panel.

> **Unofficial.** This project is not affiliated with, endorsed by, or supported by Anthropic, OpenAI, Google or Stably. Each service is used through its own official command-line tool, with your own account. Using it can use quota on that account.

## Status: under development (v0.1.0, not released)

| Area | State | Evidence |
|---|---|---|
| Codex: send, track, reply, restart without resend | Provider tested with a fake CLI; one live cloud run passed (provider level, not Orca) | [docs/verification-log.md](docs/verification-log.md) |
| Codex follow-up (second turn) | Tested with a fake CLI; **not tested live** | — |
| Claude: start in an Orca terminal | Live start tested once (link shown). Completion is **not** visible, so status stays `unknown` with the link | verification log |
| Antigravity: start in an Orca terminal | Live run tested once. Completion is **not** reliably visible, so status stays `unknown` or `running` | verification log |
| Panel and notifications inside Orca | **Not yet tested in Orca** (needs an approved plugin load) | — |
| MCP tools for agents | **Removed from v1.0**: see [docs/PLAN.md §10.1](docs/PLAN.md) | — |

A task is only shown as `done` when the vendor signal says so. Claude and Antigravity do not have a verified completion signal yet, so they never show `done` in this version.

## Requirements

- Orca, and the CLI of each service you use (`codex`, `claude`, `agy`), signed in by you. This plugin never asks for or stores tokens.
- **Node.js on PATH** for Claude and Antigravity: their terminal launch uses `node`.
- Windows is the only platform tested live so far. macOS and Linux run the unit tests in CI only.

## Safety

- Task text is never placed on a shell command line. Codex reads it from stdin; Claude and Antigravity read it from a one-time file.
- Confirmation is required before anything is sent, and the panel says which service it goes to and that it uses quota.
- Trust, sign-in, payment and terms prompts are shown to you; the plugin never answers them.
- Cloud replies are shown as plain text.
- Codex output and launch files are stored under your home folder in `.orca-cloud-tasks/`, outside this repository.

## Development

```sh
npm install
npm run verify   # L1: typecheck, unit tests, secret and personal-path scan, permission check, Orca checks
```

`npm run verify` prints `SKIPPED` for the Orca checks when the Orca CLI is not installed. A skipped check is not a pass.

`npm run smoke -- --provider codex` runs one real Codex cloud task (it uses quota). See [docs/VERIFICATION.md](docs/VERIFICATION.md).

Plans and decisions: [docs/PLAN.md](docs/PLAN.md). Verification process: [docs/VERIFICATION.md](docs/VERIFICATION.md).

## License

MIT. See [LICENSE](LICENSE).
