# Third-party orchestrators for many parallel Claude Code sessions (multi-host / SSH focus), status as of 2026-11-22

> Method and conventions: I pulled GitHub metadata (stars, license, archived flag, latest release, last commit) from the GitHub REST API and each repo's `releases.atom` / `commits.atom` feed on 2026-11-22/23 UTC. When the API rate limit ran out, I read star counts from the GitHub page itself. "Last commit" means the newest commit on the default branch, in UTC. Capability claims come from the READMEs and official docs, fetched on 2026-11-22. A "(secondary)" tag means the claim comes from a search-result summary or a vendor-written comparison, not from the tool's own page. Anthropic's own products and the gamified/pixel-art "office" visualizers are out of scope (another researcher covers them).

## 1. Which tools exist, are they maintained as of Nov 2026, and how does each do on criteria (a) to (g)?

### Takeaway
There are now 30+ third-party tools for running parallel Claude Code sessions. Most are git-worktree desktop apps tied to one machine (Conductor, Paradev ex-Superset, Nimbalyst ex-Crystal, Parallel Code, cmux), and several are macOS-only. A smaller group, all active in Nov 2026, can drive agents on multiple remote Linux machines from one Windows-capable client:
- **Orca:** SSH hosts with a managed server on each host.
- **Happier:** a Happy derivative. `machine setup --ssh` plus one cross-machine list.
- **Emdash Classic:** SSH remote projects.
- **Maestro:** an SSH remote chosen per session.
- **Jean:** the desktop app connects to many `jean-server`s.
- **AgentsRoom:** SSH profiles plus tmux.
- **Traycer:** registered hosts.
- **T3 Code:** a server mode.
- **Agent Deck:** a TUI/web tool with SSH remotes. Windows only through WSL.

Many of the leads I was given have been renamed, acquired, pivoted, archived or gone stale. Section 1.5 lists them with dates.

### Cited Findings

#### 1.0 Context: where the user's current VS Code-extension sessions live (criterion c)
- "The extension and CLI share the same conversation history. To continue an extension conversation in the CLI, run `claude --resume` in the terminal. This opens an interactive picker…" — [Claude Code VS Code docs](https://code.claude.com/docs/en/vs-code)
- The extension "bundles its own copy of the CLI". To run `claude` in a terminal you also need the standalone CLI install. `~/.claude/settings.json` is "shared between the extension and CLI". — [Claude Code VS Code docs](https://code.claude.com/docs/en/vs-code)
- For a VS Code window "connected to WSL, an SSH host, a dev container, or another system", the docs say to edit `~/.claude/settings.json` "on that system, not on your local computer". — [Claude Code VS Code docs](https://code.claude.com/docs/en/vs-code)

#### 1.1 Tools with native support for agents on multiple remote machines (most relevant)

**Orca (stablyai/orca)**
- The About text reads: "Orca lets you run a fleet of bots with your own subscription (e.g. Claude Code, Grok, Agy, Codex)". It shows 133.0k stars, 8.5k forks, MIT, homepage orca.dev (GitHub page, 2026-11-22). — [GitHub](https://github.com/stablyai/orca)
- Traycer's comparison (checked Oct 26 to Nov 7, 2026) cited "about 106,000 GitHub stars". The fast growth and very high count are unusual, so treat them with caution. — [Traycer comparison](https://traycer.ai/compare/best-parallel-coding-agent-tools)
- Latest release v1.4.271 on 2026-11-22. Last commit 2026-11-23 UTC. The release cadence is roughly daily. — [Releases](https://github.com/stablyai/orca/releases)
- The README lists desktop builds for macOS, Windows and Linux, plus a mobile companion for iOS and Android. It says Orca works with "any CLI agent — if it runs in a terminal, it runs in Orca" (Claude Code, Codex, Cursor and others) and that the project is "free and open source under the MIT License". — [Orca README](https://raw.githubusercontent.com/stablyai/orca/main/README.md)
- Per the README, Orca can "work on any SSH host" or use a "Remote Orca Server", and agents "keep running when your laptop sleeps". It mentions jumping to "any workspace or tab across every repo and host" and a "Needs you" section. The mobile app lets you "get pinged when an agent needs you, reply in chat". — [Orca README](https://raw.githubusercontent.com/stablyai/orca/main/README.md)
- SSH worktrees:
  - You save SSH targets under Settings → SSH, and each worktree uses one target. Worktrees are created on the remote host and agents run there.
  - Orca installs and updates a managed Orca server on each SSH host. "Closing the desktop app no longer kills your remote PTY sessions. They live on the host's managed Orca server."
  - "Disconnects don't kill running agents; Orca reconnects and re-attaches."
  - "Agent status (working / idle / blocked) propagates over SSH the same way it does locally, so the sidebar and Agents feed reflect remote agents in real time."
  - The host needs no Node or build tools. The docs have no Windows-specific section.
  - [Orca SSH docs](https://orca.dev/docs/ssh)
- Remote Orca Server mode (secondary, from a search summary of the official docs): a headless runtime (`serve`, port 6768) keeps projects, worktrees, terminals, provider accounts and agent sessions on the server. Clients add it under Settings → Remote Orca Servers. Agent CLIs must be installed and authenticated on the server. — [Orca docs: remote servers](https://www.onorca.dev/docs/remote-servers)

**Happier (happier-dev/happier), a derivative of Happy**
- Self-description: "The multi-device control room to orchestrate teams of 100+ coding agents". It is end-to-end encrypted, self-hostable and MIT licensed. The authors started as Happy contributors and then built their own version "on Happy's foundation". — [Happier README](https://raw.githubusercontent.com/happier-dev/happier/dev/README.md)
- Remote machines:
  - `happier machine setup --ssh user@host` installs the CLI and daemon on the remote host, verifies the release signature and registers the machine.
  - `happier auth pair-remote --ssh user@host` signs in a headless host.
  - Sessions on different machines are followed "from one list, whichever machine they run on". You pick the machine, folder, agent and model for each session.
  - [Happier README](https://raw.githubusercontent.com/happier-dev/happier/dev/README.md)
- Clients: iOS, Android, desktop (macOS, Windows, Linux), and web (cloud.happier.dev). The CLI runs on macOS, Linux and Windows. — [Happier README](https://raw.githubusercontent.com/happier-dev/happier/dev/README.md)
- Attention and notifications: permission requests, agent questions and unread sessions collect in one attention center across all sessions and machines. A push notification opens the exact session that asked for input. — [Happier README](https://raw.githubusercontent.com/happier-dev/happier/dev/README.md)
- Agents and billing: Claude Code, Codex, OpenCode, Gemini CLI, Cursor, Copilot and more, plus any ACP agent. "You use your existing subscriptions and coding agents." Account pools can switch a session to another of your accounts when one hits a usage limit. — [Happier README](https://raw.githubusercontent.com/happier-dev/happier/dev/README.md)
- Self-hosting: `happier relay host install --mode system`, which also accepts `--ssh`. Docker and Proxmox are alternatives. "The self-hosted relay runs the same apps, encryption and features." — [Happier README](https://raw.githubusercontent.com/happier-dev/happier/dev/README.md)
- About 2.3k stars and 233 forks, MIT. The dev channel "can break at any moment". There is no alpha/beta label. — [GitHub](https://github.com/happier-dev/happier)
- Latest release "Happier UI Web Bundle v0.2.22" on 2026-11-17. Last commit 2026-11-22. — [Releases](https://github.com/happier-dev/happier/releases)

**Happy (slopus/happy + slopus/happy-desktop)**
- Repo description: "Orchestrate Claude, Codex and Grok in one app. Open-source (MIT), reuses the subscriptions you already pay for." 24,763 stars. Last commit 2026-11-22. Latest release tag native-ios-2.0.0 (build 155), 2026-11-03. — [GitHub](https://github.com/slopus/happy)
- Architecture: the CLI "wraps the Claude Code and Codex harnesses directly in your terminal and lets you continue from your phone". `happy-server` is "the relay server for encrypted sync", and `happy-push-server` delivers APNs/FCM push. The desktop app supports macOS, Windows and Linux. The README says: "Sign in with the Claude, Codex, and Grok subscriptions you already pay for." — [Happy README](https://github.com/slopus/happy)
- From the docs:
  - "The original Happy CLI is in maintenance mode", and new features ship in the desktop app.
  - "As long as it's connected to the internet, you can use Happy to control Claude Code on that machine."
  - "Get notified when Claude Code needs input or finishes tasks."
  - You can "Run several Claude Code instances at once".
  - [Happy docs](https://happy.engineering/docs)
- happy-desktop preview v2026.11.5-preview.1 (2026-11-19) is titled "Test deleting a computer from Settings › Compute". — [happy-desktop releases](https://github.com/slopus/happy-desktop/releases)
- (secondary) A search-result summary says Happy's own marketing claims you can connect multiple computers to one app, with sessions running at the same time on different machines. The exact page was not identified; the Happy use-cases page was among the results but I did not open it. Not confirmed on a fetched primary page. — [Happy use-cases (not opened)](https://happy.engineering/docs/use-cases)

**Emdash Classic (generalaction/emdash)**
- Repo description: "Emdash Classic is the open-source desktop app for running coding agents in parallel. Use your favorite agents in isolated Git worktrees, locally or over SSH." Homepage emdash.com/classic, Apache-2.0, 6,292 stars. Latest release v1.2.13 on 2026-11-19. Last commit 2026-11-20. — [GitHub](https://github.com/generalaction/emdash)
- Platforms: "Available for macOS, Windows, and Linux". Windows comes as an installer and a portable build. — [Emdash README](https://github.com/generalaction/emdash)
- It "automatically detects installed provider CLIs, including Claude Code, Codex, Cursor, OpenCode, Amp, Devin, Qwen Code, Droid, and GitHub Copilot". — [Emdash README](https://github.com/generalaction/emdash)
- Lifecycle hooks "track status, enable notifications, and support resuming sessions". They "do nothing outside sessions started in the app". — [Emdash README](https://github.com/generalaction/emdash)
- Remote projects:
  - "Your repository, worktrees, agents and tools live on the selected machine."
  - "Terminals, Git commands, file edits, search and lifecycle scripts run remotely."
  - "Choose an agent installed on the remote machine."
  - Tmux "keeps terminal and TUI-agent processes running independently of their attached view", but processes do not survive a reboot.
  - [Emdash remote projects](https://emdash.com/docs/remote-development/remote-projects)
- SSH connections:
  - Connections are "reusable connection profiles", stored under Settings → Machines.
  - Supported: `~/.ssh/config` aliases (resolved with `ssh -G`), password, key or agent authentication, ProxyJump and ForwardAgent.
  - The remote needs SSH access, a writable home directory, Git and your dev tools. For 1.2.8 that means Linux x64/ARM64 with glibc, with the "Workspace Runtime" installed and running.
  - [Emdash SSH connections](https://emdash.com/docs/remote-development/ssh-connections)
- Traycer reports "Emdash 2.0 in early access behind a waitlist". The README also points team/cloud users to a separate "Emdash" product. — [Traycer comparison](https://traycer.ai/compare/best-parallel-coding-agent-tools), [Emdash README](https://github.com/generalaction/emdash)

**Maestro (RunMaestro/Maestro, formerly pedramamini/Maestro)**
- "Maestro is a cross-platform desktop app for orchestrating your fleet of AI agents and projects."
  - Agents: Claude Code, Codex, OpenCode, Factory Droid, Copilot-CLI (beta), Qwen3 Coder (beta) and Oh My Pi (beta).
  - It is "a pass-through to your AI provider" and needs an agent "installed and authenticated".
  - The README lists keyboard shortcuts for macOS and Windows/Linux.
  - [Maestro README](https://github.com/RunMaestro/Maestro)
- Sessions and alerts:
  - It "Automatically discovers and imports existing sessions from all supported providers, including conversations from before Maestro was installed" and lets you "Browse, search, star, rename, and resume any session".
  - It queues messages while the agent is busy.
  - "Speakable Notifications" give text-to-speech alerts when agents complete tasks.
  - A built-in web server with QR-code access lets you control agents from a phone, and remote access through a Cloudflare tunnel is mentioned.
  - [Maestro README](https://github.com/RunMaestro/Maestro)
- License and activity: AGPL-3.0, 3,622 stars. Latest release v1.1.1-RC "Night Shift" on 2026-11-21. Last commit 2026-11-22. — [GitHub](https://github.com/RunMaestro/Maestro)
- SSH remote execution:
  - It "wraps agent commands in SSH, executing them on a configured remote host while streaming output back".
  - You can configure several remotes. Each session picks its own remote. "The remote host must have the agent CLI installed and configured."
  - "An SSH agent is owned by your local Maestro, so its turns stop when your laptop sleeps or loses the connection." Federation is the workaround: it moves the agent to a Maestro host on the remote.
  - [Maestro SSH docs](https://docs.runmaestro.ai/ssh-remote-execution)
- Federation status conflict: a search summary of the federation page calls it a "Beta Encore Feature", off by default, that needs `maestro-cli` on the remote. The SSH page calls it "built in and opportunistic". — [Maestro federation](https://docs.runmaestro.ai/federation) (secondary) vs [Maestro SSH docs](https://docs.runmaestro.ai/ssh-remote-execution)
- The README does not describe approving permissions from the UI. It only says permission configuration "works identically in Maestro". — [Maestro README](https://github.com/RunMaestro/Maestro)

**Jean (coollabsio/jean)**
- "An opinionated AI agent workspace" with a git worktree per task and multiple sessions per worktree. Apache-2.0, 1,430 stars. Latest release v1.0.16 on 2026-11-15. Last commit 2026-11-22. — [GitHub](https://github.com/coollabsio/jean)
- Platforms: macOS is tested. Windows is "Not fully tested". Linux is community-tested. The headless `jean-server` runs on Linux amd64/arm64. — [Jean README](https://github.com/coollabsio/jean)
- Multiple servers:
  - The desktop app can connect to any number of `jean-server` instances, and remote projects appear in the same sidebar.
  - You add a server by installing it over SSH or by pasting a URL and token.
  - Each instance can serve the UI over HTTP/WebSocket with token auth, phone browsers included. Tailscale is recommended.
  - [Jean README](https://github.com/coollabsio/jean)
- It "uses your own CLI installations and subscriptions" (Claude, Codex, Cursor, OpenCode, Pi, Grok and others). It has notification sounds and session recaps. — [Jean README](https://github.com/coollabsio/jean)

**AgentsRoom (agentsroom.dev; commercial)**
- "The native desktop app to run multiple AI coding agents in parallel", with an SSH connection manager and built-in SSH terminal.
  - Saved profiles hold host, port, user and key or password.
  - You can "Launch Claude Code, Codex, Antigravity CLI or another agent directly on the remote machine over SSH", and agents run "in parallel, local and remote".
  - The option "Keep agents running on this host when AgentsRoom closes" uses tmux 3.0 or later.
  - Runs on macOS, Linux and Windows.
  - "Bring your own: Claude, Codex, Antigravity CLI, or other AI provider."
  - Page "Last updated: Nov 22, 2026".
  - [AgentsRoom SSH page](https://agentsroom.dev/features/ssh-connections)
- Pricing:
  - Free: 2 projects and 6 parallel agents.
  - Plus: earned, "Never sold". 5 projects and 9 agents.
  - Pro: €7.99/mo or €79.90/yr, with all caps lifted.
  - Team: €15.99 per seat per month.
  - The page lists "Notifications" and "Mobile Companion" features without detail and does not state a license or say whether it is open source.
  - [AgentsRoom pricing](https://agentsroom.dev/pricing)

**T3 Code (pingdotgg/t3code)**
- "The open-source control plane for coding agents". Supports Claude Code, Codex, Cursor, OpenCode, Grok Build and any ACP agent. "T3 Code does not resell tokens. It drives the agents you are already signed in to." — [T3 Code README](https://github.com/pingdotgg/t3code)
- Clients and remote use:
  - Desktop for macOS, Windows (winget, scoop) and Linux, plus a CLI (`t3`), a web app, and iOS/Android apps.
  - "Run agents on any machine" over LAN, Tailscale or T3 Connect. "One server, and every client shows the same threads."
  - You can approve steps from your phone. MIT.
  - [T3 Code README](https://github.com/pingdotgg/t3code)
- Only nightly pre-releases are visible (v0.1.12-nightly.20261122). Traycer calls it "Early (v0.1.x)". — [T3 Code releases](https://github.com/pingdotgg/t3code/releases), [Traycer comparison](https://traycer.ai/compare/best-parallel-coding-agent-tools)

**Traycer (traycer.ai)**
- A host is "the Traycer process that connects the app to workspace folders, files, terminals" on one machine. The app "can use a host on the same computer or on another machine you've added to your account". The picker "lists every host on your account", tabs stay bound to their host, and one host is active for new work. — [Traycer hosts](https://docs.traycer.ai/concepts/hosts)
- To add a remote host: install the CLI (npm with Node ≥22.13, or Homebrew), then run `traycer login` and `traycer host ensure`. On Linux "the host runs as a systemd user service". The page does not document the transport (SSH or relay). — [Traycer remote hosts](https://docs.traycer.ai/concepts/hosts/remote-hosts.md)
- Vendor's own claims: macOS, Windows and Linux desktop, iOS/Android apps, MIT, free, with "Sync" at $16/user/mo yearly or $20 monthly. "Remote hosts on your own machines are free". — [Traycer comparison](https://traycer.ai/compare/best-parallel-coding-agent-tools) (vendor-written)

**Agent Deck (asheshgoplani/agent-deck): TUI plus web, with SSH remotes**
- "Terminal session manager for AI coding agents". It shows "which ones are working, waiting, or done". It "Works on macOS, Linux and Windows (WSL)". MIT, 1,293 stars. Latest release v1.16.40 on 2026-11-22. — [GitHub](https://github.com/asheshgoplani/agent-deck)
- Remotes:
  - "Manage agent-deck instances running on remote SSH servers from your local terminal." `agent-deck remote add` installs agent-deck on the remote if it is missing.
  - `agent-deck remote sessions` lists sessions across all remotes. Remote sessions report coarse live status in the same nested group layout as local ones.
  - Cross-host completions need `remote drain` and do not arrive automatically.
  - [Agent Deck remote & web guide](https://github.com/asheshgoplani/agent-deck/blob/main/docs/guide/remote-and-web.md)
- Web UI:
  - `agent-deck web` opens a browser UI with a terminal. The Fleet "Status" kanban has Needs input, Ready for review, In progress, Parked and Done columns.
  - `--push` turns on browser push, but "notifications only fire while the tab is unfocused" and push needs localhost or HTTPS.
  - Bearer-token auth is available.
  - [Agent Deck remote & web guide](https://github.com/asheshgoplani/agent-deck/blob/main/docs/guide/remote-and-web.md)

**claude-session-orchestrator (division-software; Nurhak/claude-session-orchestrator redirects here): MCP server**
- "MCP server to manage all your Claude Code sessions across machines from one place: Claude app, voice mode, or another session".
  - "Sessions run in tmux on your machines, reached over SSH (Tailscale works well)", configured in `machines.yaml`.
  - The `Notification`, `Stop` and `SessionEnd` hooks report state: working, waiting_input, waiting_approval, idle, stopped.
  - Tools: `session_start`, `session_send`, `session_read`, `session_approve` (yes/no/always), `session_interrupt` and others.
  - Sessions start with `--remote-control`, so they also appear in the Claude app.
  - [GitHub](https://github.com/division-software/claude-session-orchestrator)
- Maturity:
  - Early (0.1), MIT. "The thinking stays in your Claude subscription; this server only forwards commands."
  - Linux is the tested platform. "The macOS and multi-machine paths are covered by tests but have had little real-world use."
  - "Planned: push notifications for pending approvals". It needs Node 24+, tmux and git.
  - 0 stars. Last commit 2026-11-19.
  - [GitHub](https://github.com/division-software/claude-session-orchestrator)

**Agentrooms (baryhuang/claude-code-by-agents)**
- Now a "Native macOS + iOS app for coordinating multiple coding-agent instances across local and remote machines".
  - Agents run wherever you install `@openagents-org/agent-connector`: "The app is the UI. The workspace endpoint is the backplane."
  - "agent-connector handles Claude OAuth for you on this machine."
  - "v0.2.x is a full rewrite", and the old Electron stack sits on the `pre-v1-archive` tag. The repo is a fork of sugyan/claude-code-webui.
  - Windows is not mentioned. Status, notifications and permission handling are not described.
  - [GitHub](https://github.com/baryhuang/claude-code-by-agents)
- MIT, 897 stars. Latest release v0.2.6 on 2026-05-18. Last commit 2026-05-22, about 6 months ago, so borderline stale. — [GitHub](https://github.com/baryhuang/claude-code-by-agents)

#### 1.2 Terminal/TUI session managers (single host: you run one on each server over SSH)

**Claude Squad (smtg-ai/claude-squad)**
- It "manages multiple Claude Code, Codex, Gemini (and other local agents including Aider) in separate workspaces".
  - Each agent gets a tmux session plus a git worktree.
  - `-y/--autoyes` is experimental and auto-accepts prompts.
  - You can attach, detach and resume its own sessions.
  - Prerequisites are tmux and `gh`.
  - The README covers no status/notification system and no SSH, and lists no OS (install is via brew or a bash script).
  - [GitHub](https://github.com/smtg-ai/claude-squad)
- AGPL-3.0, 8,850 stars. Latest release v1.0.20 on 2026-08-20. Last commit 2026-11-13. — [GitHub](https://github.com/smtg-ai/claude-squad)
- Conflict: Traycer says "Last repo push August 20, 2026" (that is the release date), but the commit feed shows activity on 2026-11-13. — [Traycer comparison](https://traycer.ai/compare/best-parallel-coding-agent-tools) vs [commits](https://github.com/smtg-ai/claude-squad/commits)

**CCManager (kbwo/ccmanager)**
- A CLI/TUI for sessions across worktrees and projects (Claude Code, Gemini, Codex, Cursor, Copilot, Cline, OpenCode, Kimi and others).
  - States are busy, waiting and idle. Status hooks "can execute custom commands when Claude Code session status changes", for example desktop notifications.
  - Experimental auto-approval uses Haiku to "Automatically approve safe prompts".
  - Restore "means starting the same command again, not resuming where it left off".
  - No SSH. Devcontainer support only. The Windows session path `%APPDATA%\ccmanager\sessions.json` is mentioned.
  - [GitHub](https://github.com/kbwo/ccmanager)
- MIT, 1,280 stars. Latest release v4.4.11 on 2026-10-27. — [GitHub](https://github.com/kbwo/ccmanager)

**Agent of Empires (agent-of-empires/agent-of-empires, formerly njbrake/agent-of-empires)**
- "A session manager for AI coding agents on Linux and macOS". It runs persistent tmux sessions with status detection and notifications.
- `aoe serve` gives "a web dashboard with phone access", and it is usable over SSH.
- No multi-host support. Windows "Only through WSL2". MIT.
- Nightly v1.25.1 on 2026-11-22.
- [GitHub](https://github.com/agent-of-empires/agent-of-empires)

**amux (mixpeek/amux)**
- "The agent control plane: run Claude Code, Codex and Gemini CLI agents in parallel with a shared task board…" It is "one Rust binary and SQLite on your own machine" and needs tmux 3.2+.
- Web dashboard on localhost:8824. Native iPhone/iPad/Mac apps, Android through the browser, remote access over Tailscale. You can "Watch, steer and approve".
- The Mac Dock/menu-bar badge shows "when agents need you".
- The server "Runs on macOS and Linux". No multi-host or SSH aggregation is described.
- License "MIT + Commons Clause". amux Cloud costs $39, $69 or $129 per month.
- [GitHub](https://github.com/mixpeek/amux)

**dmux (standardagents/dmux, formerly formkit/dmux):** MIT. Latest release v5.11.1 on 2026-08-16, which is also the last commit. — [GitHub](https://github.com/standardagents/dmux). A search-result summary of 2026 roundups calls it a "lightweight option for parallel Claude Code agents in isolated git worktrees" (secondary; I could not identify which roundup page said this, and I did not open it).

**claude_code_agent_farm (Dicklesworthstone):** "Orchestration framework for running 20+ Claude Code agents in parallel: automated bug fixing, best-practices sweeps, lock-based coordination, and real-time tmux monitoring". 925 stars, license NOASSERTION, no releases. Last commit 2026-09-21. — [GitHub](https://github.com/Dicklesworthstone/claude_code_agent_farm)

**workmux (raine/workmux):** MIT. Latest release v0.1.284 on 2026-11-21. I did not review its features. — [GitHub](https://github.com/raine/workmux)

#### 1.3 Single-host web UIs and remote controllers

**CloudCLI / Claude Code UI (siteboon/claudecodeui)**
- "A free open source webui/GUI that helps you manage your Claude Code session and projects remotely".
  - You self-host it on each machine (`npx @cloudcli-ai/cloudcli`, port 3001). It "auto-discovers every session from your `~/.claude` folder" and can resume conversations through a chat UI.
  - It supports Claude Code, Cursor CLI, Codex and OpenCode, using your own subscriptions.
  - A desktop companion has a Windows download and can "switch between local and remote workspaces".
  - The README does not mention push or desktop notifications or how permissions are approved.
  - License is AGPL-3.0-or-later.
  - [GitHub](https://github.com/siteboon/claudecodeui)
- 14,725 stars. Latest release CloudCLI UI v1.37.9 on 2026-11-16. — [GitHub](https://github.com/siteboon/claudecodeui)
- The hosted CloudCLI Cloud costs €7/mo (Hobby, 1 environment), €20 (Growth, 5) or €39 (Team). "There is no permanent free tier for the hosted service, but the open source version is free to self-host." — [cloudcli.ai](https://cloudcli.ai/)

**Vibe Kanban (BloopAI/vibe-kanban)**
- On 2026-04-10 the company announced: "Today we're shutting down bloop, the company behind Vibe Kanban."
  - The hosted remote services were removed after 30 days, but "local workspaces will continue to function".
  - "The Vibe Kanban project will live on, open source and community maintained."
  - [Vibe Kanban shutdown post](https://www.vibekanban.com/blog/shutdown)
- README:
  - It opens with "Vibe Kanban is sunsetting". It runs with `npx vibe-kanban` and is used in a browser.
  - It can run "on a remote server (e.g., via systemctl, Docker, or cloud hosting)" behind a Cloudflare Tunnel or ngrok, and can generate VS Code Remote-SSH links.
  - It supports Claude Code, Codex, Gemini CLI, Copilot, Amp, Cursor, OpenCode, Droid, CCR and Qwen Code.
  - Inline diff comments are sent back to the agent.
  - Apache-2.0.
  - [GitHub](https://github.com/BloopAI/vibe-kanban)
- 28,785 stars. Releases continue under community maintenance (v0.1.46 on 2026-11-15). — [GitHub](https://github.com/BloopAI/vibe-kanban)

**claude-code-viewer (d-kimuson):** "A full-featured web-based Claude Code client that provides complete interactive functionality for managing Claude Code projects". MIT, 1,307 stars. v0.8.2 on 2026-08-18, about 3 months without commits. — [GitHub](https://github.com/d-kimuson/claude-code-viewer)

**VibeTunnel (amantus-ai/vibetunnel):** "Turn any browser into your terminal & command your agents on the go." MIT, 4,709 stars. "1.0.0 Beta 18" on 2026-07-11. Last commit 2026-08-05. — [GitHub](https://github.com/amantus-ai/vibetunnel)

**Claude-Code-Remote (JessyTsui):** "Control Claude Code remotely via email、discord、telegram… receive notifications when Claude completes them, and send new commands by simply replying to emails." MIT, 1,290 stars, no releases. Last commit 2025-12-06, so stale (more than 11 months). — [GitHub](https://github.com/JessyTsui/Claude-Code-Remote)

**claude-code-telegram (now overwirehq/claude-code-telegram, formerly RichardAtCT):** v1.8.0 on 2026-09-22. Last commit 2026-10-01. I did not review its features. — [GitHub](https://github.com/overwirehq/claude-code-telegram)

**iOS-only SSH apps (secondary, from App Store listing summaries):** ServerCC manages Claude Code on remote servers over SSH, runs parallel sessions and keeps them running after the app closes. Claudette Echo is an SSH terminal for Claude Code that wraps sessions in tmux. — [ServerCC](https://apps.apple.com/us/app/servercc-remote-claude-code/id6759306046), [Claudette Echo](https://apps.apple.com/app/id6759467788)

#### 1.4 Local-only, macOS-only, or not driving Claude Code (poor fit for 3 Linux servers and a Windows client)

**Conductor (conductor.build; proprietary)**
- The site says "Run parallel coding agents on your Mac" with Claude Code, Codex and Cursor agents in "isolated workspaces", and shows version 0.98.0. It mentions no Windows/Linux and no SSH. — [conductor.build](https://www.conductor.build/)
- Meta acquired Conductor, reported on 2026-11-04. The team joined Meta Superintelligence Labs. — [SiliconANGLE](https://siliconangle.com/2026/11/04/meta-acquires-ai-coding-startup-conductor-whose-app-runs-several-coding-agents-at-once/), [InfoWorld](https://www.infoworld.com/article/4245065/meta-acquires-conductor-as-ai-coding-shifts-toward-multi-agent-development.html)
- Status conflict:
  - The Let's Data Science headline reads "ending sign-ups and shutting Conductor Cloud", and search summaries say desktop updates continue only until early 2027 (secondary).
  - Traycer reports "shutdown announced Nov 4, reversed Nov 13", quoting "Conductor isn't shutting down".
  - It listed archived pricing: free (local), Pro $50/mo, Teams $60/user/mo.
  - [Let's Data Science](https://letsdatascience.com/news/meta-acquires-conductor-ending-sign-ups-and-shutting-conduct-b7a47664) vs [Traycer comparison](https://traycer.ai/compare/best-parallel-coding-agent-tools)

**Paradev (formerly Superset; superset-sh/superset now redirects to ParadevAI/Paradev)**
- "Paradev was previously named Superset, so the command is still `superset`."
- "The desktop app runs on macOS, with an experimental Linux AppImage; Windows is not available yet."
- Remote access to "workspaces hosted on another machine, such as a Mac mini or a server" is a Pro feature. Cloud workspaces come with the Team and Ultra plans.
- Desktop notifications fire on finish or wait. Claude Code reports both. Mobile push is "not available yet".
- Agents run on "the plans and API keys you already have". MIT.
- [GitHub](https://github.com/ParadevAI/Paradev)
- 16,486 stars. Canary release on 2026-11-22. Pro costs $20/user/mo ($16 yearly). — [GitHub](https://github.com/ParadevAI/Paradev), [Traycer comparison](https://traycer.ai/compare/best-parallel-coding-agent-tools)

**Nimbalyst (nimbalyst/nimbalyst; successor of Crystal)**
- "Open-source visual workspace for building with Codex, Claude Code, OpenCode, and other coding agents".
  - Desktop for macOS 13+, Windows 10+ and Linux.
  - Sessions run in git worktrees and are tracked on a kanban board.
  - The iOS companion shows waiting/working agents, takes text or voice replies, lets you swipe and approve diffs, and sends a push notification when an agent waits.
  - No SSH or remote support. "Free and MIT licensed".
  - [GitHub](https://github.com/nimbalyst/nimbalyst)
- 2,096 stars. Latest release v0.84.3 on 2026-11-21. — [GitHub](https://github.com/nimbalyst/nimbalyst)
- (secondary) It reportedly "uses the same Claude Code CLI under the hood". — [Nimbalyst: for Crystal users](https://nimbalyst.com/crystal)

**Crystal (stravu/crystal):** The description reads "(Crystal is now Nimbalyst)". The final release, 0.3.5 on 2026-02-26, recommends moving to Nimbalyst. Deprecated and stale. MIT, 3,128 stars. — [GitHub](https://github.com/stravu/crystal), [search summary](https://nimbalyst.com/crystal)

**cmux (manaflow-ai/cmux):** "Open source Ghostty-based macOS terminal with vertical tabs and notifications for AI coding agents". 28,895 stars. GitHub shows the license as NOASSERTION; Traycer says GPL. Nightly on 2026-11-22. macOS only, with an iOS companion per Traycer. — [GitHub](https://github.com/manaflow-ai/cmux), [Traycer comparison](https://traycer.ai/compare/best-parallel-coding-agent-tools)

**Parallel Code (johannesjo/parallel-code):** MIT, macOS and Linux, "No Windows build listed" per Traycer. v5.1.0 on 2026-10-29. — [GitHub](https://github.com/johannesjo/parallel-code), [Traycer comparison](https://traycer.ai/compare/best-parallel-coding-agent-tools)

**Xum (formerly Mux; coder/mux now redirects to coder/xum)**
- "This project was renamed from Mux to Xum after Mux.com raised a trademark concern."
- "Xum has a custom agent loop but much of the core UX is inspired by Claude Code." It does not drive the Claude Code CLI.
- Binaries are offered "for macOS and Linux".
- Runtimes are Local, Worktree and SSH. AGPL-3.0.
- [GitHub](https://github.com/coder/xum)
- In the SSH runtime, "tool operations (file reads/edits, `bash`, etc.) execute on the remote machine". The page says nothing about Claude subscription auth. — [Xum SSH runtime](https://xum.cdr.dev/runtime/ssh.md)
- 2,081 stars. v0.32.5 on 2026-11-22. — [GitHub](https://github.com/coder/xum)

**Sculptor (imbue-ai/sculptor)**
- "Sculptor is a desktop app for running coding agents in parallel". It supports the Pi harness "in addition to Claude Code".
- Builds for Mac (Apple Silicon) and Linux; no Windows. A container backend runs "in Docker or on a remote (experimental)".
- "Experimental research preview". MIT, 285 stars. v0.50.0 on 2026-11-17.
- [GitHub](https://github.com/imbue-ai/sculptor)

**opcode (formerly Claudia; getAsterisk/opcode now redirects to winfunc/opcode)**
- "A powerful GUI app and Toolkit for Claude Code - Create custom agents, manage interactive Claude Code sessions, run secure background agents".
- AGPL-3.0, 22,458 stars.
- The last release is v0.2.0 on 2025-09-02, more than 14 months ago, though commits continue (2026-11-06).
- [GitHub](https://github.com/winfunc/opcode)

**HumanLayer / CodeLayer (humanlayer/humanlayer):** The description now reads "The best way to get AI coding agents to solve hard problems in complex codebases". Homepage humanlayer.dev/code. The latest release is tagged "legacy-final" (2026-06-19). Last commit 2026-11-16. 12,932 stars, Apache-2.0. I did not evaluate it further. — [GitHub](https://github.com/humanlayer/humanlayer)

#### 1.5 Renamed, acquired, pivoted, archived or stale leads (dated)
- **Omnara (omnara-ai/omnara) has pivoted.**
  - The repo is now "The open-source managed agent platform. A self-hostable alternative to Claude Managed Agents and OpenAI's Agents API". Apache-2.0, 3,437 stars, sdk-v0.1.52 on 2026-11-20. — [GitHub](https://github.com/omnara-ai/omnara)
  - It began as "Run Claude Code from anywhere" (Show HN). — [Show HN](https://hn.svelte.dev/item/44878650)
  - Runtimewire cites a company post dated 2026-01-28 that labels the remote-coding product historical. Emergent reports an open-source launch on 2026-10-21. — [Runtimewire](https://runtimewire.com/article/startup-spotlight-omnara-agent-control-plane), [Emergent](https://emergent.sh/news/omnara-launches-open-source-alternative) (secondary; the dates may describe different milestones)
- **Archived:**
  - sugyan/claude-code-webui (last release 0.1.56 on 2025-09-18). — [GitHub](https://github.com/sugyan/claude-code-webui)
  - coder/agentapi ("HTTP API for Claude Code, Goose, Aider, Gemini, Amp, and Codex"; last release v0.12.2 on 2026-05-27; last commit 2026-09-13). — [GitHub](https://github.com/coder/agentapi)
- **Renames and moves:**
  - Superset → Paradev. — [GitHub](https://github.com/ParadevAI/Paradev)
  - Mux → Xum. — [GitHub](https://github.com/coder/xum)
  - Claudia → opcode (org winfunc). — [GitHub](https://github.com/winfunc/opcode)
  - pedramamini/Maestro → RunMaestro/Maestro. — [GitHub](https://github.com/RunMaestro/Maestro)
  - Crystal → Nimbalyst. — [GitHub](https://github.com/stravu/crystal)
  - Emdash → "Emdash Classic". — [GitHub](https://github.com/generalaction/emdash)
  - njbrake → agent-of-empires org, formkit/dmux → standardagents/dmux, RichardAtCT → overwirehq (claude-code-telegram), Nurhak → division-software (claude-session-orchestrator). — GitHub redirects observed 2026-11-22 ([AoE](https://github.com/agent-of-empires/agent-of-empires), [dmux](https://github.com/standardagents/dmux), [telegram](https://github.com/overwirehq/claude-code-telegram), [orchestrator](https://github.com/division-software/claude-session-orchestrator))
- **Stale (no commits for 6+ months as of 2026-11-22):**
  - Crystal (2026-02-26, deprecated).
  - Claude-Code-Remote (2025-12-06).
  - Agentrooms (2026-05-22, borderline).
  - Toad / batrachianai (2026-05-26, borderline).
  - AutoMaker (2026-05-22).
  - tap-to-tmux (2026-05-13).
  - Commit feeds: [Crystal](https://github.com/stravu/crystal), [Claude-Code-Remote](https://github.com/JessyTsui/Claude-Code-Remote), [Agentrooms](https://github.com/baryhuang/claude-code-by-agents), [Toad](https://github.com/batrachianai/toad), [AutoMaker](https://github.com/AutoMaker-Org/automaker), [tap-to-tmux](https://github.com/flavio87/tap-to-tmux)
- **Commercial changes:**
  - Conductor was acquired by Meta (2026-11-04; status conflict above).
  - Vibe Kanban's company shut down (2026-04-10). The app is now community-maintained.
  - [SiliconANGLE](https://siliconangle.com/2026/11/04/meta-acquires-ai-coding-startup-conductor-whose-app-runs-several-coding-agents-at-once/), [Vibe Kanban shutdown](https://www.vibekanban.com/blog/shutdown)

#### 1.6 Comparison pages found (mostly vendor-written; use with caution)
- Traycer's "best tools to run multiple coding agents in parallel (2026)" is written by Anurag Sharma for a vendor that ranks itself first, as the page discloses. The header says "Checked Oct 26, 2026" and the body says "Last checked: November 7, 2026". — [Traycer](https://traycer.ai/compare/best-parallel-coding-agent-tools)
- Other 2026 roundups turned up in search but I did not open them. Most are written by vendors of competing tools: [Munder Difflin](https://munderdiffl.in/blog/best-claude-code-multi-agent-tools/), [AgentsRoom](https://agentsroom.dev/blog/best-multi-agent-coding-tools), [amux: 17 tools ranked](https://amux.io/guides/best-ai-agent-multiplexers-2026/), [ClawTab](https://clawtab.cc/articles/best-llm-agent-ides), [Parallel Code](https://parallelcode.app/compare/), [Nimbalyst](https://nimbalyst.com/blog/best-agent-management-tools-2026/)

### Inferences

**Comparison table (synthesis of the cited findings above, as of 2026-11-22).** Every tool runs multiple parallel Claude Code sessions (criterion a), so that column is left out. "n/r" means not retrieved, and "?" means not documented.

| Tool | (b) Multi-remote-host mechanism | (e) Windows 11 client | (d) Status / notifications | (c) Prompt · resume · approve | (g) Official CC CLI + subscription | (f) License · price | (f) Stars · last release | Flags |
|---|---|---|---|---|---|---|---|---|
| **Orca** | Yes: SSH targets; managed Orca server auto-installed per host; or a "Remote Orca Server" | Yes (desktop) | working/idle/blocked over SSH; "Needs you"; mobile pings | Mobile chat replies; per-agent terminal; approve UI ?; adopting external sessions ? | Yes (any CLI; "your own subscription") | MIT · free (no paid tier stated) | ~133k · v1.4.271 (2026-11-22) | Worktree-centric; very fast cadence; unusual star growth |
| **Happier** | Yes: `machine setup --ssh` installs a daemon; E2E relay (hosted or self-hosted) | Yes (desktop + web) | Attention center (permissions, questions, unread) across machines; push opens the exact session | Start sessions on any machine/folder; approvals in attention center; adopting non-Happier sessions ? | Yes ("existing subscriptions") | MIT · free; self-host relay | ~2.3k · v0.2.22 web bundle (2026-11-17) | Young; Happy derivative |
| **Happy** | Probably (any internet-connected machine running Happy); multi-computer UI suggested by desktop "Compute" settings | Yes (happy-desktop, preview builds) | Push on "needs input or finishes" | Start tasks from phone; continue sessions; approvals ? | Yes | MIT · free | 24.8k · iOS 2.0.0 (2026-11-03); desktop preview (2026-11-19) | CLI in maintenance mode |
| **Emdash Classic** | Yes: SSH remote projects (Workspace Runtime on Linux glibc host); profiles in Settings → Machines | Yes (installer/portable) | Hook-based status + notifications | Resume via hooks (app-started sessions only) | Uses installed CLIs (auth mode not stated) | Apache-2.0 · free | 6.3k · v1.2.13 (2026-11-19) | "Classic" while Emdash 2.0 is in early access |
| **Maestro** | Yes: SSH remote chosen per session; "Federation" for persistence | Claimed cross-platform (Windows build not directly checked) | TTS completion alerts; queue; web/QR phone control | Imports and resumes existing sessions; approvals not described | Yes (pass-through to installed CLIs) | AGPL-3.0 · pricing page not read | 3.6k · v1.1.1-RC (2026-11-21) | SSH agents stop when the laptop sleeps unless Federation |
| **Jean** | Yes: desktop connects to any number of `jean-server`s (Linux), installable over SSH | "Not fully tested" | Notification sounds; recaps | Multiple sessions per worktree; web UI per server | Yes ("your own CLI installations and subscriptions") | Apache-2.0 · free | 1.4k · v1.0.16 (2026-11-15) | Windows client untested |
| **AgentsRoom** | Yes: SSH profiles; agent launched on host; tmux keep-alive option | Yes | "Notifications" + mobile companion (not detailed) | ? | BYO Claude (mode not stated) | License not stated · Free ≤6 agents; Pro €7.99/mo | n/r · page updated 2026-11-22 | Free tier < 9 agents |
| **T3 Code** | Server mode on any machine (LAN/Tailscale/T3 Connect); one client with many servers ? | Yes | ? | Approve steps from phone | Yes ("drives the agents you are already signed in to") | MIT · free | n/r · nightly 0.1.12 (2026-11-22) | Nightly/early only |
| **Traycer** | Yes: registered hosts (`traycer host ensure`; systemd on Linux); transport undocumented | Yes (vendor claim) | ? | ? | ? (agents use host-installed tools) | MIT (vendor claim) · Free; Sync $16–20/user/mo | n/r | Vendor-written evidence |
| **Agent Deck** | Yes: `remote add` over SSH; cross-remote session list; coarse remote status | WSL only (web UI in any browser) | working/waiting/done; web Fleet kanban; browser push (unfocused tab) | Web terminal; prompts/approvals through the terminal (not documented) | Yes (wraps CLIs) | MIT · free | 1.3k · v1.16.40 (2026-11-22) | TUI-first |
| **claude-session-orchestrator** | Yes: SSH + tmux on each machine (`machines.yaml`) | Client is the Claude app or any MCP client | Hooks give working/waiting_input/waiting_approval; push planned | `session_send` / `session_approve` / `session_start` | Yes | MIT · free | 0 · no releases (commit 2026-11-19) | v0.1; only Linux tested |
| **CloudCLI** | No: one self-hosted UI per machine; paid cloud environments | Browser; Windows desktop companion | Not documented | Auto-discovers `~/.claude` sessions; resume; chat | Yes (own subscriptions) | AGPL-3.0 · self-host free; Cloud €7–39/mo | 14.7k · v1.37.9 (2026-11-16) | No cross-host aggregation documented |
| **Vibe Kanban** | No: one instance per server (browser over a tunnel); Remote-SSH editor links | Browser | Not in README | Review comments go back to the agent | Uses installed CLIs | Apache-2.0 · free | 28.8k · v0.1.46 (2026-11-15) | Company closed 2026-04-10; community-maintained |
| **Claude Squad** | No (run one per server) | Unix/tmux (WSL presumably) | Not documented | Attach/detach/resume own sessions; experimental autoyes | Yes (wraps CLI) | AGPL-3.0 · free | 8.9k · v1.0.20 (2026-08-20) | n/a |
| **CCManager** | No | Possibly (Windows path documented) | busy/waiting/idle + status hooks | Prompt-first worktrees; Haiku auto-approval | Yes (wraps CLI) | MIT · free | 1.3k · v4.4.11 (2026-10-27) | n/a |
| **Agent of Empires** | No (works over SSH) | WSL2 only | Status detection + notifications; `aoe serve` web | ? | Yes (wraps CLI) | MIT · free | n/r · nightly (2026-11-22) | n/a |
| **amux** | No (single server; Tailscale) | Browser only | Mac badge "when agents need you" | "Watch, steer and approve" | Yes (wraps CLIs) | MIT + Commons Clause · Cloud $39–129/mo | n/r · 2026-11-22 | n/a |
| **Nimbalyst** | No | Yes | Mobile push on waiting; kanban | Mobile reply/approve diffs | Reportedly the CC CLI | MIT · free | 2.1k · v0.84.3 (2026-11-21) | Local worktrees only |
| **Paradev (ex-Superset)** | Remote machine access (Pro) | No (macOS; experimental Linux) | Desktop finish/waiting; no mobile push yet | ? | Yes ("plans and API keys you already have") | MIT · Pro $20/user/mo | 16.5k · canary (2026-11-22) | Renamed |
| **Conductor** | No | No (macOS) | ? | ? | Runs CC/Codex/Cursor | Proprietary | n/r · v0.98.0 | Acquired by Meta 2026-11-04; status conflicting |
| **Xum (ex-Mux)** | SSH runtime | No (macOS/Linux) | Sidebar status | ? | No (own agent loop) | AGPL-3.0 | 2.1k · v0.32.5 (2026-11-22) | Renamed (trademark) |
| **Agentrooms** | Yes (agent-connector on each machine) | No (macOS/iOS) | ? | @mention routing | "handles Claude OAuth" | MIT | 0.9k · v0.2.6 (2026-05-18) | ~6 months stale |
| **Omnara** | n/a | n/a | n/a | n/a | No longer wraps the CC CLI | Apache-2.0 | 3.4k | Pivoted to a managed-agent platform |

- The field splits into two architectures:
  - **Server-side persistence:** a per-host daemon or tmux keeps agents alive when the Windows client closes. This covers Orca's managed server, Emdash's tmux, Jean's `jean-server`, Happier's daemon, AgentsRoom's tmux option, Agent Deck and claude-session-orchestrator.
  - **Client-owned SSH processes:** Maestro without Federation. This matters because the user wants to close the desktop app and stop keeping three VS Code windows open.
- Most desktop orchestrators are git-worktree/task-centric: they create a worktree per task. The user's habit of opening an existing checkout on each server and running ~3 sessions in it may need adjusting. Xum explicitly supports working in an existing host directory (isolation "None"). For Orca and Emdash I could not confirm the same.
- No tool I verified claims it can attach to a live session running inside the VS Code extension. Because extension conversations are shared with the CLI (`claude --resume`), and with Remote-SSH they appear to live in the server's `~/.claude`, the practical migration path is to resume them from a terminal on the server inside the new tool. CloudCLI's `~/.claude` auto-discovery and Maestro's session import are the only explicit "adopt existing sessions" features I found. This is an inference, not tested.
- For criterion (g), all of the shortlisted candidates (Orca, Happier, Emdash, Maestro, Jean, T3 Code, Agent Deck) launch the user's installed `claude` CLI, so a Pro/Max login should carry over. Xum and the post-pivot Omnara are the exceptions: they run their own agent loops.

### Gaps
- I did not hands-on test any tool. Permission-approval UX (a button in the UI versus typing into an embedded terminal) is not documented for Orca, Emdash, Maestro, Jean, AgentsRoom or T3 Code.
- Windows-desktop toast notifications for agents on remote hosts are not explicitly documented for Orca, Emdash, Happier or Maestro. Their docs mention status and mobile push.
- Orca's star count (133.0k on the GitHub page, ~106k in Traycer's early-Nov check) is unusually high. I did not investigate star quality or project governance.
- Star counts for T3 Code, Agent of Empires, amux, dmux, Parallel Code and workmux, and pricing for Maestro and Orca, were not retrieved (GitHub API rate limit, pages not read).
- Whether Happy (as opposed to Happier) shows multiple machines in one view is only suggested (desktop "Compute" settings, secondary marketing summary), not confirmed.
- Conductor's post-acquisition status conflicts between sources (shutdown/sign-up end versus a "reversed Nov 13" claim). It is irrelevant to this user (macOS-only) but unresolved.
- Not researched: commercial terminals with agent panels and SSH (Warp, Wave Terminal, WezTerm), Zed's remote development, Coder Tasks (its building block coder/agentapi is archived), and Anthropic's current terms on third-party tools using a subscription login.
- Out of scope but worth flagging to the coordinator: claude-session-orchestrator depends on Claude Code's official `--remote-control` feature. A search also surfaced an Anthropic doc on Claude Desktop "SSH remote sessions" (claude.com/docs/third-party/claude-desktop/ssh-remote-sessions) and a remote-SSH guide in the visualizer project "clawd-on-desk" (github.com/rullerzhou-afk/clawd-on-desk). I did not open either.

## 2. Which 2 to 4 tools come closest to the user's need today, and what gaps remain?

### Takeaway
The closest fits are **Orca**, **Happier**, **Emdash Classic**, and either **Maestro** or **Jean**, depending on the trade-off below. Each has a Windows client, launches agents on remote Linux hosts, and reuses the Claude subscription.
- **Orca:** the best all-round desktop option. Windows client, SSH hosts with a server-side managed runtime, real-time per-agent status, mobile pings.
- **Happier:** the closest to a cross-machine "control room". One list across machines, an attention center for permission requests, push into the exact session.
- **Emdash Classic:** a mature open-source desktop with first-class SSH remote projects.
- **Maestro or Jean:** Maestro gives per-session SSH remotes and session import, but its agents stop when the laptop sleeps unless Federation is on. Jean was designed for many servers, but its Windows client is untested.

None of them provides a Gather-style "rooms = servers, characters = sessions" view. Most group work by repo/worktree, with the host as a secondary attribute.

### Cited Findings
- Orca: Windows, macOS and Linux desktop. SSH targets with a managed Orca server per host. Remote PTY sessions survive closing the app. "Agent status (working / idle / blocked) propagates over SSH". Mobile pings "when an agent needs you". MIT. "Your own subscription". — [Orca SSH docs](https://orca.dev/docs/ssh), [Orca README](https://raw.githubusercontent.com/stablyai/orca/main/README.md), [GitHub](https://github.com/stablyai/orca)
- Happier: `happier machine setup --ssh user@host`. Sessions followed "from one list, whichever machine they run on". An attention center for permission requests and questions across machines. Push opens the exact session. Windows desktop and web clients. Existing subscriptions. Self-hostable E2E relay. MIT. — [Happier README](https://raw.githubusercontent.com/happier-dev/happier/dev/README.md)
- Emdash Classic: Windows build. Remote projects where "agents and tools live on the selected machine". tmux keeps TUI agents alive across disconnects. Hooks for status, notifications and resume. Apache-2.0. — [Emdash README](https://github.com/generalaction/emdash), [Emdash remote projects](https://emdash.com/docs/remote-development/remote-projects)
- Maestro: several SSH remotes, each chosen per session. Imports and resumes existing sessions. Web/QR phone control and TTS notifications. But "its turns stop when your laptop sleeps or loses the connection" unless Federation is used. — [Maestro SSH docs](https://docs.runmaestro.ai/ssh-remote-execution), [Maestro README](https://github.com/RunMaestro/Maestro)
- Jean: the desktop connects to any number of `jean-server` instances (Linux), installable over SSH, with remote projects in the same sidebar. Windows is "Not fully tested". — [Jean README](https://github.com/coollabsio/jean)
- Honorable mentions:
  - Agent Deck: SSH remotes aggregated, web Fleet kanban plus push, but Windows only through WSL. — [Agent Deck guide](https://github.com/asheshgoplani/agent-deck/blob/main/docs/guide/remote-and-web.md)
  - AgentsRoom: Windows, SSH plus tmux keep-alive, but the free tier caps at 6 parallel agents and the license is not stated. — [AgentsRoom SSH](https://agentsroom.dev/features/ssh-connections), [pricing](https://agentsroom.dev/pricing)
  - T3 Code: Windows, server mode, but only nightly builds. — [T3 Code README](https://github.com/pingdotgg/t3code)
- Ruled out by platform or design:
  - Conductor: macOS only, acquired by Meta. — [conductor.build](https://www.conductor.build/)
  - Paradev: no Windows. — [GitHub](https://github.com/ParadevAI/Paradev)
  - Xum: no Windows, own agent loop. — [GitHub](https://github.com/coder/xum)
  - cmux: macOS only. — [GitHub](https://github.com/manaflow-ai/cmux)
  - Nimbalyst: no remote support. — [GitHub](https://github.com/nimbalyst/nimbalyst)
  - Agentrooms: macOS/iOS, stale. — [GitHub](https://github.com/baryhuang/claude-code-by-agents)
  - Sculptor: no Windows, research preview. — [GitHub](https://github.com/imbue-ai/sculptor)

### Inferences
- **Ranking for this user** (Windows 11, 3 Linux servers over SSH, ~9 Claude Code sessions, wants one window plus done/permission alerts):
  1. **Orca.** It best matches "one Windows app, many SSH servers, live status". Agents survive app close on the server. The main risks are worktree-centric workflows and an extremely fast release cadence (daily versions).
  2. **Happier.** It best matches "see immediately what needs input across machines" (attention center plus push) and has a phone story. The risks are project youth (v0.2.x) and dependence on a relay (hosted, or self-hosted on one of the servers). It is a chat/control client rather than an IDE: there is less diff/file UI than in Orca or Emdash (inferred from README scope).
  3. **Emdash Classic.** The most conventional "desktop IDE for agents over SSH". The risks: simultaneous multi-host use is not explicitly documented, though the machines list implies it, and the "Classic" label suggests the vendor is moving to Emdash 2.0.
  4. **Maestro or Jean.** Maestro if the user mostly keeps the desktop awake and values importing existing sessions. Jean if they want each server to host its own persistent `jean-server` and can tolerate an untested Windows client (or use Jean's per-server web UI).
- **Suggested evaluation:** connect one server first and check four things. (1) Can a session run in the existing checkout rather than a new worktree? (2) How are Claude permission prompts surfaced on Windows: toast, badge, or terminal-only? (3) Do agents keep running when the Windows app closes? (4) Can a VS Code-extension conversation be continued with `claude --resume` inside the tool's terminal on the server?
- **Gaps that remain even for the best options:**
  - No "virtual office" visualization.
  - No verified adoption of sessions running live inside the VS Code extension.
  - Permission approval is usually terminal-style rather than a structured button. Happier's attention center and claude-session-orchestrator's `session_approve` are the explicit exceptions.
  - Most tools assume one git worktree per task.
  - The Windows notification paths for remote agents are unverified.

### Gaps
- No independent reviews or Reddit/HN user reports were found for Happier, Jean or Orca's SSH mode specifically. Maturity is judged only from releases and documentation.
- I could not verify whether Orca, Emdash or Jean let a session work directly in an existing remote directory without creating a git worktree.
- I could not verify whether Maestro's Windows build exists as a release asset, or whether its session import covers sessions on SSH remotes.

## 3. Is there an established DIY pattern for this multi-server setup?

### Takeaway
Yes, and it is consistent across 2025–2026 write-ups:
1. Run each Claude Code session inside **tmux on its server**, so it survives disconnects.
2. Connect over **SSH, mosh or Tailscale**.
3. Wire **Claude Code hooks** (`Notification` for permission/idle prompts, `Stop` for "finished") to a push channel: **ntfy** (self-hosted or ntfy.sh), Slack, Telegram or Pushover.
4. Optionally deep-link from the phone straight into the right tmux pane (tap-to-tmux).

Packaged versions of the same idea include Agent Deck's SSH remotes and claude-session-orchestrator, which uses tmux, SSH and hooks behind an MCP server.

### Cited Findings
- The Claude Code `Notification` hook fires "When Claude Code sends a notification". Its matcher types include `permission_prompt`, `idle_prompt`, `elicitation_dialog`, `agent_needs_input` and `agent_completed`. `Stop` fires "When Claude finishes responding". — [Claude Code hooks docs](https://code.claude.com/docs/en/hooks)
- The hooks docs show a `Notification` hook emitting a desktop notification through OSC 777. Inside tmux this needs `set -g allow-passthrough on` (tmux 3.3+). The sequence is only written "in an interactive session". — [Claude Code hooks docs](https://code.claude.com/docs/en/hooks)
- tap-to-tmux (MIT):
  - It sends "Push notifications and one-tap deep links for AI agents running in tmux on a remote server".
  - Hooks: Claude Code `Notification` (permission needed, waiting for input) and `Stop` (finished). Delivery via ntfy, with Slack built in.
  - Tapping a notification in Blink Shell "opens an SSH connection straight into the exact tmux pane". Deep links are iOS-only.
  - Windows desktop users go through Slack. It requires tmux, jq, curl and python3.
  - 38 stars. v0.1.1 on 2026-03-18. Last commit 2026-05-13.
  - [tap-to-tmux](https://github.com/flavio87/tap-to-tmux)
- Roger Gonzalez's setup (2026-02-10):
  - Android Termux → mosh → home server → SSH → work PC, with Claude Code in a single tmux session named `claude` and one window per task.
  - Hooks: `PreToolUse` (matcher `AskUserQuestion`) and `Stop` call a script that posts to a self-hosted ntfy topic with a token. It notifies only when `SSH_CONNECTION` is set.
  - He suggests Pushover, Gotify, Telegram or Poke as alternatives, and Tailscale if you have no WireGuard. Public ntfy.sh means "anyone who knows the topic can send notifications".
  - [rogs.me](https://rogs.me/2026/02/claude-code-from-the-beach-my-remote-coding-setup-with-mosh-tmux-and-ntfy/)
- (secondary) Other write-ups describe the same building blocks:
  - A Stop hook that posts to ntfy. — [DEV Community](https://dev.to/sora_uzu/making-claude-code-send-notifications-to-my-phone-a-stop-hook-and-ntfy-3hbp)
  - tmux plus Tailscale plus a phone client (2025-09-03). — [dbmcco](https://dbmcco.github.io/2025/09/03/my-development-setup-tmux-tailscale-claude)
  - hex/claude-tmux, which saves named SSH hosts and opens remote sessions in tmux panes. — [hex/claude-tmux](https://github.com/hex/claude-tmux)
  - tmux sessions do not survive a server reboot without plugins. — [implicator.ai](https://implicator.ai/tmux-keeps-ai-coding-agents-running-for-days-after-you-disconnect/)
- Packaged versions of the pattern:
  - Agent Deck: `agent-deck remote add` over SSH, a cross-remote session list, web UI with browser push. — [Agent Deck guide](https://github.com/asheshgoplani/agent-deck/blob/main/docs/guide/remote-and-web.md)
  - claude-session-orchestrator: tmux over SSH plus `Notification`/`Stop`/`SessionEnd` hooks, controlled from the Claude app or any MCP client. — [GitHub](https://github.com/division-software/claude-session-orchestrator)
  - CCManager: status hooks that run custom commands on state changes. — [GitHub](https://github.com/kbwo/ccmanager)
- (secondary) A 2026 article presents tmux, together with mosh and SSH, as the runtime layer for coding agents ("tmux in the Coding Agents Era: Why a 2007 Tool Is Back at the Center"). I saw only a search summary and did not open the article. — [pasqualepillitteri.it](https://pasqualepillitteri.it/en/news/3493/tmux-runtime-coding-agents-2026)

### Inferences
- A sketch for this user's Windows 11 + 3 Linux servers setup. This is my synthesis, not a single published recipe:
  - Windows Terminal with one profile per server running `ssh -t <server> "tmux new -A -s claude"`, plus one tmux window per Claude session (~3 per server).
  - A shared `~/.claude/settings.json` hook on each server that posts `Notification` (permission_prompt/idle_prompt) and `Stop` events to one ntfy topic or a Slack/Telegram channel, tagged with hostname and tmux window.
  - The ntfy web app/PWA or Slack on the Windows desktop, plus the ntfy app on the phone.
  - Existing VS Code-extension conversations continued with `claude --resume` inside tmux on the same server.
- An optional extra is Agent Deck in WSL, or `agent-deck web`, as a single status board over the three servers.
- The DIY route is the most robust and transparent: sessions persist server-side, and it uses the official CLI and subscription. It lacks a polished single-pane GUI and structured permission buttons. Its notification quality depends on correct hook matchers and on tmux passthrough (the latter only for OSC-based local alerts).

### Gaps
- I found no authoritative, widely endorsed "standard" guide for exactly 3 servers × 3 sessions. The pattern is assembled from individual blogs and small projects.
- Windows-native options were not researched: WezTerm SSH domains, Wave Terminal SSH connections, Warp's agent panel, or a Windows ntfy desktop client. Their suitability as the "one window" for a DIY setup is unverified.
- No Reddit/HN threads were retrieved, so community preferences (for example tmux vs. zellij, ntfy vs. Pushover) are not quantified.
