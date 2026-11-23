# Technical feasibility of a custom "virtual office" (Gather-style) app for controlling many Claude Code sessions on several remote Linux servers

Research date: 2026-11-22. Version snapshot used throughout: Claude Code CLI `@anthropic-ai/claude-code` 2.1.330 (published 2026-11-20), TypeScript Agent SDK `@anthropic-ai/claude-agent-sdk` 0.3.330 (2026-11-20), Python `claude-agent-sdk` 0.2.187 (2026-11-20). Sources: [npm claude-code](https://www.npmjs.com/package/@anthropic-ai/claude-code), [npm claude-agent-sdk](https://www.npmjs.com/package/@anthropic-ai/claude-agent-sdk), [PyPI claude-agent-sdk](https://pypi.org/project/claude-agent-sdk/). Version numbers come from the npm and PyPI registry APIs on 2026-11-22.

User context assumed: Windows 11 desktop, 3 VS Code windows over Remote-SSH to 3 Linux servers, about 3 Claude Code extension chats per window (about 9 concurrent sessions).

---

## 1. How to drive Claude Code sessions programmatically and detect their state (Agent SDK, headless CLI, hooks)

### Takeaway
As of November 2026 everything needed is officially documented. Use the Agent SDK (TS/Python), or `claude -p` with `--input-format stream-json --output-format stream-json`, to send tasks, stream progress, resume, fork and interrupt sessions. Permission prompts and clarifying questions arrive as callbacks. A UI can map states cleanly from several official signals: SDK `session_state_changed` (`running` / `idle` / `requires_action`), `claude agents --json` (`working` / `blocked` / `done` / `failed` / `stopped` plus `waitingFor`), and hooks (`PermissionRequest`, `Notification` with `permission_prompt` / `idle_prompt` / `agent_needs_input` / `agent_completed`, `Stop`, `SessionStart` / `SessionEnd`).

### Cited Findings
**Agent SDK basics**
- The Agent SDK is "A library that runs the Claude Code binary, with Claude Code's capabilities, such as built-in tools, permissions, sessions, and hooks". It is available for Python and TypeScript. For other languages the docs say to "run the CLI as a subprocess with the `-p` flag and `--output-format json`." — [Agent SDK overview](https://code.claude.com/docs/en/agent-sdk/overview)
- The TS SDK bundles a native Claude Code binary as an optional platform dependency, and "The SDK version tracks the bundled Claude Code version. SDK v0.3.191 bundles Claude Code v2.1.191". `pathToClaudeCodeExecutable` can point to a separately installed `claude`. — [TypeScript SDK reference](https://code.claude.com/docs/en/agent-sdk/typescript)
- The TS SDK has a `spawnClaudeCodeProcess` option: "Custom function to spawn the Claude Code process. Use to run Claude Code in VMs, containers, or remote environments". It receives `SpawnOptions { command, args, cwd, env, signal }`. The docs also say that if `spawnClaudeCodeProcess` "runs Claude Code on another machine", `prewarm()` must get a `cwd` that exists there. — [TypeScript SDK reference](https://code.claude.com/docs/en/agent-sdk/typescript)
- The `Query` object exposes `interrupt()`, `setPermissionMode()`, `setModel()`, `applyFlagSettings()`, `supportedCommands()`, `streamInput()`, `stopTask()` and `close()`. `interrupt()`, `setPermissionMode()` and `setModel()` are "only available in streaming input mode". — [TypeScript SDK reference](https://code.claude.com/docs/en/agent-sdk/typescript)
- `SDKSessionStateChangedMessage` (`type: "system"`, `subtype: "session_state_changed"`) carries `state: "idle" | "running" | "requires_action"`, where `requires_action` means "the session is blocked on an answer to a request it sent your host, such as a permission prompt". It is enabled with `CLAUDE_CODE_EMIT_SESSION_STATE_EVENTS=1`. The docs note "Claude Code can report the same state more than once". — [TypeScript SDK reference](https://code.claude.com/docs/en/agent-sdk/typescript)
- `SDKStatusMessage` reports `status: "compacting" | null`. Background task lifecycle messages (`task_started`, `task_progress`, `task_notification`) are also emitted. — [TypeScript SDK reference](https://code.claude.com/docs/en/agent-sdk/typescript)

**Sessions: continue, resume, fork, list**
- `continue`, `resume` (by session ID) and `forkSession` / `fork_session` are options on `query()`. Python offers `ClaudeSDKClient` for multi-turn chat. The experimental TS "V2 session API" (`createSession()`) "was removed in TypeScript Agent SDK 0.3.142". — [Agent SDK sessions](https://code.claude.com/docs/en/agent-sdk/sessions)
- `listSessions()`, `getSessionMessages()`, `getSessionInfo()`, `renameSession()` and `tagSession()` (TS), plus their Python equivalents, enumerate and organize sessions on disk. — [Agent SDK sessions](https://code.claude.com/docs/en/agent-sdk/sessions)

**Permissions and clarifying questions**
- `canUseTool` fires both when a tool needs approval and when Claude calls `AskUserQuestion`. "The callback can stay pending indefinitely. Execution remains paused until your callback returns." For long waits, a `PreToolUse` hook can return a `defer` decision so the process can exit and resume later. — [Handle approvals and user input](https://code.claude.com/docs/en/agent-sdk/user-input)
- Allowed responses are allow (optionally with modified `updatedInput`, or with `updatedPermissions` to "approve and remember") and deny with a message. `AskUserQuestion` carries 1-4 questions with 2-4 options each, and the app returns an `answers` map. `AskUserQuestion` "is not currently available in subagents". — [Handle approvals and user input](https://code.claude.com/docs/en/agent-sdk/user-input)
- An earlier step (deny rules, permission mode, allow rules) can decide a call before `canUseTool` runs. A `PermissionRequest` hook can send external notifications "when Claude is waiting for approval". — [Handle approvals and user input](https://code.claude.com/docs/en/agent-sdk/user-input)

**Headless CLI**
- Output formats are `text`, `json` and `stream-json`. `stream-json` with `--verbose --include-partial-messages` streams token deltas. The last line is a `result` message with session metadata and cost. The `system/init` event carries a `capabilities` array (e.g. `interrupt_receipt_v1`) for feature detection. `system/api_retry` events carry error categories including `rate_limit`. — [Run Claude Code programmatically](https://code.claude.com/docs/en/headless)
- CLI flags: `--input-format` (`text`, `stream-json`), `--replay-user-messages`, `--session-id` ("must be a valid UUID"), `--fork-session`, `--no-session-persistence`, `--name/-n`, and `--permission-prompts` ("With the default `host`, Claude Code sends them to the Agent SDK host or the `--permission-prompt-tool` tool… Requires Claude Code v2.1.259 or later"). — [CLI reference](https://code.claude.com/docs/en/cli-reference)
- Since v2.1.302, `claude -p` starts in Manual mode when nothing sets a permission mode. "A call that needs approval is denied unless something approves it, such as a `PermissionRequest` hook or a `--permission-prompt-tool`." — [Run Claude Code programmatically](https://code.claude.com/docs/en/headless)
- `--bare` "is the recommended mode for scripted and SDK calls, and will become the default for `-p` in a future release". However, "In bare mode, Claude Code never reads OAuth credentials or the system keychain", so bare mode needs an API key. — [Run Claude Code programmatically](https://code.claude.com/docs/en/headless)
- Signals: SIGTERM exits with code 143 and leaves the turn unfinished. "To end the turn instead, send SIGINT, or call the Agent SDK's `interrupt()`." On resume the interrupted turn stays as is unless `CLAUDE_CODE_RESUME_INTERRUPTED_TURN=1`. — [Run Claude Code programmatically](https://code.claude.com/docs/en/headless)
- Security note: without `--bare`, "a `-p` session runs the hooks in a project's `.claude/settings.json` and connects the servers in its `.mcp.json`, even in a folder you've never trusted… A `-p` session shows no workspace trust dialog". — [Run Claude Code programmatically](https://code.claude.com/docs/en/headless)

**Hooks**
- Hook events include `SessionStart`, `UserPromptSubmit`, `PreToolUse`, `PermissionRequest`, `PermissionDenied`, `PostToolUse`, `PostToolUseFailure`, `Notification`, `SubagentStart`, `SubagentStop`, `TaskCreated`, `TaskCompleted`, `Stop`, `StopFailure` ("When the turn ends due to an API error"), `PreCompact` / `PostCompact`, `Elicitation`, `SessionEnd`, and others. — [Hooks reference](https://code.claude.com/docs/en/hooks)
- `Notification` matchers include `permission_prompt`, `idle_prompt`, `agent_needs_input`, `agent_completed`, `elicitation_dialog`, `auth_success` and `quota_auto_resume_*`. — [Hooks reference](https://code.claude.com/docs/en/hooks)
- Every hook gets `session_id`, `transcript_path`, `cwd`, `hook_event_name` and `permission_mode` (`default` / `plan` / `acceptEdits` / `auto` / `dontAsk` / `bypassPermissions`). Hook types are `command`, `http` (POST JSON to a URL, with headers interpolated only from `allowedEnvVars`), `mcp_tool`, `prompt` and `agent`. Command hooks can be `async`. — [Hooks reference](https://code.claude.com/docs/en/hooks)

**Background sessions and agent view (official, research preview)**
- `claude --bg --name "<name>" "<prompt>"` starts a background session run by a supervisor process. `claude agents --json [--all]` prints sessions with `state` = `working` / `blocked` / `done` / `failed` / `stopped`. While the process is alive, `status` = `busy` / `waiting` / `idle`, and `waitingFor` = `permission prompt` / `input needed` / `sandbox request` / `worker request` / `dialog open`. Entries carry `id`, `sessionId`, `name`, `cwd`, `pid`, `kind` (`interactive` | `background`) and `startedAt`. — [Agent view](https://code.claude.com/docs/en/agent-view)
- Other commands: `claude attach <id|name>`, `claude logs <id>`, `claude stop <id>`, `claude respawn <id>`, `claude rm <id>` and `claude daemon status`. The docs say "The files under `~/.claude/jobs/<id>/` are not a stable interface" and recommend polling `claude agents --json --all`. Agent view is a research preview: "The interface and keyboard shortcuts may change". — [Agent view](https://code.claude.com/docs/en/agent-view)

### Inferences
- A UI state machine per character can be driven by:
  - **Working**: SDK `running`, agent view `working`, or hook `UserPromptSubmit` / `PreToolUse`.
  - **Needs permission**: SDK `requires_action` plus a pending `canUseTool` for a non-`AskUserQuestion` tool, agent view `waitingFor: permission prompt`, or hook `PermissionRequest` / `Notification:permission_prompt`.
  - **Asked a question**: `canUseTool` with `toolName == "AskUserQuestion"`, or agent view `waitingFor: input needed`.
  - **Done / idle**: SDK `idle` plus `result`, agent view `done`, or hook `Stop` / `Notification:idle_prompt`.
  - **Error**: `result` error subtypes, hook `StopFailure`, or agent view `failed`.
  - **Compacting**: `SDKStatusMessage`.
- A Gather-style "click character → send task" maps to `streamInput()` (SDK) or writing a `{"type":"user","message":{...}}` line to stdin in stream-json mode. "Stop" maps to `interrupt()` or SIGINT.
- The TS SDK is the most complete control surface: `canUseTool`, `interrupt`, state events and `spawnClaudeCodeProcess`. The Python SDK lacks some TS-only features. For example, `applyFlagSettings()` "is TypeScript-only" per the [TypeScript SDK reference](https://code.claude.com/docs/en/agent-sdk/typescript).

### Gaps
- The raw stdin/stdout control protocol that the SDK uses to carry `canUseTool` and `interrupt` over `claude -p --input-format stream-json` is not documented as a standalone public protocol in the pages read. A non-SDK client (e.g. Rust) driving `claude -p` directly would have to rely on hooks or `--permission-prompt-tool` for approvals, or reverse-engineer the SDK protocol. This was not verified.
- I did not verify whether the Python SDK offers a pluggable transport equivalent to TS `spawnClaudeCodeProcess`.

---

## 2. Remote execution from a Windows 11 desktop: SSH spawn vs per-host daemon vs Remote Control vs transcript watching (reliability and security)

### Takeaway
All four patterns are technically viable, but they differ sharply in robustness.
- **(a) Spawning `claude` over an SSH exec channel** is simplest. The TS SDK even has `spawnClaudeCodeProcess` for "remote environments". But the run dies or is orphaned when SSH or the laptop drops, unless it is wrapped by tmux, systemd or a supervisor.
- **(b) A small per-server daemon** (Agent SDK + WebSocket/JSON-RPC bound to localhost or a Unix socket, reached only through an SSH tunnel) is the robust choice.
- **(c) Anthropic's Remote Control** relay is official, outbound-only and multi-session (server mode, capacity default 32). It exposes no documented API for a custom client, so it is a no-code alternative UI rather than a building block.
- **(d) Watching `~/.claude/projects` JSONL** works for observing but the format is officially unstable. Hooks are the better observation channel.

### Cited Findings
- TS SDK `spawnClaudeCodeProcess` is explicitly intended to "run Claude Code in VMs, containers, or remote environments". The SDK hands the spawn function `command`, `args`, `cwd`, `env` and an AbortSignal, and the custom function returns a `SpawnedProcess`. — [TypeScript SDK reference](https://code.claude.com/docs/en/agent-sdk/typescript)
- Remote Control "Limitations": "If you run `claude` from a terminal on a remote machine, start it inside `tmux` or `screen` to keep the session running after you disconnect from SSH." In server mode, after an extended network outage "Claude Code gives up after roughly 10 minutes and the `claude remote-control` process exits." — [Remote Control](https://code.claude.com/docs/en/remote-control)
- Remote Control transport: "Your local Claude Code session makes outbound HTTPS requests only and never opens inbound ports on your machine. When you start Remote Control, it registers with the Anthropic API and polls for work." "All traffic travels through the Anthropic API over TLS." — [Remote Control](https://code.claude.com/docs/en/remote-control)
- Remote Control server mode: `claude remote-control` (alias `claude rc`) supports:
  - `--spawn same-dir|worktree|session`, `--capacity <N>` ("Maximum number of concurrent sessions. Default is 32"), `--permission-mode`, `--name` and `--settings` (v2.1.321+).
  - `/remote-control` also works inside the VS Code extension.
  - "One remote session per interactive process: outside of server mode".
  - Requirements: "available on Pro, Max, Ultra, Team, and Enterprise plans. API keys are not supported."
  - Non-TTY launch in an untrusted directory "exits with a `Workspace not trusted` error".
  - Source: [Remote Control](https://code.claude.com/docs/en/remote-control)
- The background-session supervisor: "Background sessions don't need any terminal open to keep working. A separate supervisor process runs them, so you can close agent view, close your shell…" Idle sessions "unattached for about an hour: the supervisor stops the process to free resources" (the conversation stays on disk). If the supervisor stops, "on macOS and Linux, your sessions stop unless a new supervisor connects within about a minute". Machine shutdown stops running background sessions. — [Agent view](https://code.claude.com/docs/en/agent-view)
- Transcript JSONL: "The entry format is internal to Claude Code and changes between versions, so scripts that parse these files directly can break on any release. To build on session data, use `/export` or the script interfaces instead." Default retention is 30 days (`cleanupPeriodDays`). — [Manage sessions](https://code.claude.com/docs/en/sessions)
- HTTP hooks POST the hook input JSON to a URL (for example `http://localhost:8080/...`) with optional bearer headers from `allowedEnvVars`. — [Hooks reference](https://code.claude.com/docs/en/hooks)
- Node `ssh2` (MIT, pure JS) supports:
  - `exec`, `shell` and `pty`; `forwardOut` (local→remote TCP forwarding); `openssh_forwardOutStreamLocal` (connect to a remote Unix domain socket); `keepaliveInterval` ("Set to 0 to disable. Default: 0") and `keepaliveCountMax` (default 3).
  - On Windows: "set to 'pageant' for authenticating with Pageant or (actual) path to a cygwin 'UNIX socket.'"
  - Source: [ssh2 README](https://github.com/mscdex/ssh2)
- `russh` (Rust SSH client/server library), Apache-2.0, latest release v0.65.4 on 2026-11-21. — [russh GitHub](https://github.com/Eugeny/russh) (GitHub API, 2026-11-22)
- Pixel Agents' standalone server protects control with a URL token: "Without it you can watch the office in a sort of read-only mode… Treat the URL as a secret: whoever holds it can do all of the above". It binds with `--host 127.0.0.1 --port 3100` and documents Tailscale access via `--allowed-host`. — [Pixel Agents README](https://github.com/pixel-agents-hq/pixel-agents)
- Community reference implementations of multi-machine dashboards exist. These come from search snippets only and were not verified:
  - "Claude Fleet": a Claude Code hook publishes session state over MQTT to Home Assistant — [Home Assistant community](https://community.home-assistant.io/t/claude-fleet-see-all-your-claude-code-sessions-on-one-dashboard/1027113)
  - Codeman: local, Docker or SSH sessions — [Codeman](https://github.com/Ark0N/Codeman)
  - Hush: "one screen for all your sessions across all your machines" — [Hush](https://github.com/hushctl/hush)
  - A self-hosted dashboard across 8 machines — [DEV post](https://dev.to/henryopen/i-built-a-self-hosted-dashboard-for-running-claude-code-across-8-machines-4dm5)
- Happy (MIT, about 24.8k stars) is a relevant architecture reference. `happy-cli` "wraps the Claude Code and Codex harnesses directly in your terminal", `happy-server` is "the relay server for encrypted sync", and a separate push server sends APNs/FCM notifications. — [slopus/happy](https://github.com/slopus/happy)
- Other popular open-source references are copyleft:
  - CloudCLI / Claude Code UI: AGPL-3.0, about 14.7k stars, "Use Claude Code… on mobile and web" — [siteboon/claudecodeui](https://github.com/siteboon/claudecodeui)
  - Claude Squad: AGPL-3.0, about 8.9k stars, "Manage multiple AI terminal agents" — [smtg-ai/claude-squad](https://github.com/smtg-ai/claude-squad)
  - (GitHub API, 2026-11-22)

### Inferences
**(a) SSH spawn, desktop-side SDK**
- How it works: the Windows app runs the TS Agent SDK locally and implements `spawnClaudeCodeProcess` by opening an `ssh2` exec channel that runs `cd <cwd> && <env> claude <args>` on the server, adapting the channel to `SpawnedProcess`.
- Pros:
  - Zero server-side install beyond `claude`.
  - Full `canUseTool`, `interrupt` and state events.
- Cons:
  - Every network blip, laptop sleep or app restart kills or orphans the run. Once the SSH channel closes, the remote stdio pipes are gone.
  - Version skew between the desktop SDK (which "tracks" a CLI version) and each server's `claude` binary.
  - Env vars must be passed inline because SSH servers often reject `env` requests.
- Verdict: good for a 1-day spike, poor as the production design.

**(b) Per-host daemon, recommended**
- How it works:
  - A small Node/TS service per server, run as a systemd user service, owns the Agent SDK `query()` objects for its sessions.
  - It keeps an append-only event log per session with sequence numbers, so the desktop can reconnect and replay.
  - It parks `canUseTool` promises until the user answers, which is allowed because the callback "can stay pending indefinitely".
  - It binds only to `127.0.0.1` or a Unix socket. The desktop reaches it through `ssh2.forwardOut` / `openssh_forwardOutStreamLocal` with a per-daemon token. Never expose it on `0.0.0.0` or the public internet.
- Pros: robust to SSH drops, multi-client, simple desktop.
- Cons: deploying and upgrading 3 daemons; you own auth to the daemon.

**(c) Official background sessions as the per-host engine (minimal-code variant of b)**
- How it works:
  - Dispatch with `ssh host claude --bg --name X "task"`.
  - Poll `claude agents --json --all` over SSH every few seconds for state.
  - Read output via `claude logs <id>`.
  - Continue with `claude --resume <uuid> --bg "next prompt"`.
  - For `blocked` sessions, open an embedded xterm.js terminal over an SSH PTY running `claude attach <id>`.
- Pros: almost no server code, and the official supervisor keeps sessions alive.
- Cons: research preview; no documented non-interactive way to answer a permission prompt; polling latency; idle processes recycled after about 1 hour.

**(d) Hooks + transcripts**
- Best used only to observe sessions the user starts elsewhere, e.g. the VS Code extension.
- How it works: install `http` hooks in `~/.claude/settings.json` on each server that POST to the local daemon (localhost). Read transcripts only for details, via SDK `getSessionMessages()` rather than raw parsing where possible.

**Reliability checklist**
- SSH keepalive (`keepaliveInterval` around 15-30 s), reconnect with exponential backoff, host-key pinning.
- Run the daemon under systemd so it survives logout and reboot. Agent-view sessions stop on machine shutdown.
- Treat the daemon as the source of truth and the desktop as a stateless viewer.

### Gaps
- No documented public API or protocol exists for third-party clients to talk to the Remote Control relay. I found no evidence it can be used programmatically outside claude.ai/code and the Claude apps.
- I did not verify whether the agent-view supervisor survives SSH logout on distros where systemd-logind kills user processes at logout. This is likely to need `loginctl enable-linger` or a systemd user service.
- The ssh2 README documents Pageant and cygwin sockets for Windows agents. I did not confirm support for the Windows OpenSSH agent named pipe (`\\.\pipe\openssh-ssh-agent`). Fallbacks are a key file or Pageant.

---

## 3. Can the app attach to or resume the sessions the user already has in the VS Code extension? Concurrency caveats

### Takeaway
Yes, with care. With Remote-SSH, the extension's Claude process and transcripts live on the remote host's `~/.claude`, which is inferred from the docs. Extension and CLI "share the same conversation history", so the app can list those sessions on each server and resume them by ID with `claude -p --resume <id>`, the SDK `resume`, or `claude --resume <id> --bg`. However, using one session from two processes at the same time is officially unsafe: messages can go missing or get mixed. The app should either take over a session only after it is closed in VS Code, or fork it (`--fork-session` / `forkSession`). For sessions that stay owned by VS Code, it should only observe them via hooks.

### Cited Findings
- "The extension and CLI share the same conversation history. To continue an extension conversation in the CLI, run `claude --resume` in the terminal." — [VS Code docs](https://code.claude.com/docs/en/vs-code)
- "In a window connected to WSL, an SSH host, a dev container, or another system, save the certificate file and edit `~/.claude/settings.json` on that system, not on your local computer." This implies the extension's Claude runs against the remote system's `~/.claude`. — [VS Code docs](https://code.claude.com/docs/en/vs-code)
- "The extension bundles its own copy of the CLI… for the chat panel." `claudeProcessWrapper` can point the extension at a separately installed `claude`. With it set on v2.1.304+, the extension's list "includes… sessions that `claude -p` or the Agent SDK started in this workspace." — [VS Code docs](https://code.claude.com/docs/en/vs-code)
- The extension warns "This conversation is still open somewhere else. Using it in two places at once can mix up its messages." "A session counts as open when it has a tab in this window or is running in another Claude Code process on this machine, such as in a terminal." "With `claudeProcessWrapper` set, the extension skips this check". — [VS Code docs](https://code.claude.com/docs/en/vs-code)
- "If you resume the same session in two terminals or two `claude -p` runs at the same time, both write to one transcript. When you resume that session later, messages from one of them can be missing. To keep both conversations, add `--fork-session` to each `claude` command." — [Manage sessions](https://code.claude.com/docs/en/sessions)
- `claude --resume <session-id>` works from any directory: it searches the current project and then "every other project on this machine". `-p` and Agent SDK sessions are hidden from the picker and from `--continue`, but can be resumed by ID. Transcripts live at `~/.claude/projects/<project>/<session-id>.jsonl`. — [Manage sessions](https://code.claude.com/docs/en/sessions)
- Session files are "Same machine only". Resuming on another host requires moving the JSONL or using a `SessionStore` adapter. — [Agent SDK sessions](https://code.claude.com/docs/en/agent-sdk/sessions)
- When resuming with `claude -p --resume`, the permission mode is not restored: it starts "in the permission mode a new `claude -p` run would start in", except for a plan-mode case. Flags such as `--mcp-config`, `--add-dir`, `--settings` and `--allowedTools` must be passed again. — [Manage sessions](https://code.claude.com/docs/en/sessions)
- VS Code status indicators: "blue means a permission request is pending, orange means Claude finished while the tab was hidden". Session filters are "Needs input", "Working" and "Completed". — [VS Code docs](https://code.claude.com/docs/en/vs-code)

### Inferences
- **Recommended UX**: each server "room" shows two kinds of characters.
  - **App-owned agents** are started by the app's daemon and fully controllable.
  - **Observed agents** are the VS Code extension sessions. They are visible through hooks: working, needs input and done bubbles work for them because hooks in `~/.claude/settings.json` on that host apply to every Claude Code process there.
  - An "adopt" action resumes an observed session in the daemon only after it is closed in VS Code. It forks by default to be safe.
- **Hook coverage of extension sessions**: since the extension runs the same Claude Code binary on the remote host, user-level hooks there should fire for extension sessions too, which is what Pixel Agents relies on. This was not explicitly confirmed for Remote-SSH in the docs read.
- **Migration path**: once the app is trusted, the user can stop opening 3 VS Code windows and start all work in the app. The adoption problem then disappears.

### Gaps
- No doc explicitly states "under Remote-SSH the extension runs on the remote host". This is inferred from the settings-location note and VS Code's general remote-extension model.
- It is unclear whether `claude agents --json` lists interactive VS Code extension sessions (`kind: interactive`) as well as terminal ones. This was not verified.

---

## 4. Authentication, plans and terms: can a personal tool use the user's Pro/Max/Ultra subscription, or must it use an API key?

### Takeaway
**Personal use of the official binary is permitted.** Running the unmodified official `claude` binary or the Agent SDK on the user's own servers, signed in through Anthropic's own `/login` flow with the user's own subscription, falls within what Anthropic currently documents:
- "ordinary, individual usage of Claude Code and the Agent SDK";
- "signing in to the unmodified Claude Code binary with their own Claude subscription";
- the support article saying Agent SDK and `claude -p` used with a Claude plan "still draw from your subscription limits".

**Distributing the tool is prohibited.** Offering claude.ai login inside a third-party app, collecting or relaying OAuth tokens, or routing other users' requests through subscription credentials is prohibited. "Third-party harnesses" (e.g. OpenClaw) were moved off subscription limits to pay-as-you-go on 2026-04-04.

**Residual risk.** The terms are ambiguous at the edges: the Consumer Terms automation clause plus "explicitly permit", and the undefined term "third-party harness". The conservative path is to never touch credentials and only launch the official binary. An API key (Max/Ultra/Team monthly API credits can pay for Agent SDK and `claude -p` via a linked Console org) is the zero-ambiguity alternative.

### Cited Findings
**Current Anthropic policy text**
- The [Legal and compliance](https://code.claude.com/docs/en/legal-and-compliance) page says:
  - Consumer Terms apply "for Free, Pro, Max, and Ultra users".
  - "Advertised usage limits for Pro, Max, and Ultra plans assume ordinary, individual usage of Claude Code and the Agent SDK."
  - "OAuth authentication is intended exclusively for purchasers of Claude Free, Pro, Max, Ultra, Team, and Enterprise subscription plans and is designed to support ordinary use of Claude Code and other native Anthropic applications."
  - "Developers building products or services that interact with Claude's capabilities, including those using the Agent SDK, should use API key authentication… Anthropic does not permit third-party developers to offer Claude.ai login into their own applications, or to route requests through Free, Pro, Max, or Ultra plan credentials on behalf of their users. Moreover, developers may not collect, store, or intermediate Claude.ai credentials or session tokens — sign-in to a Claude account must complete through Anthropic's own flow."
  - "Nor does it prevent an end user from signing in to the unmodified Claude Code binary with their own Claude subscription".
  - "Anthropic reserves the right to take measures to enforce these restrictions and may do so without prior notice."
- Agent SDK overview: "Unless previously approved, Anthropic does not allow third party developers to offer claude.ai login or rate limits for their products, including agents built on the Claude Agent SDK." Also: "Use of the Claude Agent SDK is governed by Anthropic's Commercial Terms of Service". — [Agent SDK overview](https://code.claude.com/docs/en/agent-sdk/overview)
- Offering Claude Code inside a product (relevant only if the app is ever distributed): "The Claude Code binary must not be modified", auth methods may not be removed, and "Each end user must authenticate with their own Anthropic API key, Claude subscription plan credentials, or 3P inference provider credential". — [Legal and compliance](https://code.claude.com/docs/en/legal-and-compliance)
- Consumer Terms (effective 2025-10-08), Section 3 item 7 prohibits: "Except when you are accessing our Services via an Anthropic API Key or where we otherwise explicitly permit it, to access the Services through automated or non-human means, whether through a bot, script, or otherwise." Section 2: "You may not share your Account login information… You also may not make your Account available to anyone else." — [Consumer Terms](https://www.anthropic.com/legal/consumer-terms)

**Support article: Agent SDK with a Claude plan**
- The article "Use the Claude Agent SDK with your Claude plan" (updated about 3 weeks before 2026-11-22) says:
  - June 15, 2026: "We've paused the previously-announced changes to Claude Agent SDK usage." and "Claude Agent SDK, `claude -p`, and third-party app usage still draw from your subscription limits."
  - October 7, 2026: "Claude Max, Ultra, and Team plans now include monthly API credits." These can be used with the Agent SDK and `claude -p` "when you run them with an API key from your linked Claude Console organization". When "you're signed in with your Claude plan", they still draw from subscription limits.
  - Source: [Support article 15036540](https://support.claude.com/en/articles/15036540-use-the-claude-agent-sdk-with-your-claude-plan)
- Secondary reporting (not primary) says the paused May 13, 2026 plan would have moved Agent SDK and `claude -p` to a separate monthly credit ($20 Pro / $100 Max 5x / $200 Max 20x) from June 15. — [TechTimes, 2026-06-02](https://www.techtimes.com/articles/317625/20260602/anthropic-ends-subscription-subsidy-agents-june-15-credit-pool-replaces-flat-rate-access.htm); [Digital Applied](https://www.digitalapplied.com/blog/anthropic-claude-credit-overhaul-june-15-2026)

**2026 timeline**
- January 2026: an Anthropic engineer (Thariq Shihipar) said the company had taken steps to prevent third-party tools from "spoofing the Claude Code harness". He wrote: "Third-party harnesses using Claude subscriptions create problems for users and are prohibited by our Terms of Service" and "They generate unusual traffic patterns without any of the usual telemetry that the Claude Code harness provides." — [The Register, 2026-02-20](https://www.theregister.com/software/2026/02/20/anthropic-clarifies-ban-on-third-party-tool-access-to-claude/5014546)
- Week of 2026-02-20: Anthropic revised its legal pages to clarify the ban. Per The Register, the then-updated page said OAuth tokens from Free/Pro/Max "in other products" are not permitted and "names the Agent SDK specifically". OpenCode removed Claude Pro/Max support, citing "anthropic legal requests". — [The Register](https://www.theregister.com/software/2026/02/20/anthropic-clarifies-ban-on-third-party-tool-access-to-claude/5014546)
  - Corroborating secondary coverage: [GIGAZINE](https://gigazine.net/gsc_news/en/20260220-anthropic-third-party-block/), [WinBuzzer](https://winbuzzer.com/2026/02/19/anthropic-bans-claude-subscription-oauth-in-third-party-apps-xcxwbn/).
  - Note: the current (Nov 2026) wording quoted above is framed around developers offering products to others, not individuals.
- 2026-04-04 (noon PT): subscribers could "no longer… use your Claude subscription limits for third-party harnesses including OpenClaw". They must use "a pay-as-you-go option billed separately from your subscription", and the policy "applies to all third-party harnesses and will be rolled out to more shortly". Boris Cherny: "subscriptions weren't built for the usage patterns of these third-party tools" and "We know not everyone realized this isn't something we support, and this is an attempt to make it clear and explicit." TechCrunch does not define "third-party harness". — [TechCrunch, 2026-04-04](https://techcrunch.com/2026/04/04/anthropic-says-claude-code-subscribers-will-need-to-pay-extra-for-openclaw-support/)

**Other constraints**
- Remote Control requires a subscription sign-in: "API keys are not supported." — [Remote Control](https://code.claude.com/docs/en/remote-control)
- Branding: products may not use "Claude Code" or "Claude Code Agent" as names, nor "Claude Code-branded ASCII art or visual elements that mimic Claude Code". You may say in plain text that a product "runs Claude Code". — [Agent SDK overview](https://code.claude.com/docs/en/agent-sdk/overview); [Legal and compliance](https://code.claude.com/docs/en/legal-and-compliance)

### Inferences
- **Clearly fine**:
  - The user's own app on the user's own machines, launching the official, unmodified `claude` binary already logged in via `/login` on each server, for the user alone.
  - The app never reads `~/.claude` credentials or tokens and never proxies API calls.
  - The background-session pattern (`claude --bg`, `claude agents`) is the most clearly "ordinary use of Claude Code", because the sessions are normal interactive Claude Code sessions under Anthropic's own supervisor.
- **Most likely fine, slightly greyer**: the user's own daemon built on the Agent SDK, using the server's existing subscription login (not `--bare`).
  - Support: the legal page's "ordinary, individual usage of Claude Code and the Agent SDK", and the support article's explicit statement that the Agent SDK signed in with a Claude plan draws from subscription limits.
  - Tension 1: the legal page also says developers building "products or services… including those using the Agent SDK, should use API key authentication".
  - Tension 2: the Agent SDK is "governed by Anthropic's Commercial Terms", while subscriptions fall under the Consumer Terms with their automation clause ("…or where we otherwise explicitly permit it").
- **Not allowed**:
  - Distributing the app to others with a "Sign in with Claude" button, or harvesting or relaying OAuth tokens.
  - Letting teammates share one subscription. The Consumer Terms forbid making the account available to others.
  - Calling the Anthropic API directly with the OAuth token from a custom harness. This is exactly the spoofing that was blocked in January 2026.
- **"Third-party harness" status of this app**: a GUI that drives the official binary is architecturally different from OpenClaw-style harnesses. The Claude Code harness and its telemetry remain intact, which was Anthropic's stated concern. But the term is undefined and enforcement can come "without prior notice". A subscriber should accept a small risk of reclassification to pay-as-you-go or extra usage.
- **Zero-ambiguity option**: an API key from the Claude Console, possibly funded by the monthly API credits included with Max/Ultra/Team (Oct 7, 2026), used with `--bare` or the SDK. The trade-off is per-token cost (see section 5).

### Gaps
- No Anthropic primary source defines "third-party harness". None explicitly states whether a personal GUI or orchestrator that launches the official binary counts as one.
- I could not retrieve Anthropic's original 2026-04-04 email or Boris Cherny's original X post. Only TechCrunch's quotes were used.
- I could not find a primary statement from Anthropic staff explicitly blessing "personal or local use of the Agent SDK with a subscription". The closest is the support article and the "ordinary, individual usage" sentence.
- Unresolved conflict between two sources:
  - The support article's June 15, 2026 note says "Claude Agent SDK, `claude -p`, and third-party app usage still draw from your subscription limits" ([support article](https://support.claude.com/en/articles/15036540-use-the-claude-agent-sdk-with-your-claude-plan)).
  - The April 4, 2026 change said subscription limits can no longer be used "for third-party harnesses including OpenClaw" ([TechCrunch](https://techcrunch.com/2026/04/04/anthropic-says-claude-code-subscribers-will-need-to-pay-extra-for-openclaw-support/)).
  - It is unclear whether "third-party app" in the support article means something narrower (e.g. apps built on the Agent SDK running the official binary), or whether the harness billing change was later relaxed. One unverified secondary site claims access was reinstated behind a "programmatic credit" in mid-May 2026. Treat the current billing status of third-party harnesses as unverified.

---

## 5. Usage limits and cost implications of about 9 concurrent sessions (subscription vs API)

### Takeaway
Nine parallel sessions draw from one shared pool. Pro and Max have a 5-hour session limit plus a weekly limit, shared with claude.ai. Verified Ultra accounts have only a weekly limit (10x Pro). Running 9 sessions in parallel multiplies consumption roughly linearly, so Pro is unlikely to sustain it; Max ($100, 5x Pro) or Ultra ($200, 10x Pro weekly, no 5-hour limit when verified) are the realistic tiers. On pay-as-you-go API pricing, 9 heavy sessions could plausibly cost on the order of hundreds to low thousands of USD per month. That is far more than a subscription, which is why the subscription path matters.

### Cited Findings
- "Pro and Max plans have a five-hour session limit and a weekly limit." Ultra has only a weekly limit, and verified Ultra accounts have no five-hour limit. Claude and Claude Code share limits. "Monthly API credits included with Max can't be used in Claude Code or the Claude apps." Usage credits cover the 5-hour, weekly and Fable-weekly limits. — [Support: Using Claude Code with your Pro or Max plan](https://support.claude.com/en/articles/11145838-using-claude-code-with-your-pro-or-max-plan)
- Plans per the pricing page (2026-11-22):

  | Plan | Price | Usage | Included API credits |
  |---|---|---|---|
  | Pro | $20/month ($17/month annual) | baseline | — |
  | Max | $100 | "5x Pro usage" every 5 hours and every week | $100/month |
  | Ultra | $200 | "10x Pro usage every week", no 5-hour limit for verified accounts | $200/month |

  Source: [Claude pricing](https://claude.com/pricing). A secondary site reports a plan rename on 2026-10-30 (Max tiers → Max/Ultra), not verified: [letsdatascience](https://letsdatascience.com/news/anthropic-removes-five-hour-claude-limit-for-verified-ultra-56c3c5dc).
- API list prices per MTok (input / output / cache hit):

  | Model | Input | Output | Cache hit |
  |---|---|---|---|
  | Claude Opus 5.5 | $4 | $20 | $0.20 |
  | Claude Sonnet 5.5 | $2 | $10 | $0.10 |
  | Claude Haiku 5.5 (prompts ≤100k) | $0.10 | $0.50 | $0.01 |
  | Claude Fable 5.2 | $8 | $40 | $0.20 |

  "Claude 4.7 and later models… use a newer tokenizer… approximately 30% more tokens for the same text." — [API pricing](https://platform.claude.com/docs/en/about-claude/pricing)
- "Across enterprise deployments, the average cost is around $13 per developer per active day and $150-250 per developer per month, with costs remaining below $30 per active day for 90% of users." "Per-developer costs vary widely based on… running multiple instances or automation." Long sessions climb because "Claude Code sends your full conversation with every request". Agent teams "use approximately 7x more tokens than standard sessions when teammates run in plan mode". — [Manage costs](https://code.claude.com/docs/en/costs)
- `--output-format json` results include `total_cost_usd`, a client-side estimate. — [Run Claude Code programmatically](https://code.claude.com/docs/en/headless)
- On subscription plans, resuming a long conversation after a break can show a "Resume this conversation?" dialog estimating "the share of your 5-hour usage limit that the saved conversation alone would use". — [Manage sessions](https://code.claude.com/docs/en/sessions)
- Pixel Agents notes that "Claude Code reports plan limits only to its status line", so its usage bars wrap the `statusLine` command. — [Pixel Agents README](https://github.com/pixel-agents-hq/pixel-agents)

### Inferences
- **API cost estimate**: if each of 9 sessions burned a typical enterprise "developer-day" of tokens, the bill would be about 9 × $13 ≈ $117 per active day. That is roughly $2,300 to $2,600 per month at 20 to 22 working days, versus $100 to $200 per month on Max or Ultra. Real parallel sessions are often lighter than a full developer-day, so treat this as an upper-range illustration, not a measurement.
- **What the app should show**: plan-limit gauges, read from the status line JSON as Pixel Agents does, so the user sees when the shared 5-hour or weekly pool is near exhaustion. It can also surface `system/api_retry` events with `error: rate_limit`.
- **Settings that save usage**: default to Sonnet-class models for routine tasks and reserve Opus for hard ones. Use `/clear` or new sessions per task rather than ever-growing sessions.

### Gaps
- No official numbers for 5-hour or weekly allowances (tokens or messages) were found. Anthropic publishes only multipliers.
- No data was found on how 9 truly concurrent sessions affect per-minute throttling on subscription plans, as opposed to the documented TPM recommendations for API organizations.

---

## 6. Candidate architectures (pros and cons)

### Takeaway
The recommended path combines three pieces:
- a desktop shell (Electron or Tauri) on Windows 11;
- one lightweight host agent per Linux server (TS + Agent SDK, systemd user service, bound to localhost or a Unix socket);
- SSH tunnels managed by the desktop app.

Hooks observe the VS Code sessions, and an optional embedded terminal handles `claude attach` fallbacks. Two cheaper variants trade capability for less code: the official background sessions plus `claude agents --json`, or Pixel Agents' standalone server per host.

### Cited Findings
- `spawnClaudeCodeProcess` (remote spawn), `canUseTool` (pending indefinitely), `streamInput`, `interrupt` and session state events exist in the TS SDK. — [TypeScript SDK reference](https://code.claude.com/docs/en/agent-sdk/typescript); [Handle approvals and user input](https://code.claude.com/docs/en/agent-sdk/user-input)
- `claude --bg`, `claude agents --json`, `claude logs`, `claude attach` and a supervisor that keeps sessions alive without a terminal are documented, labelled research preview. — [Agent view](https://code.claude.com/docs/en/agent-view)
- HTTP hooks can POST every event to a local URL. — [Hooks reference](https://code.claude.com/docs/en/hooks)
- Remote Control: outbound-only relay through Anthropic, server mode with up to 32 concurrent sessions by default, subscription-only, no API keys. — [Remote Control](https://code.claude.com/docs/en/remote-control)
- `ssh2` provides exec, PTY, TCP forwarding and Unix-socket forwarding plus keepalives. — [ssh2 README](https://github.com/mscdex/ssh2)
- Pixel Agents' standalone server (`npx pixel-agents`) serves the office to a browser, launches Claude Code in an embedded terminal, and receives authenticated hook events. — [Pixel Agents README](https://github.com/pixel-agents-hq/pixel-agents)

### Inferences
**A. Desktop SDK + SSH spawn**
- Pros: least infrastructure; full SDK control; quick prototype.
- Cons: sessions die or orphan on SSH drop or laptop sleep; SDK/CLI version skew per server; Windows app must stay running for work to continue.
- Verdict: prototype only.

**B. Per-host daemon (Agent SDK) + SSH tunnel + desktop office UI** (recommended)
- Pros:
  - Sessions survive desktop restarts and network drops.
  - Event replay on reconnect.
  - Full permission and question handling, interrupts, model and permission-mode switching.
  - Clean security: localhost or Unix socket, reached only via SSH.
  - Easy to add Windows toast notifications.
- Cons:
  - Daemon deploy and upgrade on 3 servers.
  - Must handle daemon auth tokens.
  - Must track Claude Code's fast release cadence (572 CLI versions on npm since Feb 2025, per [npm](https://www.npmjs.com/package/@anthropic-ai/claude-code)).

**C. Official background sessions + polling `claude agents --json` over SSH + xterm.js for blocked sessions**
- Pros: least server code; most clearly "ordinary Claude Code use" for ToS purposes; the user can `claude attach` from any terminal.
- Cons:
  - Research-preview interface may change.
  - No structured remote approval API: needs a terminal to answer prompts, or `--permission-mode auto` / `acceptEdits` plus allow rules to minimize prompts.
  - Polling latency.

**D. Hooks-only observer (Pixel-Agents style) for existing VS Code sessions**
- Pros: zero workflow change; instant state bubbles.
- Cons: read-only for extension-owned sessions; sending tasks still requires VS Code, or adopting and forking sessions (section 3).

**E. Remote Control as the transport**
- Pros: official, outbound-only, phone and web UIs for free.
- Cons: no documented API for a custom Gather UI; subscription only; one remote session per interactive process; server mode exits after about 10 min of outage.
- Verdict: useful as a parallel fallback, not as the app's backbone.

**Desktop shell choice**
- Electron (Node main process, so `ssh2` and the TS SDK are native) is the lowest-friction choice for a TS stack.
- Tauri gives a smaller binary but pushes SSH into Rust (`russh`) or a Node sidecar.

### Gaps
- No benchmark was found comparing the latency or overhead of polling `claude agents --json` versus streaming SDK events across 9 sessions.

---

## 7. Open-source building blocks for the 2D virtual-office UI (projects, frameworks, art, desktop shell, SSH)

### Takeaway
Do not build on WorkAdventure. It is AGPL-3.0 with the Commons Clause (not OSI open source), and it is a heavy multi-service stack (LiveKit, Matrix, Redis) aimed at human video meetings. SkyOffice (MIT; Phaser 3 + Colyseus + React) is a small, readable reference, but its art credits LimeZu (non-redistributable). The practical stack is:
- Phaser 4 (MIT) or PixiJS 8 (MIT), with KAPLAY (MIT) as a lighter alternative;
- a Tiled-style tilemap;
- CC0 characters (JIK-A-4 Metro City) or a purchased LimeZu pack used privately;
- Electron (MIT) or Tauri, with `ssh2` (MIT) or `russh` (Apache-2.0), and xterm.js (MIT) for embedded terminals.

Original art is required, so Gather's assets must not be copied.

### Cited Findings
**Virtual-office projects**
- WorkAdventure:
  - "The self-hosted version of WorkAdventure is distributed under the AGPL v3 license modified by the Commons Clause". "You cannot sell WorkAdventure online as a service". The license "is not considered OSI compliant". — [WorkAdventure FAQ](https://workadventu.re/faq/what-is-the-license-of-the-self-hosted-version-of-workadventure/)
  - GitHub's API reports no detectable SPDX license. Latest release v1.35.0 on 2026-11-20; about 5.9k stars. — [WorkAdventure GitHub](https://github.com/workadventure/workadventure) (GitHub API, 2026-11-22)
  - Self-hosting uses Docker Compose or Helm, and the repo includes LiveKit and Matrix (synapse) configs. — [WorkAdventure GitHub](https://github.com/workadventure/workadventure)
- SkyOffice:
  - "This project is licensed under MIT." Built with Phaser3 ("Game engine"), Colyseus ("WebSocket-based server framework"), React/Redux and PeerJS ("WebRTC for video/screen sharing").
  - Credits "pixel artist" LimeZu. Last push 2025-12-20; about 1.3k stars.
  - Source: [SkyOffice GitHub](https://github.com/kevinshen56714/SkyOffice) (GitHub API, 2026-11-22)

**2D frameworks** (GitHub API, 2026-11-22)
- Phaser: MIT, latest v4.2.1 (2026-07-09), about 40.8k stars — [Phaser](https://github.com/phaserjs/phaser)
- PixiJS: MIT, v8.23.0 (2026-11-11), about 48.9k stars — [PixiJS](https://github.com/pixijs/pixijs)
- KAPLAY: MIT, 4000.0.0-alpha.27.1 (2026-05-12), about 1.8k stars — [KAPLAY](https://github.com/kaplayjs/kaplay)

**Desktop shells, SSH and terminal** (GitHub API, 2026-11-22)
- Electron: MIT, v45.4.1 (2026-11-19) — [Electron](https://github.com/electron/electron)
- Tauri: GitHub API reports Apache-2.0, tauri-cli v2.12.6 (2026-11-18) — [Tauri](https://github.com/tauri-apps/tauri)
- ssh2: MIT, pure-JS SSH2 client/server — [ssh2](https://github.com/mscdex/ssh2)
- russh: Apache-2.0, v0.65.4 (2026-11-21) — [russh](https://github.com/Eugeny/russh)
- xterm.js: MIT, "A terminal for the web" — [xterm.js](https://github.com/xtermjs/xterm.js)

**Art packs**
- LimeZu "Modern Office":
  - "You CAN use the asset in any commercial or non commercial project"; "You CAN'T resell or distribute the asset to others"; "You CAN'T edit and resell the asset to others"; "Credits required".
  - $5 (on sale at $2.50 on 2026-11-22). 16x16 tileset with sprites in 16x/32x/48x.
  - Source: [LimeZu Modern Office](https://limezu.itch.io/modernoffice)
- JIK-A-4 "Metro City" characters:
  - Licensed "Creative Commons Zero v1.0 Universal".
  - "Credits are not necessary but would be appreciated." "This is a completely free asset pack for top down games."
  - Source: [JIK-A-4 Metro City](https://jik-a-4.itch.io/metrocity-free-topdown-character-pack)

### Inferences
- **Recommended UI stack**: Phaser 4 for the scene, which has built-in tilemap, sprite animation and input handling. Build the panels in React or Svelte alongside it, as SkyOffice does with React. PixiJS is a better fit if you prefer a pure renderer with your own logic.
- **Multiplayer is not needed**: the app is single-user, so no Colyseus or WebRTC. That removes most of what WorkAdventure and SkyOffice bring.
- **Art licensing**:
  - CC0 characters plus original or CC0 furniture keep a public repo clean.
  - LimeZu packs are fine for a private build, with credit. Their raw sprites must not be committed to a public repo, because the terms forbid distributing the assets.
- **Branding**: the office must not imitate Gather's art or the Claude Code logo or ASCII art, per the branding rules in section 4.

### Gaps
- I did not fetch the LimeZu "Modern Interiors" page. Its terms are assumed similar to Modern Office but were not verified.
- I found no audited list of other CC0 or MIT office tilesets. Itch.io has many, each with its own terms.

---

## 8. Shortcut: forking an existing Claude Code "pixel office" (Pixel Agents)

### Takeaway
Pixel Agents is an almost perfect starting point:
- MIT; v1.6.0 released 2026-11-10; about 10.3k stars; active as of 2026-11-20.
- Already a Claude Code pixel office with hooks-based instant status, heuristic JSONL fallback, speech-bubble notifications when an agent "needs input or permission or finishes its turn", agent launching into an embedded terminal, a layout editor, and a **standalone server mode** (`npx pixel-agents`, Node 20+) that runs outside VS Code and can be reached remotely (Tailscale documented).

A day-zero prototype needs no code: run `pixel-agents --host 127.0.0.1 --port 3100` on each server, SSH-forward three ports, and open three "rooms" in browser tabs. A real fork that merges three hosts into one office and adds task dispatch looks like a focused 1-3 week job (estimate).

### Cited Findings
- From the [Pixel Agents README](https://github.com/pixel-agents-hq/pixel-agents):
  - "Pixel Agents turns the AI coding agents running in your terminals into animated pixel-art characters working in a tiny office… flag you visually when they're stuck waiting for input. The office is also where you run them: launch an agent into a project".
  - "Standalone CLI — `npx pixel-agents` starts a local server and serves the same office as a browser app, useful for tmux, remote, and non-VS Code workflows."
  - "Hooks mode (default) — a hook script receives Claude events such as `SessionStart`, `PreToolUse`, `PermissionRequest`, and `Stop`. It discovers active Pixel Agents servers and sends authenticated events to each one." "Heuristic mode (fallback)… scanning Claude's JSONL session transcripts under `~/.claude/projects/`."
  - "Notifications — speech bubbles, plus optional chimes, when an agent needs input or permission or finishes its turn". It also offers recent conversations "resumed with one click as the character they had".
  - Flags: `--port`, `--host`, `--no-terminal`, `--allowed-host`. The token is stored in `~/.pixel-agents/standalone-token`. Supported agents: "Claude Code is supported today; Codex, Gemini, Cursor, and others are on the roadmap."
  - On orchestration ("team formation, handing off work, task boards"): "Most of this is still ahead."
  - "The pixel art is based on the amazing work of JIK-A-4, Metro City", which is CC0 per [JIK-A-4 Metro City](https://jik-a-4.itch.io/metrocity-free-topdown-character-pack). "Pixel Agents is available under the MIT License." The repo contains `core`, `server`, `adapters/vscode`, `webview-ui` and `e2e` folders.
- Repo stats: MIT, 10,334 stars, latest release v1.6.0 on 2026-11-10, last push 2026-11-20. — [Pixel Agents GitHub](https://github.com/pixel-agents-hq/pixel-agents) (GitHub API, 2026-11-22)

### Inferences
**Fork plan**
1. Keep the hooks and server per host (it already runs on Linux under Node 20). Run it on each server bound to localhost.
2. Add a thin aggregator in an Electron shell on Windows. It opens SSH tunnels to the 3 servers, subscribes to each server's event stream, and renders one office with 3 rooms (one per host), reusing the webview-ui renderer.
3. Add task dispatch. Either:
   - (a) type into the agent's embedded terminal (already supported), or
   - (b) add a structured "send prompt" path by launching agents through the Agent SDK in the per-host server. This gives `canUseTool` approval dialogs instead of terminal prompts.
4. Map the 3 rooms to "Areas" in its existing layout editor.

**Fork effort and risks**
- Main effort: the multi-host aggregation layer and the SDK-backed dispatch path (b). The rest (sprites, animations, layout editor, hooks installer, notifications) already exists.
- Licensing: MIT plus CC0 base art keeps a fork shareable.
- Upstream churn: 86 open PRs and fast development, so expect frequent upstream changes.
- Fit risk: Pixel Agents launches agents as terminal processes, while the robust design here is SDK-driven daemon sessions. Retrofitting may touch its "how an event reaches the office" internals (see CONTRIBUTING.md).

### Gaps
- I did not inspect Pixel Agents' source to confirm the hook event transport (HTTP vs file), the WebSocket protocol between server and webview, or whether multiple remote servers can already feed one UI.
- I could not determine from the README whether it can send prompts to running agents programmatically, other than via the embedded terminal.

---

## 9. MVP scope, effort estimate and key risks

### Takeaway
Feasible for one experienced developer. A useful MVP (3 rooms, about 9 characters, click to send a task, live working / needs-permission / question / done states with approve/deny and answer dialogs, Windows notifications, session resume) is estimated at about 4-6 weeks solo without AI help. With heavy Claude Code assistance it is about 2-3 weeks, or 1-2 weeks if forked from Pixel Agents. These are estimates, not sourced data. The biggest risks are ToS ambiguity for subscription-driven automation, fast-moving Claude Code interfaces, session corruption when VS Code and the app touch the same session, and plan-limit exhaustion with 9 parallel agents.

### Cited Findings
- Building blocks and their maturity are documented in sections 1-8. Key facts: SDK `spawnClaudeCodeProcess` and `canUseTool` ([TypeScript SDK reference](https://code.claude.com/docs/en/agent-sdk/typescript)), session state events ([TypeScript SDK reference](https://code.claude.com/docs/en/agent-sdk/typescript)), `claude agents --json` ([Agent view](https://code.claude.com/docs/en/agent-view)), HTTP hooks ([Hooks reference](https://code.claude.com/docs/en/hooks)), `ssh2` forwarding ([ssh2](https://github.com/mscdex/ssh2)), and Pixel Agents' standalone server ([Pixel Agents](https://github.com/pixel-agents-hq/pixel-agents)).
- Interface-stability warnings:
  - Transcript JSONL "changes between versions" — [Manage sessions](https://code.claude.com/docs/en/sessions)
  - Agent view "may change" and job files are "not a stable interface" — [Agent view](https://code.claude.com/docs/en/agent-view)
  - `--bare` "will become the default for `-p` in a future release" — [Run Claude Code programmatically](https://code.claude.com/docs/en/headless)
  - Since v2.1.302, `-p` defaults to Manual mode — [Run Claude Code programmatically](https://code.claude.com/docs/en/headless)
- Release cadence: `@anthropic-ai/claude-code` has 572 published versions since 2025-02-24, latest 2.1.330 on 2026-11-20. `@anthropic-ai/claude-agent-sdk` has 351 versions since 2025-09-27, latest 0.3.330. — [npm claude-code](https://www.npmjs.com/package/@anthropic-ai/claude-code); [npm claude-agent-sdk](https://www.npmjs.com/package/@anthropic-ai/claude-agent-sdk)
- Concurrency hazard: two writers on one transcript can lose messages — [Manage sessions](https://code.claude.com/docs/en/sessions)
- Enforcement can come "without prior notice" — [Legal and compliance](https://code.claude.com/docs/en/legal-and-compliance)

### Inferences
**MVP components and rough effort** (solo, experienced TS developer, no AI help → with heavy Claude Code help):

| # | Component | No AI | With Claude Code |
|---|---|---|---|
| 1 | Host agent daemon (Node/TS, Agent SDK) | 4-6 days | 2-3 days |
| 2 | SSH transport layer (`ssh2`) | 2-4 days | 1-2 days |
| 3 | Desktop shell (Electron) | 2-3 days | about 1 day |
| 4 | Office scene (Phaser 4 or PixiJS) | 4-6 days | 2-3 days |
| 5 | Agent panel | 3-5 days | 1-2 days |
| 6 | Observer for VS Code sessions | 2-3 days | about 1 day |
| 7 | Hardening and packaging | 3-5 days | 2-3 days |
| | **Total** | **about 20-32 dev-days (4-6 weeks)** | **about 10-15 dev-days (2-3 weeks)** |

What each component covers:
1. **Host agent daemon**: session registry (create, resume, fork, stop); one SDK `query()` per session in streaming-input mode; event log with replay; `canUseTool` and `AskUserQuestion` parking; `interrupt`; state from `session_state_changed`; localhost/Unix-socket JSON-RPC + WebSocket with token auth; systemd user unit; installer.
2. **SSH transport layer**: connection manager per host (keys, Pageant or key file, known-hosts pinning); keepalive; reconnect with backoff; socket forwarding; health checks.
3. **Desktop shell**: tray icon, Windows toast notifications on blocked/done, settings (hosts, project dirs).
4. **Office scene**: tilemap with 3 rooms; about 9 to N characters with idle, walk, type, read, raise-hand and sleep animations mapped to states; click to select; speech bubbles; CC0/original art.
5. **Agent panel**: task input; streaming transcript (markdown, tool calls, diffs summary); approve/deny/"always" dialog; question cards; stop button; model and permission-mode switch.
6. **Observer for VS Code sessions**: HTTP hooks installer on each server, posting to the daemon; read-only characters; "adopt (fork)" action.
7. **Hardening and packaging**: version-compatibility checks (`system/init` `capabilities`), crash recovery, logs, Windows installer.

How the estimate shifts:
- The Pixel Agents fork route cuts items 4 and 6 to near zero but adds integration work. Expect about 1-2 weeks with Claude Code help for an equivalent MVP.
- A "minimal C variant" (background sessions + polling + xterm attach) could reach a usable prototype in about 3-5 days with Claude Code.

**Key risks and mitigations**
1. **ToS / billing reclassification** if Anthropic deems the tool a "third-party harness". Mitigations:
   - Only launch the unmodified official binary.
   - Never touch OAuth tokens.
   - Keep it personal and undistributed.
   - Prefer background sessions or the SDK on the server's own login.
   - Have an API-key fallback (Max/Ultra API credits).
2. **Interface churn** (stream-json, SDK types, agent-view JSON, hooks fields). Mitigations:
   - Pin `claude` versions per server.
   - Feature-detect via `capabilities`.
   - Keep the adapter layer thin.
   - Avoid parsing raw JSONL.
3. **Session concurrency with VS Code**: lost or mixed messages. Mitigations: observe-only by default, fork on adopt, and rely on the extension's "open somewhere else" check.
4. **Plan limits**: 9 agents drain 5-hour and weekly pools fast. Mitigations: limit gauges, per-agent model defaults (Sonnet-class), auto-pause queue.
5. **Security**:
   - Daemons bound to loopback or Unix sockets only, tokens, SSH host-key pinning.
   - Beware that `-p`/SDK runs execute project hooks and MCP servers without a trust dialog.
   - Avoid `bypassPermissions` by default.
6. **Remote lifecycle**: SSH drops and laptop sleep. Mitigations: daemon under systemd, desktop as a stateless viewer, `CLAUDE_CODE_RESUME_INTERRUPTED_TURN` when appropriate.
7. **Branding / art IP**: original art, no "Claude Code" in the product name, no Gather look-alike assets.

### Gaps
- No published effort data exists for comparable builds. The estimates above are the researcher's judgement based on the scope of the documented building blocks.
- It is not verified how the Windows 11 notification and tray UX behaves in Electron vs Tauri for this use case.
