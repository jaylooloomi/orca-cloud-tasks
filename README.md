# Cloud Tasks for Orca (unofficial)

[繁體中文](README.zh-TW.md)

![Three task cards for Codex, Claude and Antigravity, marked Turn finished, Running and Needs you](images/cover.png)

Send a task to the cloud agent of **Codex**, **Claude** or **Antigravity** from [Orca](https://orca.dev), and follow all of them in one panel.

> **Unofficial.** This project is not affiliated with, endorsed by or supported by OpenAI, Anthropic, Google or Stably. It runs the command-line tools of these services that you have installed and signed in to. Tasks use the quota of your own accounts.

What has been tested, and what has not, is listed [below](#what-has-been-tested).

## What it does

1. Open the **Cloud Tasks** panel in Orca's right sidebar. Choose a service and a workspace, and write a task. This makes a draft.
2. The draft says where the task goes, what it gets of your code, what it may do and whose quota it uses. Nothing is sent before you press **Confirm and send**.
3. The panel follows the task. The status bar shows how many are running, and Orca notifies you when a turn finishes, fails, stops or needs you.

| Status | Meaning |
|---|---|
| Draft, Queued | Nothing was sent. Queued tasks start when a slot is free: 2 tasks run at once, and you can set 1 to 4. |
| Starting, Running | The tool is starting, or the service says that it is working. |
| Needs you | The tool or the agent waits for you. Answer in the terminal or in the browser. |
| Turn finished | Codex or Claude reported the end of this turn. That does not say that the work is right: read the reply. An Antigravity task never gets this status. |
| Failed | Nothing was sent, or the service itself reported a failure. The reason is shown. |
| Unknown | The plugin cannot tell. It says why, and where to look. |

Two rules hold for every service. Without explicit evidence a task is never shown as finished. And a task that may have been sent is never sent again by itself.

The plugin never answers questions about trust, sign-in, payment or terms.

## The three services

| | Codex | Claude | Antigravity |
|---|---|---|---|
| Runs | in the background | in an Orca terminal, until the cloud session exists | in an Orca terminal that stays open |
| Gets of your code | nothing from this computer. With a cloud environment: the repositories of that environment, not your workspace | your repository. Claude Code clones it from GitHub, without what you have not pushed. Or it uploads it from this computer: the history of all branches, and uncommitted changes to tracked files. Without a Git repository the session starts empty | nothing |
| Account | the default Codex login of this computer (`~/.codex`), not the one that is selected in Orca | the one that is selected in Orca when the task starts | the one that `agy` is signed in to |
| End of a turn is read from | the tool's own event `turn.completed` | the row for the end of a turn in the session's record, read with Claude Code's session reader | nothing. The tool only says that it has stopped, and it does so after an error, a cancel or a question too. The task becomes **Unknown**, and you look in its terminal |
| To go on | **Follow up** in the panel | in the browser | in its terminal |
| Where to see it | at Codex, by the id that the panel shows. There is no link, because no address could be verified | **Open in browser** | **Open terminal** |

- **Codex is read-only without an environment.** It can answer, but it cannot change files. To let it, create a cloud environment at Codex and put its id into the setting *Codex environment id*. It is used for every new Codex task. The draft shows which of the two applies.
- **Antigravity's remote agents run commands in the cloud without asking.** To see a plan first, set *Agent Mode* to plan in Antigravity (`/config`).
- A text that Antigravity would run as a command on this computer (it starts with `/` or `!`) is refused, and so is a text that Claude would open as an existing session.

## Requirements

- Orca 1.4.320 or newer, the desktop app
- [Node.js](https://nodejs.org) on `PATH`, for all three services
- For each service that you want to use, its command-line tool: `codex`, `claude` or `agy` (on Windows 1.6.2 or newer). Start it once yourself, sign in, and finish its first questions. Claude needs a claude.ai sign-in: its cloud sessions refuse an API key.

Services that you do not use can be turned off in the settings of the plugin.

## Install

In Orca, open **Settings → Plugins**, look for *Cloud Tasks* in the community catalog and press **Install**. If it is not listed there, run this in a terminal:

```sh
orca plugin install jaylooloomi/orca-cloud-tasks
```

Orca then lists the access that the plugin asks for, and runs nothing before you approve it. The plugin needs full access, because it starts the command-line tools of the services: it runs with the rights of your user account. These are its permissions:

| Permission | Used for |
|---|---|
| `storage:own`, `settings:own` | its own task list and its own settings |
| `workspace:read` | the list of workspaces to choose from |
| `terminal:send` | opening a terminal for a Claude or Antigravity task, with one fixed command. The plugin types nothing into terminals |
| `terminal:read` | reading the terminals that it opened |
| `workspace:write` | showing such a terminal when you ask for it, and nothing else |
| `notifications:show` | notifications. Those about tasks can be turned off |

## Cost

- Every task and every follow-up uses the quota of your account with that service.
- **Following a Claude task uses a little more.** Each check starts Claude Code once, with its smallest model. Measured: $0.0005 to $0.0008 and 4 to 6 seconds, as reported by the tool. The first check comes after 1 minute, and the gaps grow to 10 minutes. There are at most 24 automatic checks per task, which is a little over three hours. If a session cannot be read, they come about every hour instead. After an update of Claude Code, one check can start it twice.
- **Check now** is one more check each time. To have only those, turn off the setting *Check Claude sessions automatically*.
- Following Codex and Antigravity costs nothing. Opening an Antigravity conversation again sends nothing.

## Privacy and stored data

- No telemetry. The plugin itself connects to nothing; only the tools of the services do. It never reads, asks for or stores tokens.
- **Do not put secrets in a task.** Codex gets the text on standard input. Claude and Antigravity only accept it as a command-line argument. It is passed without a shell, but other programs on this computer can see it in the process list, for Antigravity as long as its terminal is open.
- **In Orca's plugin storage** on this computer: up to 100 tasks with their full text, the last reply (up to 20,000 characters), the workspace path and the ids. They stay until you remove the task or uninstall the plugin. When the list is full, the tasks that finished or failed first make room for new ones. Unknown ones are never dropped.
- **In the folder `.orca-cloud-tasks`** of your home folder: launch files and the output of the tools, which holds the replies of Codex. They are deleted when you remove the task, or 7 days after it has ended (1 to 90 can be set). While the plugin is turned off, nothing is deleted.
- What a tool shows on its screen or as an error is kept without e-mail addresses, tokens and the name of your home folder. Replies of Codex and Claude are kept as received.
- Antigravity's status data also holds your e-mail address. The plugin records only the state, the conversation id, and whether the tool waits for a permission.
- The plugin does not change the settings of the tools. Codex, Antigravity and the checks start in an empty folder of the plugin, not in your project. Antigravity is told to trust that one folder, for that session only. Codex is started with `--skip-git-repo-check`, because the folder is not a Git repository.
- A check of a Claude session may use a single tool, the session reader. It runs without your settings, hooks, plugins and servers, and with a short fixed list of environment variables. If you have turned off Claude Code's own telemetry with such a variable, that does not reach the checks.

## Known limits

- **The plugin cannot stop a cloud task.** *Remove* deletes only what is on this computer. Stop a Claude task in the browser and an Antigravity task in its terminal. A Codex task can be neither opened nor stopped from the panel: look for its id at Codex.
- Tasks start on this computer. Workspaces on SSH hosts and in WSL are not offered.
- *Turn finished* means for Claude that the answer of this turn has ended. Work that it left running in the background may go on.
- A last message of Claude that begins exactly like an error of Claude Code is shown as *Unknown*, with its text. So is a turn that ended without an answer, after a second look.
- *Antigravity has stopped* can come while its subagents or background tasks still run. A waiting task may then start.
- An Antigravity task can be followed only while its terminal is open. Its conversation can be opened again only if you left it with `/exit`, because the tool prints the needed id at that moment. Do not switch to another conversation in that terminal: the plugin notices that only if the tool reports it.
- While Orca is closed, nothing is checked. A Codex turn goes on without Orca, and the plugin picks up the result later.
- A Codex tool that hangs has no time limit. Its task stays *Running* and keeps its slot until you remove it.
- If it is not known whether a Codex follow-up was sent, the panel offers no further one for that task. Go on at Codex.
- **No proxy.** Orca gives its plugins only some environment variables. Proxy settings and `CODEX_HOME` are not among them, so Codex and the checks of Claude sessions run without them. The Claude and Antigravity tools start in Orca's terminals and have what those have.
- The launcher starts outside of your project, and the tools get only the absolute folders of `PATH`. A version manager that chooses Node by folder needs a default version.
- On Windows, a Claude or Antigravity task starts through Windows PowerShell, and cannot start where a policy blocks that. A `claude` or `agy` that works only through a command shell (some `.cmd` files) is refused, because the shell would interpret characters in your text: install the tool with its own installer. A home folder with `&`, `%`, curly quotes or similar in its path is refused too. In all these cases nothing is sent.
- If the file in which Orca keeps the data of this plugin is damaged, Orca replaces it, and the list is lost.
- The titles of the settings are in English only, because Orca cannot translate them. The panel is in English and Traditional Chinese.
- **The tools change often.** This plugin depends on parts that their makers may change: `codex exec --cloud` is not in OpenAI's public command reference, and the session reader is an internal tool of Claude Code that may be missing for some accounts. If a tool prints something that the plugin does not know, the status becomes *Unknown*, never *Turn finished*.

## What has been tested

**Live, on Windows 10**, with a script that runs the plugin's own code. Orca's panel was not part of it. Each task asked for a value that had to be computed, so a reply that only repeats the task does not pass.

| Service | What has passed | On which code |
|---|---|---|
| Codex | a new task without an environment, and a follow-up to it | earlier versions, on 23 December 2026. What has changed since then was tested with stand-in tools only |
| Claude | a new task in an empty folder. An automatic check found the end of the turn | an earlier version, on 23 December 2026. The current code was not tested live yet |
| Antigravity | nothing yet. The answer came back in a run on an earlier version, but that run as a whole did not pass | — |

**Automated, with stand-in tools**, on Windows, macOS and Linux: special characters, missing tools, questions about trust and sign-in, restarts and crashes, a storage that cannot be read, a clock that jumps, faked end marks, very long output. On Windows, Orca's own checks also draw the panel.

**Not tested yet:**

- **The plugin inside Orca.** It has not been loaded there. The panel, the status bar and the notifications were only checked with Orca's test kit.
- Changing the code of a repository and opening a pull request, with any of the services
- Codex with a cloud environment, and with the few environment variables that Orca gives a plugin
- A Claude session that was stopped, has failed or has reached a limit. How the tool marks these is known only from its program.
- A computer that really goes to sleep while a task runs
- Live tasks on macOS and Linux, and PowerShell 7

Versions: Orca 1.4.320, Codex CLI 0.179.0, Claude Code 2.1.357, Antigravity CLI 1.6.3, Node.js 24.13.0, on Windows 10. Every live run and its evidence is in [docs/verification-log.md](docs/verification-log.md) (Traditional Chinese).

## Remove it

1. Finish or stop running tasks, and note the ids of tasks that you still need. Cloud tasks and sessions stay in your accounts at the services.
2. Uninstall the plugin in Orca under Settings → Plugins. This deletes its list of tasks.
3. Delete the folder `.orca-cloud-tasks` in your home folder. Orca does not know it, so uninstalling leaves it there.

## Development

```sh
npm install
npm run verify                              # all checks: types, tests, Orca's checks, search for private data
npm run verify:repeat                       # three times, on one unchanged and pushed commit
npm run smoke -- --live --provider codex    # one real task; USES QUOTA. Also: claude, antigravity
```

A check or a test that cannot run, such as Orca's checks where Orca is not installed, is listed as `SKIPPED`, and the last line then says `NOT FULLY VERIFIED`. That is not a pass.

The tests use stand-in tools and cannot start the installed ones: a tool found outside the test's own folder is refused. Only the smoke test starts real tools, and only with `--live`. For Claude and Antigravity run it in a workspace that is open in Orca.

Design and decisions: [docs/PLAN.md](docs/PLAN.md). How it is verified: [docs/VERIFICATION.md](docs/VERIFICATION.md). Both are in Traditional Chinese. Changes: [CHANGELOG.md](CHANGELOG.md).

## License

[MIT](LICENSE)
