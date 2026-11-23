# Official Anthropic features for running, monitoring and controlling many Claude Code sessions (including on remote machines), as of 2026-11-22

Baseline used for every claim: Claude Code CLI v2.1.330 (npm `latest`, published 2026-11-20; npm `stable` tag is 2.1.323) and Claude Desktop v6.28899.6 (2026-11-20, bundles Claude Code 2.1.330). The Claude Code CHANGELOG has no dates, so CLI release dates below come from the npm registry publish times for each version ([npm registry](https://registry.npmjs.org/@anthropic-ai/claude-code)). Desktop release dates come from the official [Claude Desktop changelog](https://claude.com/docs/cowork/claude-desktop-changelog). That changelog only goes back to v1.11187.4 (2026-06-05).

## 1. Claude Code in the Claude desktop app: parallel sessions, status, notifications, and SSH sessions from a Windows 11 client

### Takeaway
The Code tab of the Claude desktop app (Windows x64/ARM64 and macOS, with Linux in beta) runs many parallel sessions in one sidebar. Each session can run over SSH on a remote Linux, macOS or Windows machine, and Windows clients are supported. The app sends an OS notification when a session finishes. Since Desktop v2.31226.0 (2026-10-08), an SSH task keeps running on the server while the app is disconnected, but with a Claude-account sign-in the task can stop within minutes of disconnecting when its token expires. This is the closest official single-window GUI to the user's setup. It does not show or adopt sessions started in the VS Code extension or the CLI.

### Cited Findings
**Platforms, parallel sessions and status**
- In the desktop app, Claude Code is the **Code** tab. Downloads exist for macOS (universal), Windows x64 and Windows ARM64, and Linux (beta, apt/.deb for Ubuntu/Debian). — [Desktop docs](https://code.claude.com/docs/en/desktop)
- Each conversation is a session with its own chat history and project folder. "The sidebar lists your sessions and lets you run several in parallel." — [Desktop docs](https://code.claude.com/docs/en/desktop)
- **Ctrl+N** (Windows) starts a new parallel session and **Ctrl+Tab** / **Ctrl+Shift+Tab** switch between sessions. **Alt**+click opens a second session in split view and **Ctrl**+click opens it in its own window. — [Desktop: Work in parallel with sessions](https://code.claude.com/docs/en/desktop#work-in-parallel-with-sessions)
- A **Worktree** toggle runs a session in its own git worktree, stored by default in `<project-root>/.claude/worktrees/`. For SSH sessions you can set a **Worktree folder** on the connection. — [Desktop: Run a session in its own worktree](https://code.claude.com/docs/en/desktop#run-a-session-in-its-own-worktree)
- The redesign published 2026-04-14 says: "The new sidebar puts every active and recent session in one place." You can filter sessions by status, project or environment, or group them by project. Sessions auto-archive when their PR merges or closes. The redesign is available on Pro, Max, Ultra, Team and Enterprise plans and via the Claude API. — [Claude blog: Desktop redesign (2026-04-14)](https://claude.com/blog/claude-code-desktop-redesign)
- The current docs have a "Group and sort" menu in the sidebar and an Archived tab. — [Desktop: Organize and find sessions](https://code.claude.com/docs/en/desktop#organize-and-find-sessions)
- "The desktop app sends an OS notification when a Code session finishes a task and you aren't currently viewing that session." Sessions that belong to a Project get the Project's notifications instead. — [Desktop: Get notified when a session finishes](https://code.claude.com/docs/en/desktop#get-notified-when-a-session-finishes)
- Claude can list your other Code-tab sessions, read what each has been doing, message them, and rename or archive them. Example prompt: "which session touched the auth refactor?" This surface only sees sessions the desktop app runs itself (local, SSH and WSL). "Claude doesn't see cloud sessions, or sessions you started from the terminal CLI or the VS Code extension." By default it sees the 20 most recently active sessions. — [Desktop: Work across sessions](https://code.claude.com/docs/en/desktop#work-across-sessions)
- Feature comparison: for multiple sessions, the CLI uses "Separate terminals" and Desktop uses "Sidebar tabs". Agent teams are not available in Desktop. — [Desktop: Feature comparison](https://code.claude.com/docs/en/desktop#feature-comparison)

**SSH sessions (remote machines)**
- "SSH sessions let you run Claude Code on a remote machine while using the desktop app as your interface."
  - You add a connection under **New environment > SSH**.
  - Fields: SSH host (`user@hostname` or a host from `~/.ssh/config`), port, optional key, and a Worktree folder.
  - The machine and folder are saved together as a reusable "saved environment".
  - "The remote machine can run Linux, macOS, or Windows. Desktop installs Claude Code on the remote machine automatically the first time you connect."
  - SSH sessions support permission modes, connectors, plugins and MCP servers.
  - Source: [Desktop: SSH sessions](https://code.claude.com/docs/en/desktop#ssh-sessions)
- Requirements for a Linux remote machine:
  - x86_64 or arm64, with glibc 2.17+ or musl.
  - The SSH server must offer the SFTP subsystem.
  - The helper and Claude Code install under `~/.claude/remote/`. That folder cannot be mounted `noexec` and needs about 1 GB per user.
  - A shell that runs commands sent over SSH, and network access to Anthropic.
  - Servers with `MaxSessions 1` need workarounds.
  - Source: [Desktop: Remote machine requirements](https://code.claude.com/docs/en/desktop#remote-machine-requirements-for-ssh-sessions)
- On the remote machine, Desktop runs a helper and Claude Code under `~/.claude/remote/` (`srv/`, `ccd-cli/`, `run/` with a mode-600 `rpc.sock`, `plugins/`). You can list them with `pgrep -fl "$HOME/.claude/remote/"`. — [Desktop: Files and processes on the remote machine](https://code.claude.com/docs/en/desktop#files-and-processes-on-the-remote-machine)
- SSH predates the April 2026 redesign:
  - The redesign post says "SSH support now extends to Mac alongside Linux". — [Desktop redesign blog](https://claude.com/blog/claude-code-desktop-redesign)
  - A Desktop changelog fix in v1.12603.1 (2026-06-11) refers to "remotes first set up by early-2026 versions of the app". — [Desktop changelog](https://claude.com/docs/cowork/claude-desktop-changelog)
- Windows remote *hosts* need Desktop v2.31226.0 or later, and the docs say they "get less testing than Linux ones". — [Desktop: Windows remote machines](https://code.claude.com/docs/en/desktop#windows-remote-machines)
- Admins can pre-configure SSH connections (`sshConfigs`) and restrict hosts (`sshHostAllowlist`) through managed settings. — [Desktop docs](https://code.claude.com/docs/en/desktop)

**Windows 11 as the client**
- Desktop reads `%USERPROFILE%\.ssh\config` when it connects through the OpenSSH client. With a Claude account this requires:
  - Microsoft's OpenSSH 9.4 or later.
  - Desktop installed from the download buttons on the docs page: "Desktop from the Microsoft Store doesn't connect through the OpenSSH client".
  - Source: [Desktop: Use your SSH configuration](https://code.claude.com/docs/en/desktop#use-your-ssh-configuration)
- Without a qualifying OpenSSH client, Desktop on Windows falls back to its built-in SSH client. That client ignores `CertificateFile`, fails if the host entry uses `ProxyJump`, and cannot connect to servers set to `MaxSessions 1`. — [Desktop: Use your SSH configuration](https://code.claude.com/docs/en/desktop#use-your-ssh-configuration); [Desktop: Remote machine requirements](https://code.claude.com/docs/en/desktop#remote-machine-requirements-for-ssh-sessions)
- Desktop v4.16336.0 (2026-11-03): "Changed which program opens SSH connections from Windows over OpenSSH, now the default: `ssh.exe`". Each connection signs in at least twice. — [Desktop changelog](https://claude.com/docs/cowork/claude-desktop-changelog)
- Earlier Windows-client SSH fixes show Windows clients were already connecting over SSH in September 2026, for example v2.7032.0 (2026-09-22): "Fixed SSH connections on some Windows computers failing with 'spawn EPERM'…". — [Desktop changelog](https://claude.com/docs/cowork/claude-desktop-changelog)

**Keeping work alive and limitations**
- Desktop v2.110.0 (2026-09-15): "Changed SSH and WSL sessions to keep running when left idle in the background instead of being stopped." — [Desktop changelog](https://claude.com/docs/cowork/claude-desktop-changelog)
- "Keep a task running while Desktop is disconnected":
  - Claude Code runs on the remote under a background helper, so the task does not need the SSH connection.
  - This requires Desktop v2.31226.0, dated 2026-10-08 in the [Desktop changelog](https://claude.com/docs/cowork/claude-desktop-changelog).
  - Warning from the docs: "If you sign in to Desktop with a Claude account, don't count on a task to run overnight… the task's sign-in can expire after you disconnect… it can be only a few minutes."
  - Source: [Desktop: Keep a task running while Desktop is disconnected](https://code.claude.com/docs/en/desktop#keep-a-task-running-while-desktop-is-disconnected)
- On Windows with Desktop before v3.1623.0 (2026-10-20), you do not get a running SSH task back after Desktop quits or restarts. — [Desktop docs](https://code.claude.com/docs/en/desktop#keep-a-task-running-while-desktop-is-disconnected); [Desktop changelog](https://claude.com/docs/cowork/claude-desktop-changelog)
- Limits while disconnected:
  - On Linux, systemd-logind `KillUserProcesses=yes` and `StopIdleSessionSec` can end tasks.
  - In worktree sessions, edits can wait about 30 seconds and then fail. Edits can keep working on Linux and macOS remotes.
  - Desktop-provided connectors fail.
  - The helper stops if Desktop doesn't connect for 30 days.
  - Source: [Desktop docs](https://code.claude.com/docs/en/desktop#keep-a-task-running-while-desktop-is-disconnected)
- Interop limits:
  - You can't move SSH or WSL sessions to the cloud with **Open in > Cloud**. — [Desktop: Continue in another surface](https://code.claude.com/docs/en/desktop#continue-in-another-surface)
  - `/resume` (to pick up a CLI session) "is available in local sessions, not in SSH, WSL, or cloud sessions." — [Desktop: Coming from the CLI](https://code.claude.com/docs/en/desktop#coming-from-the-cli)
- Remote Control from Desktop: you can connect a local session with its **Remote Control** switch or `/remote-control`. New sessions auto-connect while **Connect new sessions to Remote Control** is on. — [Desktop: Control which sessions appear on your other devices](https://code.claude.com/docs/en/desktop#control-which-sessions-appear-on-your-other-devices)
- Dispatch:
  - Dispatch is a Cowork conversation you message from the phone. It can spawn Code sessions on the desktop and sends a push notification when that session finishes or needs approval.
  - "Dispatch isn't available to new users."
  - It requires Pro, Max or Ultra and is not available on Team or Enterprise.
  - Source: [Desktop: Sessions from Dispatch](https://code.claude.com/docs/en/desktop#sessions-from-dispatch)
- WSL 2 sessions are also possible on Windows, with parallel sessions and worktrees supported. They run inside a local WSL distribution, not on a remote server. — [Desktop in WSL](https://code.claude.com/docs/en/desktop-wsl)

### Inferences
- For 3 Linux servers × 3 sessions, the user can create 3 saved SSH environments (one per server and repo folder) and run 3 sessions in each. That puts all 9 sessions in one Windows app, which can replace the three VS Code Remote-SSH windows.
- Sessions in Desktop are started and run by Desktop's own Claude Code install on the server (`~/.claude/remote/ccd-cli/`). Existing VS Code-extension conversations will therefore not appear in the Desktop sidebar. Moving to Desktop means starting new sessions there (inferred from the "Work across sessions" scope statement and the files layout).
- On Windows 11, installing Microsoft OpenSSH ≥ 9.4 and the direct-download Desktop (not the Microsoft Store build) avoids the built-in client's limits (no `ProxyJump`, no `MaxSessions 1`).

### Gaps
- No source states when Windows clients first got Desktop SSH sessions. The Desktop changelog only starts at 2026-06-05, and the April 2026 blog mentions only Mac and Linux.
- The docs don't say whether Desktop sends an OS notification when a non-Project session *needs input* (a permission prompt or question). They only document "finishes a task". The docs do suggest a `Notification` hook with the `permission_prompt` matcher for SSH tasks left waiting.
- The docs don't say explicitly whether an **SSH** session in Desktop can be connected to Remote Control (and so appear on claude.ai/code or the phone). The Remote Control section talks about "local" sessions.
- Not documented: whether Desktop SSH transcripts are stored in the server's `~/.claude/projects/` and can be resumed with `claude --resume` on the server.

## 2. Remote Control: how it works, plans, remote Linux servers (terminal or VS Code Remote-SSH), concurrency, process lifetime, push notifications

### Takeaway
Remote Control makes Claude Code sessions running on your own machines, including headless Linux servers, visible and drivable from claude.ai/code in any browser and from the Claude iOS/Android app, using outbound HTTPS only.
- **When:** added in CLI v2.1.51 (2026-02-23) and widened in v2.1.58 (2026-02-25). It launched as a research preview. The current docs carry no preview label, but I found no explicit GA announcement.
- **Concurrency:** server mode (`claude remote-control`) serves many concurrent sessions per process (default capacity 32), optionally each in its own worktree. Outside server mode, each interactive process supports one remote session.
- **Notifications:** mobile push for "finished" and "needs a decision" since v2.1.110 (2026-04-15).
- **Plans:** requires a claude.ai subscription: Pro, Max or Ultra, or Team/Enterprise once an Owner enables it.
- **Process lifetime:** the `claude` process must keep running. On servers, run it under tmux or screen. Sessions hosted by the VS Code extension die with the VS Code window or Remote-SSH connection.

### Cited Findings
**How it works**
- Remote Control "connects claude.ai/code or the Claude app for iOS and Android to a Claude Code session running on your machine… Claude keeps running locally the entire time." — [Remote Control docs](https://code.claude.com/docs/en/remote-control)
- The web and mobile clients are "a window into that local session, so your computer has to stay on and the `claude` process has to keep running." — [Remote Control docs](https://code.claude.com/docs/en/remote-control)
- Messages can be sent "from your terminal, browser, and phone interchangeably". The conversation and the progress of subagents and workflows stay in sync across all connected devices. — [Remote Control docs](https://code.claude.com/docs/en/remote-control)
- Security: the local session makes only outbound HTTPS requests and never opens inbound ports. It registers with the Anthropic API, polls for work, and is routed over TLS. — [Remote Control: Connection and security](https://code.claude.com/docs/en/remote-control#connection-and-security)
- While connected, the session transcript is stored on Anthropic servers. Organizations with Zero Data Retention or the HIPAA configuration can't enable Remote Control. — [Remote Control: Connection and security](https://code.claude.com/docs/en/remote-control#connection-and-security)
- Optional "Trusted Devices" requires an enrolled device plus a sign-in no older than 18 hours, refreshed with Windows Hello, Face ID, Touch ID or a passkey. It is available on all plans and off by default. — [Remote Control: Trusted Devices](https://code.claude.com/docs/en/remote-control#trusted-devices)

**Plans and requirements**
- "Available on Pro, Max, Ultra, Team, and Enterprise plans. API keys are not supported. On Team and Enterprise, an Owner must first enable the Remote Control toggle." — [Remote Control: Requirements](https://code.claude.com/docs/en/remote-control#requirements); also [Feature availability](https://code.claude.com/docs/en/feature-availability)
- Remote Control is not available in these configurations: Bedrock, Google Cloud Agent Platform, Microsoft Foundry, an `ANTHROPIC_BASE_URL` pointing at a gateway or proxy, a Claude apps gateway, or when `CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC` or `CLAUDE_CODE_DISABLE_FEATURE_FLAGS` is set. — [Remote Control: Requirements](https://code.claude.com/docs/en/remote-control#requirements)
- Enterprise custom roles need both the cloud sessions permission and the "Claude Code remote control" permission. This was added in v2.1.310 (2026-10-23). — [Remote Control docs](https://code.claude.com/docs/en/remote-control#requirements); [CHANGELOG](https://github.com/anthropics/claude-code/blob/main/CHANGELOG.md)

**Release history**
- v2.1.51 (2026-02-23): "Added `claude remote-control` subcommand for external builds, enabling local environment serving for all users". — [CHANGELOG](https://github.com/anthropics/claude-code/blob/main/CHANGELOG.md); date from [npm registry](https://registry.npmjs.org/@anthropic-ai/claude-code)
- v2.1.58 (2026-02-25): "Expand Remote Control to more users". — [CHANGELOG](https://github.com/anthropics/claude-code/blob/main/CHANGELOG.md)
- Press coverage dated 2026-02-25 reported the launch as a research preview. Accounts differed on whether it was Max-only or Pro+Max at launch, and on whether Team/Enterprise were excluded. These are secondary sources and the plan detail is unverified. — [Help Net Security, 2026-02-25](https://www.helpnetsecurity.com/2026/02/25/anthropic-remote-control-claude-code-feature/)
- v2.1.69 (2026-03-04): "Added policy limit fetching (e.g., remote control restrictions) for Team plan OAuth users". — [CHANGELOG](https://github.com/anthropics/claude-code/blob/main/CHANGELOG.md)

**Ways to start it**
- `claude remote-control` (alias `claude rc`) runs in "server mode". The process stays in the terminal waiting for connections and shows a URL plus a QR code (press spacebar). — [Remote Control: Start a session](https://code.claude.com/docs/en/remote-control#start-a-remote-control-session)
- Server-mode flags:
  - `--spawn same-dir|worktree|session`. In `worktree` mode each on-demand session gets its own git worktree.
  - `--capacity <N>`, "Maximum number of concurrent sessions. Default is 32".
  - `--name`.
  - `--remote-control-session-name-prefix`, which defaults to the machine's hostname and produces names like `myhost-graceful-unicorn`.
  - `--permission-mode`.
  - `--settings` (v2.1.321+).
  - `-c/--continue` and `--session-id` (v2.1.200+).
  - Source: [Remote Control: Start a session](https://code.claude.com/docs/en/remote-control#start-a-remote-control-session)
- Sessions can be started on the server from the remote side: the docs mention "any session you start yourself from claude.ai/code or the Claude app" in server mode. — [Remote Control: Start a session](https://code.claude.com/docs/en/remote-control#start-a-remote-control-session)
- `claude --remote-control` / `--rc` starts a normal interactive terminal session that is also remotely available. `/remote-control` / `/rc` inside an existing session carries the conversation history over. — [Remote Control: Start a session](https://code.claude.com/docs/en/remote-control#start-a-remote-control-session)
- In the VS Code extension:
  - Type `/remote-control` or `/rc`. A Remote Control indicator appears in the prompt-box footer and the session appears in the claude.ai/code list.
  - Unlike the CLI, the VS Code command doesn't take a name or show a QR code.
  - Desktop's Code tab also supports `/remote-control`.
  - Source: [Remote Control: Start a session](https://code.claude.com/docs/en/remote-control#start-a-remote-control-session)
- Auto-connect: `/config` → **Enable Remote Control for all sessions**, or `remoteControlAtStartup: true` in user or managed settings. The VS Code extension and Desktop have equivalent toggles. The VS Code toggle was added in v2.1.203 (2026-07-07). — [Remote Control: Enable for all sessions](https://code.claude.com/docs/en/remote-control#enable-remote-control-for-all-sessions); [CHANGELOG](https://github.com/anthropics/claude-code/blob/main/CHANGELOG.md)
- "With this setting on, each interactive Claude Code process registers one remote session… To run multiple concurrent sessions from a single process, use server mode instead." — [Remote Control docs](https://code.claude.com/docs/en/remote-control#enable-remote-control-for-all-sessions)

**Connecting from other devices**
- You can open the printed URL, scan the QR code, or find the session by name at claude.ai/code or in the app's **Code** tab. "Remote Control sessions show a computer icon with a green status dot when online." — [Remote Control: Connect from another device](https://code.claude.com/docs/en/remote-control#connect-from-another-device)
- Connected devices see subagents and workflows that are running and can stop them, see a diff pane, and can change model and effort. — [Remote Control: What connected devices see](https://code.claude.com/docs/en/remote-control#what-connected-devices-see)
- Mobile and web clients offer the Manual, Accept edits, Plan and Auto permission modes. Bypass permissions can't be selected from the app. — [Claude Code on mobile](https://code.claude.com/docs/en/mobile)

**Limitations and process lifetime**
- "One remote session per interactive process: outside of server mode, each Claude Code instance supports one remote session at a time." — [Remote Control: Limitations](https://code.claude.com/docs/en/remote-control#limitations)
- "Local process must keep running: …If you close the terminal, quit the Desktop app or VS Code that runs the session on your machine… the session goes offline… If you run `claude` from a terminal on a remote machine, start it inside `tmux` or `screen` to keep the session running after you disconnect from SSH." — [Remote Control: Limitations](https://code.claude.com/docs/en/remote-control#limitations)
- If a server-mode session crashes, sending it a message from a connected device makes Claude Code serve it again, with no server restart needed (v2.1.238+). In server mode, an extended network outage makes `claude remote-control` exit after about 10 minutes. Interactive sessions keep retrying. — [Remote Control: Limitations](https://code.claude.com/docs/en/remote-control#limitations)
- After stopping the server, re-running `claude remote-control` in the same directory brings back its sessions for about 4 hours. — [Remote Control: Resume sessions](https://code.claude.com/docs/en/remote-control#resume-sessions-after-stopping-the-server)
- Terminal-only commands such as `/plugin` and `/resume` don't work from web or mobile. Many others work with arguments. — [Remote Control: Limitations](https://code.claude.com/docs/en/remote-control#limitations)
- Forking a session from the browser requires v2.1.277+. Claude Code declines the fork when "The session is hosted by the VS Code extension or another app built on the Agent SDK." — [Remote Control: Fork a session](https://code.claude.com/docs/en/remote-control#fork-a-session-from-your-browser)

**VS Code Remote-SSH specifically**
- The extension docs say that "In a window connected to WSL, an SSH host, a dev container, or another system", you edit `~/.claude/settings.json` "on that system, not on your local computer". In other words, the extension's Claude Code runs on the remote host. — [VS Code docs](https://code.claude.com/docs/en/vs-code)
- GitHub issue #97754, opened 2026-09-28, is still open and was labeled `stale` on 2026-11-22. It reports that when a Remote Tunnel or Remote-SSH client disconnects:
  - "the remote extension host exits within seconds… The Claude process… exits with it". Remote Control was enabled but no live process was left to attach to.
  - On reconnect, the session is restarted from the transcript with `--resume`. In-flight background work does not resume.
  - The issue cites #96352 (open), "Remote Control + VS Code Remote-SSH: reconnect spawns a second `claude --resume`".
  - It also cites #60840 (thin-client attach) and #36401 (Remote Control persistence across disconnections) as "closed as not planned". These two statuses come from the issue text and were not independently verified.
  - Source: [GitHub issue #97754](https://github.com/anthropics/claude-code/issues/97754)

**Mobile push notifications**
- "When Remote Control is active, Claude can send push notifications to your phone… when a long-running task finishes or when Claude needs a decision from you."
  - Enable with `/config` → **Push when Claude decides** and/or **Push when actions required**. Beyond these two toggles, "there is no per-event configuration".
  - Pushes are skipped while you're focused on the connected terminal. `CLAUDE_CLIENT_PRESENCE_FILE` can extend that suppression.
  - Source: [Remote Control: Mobile push notifications](https://code.claude.com/docs/en/remote-control#mobile-push-notifications)
- Release history: the push notification tool arrived in v2.1.110 (2026-04-15) and `CLAUDE_CLIENT_PRESENCE_FILE` in v2.1.181 (2026-06-17). — [CHANGELOG](https://github.com/anthropics/claude-code/blob/main/CHANGELOG.md); dates from [npm registry](https://registry.npmjs.org/@anthropic-ai/claude-code)

### Inferences
- For the user's servers, the most robust Remote Control backend is CLI server mode under tmux on each server, for example `claude remote-control --spawn worktree`. Each server then hosts its ~3 sessions (capacity 32), and session names default to `<hostname>-…`, which acts as a per-server label in the claude.ai/code list (a crude "room = server").
- VS Code-hosted sessions can be put on Remote Control, but they are not a good always-on backend because they end when the Remote-SSH window or connection goes away (issue #97754). That conflicts with the user's goal of not keeping 3 VS Code windows open.
- Remote Control gives the "drive from anywhere + phone push" half of the requirement. It does not give a status-sorted, per-server dashboard; see Q4 for the Projects Overview, which comes closest on the web.

### Gaps
- I found no documented account-wide limit on how many Remote Control sessions or machines can be connected at once. The only documented limit is per-process capacity (default 32).
- Not documented: whether the claude.ai/code session list shows per-session working/needs-input state for Remote Control sessions (beyond the online dot), or can group them by machine.
- No official desktop or browser push channel for Remote Control events is documented. Only mobile push is documented.
- Remote Control's current maturity label is unclear: it launched as a research preview, the current docs have no label, and I found no GA announcement.

## 3. Claude Code on the web / cloud sessions: Anthropic-hosted only, or on your own servers?

### Takeaway
Cloud sessions run on Anthropic-managed infrastructure by default and clone code from GitHub.
- **Self-hosted environments:** officially, cloud sessions can run on your own infrastructure through these. They are a public beta added in CLI v2.1.224 (2026-08-07), limited to Team and Enterprise, and off by default. A runner clones a fresh repo per session, so this does not attach to existing working directories.
- **Pro/Max/Ultra:** the official "use my own always-on machine" path is Remote Control.
- **Projects:** public beta, Pro/Max/Ultra only. A Project can coordinate parallel cloud threads and run individual threads on your own computer through Remote Control.

### Cited Findings
- Cloud sessions run "on cloud infrastructure, Anthropic-managed by default" and continue after you disconnect. — [Platforms](https://code.claude.com/docs/en/platforms); [Claude Code on mobile](https://code.claude.com/docs/en/mobile)
- Cloud sessions need GitHub access, granted either through the Claude GitHub App or `/web-setup`, which sends your local `gh` token. GitLab, Bitbucket and other hosts fall under platform restrictions. — [Use Claude Code in the cloud](https://code.claude.com/docs/en/claude-code-on-the-web)
- Cloud sessions can be started from the browser, phone, Desktop or terminal. You move work between surfaces with `--cloud` and `--teleport`. — [Docs index](https://code.claude.com/docs/llms.txt); [Use Claude Code in the cloud](https://code.claude.com/docs/en/claude-code-on-the-web)
- Self-hosted environments:
  - "A self-hosted environment executes Claude Code cloud sessions on infrastructure your organization operates."
  - They are in "public beta on Team and Enterprise plans and are off by default". An Owner turns on **Allow self-hosted environments**.
  - Runners claim queued sessions, clone the repository and start a Claude Code process on your host. All connections are outbound.
  - Repositories come from GitHub or GitHub Enterprise Server, or another git host when started with an `--environment` dispatch.
  - Session content still goes to `api.anthropic.com`.
  - Not available with Zero Data Retention or HIPAA.
  - Source: [Self-hosted environments](https://code.claude.com/docs/en/self-hosted-environments)
- The self-hosted docs point individuals elsewhere: "To run Claude Code on your own always-on machine and drive it from other devices, use Remote Control, which is also available on Pro, Max, and Ultra plans." — [Self-hosted environments](https://code.claude.com/docs/en/self-hosted-environments)
- v2.1.224 (2026-08-07): "Added self-hosted environments: `claude self-hosted-runner` turns your own machines or containers into a place Claude Code web, mobile, and desktop sessions can run, on Team and Enterprise plans". — [CHANGELOG](https://github.com/anthropics/claude-code/blob/main/CHANGELOG.md); date from [npm registry](https://registry.npmjs.org/@anthropic-ai/claude-code)
- Cloud sessions are available on Pro, Max, Ultra, Team and Enterprise. Enterprise needs a premium seat or a Chat + Claude Code seat. — [Feature availability](https://code.claude.com/docs/en/feature-availability)
- Projects:
  - "Projects are in public beta on Pro, Max, and Ultra plans and rolling out gradually… Projects aren't offered on Team or Enterprise plans yet". There is a waitlist.
  - A Project is one conversation in which Claude starts a "thread" per task. Threads are usually cloud sessions, but "you can ask Claude to run that thread on your computer instead… through Remote Control".
  - Source: [Projects](https://code.claude.com/docs/en/claude-projects)
- Running a Project thread on your computer requires Claude Code v2.1.280+ on that computer. Either turn on **Use this computer from your phone and claude.ai** in Desktop, or run `claude remote-control` in the folder (add `--spawn worktree` in a git repo). Such threads run in auto mode, and only while the computer is awake with Remote Control on. — [Projects: Run a thread on your own computer](https://code.claude.com/docs/en/claude-projects#run-a-thread-on-your-own-computer)
- Projects Overview pane:
  - It groups threads as **Ready for review**, **Waiting on you**, **Working**, **Landing**, **Idle** and **Resolved**.
  - In the desktop app, notifications fire when Claude posts, when a thread errors, or when a thread needs input. In a browser, a dot appears on **Threads**.
  - Source: [Projects: See what needs you](https://code.claude.com/docs/en/claude-projects)
- Projects limitations:
  - Not available in the CLI, the VS Code extension or JetBrains.
  - "You can't add a session you started yourself on your machine to a project".
  - A Project belongs to one user.
  - Source: [Projects: Limitations](https://code.claude.com/docs/en/claude-projects)

### Inferences
- A Linux server running `claude remote-control` in a repo folder appears to qualify as "your computer" for Project threads. That would make a Project a single web/desktop conversation that dispatches threads to the 3 servers and shows "Waiting on you" across them. This is the closest official approximation of "dispatch + see who needs me" across machines, but only on Pro/Max/Ultra and only if the beta has reached the account.
- Self-hosted environments are oriented toward org-run runner fleets that clone fresh checkouts. They are a poor fit for "keep my existing 9 working sessions on my 3 dev servers".

### Gaps
- I did not find the public launch date of Projects.
- Not verified: whether Project threads running on a remote headless Linux server (rather than a laptop) behave identically. The docs describe "your computer" generically.

## 4. Official multi-session / fleet views: agent view (`claude agents`), background sessions, "FleetView", agent teams, cross-session messaging, and session lists

### Takeaway
The official "fleet" surface is **agent view**, opened with `claude agents`. It has been a research preview since CLI v2.1.139 (2026-05-11).
- It is a full-terminal dashboard of background sessions on **one machine**, with these states: Working, Needs input, Idle, Completed, Failed, Stopped.
- It provides AI row summaries, peek-and-reply, attach/detach, a dispatch input, worktree isolation, a supervisor daemon that keeps sessions alive without a terminal, and `claude agents --json` for scripts.
- No product named "FleetView" appears in the public docs or CHANGELOG.
- Agent teams are experimental and single-machine.
- Cross-session messaging lets sessions message each other, including on other machines through Remote Control.
- Desktop, VS Code and claude.ai/code each have their own session lists. None of them aggregates every surface and every machine with status.

### Cited Findings
**Agent view**
- "Agent view, opened with `claude agents`, is one screen for all your background sessions: what's running, what needs your input, and what's done. Dispatch new sessions, watch their state at a glance… and step in only when one needs you." The docs add: "Agent view is in research preview." — [Agent view docs](https://code.claude.com/docs/en/agent-view)
- v2.1.139 (2026-05-11): "Added agent view (Research Preview): a single list of every Claude Code session — running, blocked on you, or done. Run `claude agents` to get started." — [CHANGELOG](https://github.com/anthropics/claude-code/blob/main/CHANGELOG.md); date from [npm registry](https://registry.npmjs.org/@anthropic-ai/claude-code)
- The official blog post (2026-05-11) says agent view is "available today as a Research Preview on Pro, Max, Ultra, Team, Enterprise, and Claude API plans". You open it with `←` from any session or with `claude agents`, background a session with `/bg`, or launch one with `claude --bg [task]`. "Usual rate limits apply." — [Claude blog: Agent view](https://claude.com/blog/agent-view-in-claude-code)
- The name `claude agents` changed meaning. In v2.1.50 (2026-02-20) it was added to "list all configured agents". If it still prints subagents instead of opening agent view, the docs say to update. — [CHANGELOG](https://github.com/anthropics/claude-code/blob/main/CHANGELOG.md); [Agent view: Troubleshooting](https://code.claude.com/docs/en/agent-view#troubleshooting)
- States and row content:
  - Rows are grouped Pinned / Ready for review / Needs input / Working / Completed.
  - Each row shows name, current activity and age, plus a PR badge.
  - Row summaries come from a Haiku-class model.
  - `Space` peeks and lets you reply inline. `Enter`/`→` attaches and `←` detaches.
  - Typing a prompt and pressing `Enter` dispatches a new background session.
  - Source: [Agent view docs](https://code.claude.com/docs/en/agent-view)
- Scope:
  - The list shows background sessions across all your projects on the machine. `--cwd` narrows it.
  - "Interactive sessions you have open in other terminals don't appear until you background them". Subagents and teammates aren't separate rows.
  - Limitation: "Sessions are local: background sessions run on your machine."
  - Source: [Agent view docs](https://code.claude.com/docs/en/agent-view)
- File isolation: dispatched sessions move into a worktree of their own before editing files. — [Run agents in parallel](https://code.claude.com/docs/en/agents)
- Hosting:
  - A "supervisor" background service runs each session as its own process, so "you can close agent view, close your shell… and your dispatched work keeps going".
  - Finished or waiting sessions left unattached for about an hour are stopped and resumed on demand. `Ctrl+T` pins a session.
  - State persists across auto-updates, supervisor restarts and sleep, but shutdown stops sessions.
  - State lives in `~/.claude/daemon.log`, `~/.claude/daemon/roster.json` and `~/.claude/jobs/<id>/state.json`.
  - `claude daemon status` reports health.
  - Source: [Agent view: How background sessions are hosted](https://code.claude.com/docs/en/agent-view#how-background-sessions-are-hosted)
- Shell commands:
  - `claude --bg "<task>"` dispatches a session.
  - `claude agents --json [--all] [--cwd]` returns `state` (`working|blocked|done|failed|stopped`), `status` (`busy|waiting|idle`) and `waitingFor` (`permission prompt`, `input needed`, …).
  - `claude attach|logs|stop|respawn|rm <id>`.
  - Per the docs: "`claude agents --json` is the supported way to read session state from outside Claude Code, for example from a status bar…"
  - Source: [Agent view: Manage sessions from the shell](https://code.claude.com/docs/en/agent-view#manage-sessions-from-the-shell)
- Notifications from agent view:
  - "While agent view is open, Claude Code also sends a notification through your configured terminal notification channel when a local background session starts needing your input, finishes, or fails". It also fires the `Notification` hook with `agent_needs_input` / `agent_completed`.
  - The terminal tab title shows "2 awaiting input · claude agents".
  - In a regular session, the footer shows counts such as `← 2 agents` (waiting) and `← 2 done`.
  - Source: [Agent view docs](https://code.claude.com/docs/en/agent-view)
- The background-agent notification hooks were added in v2.1.198 (2026-07-01). — [CHANGELOG](https://github.com/anthropics/claude-code/blob/main/CHANGELOG.md)
- `claude agents` works on native Windows (there are Windows-specific fixes in v2.1.132 and v2.1.248, and `taskkill` guidance for the supervisor). — [Agent view docs](https://code.claude.com/docs/en/agent-view); [CHANGELOG](https://github.com/anthropics/claude-code/blob/main/CHANGELOG.md)
- `claude --resume <session>` on a running background session attaches to it, from v2.1.285. — [Manage sessions](https://code.claude.com/docs/en/sessions)
- Admins can disable agent view with `disableAgentView` or `CLAUDE_CODE_DISABLE_AGENT_VIEW`. — [Agent view docs](https://code.claude.com/docs/en/agent-view#turn-off-agent-view)

**"FleetView"**
- The term "fleet" has 0 matches in the CHANGELOG through v2.1.330. In the docs it appears only around self-hosted runner fleets and the corporate launcher. No "FleetView" page exists in the [docs index](https://code.claude.com/docs/llms.txt). — [CHANGELOG](https://github.com/anthropics/claude-code/blob/main/CHANGELOG.md)

**Agent teams**
- "Agent teams are experimental and disabled by default. Enable them by setting `CLAUDE_CODE_EXPERIMENTAL_AGENT_TEAMS=1`." A lead session coordinates teammates that message each other. — [Agent teams](https://code.claude.com/docs/en/agent-teams)
- Agent teams were added as a research preview in v2.1.32 (2026-02-05). They are CLI-only and not available in Desktop. — [CHANGELOG](https://github.com/anthropics/claude-code/blob/main/CHANGELOG.md); [Desktop: What's not available](https://code.claude.com/docs/en/desktop#whats-not-available-in-desktop)

**Cross-session messaging**
- Claude "can list and message your other Claude Code sessions on this machine, on another machine, or in the cloud" using `ListAgents` / `SendMessage`. `/list-agents` (`/peers`) shows the list. — [Run agents in parallel](https://code.claude.com/docs/en/agents); [Cross-session messaging](https://code.claude.com/docs/en/cross-session-messaging)
- Requirements and limits:
  - v2.1.224+ on macOS, Linux and WSL 2; v2.1.234+ on native Windows.
  - Messaging another machine goes "Through Anthropic servers, arriving over that machine's Remote Control connection" and needs v2.1.225+. Both sides must be Remote Control-connected for replies.
  - Messages are plain text only.
  - A WSL 2 session and a native Windows session on the same PC can't reach each other.
  - Source: [Cross-session messaging](https://code.claude.com/docs/en/cross-session-messaging)

**Other session lists**
- VS Code session list: groups (v2.1.229+) and status filters (Active, Needs input, Working, Completed, Open/Closed; v2.1.271+). — [VS Code docs](https://code.claude.com/docs/en/vs-code)
- Desktop sidebar: see Q1. claude.ai/code session list and the Projects Overview: see Q2 and Q3.

### Inferences
- Agent view matches the user's "see immediately when one finishes or needs input" requirement best, but per machine. With 3 servers the user would SSH in and run `claude agents` on each (for example in 3 Windows Terminal tabs). That gives three dashboards rather than one, plus terminal or hook notifications while each view is open.
- `claude agents --json` (read), `claude --bg` (dispatch), `claude attach` and peek-reply, plus the `agent_needs_input` / `agent_completed` hooks, are the official building blocks a custom "virtual office" could poll or receive over SSH from each server.
- The string "FleetView" appears in this research environment's own Claude Code build, in the built-in agent description: "claude: … FleetView's default when no agent name is typed". This is not a public source. It suggests an internal or unreleased name, plausibly tied to agent view's dispatch. It is unverified and should not be presented as a product.
- On a Linux server reached over SSH, the agent-view supervisor may be subject to the same systemd-logind `KillUserProcesses` behavior the Desktop docs warn about. Enabling lingering or using tmux is prudent. This is inferred and not documented for agent view.

### Gaps
- Not documented: whether `claude agents --json` (which lists "every live session", including `interactive` ones) also lists VS Code-extension or Desktop-SSH Claude processes on the same server.
- There is no official cross-machine agent view. Every agent-view source describes local sessions only.
- No public source explains "FleetView".

## 5. VS Code extension specifics: multiple chats, history, cross-surface resume, storage, and two clients on one session

### Takeaway
The VS Code extension supports several conversations per window (tabs or new windows), with status dots (blue = permission pending, orange = finished while hidden). It has a searchable session history with groups and status filters, and a Web tab listing cloud and Remote Control sessions.
- **Shared history:** the extension and the CLI share the same history, stored as JSONL under `~/.claude/projects/<project>/` on the machine where Claude Code runs. With Remote-SSH that is the server.
- **Resuming elsewhere:** `claude --resume` on the server can continue an extension chat.
- **Desktop does not mix in:** Desktop SSH sessions don't see those chats.
- **Concurrent use:** opening one conversation in two processes at once is discouraged and guarded against. The supported "two clients, one session" pattern is Remote Control: terminal, browser and phone in sync.

### Cited Findings
- Prerequisites: VS Code 1.94.0+ and any paid Claude plan or a Console account. The extension bundles its own CLI copy and does not put `claude` on PATH. — [VS Code docs](https://code.claude.com/docs/en/vs-code)
- "Use **Open in New Tab** or **Open in New Window**… to start additional conversations… When using tabs, a small colored dot on the spark icon indicates status: blue means a permission request is pending, orange means Claude finished while the tab was hidden." — [VS Code: Run multiple conversations](https://code.claude.com/docs/en/vs-code)
- The tab badges were added in v2.0.73 (2025-12-18). — [CHANGELOG](https://github.com/anthropics/claude-code/blob/main/CHANGELOG.md)
- Session history:
  - Searchable, with AI titles, rename and archive.
  - Inactive sessions auto-archive after 14 days (v2.1.265+).
  - Groups (v2.1.229+).
  - Filters: **Active**, and status Needs input / Working / Completed (v2.1.271+). A session counts as "open" if it is running in another Claude Code process on the machine.
  - Source: [VS Code docs](https://code.claude.com/docs/en/vs-code)
- The history dialog has Local and Web tabs. The Web tab lists claude.ai cloud sessions (downloaded as a copy that doesn't sync back) and Remote Control sessions. — [VS Code: Resume cloud sessions](https://code.claude.com/docs/en/vs-code)
- "The extension and CLI share the same conversation history. To continue an extension conversation in the CLI, run `claude --resume`." This needs the standalone CLI install. — [VS Code: Switch between extension and CLI](https://code.claude.com/docs/en/vs-code)
- Storage: "transcripts as JSONL at `~/.claude/projects/<project>/<session-id>.jsonl`, where `<project>` is your working directory path with non-alphanumeric characters replaced by `-`". Retention defaults to 30 days (`cleanupPeriodDays`). The format is internal and changes between versions. — [Manage sessions: Where transcripts are stored](https://code.claude.com/docs/en/sessions)
- With Remote-SSH, the extension's config lives on the remote system. — [VS Code docs](https://code.claude.com/docs/en/vs-code)
- Two places at once:
  - The extension warns: "This conversation is still open somewhere else. Using it in two places at once can mix up its messages."
  - You can override with **Open here anyway** after closing the other process, or after waiting about 10 minutes for a stale process.
  - Source: [VS Code docs](https://code.claude.com/docs/en/vs-code)
- Agent view refuses to open a session whose conversation another process has open ("this session is running in another terminal"). — [Agent view: Troubleshooting](https://code.claude.com/docs/en/agent-view#opening-a-session-says-the-conversation-is-already-open)
- Remote Control is the sanctioned multi-client mode: send messages "from your terminal, browser, and phone interchangeably". If you resume the same conversation in a second terminal while Remote Control is on in the first, it prints `Remote Control not started here`. — [Remote Control docs](https://code.claude.com/docs/en/remote-control)
- Since v2.1.232 (2026-08-13), resuming a Desktop- or IDE-hosted conversation that had Remote Control reattaches it to the existing claude.ai session instead of creating a new one. — [Remote Control docs](https://code.claude.com/docs/en/remote-control#resume-sessions-after-stopping-the-server); [CHANGELOG](https://github.com/anthropics/claude-code/blob/main/CHANGELOG.md)
- Desktop's `/resume` of CLI sessions works only in local sessions, not SSH. Desktop's cross-session tools don't see VS Code or CLI sessions. — [Desktop docs](https://code.claude.com/docs/en/desktop#work-across-sessions)
- After a window reload, conversations come back (editor tabs always, sidebar if active in the last 10 minutes). Interrupted steps continue (v2.1.274+). — [VS Code: Continue conversations after a reload](https://code.claude.com/docs/en/vs-code)

### Inferences
- An existing VS Code (Remote-SSH) chat can be moved off VS Code without losing context:
  1. On that server, in the same project directory, run `claude --resume <id>` (or pick it in `claude --resume`).
  2. Then `/bg` to hand it to agent view, or `/remote-control` (or run it under `claude remote-control`) to drive it from the web or phone.
  3. Close the VS Code tab first, to avoid two writers.
- Data for all 9 sessions is spread across 3 servers' `~/.claude/projects/` directories. The official surfaces never merge them into one local index on Windows.

### Gaps
- Not documented: whether Desktop SSH sessions write transcripts that the server's `claude --resume` can see, or the reverse.

## 6. Built-in notification mechanisms

### Takeaway
Official notification channels exist on every surface, but each covers only its own sessions, and the defaults are weak on Windows terminals.
- **Hooks:** `Notification` hooks (permission prompt, idle, agent needs-input/completed) and `Stop` hooks, which run on the machine where Claude Code runs.
- **Terminal:** a terminal bell or OSC notifications.
- **VS Code:** tab dots.
- **Desktop:** an OS toast when a session finishes.
- **Projects:** notifications on post, error or needs-input.
- **Mobile:** push through Remote Control (finished / needs a decision) and through Dispatch.

### Cited Findings
- Hook events include "`Notification` | When Claude Code sends a notification" and "`Stop` | When Claude finishes responding". — [Hooks reference](https://code.claude.com/docs/en/hooks)
- `Notification` matcher values:
  - `permission_prompt`: fires after the prompt has waited about 6 seconds.
  - `idle_prompt`: "Claude finished responding about 60 seconds ago and you haven't typed since".
  - `elicitation_dialog`, `auth_success`, and others.
  - `agent_needs_input` and `agent_completed`: fire "only while agent view is open in a terminal".
  - Source: [Hooks reference](https://code.claude.com/docs/en/hooks)
- Release history for hook notifications:
  - v2.0.37 (2025-11-10): matcher values for Notification hooks.
  - v2.1.198 (2026-07-01): `agent_needs_input` / `agent_completed`.
  - v2.1.233 (2026-08-14): "Fixed Notification hooks not firing for permission prompts when running under Claude Desktop or VS Code".
  - Source: [CHANGELOG](https://github.com/anthropics/claude-code/blob/main/CHANGELOG.md)
- The hooks guide has a Windows (PowerShell) example. It shows a MessageBox, "a dialog box rather than a notification in the corner of your screen". — [Hooks guide](https://code.claude.com/docs/en/hooks-guide)
- Terminal defaults:
  - Ghostty, Kitty and iTerm2 get a desktop notification. Apple Terminal gets a silent bell. "Other terminals: nothing."
  - Set `preferredNotifChannel: "terminal_bell"` to force a bell.
  - Over SSH outside tmux, Ghostty, Kitty and iTerm2 notifications work with the default `"auto"` from v2.1.326 (2026-11-16).
  - The VS Code integrated terminal and Warp should use a hook or the bell.
  - Source: [Terminal configuration: Get a terminal bell or notification](https://code.claude.com/docs/en/terminal-config)
- Desktop: an OS notification when a Code session finishes while not being viewed. Project notifications fire when Claude posts, a thread errors or a thread needs input. — [Desktop docs](https://code.claude.com/docs/en/desktop#get-notified-when-a-session-finishes); [Projects](https://code.claude.com/docs/en/claude-projects)
- VS Code: blue and orange status dots on the tab or spark icon. — [VS Code docs](https://code.claude.com/docs/en/vs-code)
- Mobile:
  - Remote Control push, with two `/config` toggles and no per-event configuration. — [Remote Control: Mobile push notifications](https://code.claude.com/docs/en/remote-control#mobile-push-notifications)
  - Dispatch push when a spawned session finishes or needs approval. — [Desktop: Sessions from Dispatch](https://code.claude.com/docs/en/desktop#sessions-from-dispatch)
- Channels let an MCP server push events (Telegram, Discord, iMessage, webhooks, "or your own server") into a running CLI session. Availability: Pro/Max/Ultra; admin-enabled on Team/Enterprise. — [Platforms](https://code.claude.com/docs/en/platforms); [Feature availability](https://code.claude.com/docs/en/feature-availability); [Docs index](https://code.claude.com/docs/llms.txt)

### Inferences
- In the user's Remote-SSH and SSH setups, hooks execute on the Linux servers. A Windows 11 toast therefore needs a relay, such as an HTTP webhook or push service called from the hook, or terminal OSC/bell forwarding through the SSH terminal. Windows Terminal gets "nothing" by default.
- The only official notification path that already spans all three servers on one device is Remote Control mobile push. It goes to the phone, not the Windows desktop.

### Gaps
- No documented desktop or browser notifications for Remote Control sessions in claude.ai/code.
- No documented single notification feed that aggregates sessions from multiple machines on a Windows desktop.

## 7. Bottom line: the best official setup for 3 servers × 3 sessions, and what is still missing

### Takeaway
As of 2026-11-22, official tools cover most of the need except a single cross-machine status dashboard and the visual office.
- **Option 1, closest single app:** Claude Desktop for Windows (Code tab) with 3 saved SSH environments. All 9 sessions sit in one sidebar, with worktrees, side-by-side panes and OS toasts on finish.
- **Option 2, drive from any browser or phone:** Remote Control server mode in tmux on each server, driven from claude.ai/code and the Claude app, with mobile push on finish or needs-input. On Pro/Max/Ultra, a Project can dispatch threads to those servers and group "Waiting on you".
- **Option 3, best status semantics, per server:** agent view via SSH on each server, with `claude agents --json` as the official feed for a home-made office.
- **Missing officially:**
  - A cross-machine, per-machine-grouped "who needs me" board on the Windows desktop.
  - The Gather-style spatial UI.
  - VS Code sessions that survive closing the window.
  - Any way to attach Desktop or agent view to existing VS Code chats.

### Cited Findings
- Desktop runs parallel sessions over SSH on Linux, macOS or Windows remotes from a Windows client. It notifies on finish and keeps SSH tasks running while disconnected (v2.31226.0, 2026-10-08), but a Claude-account sign-in may expire. — [Desktop docs](https://code.claude.com/docs/en/desktop); [Desktop changelog](https://claude.com/docs/cowork/claude-desktop-changelog)
- Remote Control server mode has a default capacity of 32 and supports a worktree spawn mode. It requires the process to stay running (tmux/screen on remote machines), a claude.ai plan, and offers mobile push. — [Remote Control docs](https://code.claude.com/docs/en/remote-control)
- Agent view gives per-machine dispatch and monitoring with needs-input states and a JSON interface. It is a research preview, and its sessions are local to the machine. — [Agent view docs](https://code.claude.com/docs/en/agent-view)
- Projects (public beta, Pro/Max/Ultra) provide an Overview grouped by state, and threads can run on your computer through Remote Control. — [Projects](https://code.claude.com/docs/en/claude-projects)
- Self-hosted environments are Team/Enterprise only, in public beta, and runner-based. — [Self-hosted environments](https://code.claude.com/docs/en/self-hosted-environments)
- The VS Code extension's process exits when the Remote-SSH client disconnects. The request for a persistent or thin-client mode (#97754) is open, and related requests are reportedly closed as not planned. — [GitHub issue #97754](https://github.com/anthropics/claude-code/issues/97754)
- Desktop's cross-session tools don't see CLI or VS Code sessions, and its `/resume` doesn't work in SSH sessions. — [Desktop docs](https://code.claude.com/docs/en/desktop#work-across-sessions)

### Inferences
**Recommended official setup for this user (Windows 11 + 3 Linux servers)**
1. **Primary GUI:** Claude Desktop for Windows, installed from claude.ai (not the Microsoft Store), with Microsoft OpenSSH ≥ 9.4.
   - One saved SSH environment per server, with **Worktree** on, and 3 sessions per server.
   - Use the sidebar grouped or sorted by project, the status filter, split view, and OS toasts.
   - Keep Desktop running and signed in for long tasks. A `Notification` hook with the `permission_prompt` matcher on each server can alert on waiting approvals.
   - This replaces the 3 VS Code windows with one app.
2. **Away from the desk or in a browser:** turn on Remote Control and enable mobile push (`Push when actions required` and `Push when Claude decides`).
   - If Desktop SSH sessions can't be Remote Control-connected (undocumented), run `claude remote-control --spawn worktree` under tmux on each server instead.
   - Those sessions are then driven from claude.ai/code and the phone rather than Desktop.
3. **For a status board with real "needs input" semantics:** run `claude agents` on each server over SSH.
   - Or build the desired virtual office on the official interfaces: poll `ssh <server> claude agents --json --all`, dispatch with `ssh <server> claude --bg "<task>"`, and push `agent_needs_input` / `agent_completed` hooks to the Windows app.
   - This is the closest official foundation for "rooms = servers, characters = sessions".

**These three setups don't share one session pool.**
- Desktop SSH sessions, agent-view background sessions, Remote Control server sessions and VS Code chats are distinct populations, each visible in its own surface. The user should pick one primary backend.
- My inference: either Desktop SSH, for GUI, or CLI on the servers (agent view and/or Remote Control server mode), for scriptability and web/phone access.

**What is still missing officially**
- **No unified board:** nothing aggregates sessions from multiple machines with per-machine grouping, live working/needs-input/done state and desktop notifications on Windows. Agent view is per-machine. The Desktop sidebar covers only Desktop-run sessions. claude.ai/code lists Remote Control sessions but documents only an online dot, apart from Projects.
- **No visual office:** there is no spatial or "virtual office" UI.
- **VS Code limits:** VS Code chats can't be kept alive after the window closes, can't be attached as a thin client, can't be forked from the browser, and can't be adopted by Desktop SSH sessions.
- **Programmatic dispatch is limited:** to remote sessions, it is limited to `claude --bg` over SSH, Channels (MCP push into CLI sessions), or Claude-to-Claude cross-session messaging (plain text). There is no documented public REST API to post a prompt into a Remote Control session.
- **Plan-dependent pieces:**
  - Projects: Pro/Max/Ultra only, in a gradual beta.
  - Self-hosted environments: Team/Enterprise only.
  - Remote Control: needs Owner enablement on Team/Enterprise.
  - Dispatch: closed to new users.

### Gaps
- I couldn't confirm Remote Control support for Desktop SSH sessions, which would let one Desktop setup also feed claude.ai/code and phone push.
- No official roadmap was found for cross-machine agent view or a persistent VS Code session host. Issue #97754 is open with no visible maintainer response as of 2026-11-22.
