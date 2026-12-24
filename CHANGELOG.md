# Changelog

## 1.0.0

First version.

- Send tasks to the cloud agents of Codex, Claude and Antigravity from one panel. A task is a draft until you confirm it. The draft says where it goes, what it gets of your code, what it may do and whose quota it uses.
- Follow the tasks in the panel and in the status bar, with notifications. A task is shown as finished only on explicit evidence from the service: Codex's own event, or the record of the Claude session. Antigravity does not say when a turn is finished, so its tasks are shown as stopped, and you look in the terminal.
- Follow up on a Codex task in the panel, open a Claude session in the browser, and open the terminal of an Antigravity conversation, also again after it has ended.
- Up to four tasks run at once; more wait in a queue.
- Nothing is sent twice: not after a double press, a restart or a crash. When it is not known whether a task was sent, the panel says so.
- Settings for the services, the Codex environment, automatic Claude checks, notifications, the number of tasks at once, and how long local files are kept.
- English and Traditional Chinese.
