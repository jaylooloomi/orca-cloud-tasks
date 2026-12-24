# Changelog

## 1.0.0 (unreleased)

First version.

- Send tasks to the cloud agents of Codex, Claude and Antigravity from one panel. A task is a draft until you confirm it. The draft says where it goes, what it gets of your code and whose quota it uses, and for Codex and Antigravity what the agent may do.
- Follow the tasks in the panel and in the status bar, with notifications. A task is shown as finished only on explicit evidence from the service: Codex's own event, or the record of the Claude session. Antigravity never says that a turn is finished. When it stops, its task becomes *Unknown*, with the note that it has stopped and that you should open the terminal to see whether it is finished.
- Follow up on a Codex task in the panel, open a Claude session in the browser, and open the terminal of an Antigravity conversation, also again after it has ended.
- When a tool waits for you, for example with Claude's question whether it may upload the repository, the panel and a notification say so, and you answer in its terminal.
- Up to four tasks run at once; more wait in a queue.
- Nothing is sent twice: not after a double press, a restart or a crash. When it is not known whether a task was sent, the panel says so.
- Settings for the services, the Codex environment, automatic Claude checks, notifications, the number of tasks at once, and how long local files are kept.
- English and Traditional Chinese.
