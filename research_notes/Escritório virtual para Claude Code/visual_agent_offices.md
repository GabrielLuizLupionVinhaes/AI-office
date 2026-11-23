# Visual "virtual office" / avatar UIs for AI coding agents (Claude Code focus): catalog and fit against the "Gather-style office, room = remote server, character = Claude Code session" idea (state as of 2026-11-22)

## 1. Which projects show Claude Code (or other coding-agent) sessions as characters in an office/world?

### Takeaway
This is a crowded niche: GitHub search returns hundreds of "pixel office for Claude Code" repos created in 2026 (e.g., 303 hits for "claude office pixel", 2,717 for "pixel agents"). One project clearly dominates, **Pixel Agents** (10.3k stars, about 99k VS Code Marketplace installs). The next tier is **Clawd on Desk** (a pet, 6.8k stars), **Habblaud** (1.4k), **claude-office** by paulrobello (626), **pixtuoid** (578), **W17ant/Claude-Office** (405) and the closed-license **AgentCraft** RTS. Everything else is a long tail of mostly sub-100-star projects. The leads in the brief are real, with corrections: Pixel Agents now lives at `pixel-agents-hq/pixel-agents`, "Claude Office" is several unrelated repos, and the RTS "AgentCraft" is **not** verifiably open source.

### Cited Findings

#### Method and data provenance
- Star, fork and license counts and "last push" dates come from the GitHub REST search API (`pushed_at` = last push to any branch, used here as the last-commit proxy). Latest-release tags and default-branch commit counts come from github.com pages. Install counts come from the VS Code Marketplace gallery API and the Open VSX API, and versions and dates from the npm registry. All were retrieved 2026-11-22. GitHub search totals: "claude office pixel" 303 repos, "pixel agents" 2,717, "virtual office agents" 278, "claude code pixel art" 826, "claude code town" 54 — [GitHub search](https://github.com/search?q=claude+office+pixel&type=repositories)
- "Stale" means no push in the 6 months before 2026-11-22 (i.e., last push before 2026-05-22).

#### Tier A: major Claude Code session visualizers (by adoption)
- **Pixel Agents** (`pixel-agents-hq/pixel-agents`, formerly `pablodelucca/pixel-agents`, by Pablo De Lucca). "Turns the AI coding agents running in your terminals into animated pixel-art characters working in a tiny office… flag you visually when they're stuck waiting for input. The office is also where you run them: launch an agent into a project, pick its character". It ships as a **standalone CLI** (`npx pixel-agents`, a browser app "useful for tmux, remote, and non-VS Code workflows") and as a **VS Code extension**. Claude Code is supported today; "Codex, Gemini, Cursor, and others are on the roadmap" — [README](https://github.com/pixel-agents-hq/pixel-agents)
  - 10,334 stars, 1,761 forks, MIT, created 2026-02-08, last push 2026-11-20, 125 open issues+PRs, 235 commits, latest release v1.6.0 — [GitHub](https://github.com/pixel-agents-hq/pixel-agents)
  - VS Code Marketplace `pablodelucca.pixel-agents`: 99,288 installs, v1.6.0, updated 2026-11-10, first released 2026-02-20 — [Marketplace](https://marketplace.visualstudio.com/items?itemName=pablodelucca.pixel-agents)
  - Open VSX: 45,054 downloads, v1.6.0 (2026-11-10), `extensionKind: ["workspace"]` — [Open VSX](https://open-vsx.org/extension/pablodelucca/pixel-agents)
  - npm `pixel-agents`: v1.6.0 (2026-11-10), first published 2026-02-28, 11,992 downloads 2026-10-23 to 2026-11-21 — [npm](https://www.npmjs.com/package/pixel-agents)
- **Clawd on Desk** (`rullerzhou-afk/clawd-on-desk`). "A pixel desktop pet that watches Claude Code, Codex, Cursor & other AI coding agents". It is one pet with a session HUD and dashboard, not an office with one avatar per session. 6,804 stars, AGPL-3.0, last push 2026-11-22, latest release v1.7.0, 3,207 commits — [GitHub](https://github.com/rullerzhou-afk/clawd-on-desk)
- **Habblaud** (`marmottajr/habblaud`). "Each project becomes a room, and each agent becomes a pixel-art character that shows, in real time, what it's doing". 1,436 stars, 345 forks, MIT, created 2026-10-06, last push 2026-11-17, 149 open issues, latest release v1.0.3 — [GitHub](https://github.com/marmottajr/habblaud)
- **Claude Office Visualizer** (`paulrobello/claude-office`). A "real-time pixel art office simulation that visualizes Claude Code operations": the "boss" is the main agent and "employees" are subagents, plus a multi-floor building and a cross-session "Command Center". 626 stars, MIT, last push 2026-11-11. There are no GitHub Releases; the README changelog's newest entry is v0.25.1 (November 2026) — [GitHub](https://github.com/paulrobello/claude-office)
  - Forks or copies with their own repos: `Doc-Code/agent-office` and `tcsenpai/claude-office` (same description) — [Doc-Code](https://github.com/Doc-Code/agent-office), [tcsenpai](https://github.com/tcsenpai/claude-office)
- **pixtuoid** (`pixtuoid/pixtuoid`). "A cozy pixel office where your AI coding agents come to life"; the npm description calls it a "terminal-native pixel-art visualizer" for Claude Code, Codex, Cursor, Copilot and more. 578 stars, MIT (npm: MIT AND OFL-1.1), last push 2026-11-23 UTC, v0.23.0 (npm 2026-11-13), 2,121 commits, 1,223 npm downloads in the last month — [GitHub](https://github.com/pixtuoid/pixtuoid), [npm](https://www.npmjs.com/package/pixtuoid)
- **Claude Office by W17ant** (`W17ant/Claude-Office`). "A pixel art virtual office that visualizes your AI agents working in real-time… isometric pixel art". 405 stars, MIT, last push 2026-11-18, release v1.3.0 — [GitHub](https://github.com/W17ant/Claude-Office)
  - A similarly named project with the same tagline: `zidane-sc/Claude-Office` — [GitHub](https://github.com/zidane-sc/Claude-Office)
- **AgentCraft** (getagentcraft.com, npm `@idosal/agentcraft`). An "RTS-style command center where each agent is a hero unit on a 3D map". Supports Claude Code, Codex, OpenCode, Cursor and OpenClaw (experimental) — [Docs](https://www.getagentcraft.com/docs). npm: v0.5.2 (2026-11-02), first published 2026-02-11, 41 versions, license "SEE LICENSE IN LICENSE", **no repository field**, 1,052 downloads in the last month — [npm](https://www.npmjs.com/package/@idosal/agentcraft). A GitHub search for `agentcraft user:idosal` returned 0 repos — [GitHub search](https://github.com/search?q=agentcraft+user%3Aidosal&type=repositories). Ido Salomon is listed as co-creator (per search snippet) — [AI Engineer](https://ai.engineer/orgs/agentcraft); his X post says he "Managed up to 9 Claude Code agents with the RTS interface" (per search snippet) — [X](https://x.com/idosal1/status/2011886884830789808)

#### Tier B: smaller projects that matter for this idea (remote, dispatch or Windows)
- **Agent Office / `theagentoffice`** (`bas3line/agent-office`). "Claude Code, Codex, Command Code and five more agents, working in a live pixel-art office… On this machine, in Daytona, Vercel and Railway sandboxes, or over ssh". 9 stars, MIT, created 2026-10-18, last push 2026-10-28, v0.3.0 — [GitHub](https://github.com/bas3line/agent-office); npm v0.3.0 (2026-10-18), 333 downloads in the last month — [npm](https://www.npmjs.com/package/theagentoffice)
- **Open Space** (`Fantomiald/open-space`). "A pixel-art office to run several Claude Code sessions at once… Each session is a character at a desk… Click one to open its thread and answer without switching windows". Mac and Windows app. 113 stars, MIT, last push 2026-11-22, v1.37.0 — [GitHub](https://github.com/Fantomiald/open-space)
- **Agent Office by isisever** (`isisever/agent-office`). "A pixel-art office for Claude Code"; "a macOS and Linux app, new on Windows", with an HQ manager and peer-to-peer "paired computers". 6 stars, MIT, last push 2026-11-20, v0.22.41, 703 commits — [GitHub](https://github.com/isisever/agent-office)
- **Claude Office by morae00** (`morae00/claude-office`, Korean README). A real-time 3D-office dashboard for Claude Code sessions with an "SSH · tmux · mobile" badge. 0 stars, created 2026-11-02, last push 2026-11-04 — [GitHub](https://github.com/morae00/claude-office)
- **Office for Claude agents** (`percheniy/office-for-claude-agents`, Russian/EN/ZH). A Pixel-Agents-derived office (it uses `~/.pixel-agents/config.json` and `PIXEL_AGENTS_AUTH_TOKEN`) with a "tmux and Remote-SSH" section. 31 stars, last push 2026-09-27, v0.2.6 (npm 2026-08-05) — [GitHub](https://github.com/percheniy/office-for-claude-agents)
- **Cubicle Crew** (`rezored/cubicle-crew`). "Your Claude Code agents, living in a tiny pixel-art office. Desktop widget + browser app". 57 stars, MIT, last push 2026-11-09, v2.22.2 — [GitHub](https://github.com/rezored/cubicle-crew)
- **Cubicle** (`caglarutkuguler/cubicle`). "A live pixel-art office for your AI agents (Paperclip, Claude Code, Codex, Gemini CLI). See who works, who needs you, who failed". 61 stars, MIT, v0.38.1 (2026-10-20) — [GitHub](https://github.com/caglarutkuguler/cubicle), [npm](https://www.npmjs.com/package/@caglarutkuguler/cubicle)
- **Agent Virtual Office** (`KbWen/agent-virtual-office`). Claude Code, Codex and Gemini as "tiny pixel coworkers"; runs in the browser. 75 stars, MIT, last push 2026-11-22, v1.7.1 — [GitHub](https://github.com/KbWen/agent-virtual-office)
- **AgentDesk** (`choiminu/AgentDesk`). "A pixel-art office for your AI coding agents… answer their questions from a thin dock bar, and share the office with your team. macOS · Linux · Windows". 2 stars, last push 2026-11-20, v0.4.2 — [GitHub](https://github.com/choiminu/AgentDesk)
- **Age of Agents** (`agentsmill/age-of-agents`). "Every Claude Code, Codex, OpenCode or Koda session becomes a settler" in an Age-of-Empires-style realm. 273 stars, last push 2026-07-22, npm v0.8.1 (2026-06-24, MIT); GitHub shows the license as NOASSERTION — [GitHub](https://github.com/agentsmill/age-of-agents), [npm](https://www.npmjs.com/package/age-of-agents)

#### Tier C: VS Code / Open VSX extensions (Marketplace data retrieved 2026-11-22)
- `Hootbu.pixel-agent`, "Pixel Agents - Hootbu", has the same description as Pixel Agents: 2,344 installs, v1.3.0, updated 2026-08-18 — [Marketplace](https://marketplace.visualstudio.com/items?itemName=Hootbu.pixel-agent)
- `bulletproof-sh.ctrl`, "Ctrl/Cubicles — Pixel Office for AI Coding Agents": 1,321 installs, v1.2.8, updated 2026-04-02 (**stale**) — [Marketplace](https://marketplace.visualstudio.com/items?itemName=bulletproof-sh.ctrl). Per search summary it also supports Codex CLI and Augment Code (unverified) — [search result](https://marketplace.visualstudio.com/items?itemName=bulletproof-sh.ctrl)
- `thomasarisu.agent-office`, "Agent Office 3D" ("A realistic 3D office where your Claude Code agents come to life"): 266 installs, updated 2026-08-30 — [Marketplace](https://marketplace.visualstudio.com/items?itemName=thomasarisu.agent-office)
- `asafabram-ship-it.claude-theater`, "Claude Theater" ("Watch your Claude Code conversations and subagents work — a live office, inside VS Code"): 57 installs, updated 2026-07-25 — [Marketplace](https://marketplace.visualstudio.com/items?itemName=asafabram-ship-it.claude-theater)
- `floracho.session-office`, "Session Office for Claude Code" (Korean description: sessions as desks in a pixel office; clicking a desk opens that session): 2 installs, updated 2026-11-10 — [Marketplace](https://marketplace.visualstudio.com/items?itemName=floracho.session-office)
- Other Claude Code office extensions with fewer than 30 installs: `akinaru.pokeagents` (26), `jw-ryu.agent-crew` ("Virtual AI office — delegate work to role-based AI agents powered by Claude Code CLI", 23), `pixelmin.pixel-office` (17), `gotanel1.claude-code-3d` "IT-Office-3D" (17), `desanterre.star-ui-claude-code` (15) — [Marketplace search](https://marketplace.visualstudio.com/search?term=claude%20office&target=VSCode)
- Open VSX only: `aymardkouakou.real-pixel-agent` (920 downloads, a French "campus" where each Claude Code session is a character) and `ofershap.cursor-office` (Cursor, 2,320 downloads, last 2026-03-01, **stale**) — [Open VSX](https://open-vsx.org/extension/aymardkouakou.real-pixel-agent), [Open VSX](https://open-vsx.org/extension/ofershap/cursor-office)
- Equivalents for other agents: Copilot (`cl-oliveira.copilot-pixel-agents` 259, `chuucommie.copilot-pixel` 118), OpenCode (`inkbottle.open-pixel-agents` 511), Hermes (`Teknium.hermes-pixel-office` 278), Codex (`dejth.codex-office` 211) — [Marketplace search](https://marketplace.visualstudio.com/search?term=pixel%20agents&target=VSCode)

#### Tier D: same metaphor, but runs its own agents (not existing Claude Code sessions) or targets other agents
- **AgentCraft (Minecraft)** (`blendi-remade/agentcraft`). "A team of Claude agents doing real work on your code, inside a Minecraft studio": you type a goal, a lead agent plans, workers execute, and permission prompts appear in-game. 1,026 stars, MIT, last push 2026-10-08. Unrelated to the getagentcraft.com RTS — [GitHub](https://github.com/blendi-remade/agentcraft)
- **Claw-Empire** (`GreenSheep01201/claw-empire`). "A local-first AI agent office simulator that orchestrates CLI, OAuth, and API-connected providers (including Claude Code, Codex CLI, Gemini CLI…)"; you are the CEO. 1,451 stars, Apache-2.0, last push 2026-03-16 (**stale**), v2.0.4 — [GitHub](https://github.com/GreenSheep01201/claw-empire)
- **Star Office UI** (`ringhyacinth/Star-Office-UI`). A pixel office for OpenClaw. 7,589 stars, last push 2026-03-11 (**stale**) — [GitHub](https://github.com/ringhyacinth/Star-Office-UI)
- **Starnet** (`androoAGI/starnet`). "A living pixel-art station where real AI agents do real work. Local-first desktop agent harness - bring your own key"; Windows and macOS. 1,917 stars, last push 2026-11-19, v0.15.4 — [GitHub](https://github.com/androoAGI/starnet)
- **AI Town** (`a16z-infra/ai-town`). "A virtual town where AI characters live, chat and socialize". Not for coding agents. 10,845 stars, MIT, last push 2026-11-20 — [GitHub](https://github.com/a16z-infra/ai-town)
- Others in this tier:
  - `eliautobot/my-virtual-office`: a 2D office for OpenClaw/Hermes agents; 423 stars, AGPL-3.0 — [GitHub](https://github.com/eliautobot/my-virtual-office)
  - `harishkotra/agent-office`: Ollama agents; 427 stars — [GitHub](https://github.com/harishkotra/agent-office)
  - `geezerrrr/agent-town`: an OpenClaw pixel RPG where you assign tasks face-to-face; 263 stars — [GitHub](https://github.com/geezerrrr/agent-town)
  - `ianscott313/miniverse`: 304 stars, **stale** (2026-03-13) — [GitHub](https://github.com/ianscott313/miniverse)
  - `basriayaz/pixel-office`: a company of Claude/Codex/Gemini/OpenRouter agents; 31 stars — [GitHub](https://github.com/basriayaz/pixel-office)
  - `devlikemasta/bureau-des-agents`: French; real Claude Code agents dispatched by a PM character; 73 stars — [GitHub](https://github.com/devlikemasta/bureau-des-agents)
  - `enciyo/AgentOfficeHQ`: 3D HQ with delegation, approvals and budgets; 26 stars — [GitHub](https://github.com/enciyo/AgentOfficeHQ)
  - `Extalia-VO/extalia-virtual-agent`: a 3D office for Codex, Claude Code, Gemini CLI, Antigravity and Hermes; 17 stars — [GitHub](https://github.com/Extalia-VO/extalia-virtual-agent)
  - `tryumanshow/claude-gather-town`: "14 specialized Claude-powered agents… in a Gather Town-style environment" via the Claude SDK; 1 star, **stale** — [GitHub](https://github.com/tryumanshow/claude-gather-town)

#### Tier E: names from the brief ("gather", "town", "RTS", "sims", "tamagotchi"); all tiny unless noted
- "Gather" examples:
  - `KoushikBaagh/gather.town-but-for-claude-code`, "Mario Office": "every developer is a pixel avatar… from what Claude Code is doing on each dev's Mac"; 0 stars — [GitHub](https://github.com/KoushikBaagh/gather.town-but-for-claude-code)
  - `bignutchanon/pixel-office`: "Gather-style pixel-art virtual office" for Claude Code and Codex CLI; 2 stars — [GitHub](https://github.com/bignutchanon/pixel-office)
  - `samsonchen/agent-town-claude-code`: "inspired by Gather Town", a macOS menu-bar or Windows tray app plus a Claude Code plugin; 0 stars — [GitHub](https://github.com/samsonchen/agent-town-claude-code)
- "Town / village" examples:
  - `konaito/ClaudeTown`: Tauri, Japanese — [GitHub](https://github.com/konaito/ClaudeTown)
  - `JuanLouTech/code-town`: "every folder is a farm and every Claude Code session is a villager" — [GitHub](https://github.com/JuanLouTech/code-town)
  - `3679qwerr/agent-town`: 3D town, 26 stars — [GitHub](https://github.com/3679qwerr/agent-town)
  - `Lulu-The-Narwhal/agent-city`: 3D Miami, `npx agent-city-ai` — [GitHub](https://github.com/Lulu-The-Narwhal/agent-city)
  - `thewinterling/agent-village`: "Sims-style live overview" — [GitHub](https://github.com/thewinterling/agent-village)
- "RTS" examples:
  - `geekgreg/command-and-context`: low-poly isometric RTS diorama of every local Claude Code session — [GitHub](https://github.com/geekgreg/command-and-context)
  - `rmtbb/claude-arena`: "projects become tribes, sessions become avatars" — [GitHub](https://github.com/rmtbb/claude-arena)
  - `SUDARSHANCHAUDHARI/YugOfAutomata` — [GitHub](https://github.com/SUDARSHANCHAUDHARI/YugOfAutomata)
  - `yognevoy/claude-village` — [GitHub](https://github.com/yognevoy/claude-village)
  - `Joshuatanderson/swarm` ("manage multiple Claude code agents securely with an RTS interface", **stale** 2026-02-27) — [GitHub](https://github.com/Joshuatanderson/swarm)
  - `tony-freedomology/AgentForge` (**stale** 2026-01-21) — [GitHub](https://github.com/tony-freedomology/AgentForge)
- Pets and tamagotchi:
  - `Ido-Levi/claude-code-tamagotchi`: 438 stars, **stale** (2025-10-20) — [GitHub](https://github.com/Ido-Levi/claude-code-tamagotchi)
  - `crafter-station/petdex`: a pet gallery, 4,376 stars — [GitHub](https://github.com/crafter-station/petdex)
  - `KebeliSamet0/clawd`: a Windows tray mascot — [GitHub](https://github.com/KebeliSamet0/clawd)
  - `have-you-tried-restarting/claude-usage-pet`: a Windows taskbar pet — [GitHub](https://github.com/have-you-tried-restarting/claude-usage-pet)
- Windows-specific small offices, each with 2 stars or fewer:
  - `anzalarizqi/boss-office`: "Windows 11 only", a real terminal with an 8-bit office — [GitHub](https://github.com/anzalarizqi/boss-office)
  - `airyanrip/claude-office`: a Windows tkinter app with a chat to each session and phone remote control — [GitHub](https://github.com/airyanrip/claude-office)
  - `astheras/claude-iso-office`: for the Claude Code desktop app; "Every project folder is a room, every session is a worker"; some features Windows-only — [GitHub](https://github.com/astheras/claude-iso-office)
  - `GibsonChenDev/Agentville`: Tauri, macOS and Windows — [GitHub](https://github.com/GibsonChenDev/Agentville)
  - `iamprincejkc/habblaud`: a Windows-friendly fork of Habblaud — [GitHub](https://github.com/iamprincejkc/habblaud)

#### Tier F: non-visual multi-machine dashboards (cross-reference only; covered by another researcher)
- `narmaku/agent-town`: despite the name, an Explorer/Cards dashboard, "monitor and connect to AI coding agent sessions across machines", SSH remote nodes, tmux/zellij terminal relay; 1 star — [GitHub](https://github.com/narmaku/agent-town)
- `trillion-labs/claude-code-orchestrator`: "managing multiple Claude Code sessions across local and remote machines", SSH via ssh2, Kanban; 22 stars — [GitHub](https://github.com/trillion-labs/claude-code-orchestrator)
- `IluvatarLabs/sitrep`: "monitor Claude Code and Codex agents across machines… unblock sessions that need you"; 95 stars, created 2026-11-12 — [GitHub](https://github.com/IluvatarLabs/sitrep)

### Inferences
- Pixel Agents is the de facto reference implementation. Its adoption is one to two orders of magnitude above every Claude-Code-specific alternative: about 99k Marketplace installs plus 45k Open VSX downloads plus about 12k npm downloads per month, against hundreds or fewer for most others. Many 2026 repos are explicit forks or re-implementations of it (Hootbu clone, rolandal standalone, percheniy, gcampton/Agent-Pixels, `joshle298/poke-agents` "Inspired by Pixel Agents").
- Almost all of the long tail is 2026-vintage, often AI-written, single-author projects with 0 to 30 stars. They are good for ideas but carry high abandonment risk; several from Q1 2026 are already stale.
- None of the "Gather" or "town" named repos is a mature product. "Gather-style office for Claude Code" exists only as tiny experiments.

### Gaps
- Contributor counts could not be retrieved: GitHub lazy-loads them and the unauthenticated GitHub API quota was exhausted during the session. Pixel Agents' CHANGELOG credits many community contributors (e.g., @florintimbuc for the architecture refactor, standalone, npm and multi-server work) — [CHANGELOG](https://github.com/pixel-agents-hq/pixel-agents/blob/main/CHANGELOG.md)
- No Reddit, Hacker News or Product Hunt threads specifically about Pixel Agents or the offices turned up in search. Community reception is therefore measured only by stars, installs and downloads.
- Not every one of the hundreds of long-tail repos was opened. About 70 READMEs were read or keyword-scanned; the rest are listed from GitHub descriptions only.

## 2. What does each project actually do: visualizer only vs. dispatch/approve, standalone vs. VS Code, and how agent state is detected

### Takeaway
Most projects are **hook- or transcript-driven monitors** that may also let you approve permissions. A smaller set can **launch sessions and send prompts**, but only to sessions the tool itself hosts: a PTY or embedded terminal, tmux, `claude -p --output-format stream-json`, the Agent SDK, or a Claude Code "mod"/plugin running inside the session. No project found can type into an already-open Claude Code **VS Code extension chat panel**. Most are standalone (browser or Electron/Tauri). Pixel Agents is both a VS Code extension and a standalone browser app.

### Cited Findings

#### Pixel Agents
- **Detection.** "Hooks mode (default) — a hook script receives Claude events such as `SessionStart`, `PreToolUse`, `PermissionRequest`, and `Stop`. It discovers active Pixel Agents servers and sends authenticated events to each one." "Heuristic mode (fallback)… scanning Claude's JSONL session transcripts under `~/.claude/projects/`." It "does not modify Claude Code"; the hook config lives in `~/.claude/` — [README](https://github.com/pixel-agents-hq/pixel-agents)
- **Launching.** Click **+** and pick a Directory "to launch Claude Code in it". In VS Code agents launch into VS Code terminals; in standalone, into "the browser's embedded terminal". "Pixel Agents also detects Claude sessions started outside the extension"; turn on "Watch All Sessions" to include other workspaces. Past sessions are "resumed with one click as the character they had" — [README](https://github.com/pixel-agents-hq/pixel-agents)
- **Notifications.** "speech bubbles, plus optional chimes, when an agent needs input or permission or finishes its turn"; usage and context "health bars" — [README](https://github.com/pixel-agents-hq/pixel-agents)
- **Release timeline** — [CHANGELOG](https://github.com/pixel-agents-hq/pixel-agents/blob/main/CHANGELOG.md):
  - v1.3.0: hooks for "instant agent status detection" (11 hook events)
  - v1.4.0: "Standalone browser app and npm package" (Fastify plus WebSocket) and "Multi-server hook discovery and fan-out", so the VS Code extension and one or more standalone servers run together
  - v1.5.0: mobile web app, "Directories", standalone access token
  - v1.6.0: recent conversations with resume
- **Mobile.** Standalone can be reached from a phone "via Tailscale"; the `?token=` URL grants control, and without it the office is read-only — [README](https://github.com/pixel-agents-hq/pixel-agents)
- **Prompting.** There is no "send a task to this character" box in the docs. You interact by typing in the agent's terminal. An open PR adds MCP so "agents launch, close, message and visit each other" (#481, opened 2026-11-18) — [PR list](https://github.com/pixel-agents-hq/pixel-agents/pulls)
- **Conflicting third-party claims** (the primary README and CHANGELOG are treated as authoritative):
  - A search-indexed doc claimed the standalone CLI "does not launch Claude for you", which contradicts the current README and v1.5.0 changelog — [search result](https://docsearch.algolia.com/mcp/docs/repo/pixel-agents-hq/pixel-agents); [README](https://github.com/pixel-agents-hq/pixel-agents)
  - A third-party search summary (citing guides such as mdskills.ai and ai-deck.app) says VS Code 1.109.0+ is required, while the current README says 1.105.0+ — [mdskills](https://www.mdskills.ai/skills/pixel-agents), [ai-deck](https://ai-deck.app/blog/pixel-agents/); [README](https://github.com/pixel-agents-hq/pixel-agents)

#### AgentCraft (RTS)
- **Detection.** "installing lightweight hooks into your agent CLI. These hooks report session events to the AgentCraft server" — [Docs](https://www.getagentcraft.com/docs). For Claude Code, hooks go into "the current repository's `.claude/settings.local.json`". Events used: SessionStart, UserPromptSubmit, Stop, PreToolUse (Task, Read/Write/Edit, AskUserQuestion), SubagentStop, PermissionRequest — [Claude Code integration](https://www.getagentcraft.com/docs/integrations/claude-code)
- **Spawning and external sessions.** You spawn heroes (Q/W). "External sessions (agents started in a separate terminal) are automatically detected and appear on the map." A yellow glow marks an agent that needs input — [Getting started](https://www.getagentcraft.com/docs/getting-started)
- **Prompts and approvals.** A side panel gives real-time conversation and handles permission requests — [Claude Code integration](https://www.getagentcraft.com/docs/integrations/claude-code). "Channels" let you "DM your heroes from Telegram or Discord to send prompts, approve plans, and grant permissions" — [Docs](https://www.getagentcraft.com/docs)
- **Running it.** `npx @idosal/agentcraft` starts a server on port 2468. Daemon mode is available, and Docker/Apple Containers isolation is optional — [Getting started](https://www.getagentcraft.com/docs/getting-started), [Docs](https://www.getagentcraft.com/docs)
- **Node version conflict.** The docs say Node 18+, but the npm `engines` field says `>=22.0.0` — [Getting started](https://www.getagentcraft.com/docs/getting-started); [npm](https://www.npmjs.com/package/@idosal/agentcraft)

#### theagentoffice (bas3line/agent-office)
- **Detection.** `npx theagentoffice` "reads the transcripts your agents already write" and opens `http://127.0.0.1:4747` — [README](https://github.com/bas3line/agent-office)
- **Hire.** "Press **Hire**, pick an agent, a folder (or a sandbox, or an ssh box) and a first prompt, and a worker walks in. Its desk opens a panel with the agent's own TUI in a real terminal" — [README](https://github.com/bas3line/agent-office)
- **Claude Code controls** — [README](https://github.com/bas3line/agent-office):
  - terminal: yes
  - "prompt box, Interrupt, Stop": yes
  - "Approve / Deny on the page": yes ("a permission hook passed for that run only")
  - chat mode: yes ("`claude -p` stream-json")
- **Lifetime.** Hired agents "belong to the office process that started them". A background service exists for macOS (LaunchAgent) and Linux (systemd --user) — [README](https://github.com/bas3line/agent-office)

#### Habblaud
- **Mechanism.** A Claude Code **mod** ("a plugin that runs inside" each session; requires Claude Code 2.1.287+) — [README](https://github.com/marmottajr/habblaud)
- **What the mod enables.** You can "approve or deny permission requests from the office… answer the agent's questions" and "**send messages** to the agent from the office, as if you were typing in its terminal". In-office: "You can approve, answer the question or send the next instruction right there." — [README](https://github.com/marmottajr/habblaud)
- **Platforms.** macOS (tested) or Linux; Node.js 22.12+ — [README](https://github.com/marmottajr/habblaud)

#### claude-office (paulrobello)
- **Detection and views.** Hooks feed a FastAPI backend and a Next.js/PixiJS frontend. "Command Center" gathers "the boss of every live terminal into one cross-session office" with "Needs-you, Working, Done, Ended" columns; "Multi-Floor Building… independent offices per floor" — [README](https://github.com/paulrobello/claude-office)
- **No dispatch documented.** It is a visualizer: `focus`/clipboard actions sit behind an API key, and nothing in the README sends prompts — [README](https://github.com/paulrobello/claude-office)

#### W17ant/Claude-Office
- **Detection.** "Claude Code hooks and its status line send every agent spawn, tool call, prompt and permission wait to a local Express + WebSocket server" — [README](https://github.com/W17ant/Claude-Office)
- **Approvals.** "a permission prompt raises Claude's hand with a chime, and you can click **Allow** right in the office" — [README](https://github.com/W17ant/Claude-Office)
- **Prompts.** "type `@agent-office fix the failing test` in the office chat and that session picks it up when its turn ends" — [README](https://github.com/W17ant/Claude-Office)
- **Desktop app.** "tray badge and a mini widget, installers for Mac, Windows and Linux" — [README](https://github.com/W17ant/Claude-Office)

#### Open Space
- **Interaction.** "Click one to open its thread and answer"; it handles permissions (Yes, No, Always) and questions — [README](https://github.com/Fantomiald/open-space)
- **Notifications.** "a sound and a native macOS or Windows app notification when a session is done or waiting, even with the window closed" — [README](https://github.com/Fantomiald/open-space)
- **Automation.** Cron or webhook "triggers" start sessions "with a first message" — [README](https://github.com/Fantomiald/open-space)
- **Mechanism.** "relies on `claude -p` in stream-json mode, some of whose options are undocumented" — [README](https://github.com/Fantomiald/open-space)

#### Clawd on Desk
- **States and agents.** "12 animated states driven by agent hooks and logs"; Claude Code, Codex, Copilot, Gemini, Cursor and 20+ more — [README](https://github.com/rullerzhou-afk/clawd-on-desk)
- **Permission bubbles.** "Allow or Deny tool requests from a floating card or a global hotkey, or switch to auto-approve" — [README](https://github.com/rullerzhou-afk/clawd-on-desk)
- **Dashboard.** "a dashboard of every live session with one-click jump to its terminal" — [README](https://github.com/rullerzhou-afk/clawd-on-desk)
- **Away from the desk.** "approve from Telegram or Feishu/Lark, get Slack notifications"; prompt dispatch is not documented — [README](https://github.com/rullerzhou-afk/clawd-on-desk)

#### Others
- **pixtuoid.** Learns state "from a tiny hook it installs… and from the agent's own session logs" and "draws it in your terminal"; "click a coworker to bring its terminal to the front"; `pixtuoid floating` gives an always-on-top window. No dispatch — [README](https://github.com/pixtuoid/pixtuoid)
- **Cubicle Crew.** "reads the session logs Claude Code already writes to `~/.claude/projects`… No API keys and no hooks to install". Optional "Answer permission prompts here" with Allow/Deny. "Double-click an agent… the window where that session runs comes to the front: Windows Terminal, VS Code, JetBrains…". No prompt dispatch — [README](https://github.com/rezored/cubicle-crew)
- **isisever/agent-office.** "wraps the real `claude` CLI"; "A terminal per project"; HQ: "Type a request into HQ; it picks the project(s), hands the work to each project's boss"; "A chat instead of the terminal… with approvals, questions and plans as cards" — [README](https://github.com/isisever/agent-office)
- **morae00/claude-office.** By default it only reads `~/.claude*/projects/**/*.jsonl` and touches no hooks or settings. With `--allow-control` it sends messages or Esc to the session's **tmux pane** and can terminate or trash sessions (Korean README) — [README](https://github.com/morae00/claude-office)
- **Age of Agents.**
  - Optional "interactive mode" answers "permission prompts and plan approvals via the local hooks"
  - A beta "🚀 Launch agent" button uses the Claude Agent SDK
  - The SDK "does **not** read your interactive Claude Code login", so a `claude setup-token` token is needed
  - [README](https://github.com/agentsmill/age-of-agents)
- **Cubicle (caglarutkuguler).** Hooks give "one character per session". It can "Answer an agent that is waiting for you, chat with it… from a panel beside it", plus an optional Telegram bot. The same README also says "Read-only by design. Cubicle only ever makes `GET` requests" (tension, unresolved) — [README](https://github.com/caglarutkuguler/cubicle)
- **AgentDesk.** "The one that is waiting for an answer gets a `?` badge, a notification, and a bubble you can answer with one click"; widget approvals are Claude Code only — [README](https://github.com/choiminu/AgentDesk)
- **KbWen/agent-virtual-office.** Uses lifecycle hooks. The `PermissionRequest` hook shows "Awaiting approval… makes no decision" (monitor only) — [README](https://github.com/KbWen/agent-virtual-office)

### Inferences
- **Two families of "dispatch":**
  - The tool hosts the session: Pixel Agents' terminals, theagentoffice Hire, Open Space via `claude -p` stream-json, Age of Agents via the Agent SDK, isisever via wrapped CLI tabs, AgentCraft spawn.
  - The tool rides inside a session the user started: Habblaud's mod, W17ant's chat prompt taken up "when its turn ends", morae00's tmux send-keys.
  - Neither family covers sessions living in the Claude Code VS Code extension's chat UI. The user's current workflow (about 9 extension chat sessions) would have to move to CLI sessions hosted by the tool, or at least to sessions the tool can reach.
- Hooks-based tools may see VS Code extension sessions if the extension honors `~/.claude/settings.json` hooks and writes JSONL transcripts. This is unverified, and Pixel Agents has an open bug saying extension sessions don't show (see Q4).

### Gaps
- No project's docs explicitly state support for Claude Code **VS Code extension chat-panel** sessions, either for display or for prompting. Whether the extension fires user hooks and writes `~/.claude/projects` transcripts is an official-feature question for the other researcher.
- The exact mechanism of W17ant's queued "@agent-office" prompts (likely a Stop-hook continuation) and of Habblaud's mod messaging (and whether mods load in the VS Code extension) was not verified.

## 3. Remote machines (SSH / VS Code Remote-SSH / remote daemons) and grouping sessions by machine ("rooms")

### Takeaway
Remote support exists but is rare and young. **theagentoffice** watches SSH hosts with nothing installed remotely, groups each in a "cloud wing" pod, and can hire agents onto them (ssh-box support marked **beta**; 9 stars). **Clawd on Desk** deploys hooks to remote hosts over `ssh -R` and labels them with a host prefix, but it is a pet with no rooms and no dispatch. **morae00/claude-office** reads remote VMs over SSH (0 stars). claude-office (paulrobello) can accept hook events from remote machines (opt-in). Pixel Agents has **no multi-machine aggregation yet**: an unreviewed "Remote ingest" PR and a 9-month-old open remote/headless issue. "Rooms" in the mature tools mean **project folders**, not machines.

### Cited Findings

#### theagentoffice (bas3line)
- **Cloud wing.** "Agents in cloud sandboxes or on another machine sit in a glass-walled **cloud wing** next to the office, one pod per sandbox, its sign naming the platform. Nothing is installed on the remote: the office runs plain POSIX `sh` (`find`, `stat`, `tail`, `base64`)" — [README](https://github.com/bas3line/agent-office)
- **SSH options.** `--ssh <host>` accepts "an alias, `user@host` or `ssh://user@host:port`; repeatable". Remotes can be listed in `~/.agentoffice/config.json`. "any ssh box | your own `ssh`, `BatchMode=yes`, one multiplexed connection | **beta**" — [README](https://github.com/bas3line/agent-office)
- **Hiring onto SSH boxes.** Hire works for an "ssh box" with Claude Code and Codex, using "your own `ssh`, sharing the watcher's connection, with no prompts". A passphrase key must be in ssh-agent and the host key already known — [README](https://github.com/bas3line/agent-office)

#### Clawd on Desk
- **Platforms.** "Windows (x64 and ARM64), macOS and Linux, plus Remote SSH and WSL" — [README](https://github.com/rullerzhou-afk/clawd-on-desk)
- **Remote setup.** Configured in "Settings → Remote SSH": add a profile, "Deploy / Repair Hooks", and Clawd "creates a dedicated local ingress and uses `ssh -R` by default". A "Jump host mode" stdio bridge is available. Node.js is needed on the remote. Claude Code, Codex and Copilot CLI hooks are registered "in remote mode" — [Remote SSH guide](https://github.com/rullerzhou-afk/clawd-on-desk/blob/main/docs/guides/guide-remote-ssh.md)
- **Grouping.** "Host prefix: optional, used in Sessions / Dashboard to disambiguate the remote". It carries "State and permission bubbles from agents on a remote server" — [Remote SSH guide](https://github.com/rullerzhou-afk/clawd-on-desk/blob/main/docs/guides/guide-remote-ssh.md), [README](https://github.com/rullerzhou-afk/clawd-on-desk)

#### morae00/claude-office
- **Remote reading.** Reads sessions on a remote VM over SSH; only `python3` is needed on the remote. It locates the session's tmux pane (`node server.mjs --ssh myvm`, plus `--allow-control --share` to control from screen and phone) — [README](https://github.com/morae00/claude-office)
- **Floors.** One working folder is one floor; a floor tag `🖥 myvm` marks floors read from a remote host — [README](https://github.com/morae00/claude-office)
- **Decision inbox.** The "decision waiting" tab gathers sessions waiting for you "across all floors, accounts and SSH servers" (translated from Korean) — [README](https://github.com/morae00/claude-office)

#### claude-office (paulrobello)
- **Remote backend opt-in.** A non-localhost `CLAUDE_OFFICE_API_URL` "is clamped to the local default unless `CLAUDE_OFFICE_ALLOW_REMOTE=1` is set (matching the Claude Code hooks; event payloads carry tool I/O and file paths)". It runs on Linux, macOS and Windows, with Docker compose at `localhost:8050` — [README](https://github.com/paulrobello/claude-office)
- **Rooms are not machines.** "Multi-Floor Building", "floor/room routing" (PR #20) and a "Remote Workers" whiteboard mode exist, but the "Remote Workers" mode is **background tasks shown as video-call tiles**, not remote machines — [README](https://github.com/paulrobello/claude-office)

#### Pixel Agents
- **Standalone positioning.** The standalone CLI is positioned "for tmux, remote, and non-VS Code workflows". `--host`/`--port`/`--allowed-host` and Tailscale Serve are documented — [README](https://github.com/pixel-agents-hq/pixel-agents)
- **Multi-server appears to be same-host only.** v1.4.0 "multi-server hook discovery" means "Claude hook events fan out to every live server" and "each surface adopts only the sessions in its configured scope" — [CHANGELOG](https://github.com/pixel-agents-hq/pixel-agents/blob/main/CHANGELOG.md). Servers register as files under `~/.pixel-agents/servers/` — [README](https://github.com/pixel-agents-hq/pixel-agents). Discovery is therefore file-based on the same host, so this is not cross-machine aggregation.
- **Issue #6** (open since 2026-02-23, last activity 2026-05-28): "Attach to Claude Code sessions running in tmux (remote/headless support)" — [Issue #6](https://github.com/pixel-agents-hq/pixel-agents/issues/6)
  - Use case: 3–5 agents in tmux on a remote server over SSH
  - Phase 3 is "Remote-SSH support" with a `pixelAgents.transcriptPaths` setting
  - Only labels have been applied by a maintainer, with no written response
- **PR #439 "Remote ingest"** (opened 2026-10-23 by contributor `anshhoff`, open, "No reviews") — [PR #439](https://github.com/pixel-agents-hq/pixel-agents/pull/439):
  - A relay `POST /ingest` for Tailscale Funnel with per-source keys
  - Remote sessions are adopted as hooks-only agents that expire after 3h of silence
  - A PowerShell sender for Windows
  - Agents are labelled by origin, e.g. "☁ Cloud · hobbyfi-web" or "💻 Laptop · api", in a side panel
  - The PR also bundles many unrelated features
- **Earlier attempts.** PR #200 "Refactor to standalone web app for remote monitoring" (closed 2026-04-01) and issue #120 "Standalone web app fork (no VS Code required)" (closed 2026-05-24; implemented in v1.4.0) — [PR #200](https://github.com/pixel-agents-hq/pixel-agents/pull/200), [Issue #120](https://github.com/pixel-agents-hq/pixel-agents/issues/120), [CHANGELOG](https://github.com/pixel-agents-hq/pixel-agents/blob/main/CHANGELOG.md)
- **Runs on the remote side in Remote-SSH.** The extension's `extensionKind` is `["workspace"]`, so VS Code runs it on the remote extension host in a Remote-SSH window — [Open VSX API](https://open-vsx.org/api/pablodelucca/pixel-agents)
- **Rooms are per Directory.** Rooms exist as named "Areas" that "a Directory's agents prefer to sit in". The roadmap mentions "Offices you open like save files, one per project" — [README](https://github.com/pixel-agents-hq/pixel-agents)

#### AgentCraft
- **Alliance Hall.** Federates instances: "Each developer runs their own server and a lightweight relay connects them so remote agents appear on every participant's map" — [npm README](https://www.npmjs.com/package/@idosal/agentcraft)
- **Relay and visibility.** The relay is a Cloudflare Durable Object. Remote agents are "semi-transparent heroes", and clicking one opens its transcript "read-only" — [Alliance Hall](https://www.getagentcraft.com/docs/features/hall)
- **Data shared by default.** Conversation sharing (prompts, replies, streaming output) is ON by default — [Alliance Hall](https://www.getagentcraft.com/docs/features/hall)
- **Not covered by the docs.** Remote control and the single-user/multi-machine case are not documented. Remote Access is "secure tunnel sharing" of your instance, not remote agents — [Alliance Hall](https://www.getagentcraft.com/docs/features/hall), [Docs](https://www.getagentcraft.com/docs)

#### isisever/agent-office
- **Paired computers.** "Pair your computers peer to peer: see and run their projects from the sidebar, read their sessions, send them tasks from HQ"; "end-to-end encrypted" — [README](https://github.com/isisever/agent-office)
- **Requirements.** "64-bit Linux (x64) with a desktop" (or macOS 12+ or Windows 10 1809+) — [README](https://github.com/isisever/agent-office)

#### percheniy/office-for-claude-agents
- **Remote mode.** Requires a bind address and a long random `PIXEL_AGENTS_AUTH_TOKEN`; "use HTTPS or an SSH tunnel" (translated) — [README](https://github.com/percheniy/office-for-claude-agents)
- **Remote-SSH sessions.** Sessions "from a local or Remote-SSH host don't end because the browser disconnects: the app links the transcript to PID, start time, host and tmux pane" (translated) — [README](https://github.com/percheniy/office-for-claude-agents)

#### Local-only tools and their workarounds
- **KbWen.** "Docker/remote use needs an explicitly mounted compatible root; the observer never discovers remote data" — [README](https://github.com/KbWen/agent-virtual-office)
- **Cubicle Crew.** "On Windows the app also watches `~/.claude/projects` inside running WSL distros. Claude Code in Docker or a VM shows up too once you mount its `~/.claude` to a folder" — [README](https://github.com/rezored/cubicle-crew)
- **command-and-context.** "Claude Code sessions inside WSL aren't visible to a dashboard running on Windows yet" — [README](https://github.com/geekgreg/command-and-context)
- **pixtuoid.** `pixtuoid serve` "announces this machine on your local network and sends the devices you pair there a fixed allowlist of fields"; cross-machine aggregation is not described — [README](https://github.com/pixtuoid/pixtuoid)
- **Cubicle (caglarutkuguler).** `--source` accepts "an `http(s)://` URL, or several of these comma-separated" — [README](https://github.com/caglarutkuguler/cubicle)
- **AgentDesk.** "Share the office over the local network: see teammates' agents… delegate a session" — [README](https://github.com/choiminu/AgentDesk)

#### Room-per-project, not per machine
- Habblaud: "each project with an open session gets its own room along the hallway" — [README](https://github.com/marmottajr/habblaud)
- astheras/claude-iso-office: "Every project folder is a room" — [README](https://github.com/astheras/claude-iso-office)
- my-local-office: "each department is a room" — [README](https://github.com/alissonpelizaro/my-local-office)

### Inferences
- **What Remote-SSH means for the user's setup.** In a VS Code Remote-SSH window, the Claude Code extension's sessions, transcripts and hooks live on the Linux server, not on the Windows desktop. Desktop-only tools that read the local `~/.claude` (Cubicle Crew, pixtuoid, KbWen, Pixel Agents standalone on Windows) will not see them unless:
  - (a) hooks forward events to Windows (Clawd Remote SSH, claude-office with `CLAUDE_OFFICE_ALLOW_REMOTE=1`, Pixel Agents PR #439), or
  - (b) the tool reads remote transcripts over SSH (theagentoffice `--ssh`, morae00 `--ssh`), or
  - (c) the remote `~/.claude` is mounted locally (e.g., SSHFS, per Cubicle Crew's mount option).
- **Pixel Agents' extension inside Remote-SSH windows** should run on each server (workspace kind) and show that server's CLI sessions in that window only. That is still one office per VS Code window, which does not remove the need for the 3 windows.
- **A practical "room per server" approximation with mature software:** run `npx pixel-agents --no-terminal`, or with the terminal, on each Linux server as a service, reach each through an SSH tunnel or Tailscale, and keep three browser tabs. That gives one office per server with launch, terminal and notifications, but three tabs rather than one map, and CLI sessions rather than VS Code chat sessions. Single-map aggregation would require PR #439-style relaying.
- **Closest to "rooms = machines":** only theagentoffice's "cloud wing, one pod per sandbox/ssh box" and the origin labels in Pixel Agents PR #439 come close. The others group by project folder.
- **Windows OpenSSH caveat.** theagentoffice relies on "one multiplexed connection"; OpenSSH on Windows has historically lacked ControlMaster multiplexing, so its ssh-box mode may not work from a Windows desktop (unverified; WSL would likely be needed).

### Gaps
- Nobody documents the combination "Claude Code VS Code extension running on a Remote-SSH host, observed from a central dashboard". No project's docs address it explicitly.
- No first-hand test reports were found for theagentoffice's ssh-box mode, morae00's SSH mode or Clawd's Remote SSH mode with multiple simultaneous hosts.
- AgentCraft Alliance Hall's suitability for one person with several machines (e.g., an instance per server) and whether remote heroes can receive prompts are undocumented.

## 4. Windows 11 support, license, stars, activity, notable issues and forks

### Takeaway
For a Windows 11 desktop, the best-documented options are:
- **native apps:** Clawd on Desk, Open Space, Cubicle Crew widget, W17ant desktop app, AgentDesk, claude-office
- **browser via Node:** Pixel Agents standalone, which officially lists Windows

AgentCraft, theagentoffice and Habblaud do not document Windows (Habblaud has a Windows-friendly fork). Activity is very high across the leaders (pushes within the last two weeks). Stale projects are mostly early-2026 experiments.

### Cited Findings

#### Status table
All metadata comes from the GitHub API, release pages, npm and the Marketplace, retrieved 2026-11-22.

| Project | Stars | License | Last push | Latest release | Windows | Source |
|---|---|---|---|---|---|---|
| Pixel Agents | 10,334 | MIT | 2026-11-20 | v1.6.0 (2026-11-10) | "Windows, Linux, or macOS" | [repo](https://github.com/pixel-agents-hq/pixel-agents) |
| Clawd on Desk | 6,804 | AGPL-3.0 | 2026-11-22 | v1.7.0 | Native x64 and ARM64 `.exe` | [repo](https://github.com/rullerzhou-afk/clawd-on-desk) |
| Habblaud | 1,436 | MIT | 2026-11-17 | v1.0.3 | "macOS (tested) or Linux"; Windows via fork [iamprincejkc/habblaud](https://github.com/iamprincejkc/habblaud) ("runs cleanly on Windows") | [repo](https://github.com/marmottajr/habblaud) |
| claude-office (paulrobello) | 626 | MIT | 2026-11-11 | README v0.25.1 (Nov 2026); no GH releases | "Runs on Windows, macOS, and Linux" | [repo](https://github.com/paulrobello/claude-office) |
| pixtuoid | 578 | MIT (+OFL-1.1) | 2026-11-23 UTC | v0.23.0 (2026-11-13) | "experimental — limited testing, unsigned binaries" | [repo](https://github.com/pixtuoid/pixtuoid) |
| W17ant/Claude-Office | 405 | MIT | 2026-11-18 | v1.3.0 | Desktop installer for Windows; CLI "on Windows through WSL or Git Bash" | [repo](https://github.com/W17ant/Claude-Office) |
| AgentCraft (RTS) | n/a (no public repo found) | "SEE LICENSE IN LICENSE" | npm 0.5.2 (2026-11-02) | 41 npm versions | Not documented | [npm](https://www.npmjs.com/package/@idosal/agentcraft) |
| Age of Agents | 273 | MIT (npm) | 2026-07-22 | npm 0.8.1 (2026-06-24) | Not documented | [repo](https://github.com/agentsmill/age-of-agents) |
| Open Space | 113 | MIT | 2026-11-22 | v1.37.0 | Native x64 installer | [repo](https://github.com/Fantomiald/open-space) |
| KbWen/agent-virtual-office | 75 | MIT | 2026-11-22 | v1.7.1 | Browser; mentions WSL | [repo](https://github.com/KbWen/agent-virtual-office) |
| Cubicle | 61 | MIT | 2026-10-20 | v0.38.1 | npx; service mode for "Linux / WSL" | [repo](https://github.com/caglarutkuguler/cubicle) |
| Cubicle Crew | 57 | MIT | 2026-11-09 | v2.22.2 | Windows Electron desktop widget | [repo](https://github.com/rezored/cubicle-crew) |
| percheniy office | 31 | NOASSERTION | 2026-09-27 | v0.2.6 | "macOS, Linux, Windows" | [repo](https://github.com/percheniy/office-for-claude-agents) |
| theagentoffice | 9 | MIT | 2026-10-28 | v0.3.0 | Not documented (services: macOS and Linux only) | [repo](https://github.com/bas3line/agent-office) |
| isisever/agent-office | 6 | MIT | 2026-11-20 | v0.22.41 | "new, experimental", unsigned x64 | [repo](https://github.com/isisever/agent-office) |
| AgentDesk | 2 | MIT | 2026-11-20 | v0.4.2 | Installer and portable `.exe` | [repo](https://github.com/choiminu/AgentDesk) |
| morae00/claude-office | 0 | none | 2026-11-04 | none | Not documented (tmux-based control) | [repo](https://github.com/morae00/claude-office) |

#### Pixel Agents: notable open or closed issues and PRs
- **#260 (open, 2026-05-03).** "[Bug]: Agents from Claude Code vscode extension are not showing" ("the sessions from there are not showing in the pixel-agents window"). Environment: macOS, VS Code 1.117.0, Claude Code CLI 2.1.126. No maintainer reply — [Issue #260](https://github.com/pixel-agents-hq/pixel-agents/issues/260)
- **#6 (open).** Remote/headless tmux attach with a Remote-SSH phase — [Issue #6](https://github.com/pixel-agents-hq/pixel-agents/issues/6)
- **#34 (open).** "Wrap each agent in a tmux session for persistence" — [Issue #34](https://github.com/pixel-agents-hq/pixel-agents/issues/34)
- **#162 (closed 2026-03-29).** "Agent not visible in office: Claude Code 2.1.78 on Windows 11" — [Issue #162](https://github.com/pixel-agents-hq/pixel-agents/issues/162)
- **#381 (open).** "Standalone CLI derives wrong agent labels from the encoded project dir" — [Issue #381](https://github.com/pixel-agents-hq/pixel-agents/issues/381)
- **#413 (open).** "Stale agents and stuck tool labels… quiet sessions are never evicted" — [Issue #413](https://github.com/pixel-agents-hq/pixel-agents/issues/413)
- **#278 (open).** "Desktop fork (Tauri) — would you be open to a chat?" — [Issue #278](https://github.com/pixel-agents-hq/pixel-agents/issues/278)
- **#439 (open PR).** "Remote ingest" — [PR #439](https://github.com/pixel-agents-hq/pixel-agents/pull/439)

#### Forks and derivatives adding standalone, remote or other features
- `rolandal/pixel-agents-standalone`: "Standalone web app… Fork of pablodelucca/pixel-agents"; 58 stars, last push 2026-08-12. Now superseded by the upstream standalone — [GitHub](https://github.com/rolandal/pixel-agents-standalone)
- Earlier standalone PRs, closed as superseded by v1.4.0 — [CHANGELOG](https://github.com/pixel-agents-hq/pixel-agents/blob/main/CHANGELOG.md):
  - #156 by @rollecode
  - #166 by @MikaelDDavidd
  - #63 by @TimpiaAI
- `percheniy/office-for-claude-agents`: adds remote mode, tmux and Remote-SSH binding, a task sidebar and share links — [GitHub](https://github.com/percheniy/office-for-claude-agents)
- `anshhoff` fork, via PR #439: adds a remote relay — [PR #439](https://github.com/pixel-agents-hq/pixel-agents/pull/439)
- `gcampton/Agent-Pixels`: a Paperclip plugin implementation; 148 stars, last push 2026-06-08 — [GitHub](https://github.com/gcampton/Agent-Pixels)
- `underactive/pixel-agents-esp32`: an ESP32 hardware display; **stale** (2026-04-09) — [GitHub](https://github.com/underactive/pixel-agents-esp32)
- `NoMercy-Entertainment/pixel-agents`: a fork — [GitHub](https://github.com/NoMercy-Entertainment/pixel-agents)

#### Stale (no push since before 2026-05-22)
- Star-Office-UI (2026-03-11) — [repo](https://github.com/ringhyacinth/Star-Office-UI)
- Claw-Empire (2026-03-16) — [repo](https://github.com/GreenSheep01201/claw-empire)
- Miniverse (2026-03-13) — [repo](https://github.com/ianscott313/miniverse)
- Pixel-Process-UG/agent-office (2026-03-19) — [repo](https://github.com/Pixel-Process-UG/agent-office)
- Glsme/agent-monitor (2026-02-23, macOS Tauri) — [repo](https://github.com/Glsme/agent-monitor)
- ChristianFJung/AIOffice (2026-02-23) — [repo](https://github.com/ChristianFJung/AIOffice)
- Michaelliv/claude-quest (2026-04-13) — [repo](https://github.com/Michaelliv/claude-quest)
- sebyul2/backstage (2026-04-23) — [repo](https://github.com/sebyul2/backstage)
- anshaneja5/Claude-Guardian (2026-03-27, macOS approve/deny overlay) — [repo](https://github.com/anshaneja5/Claude-Guardian)
- fakeou/agent-office (2026-03-22) — [repo](https://github.com/fakeou/agent-office)
- tryumanshow/claude-gather-town (2026-04-04) — [repo](https://github.com/tryumanshow/claude-gather-town)
- Joshuatanderson/swarm (2026-02-27) — [repo](https://github.com/Joshuatanderson/swarm)
- tony-freedomology/AgentForge (2026-01-21) — [repo](https://github.com/tony-freedomology/AgentForge)
- Ido-Levi/claude-code-tamagotchi (2025-10-20) — [repo](https://github.com/Ido-Levi/claude-code-tamagotchi)
- Ctrl/Cubicles extension (updated 2026-04-02) — [Marketplace](https://marketplace.visualstudio.com/items?itemName=bulletproof-sh.ctrl)

### Inferences
- **Momentum.** Pixel Agents is very active: open PRs from 2026-11-18 to 2026-11-22 add MCP inter-agent messaging, worktrees and interactive furniture. Its maintainers have not engaged with the remote/SSH requests (#6, #439) or the VS Code extension visibility bug (#260), so remote multi-machine support should not be assumed to be imminent.
- **Licensing.** Most candidates are MIT and therefore forkable. Clawd is AGPL-3.0. AgentCraft's custom license and absent public repo make it unsuitable as a base to modify.

### Gaps
- Release dates for several GitHub release tags (Clawd v1.7.0, Habblaud v1.0.3, W17ant v1.3.0, Open Space v1.37.0) were not retrieved; only last-push dates are given.
- AgentCraft's Windows support and actual license text are unknown.
- Whether Pixel Agents' standalone mode works on headless Linux servers as a long-running service is implied by its CLI flags (`--host`, `--no-terminal`) but not documented as a tested scenario.

## 5. Does anything already implement the full idea? Ranked fit and what each is missing

### Takeaway
**No.** No existing project implements the full idea:
- rooms = remote servers
- characters = the existing Claude Code VS Code-extension chat sessions
- click a character, send a task, and get notified on finish or needs-input
- one Windows 11 app, with no VS Code windows open

The closest on paper is **theagentoffice** (bas3line/agent-office): SSH hosts as "cloud wing" pods, Hire with a first prompt, an in-page prompt box and Approve/Deny. But it is 9 stars and five weeks old, its SSH mode is beta, and Windows is undocumented. The most mature base is **Pixel Agents** (standalone mode, launch, notifications), which lacks multi-machine aggregation and control of VS Code extension sessions. Every candidate requires moving the sessions from the VS Code chat panel to tool-hosted CLI sessions (or tmux/mod-reachable ones).

### Cited Findings

#### Ranking against the user's criteria
Criteria: (a) avatar office UI; (b) rooms = machines; (c) sees sessions on remote Linux servers; (d) click a character and send a prompt; (e) needs-input/finish notifications and approvals; (f) standalone, usable from Windows 11; (g) works with existing VS Code extension chat sessions.

1. **theagentoffice** (bas3line/agent-office) — [README](https://github.com/bas3line/agent-office)
   - (a) Yes.
   - (b) Closest: "cloud wing… one pod per sandbox/ssh box".
   - (c) Yes, via `--ssh` (beta, nothing installed remotely).
   - (d) Yes for agents hired from the page: "first prompt", "prompt box, Interrupt, Stop".
   - (e) "Approve / Deny on the page".
   - (f) Browser via `npx`; Windows undocumented.
   - (g) Watched (non-hired) sessions are displayed from their transcripts; the documented controls (prompt box, Interrupt/Stop, Approve/Deny, chat) are described only for agents hired from the page.
   - Missing: maturity (9 stars, v0.3.0, last push 2026-10-28), a Windows story, and persistence of hired agents without the macOS/Linux service.
2. **Pixel Agents** — [README](https://github.com/pixel-agents-hq/pixel-agents), [Issue #260](https://github.com/pixel-agents-hq/pixel-agents/issues/260), [PR #439](https://github.com/pixel-agents-hq/pixel-agents/pull/439), [Issue #6](https://github.com/pixel-agents-hq/pixel-agents/issues/6)
   - (a) Yes, best-in-class.
   - (b) No: Areas are per Directory.
   - (c) Only by running a standalone server on each server, or the unmerged PR #439 relay.
   - (d) Partial: launch an agent into a Directory and type in its terminal; no task box.
   - (e) Yes: bubbles and chimes on input, permission or finish.
   - (f) Yes: standalone browser on Windows, phone via Tailscale.
   - (g) Open bug #260; no prompting of extension sessions.
   - Missing: multi-host aggregation, machine-rooms, VS Code extension session support.
3. **AgentCraft (RTS)** — [Docs](https://www.getagentcraft.com/docs), [Alliance Hall](https://www.getagentcraft.com/docs/features/hall), [npm](https://www.npmjs.com/package/@idosal/agentcraft)
   - (a) Yes (3D RTS map).
   - (b) No.
   - (c) Only via Alliance Hall federation: remote heroes are read-only, the feature is designed for multiple developers, and conversations are shared by default.
   - (d) Yes for local heroes, plus Telegram/Discord DMs.
   - (e) Yes: yellow glow, PWA push.
   - (f) Browser via `npx`; Windows undocumented.
   - (g) Hooks detect external sessions, but per-repo `.claude/settings.local.json` installation is required.
   - Missing: remote control, machine grouping, a clear license.
4. **Habblaud** — [README](https://github.com/marmottajr/habblaud)
   - (a) Yes.
   - (b) No: rooms = projects.
   - (c) No remote ingestion found.
   - (d) Yes: "send messages to the agent… as if you were typing in its terminal" via the Claude Code mod.
   - (e) Yes: approve, deny, answer.
   - (f) macOS/Linux; Windows via a 1-star fork.
   - (g) Unknown whether mods load in the VS Code extension.
   - Missing: multi-machine support and official Windows support.
5. **Clawd on Desk** — [README](https://github.com/rullerzhou-afk/clawd-on-desk), [Remote SSH guide](https://github.com/rullerzhou-afk/clawd-on-desk/blob/main/docs/guides/guide-remote-ssh.md)
   - (a) Pet plus dashboard, not an office.
   - (b) Host prefix labels only.
   - (c) Yes: Remote SSH hook deployment over `ssh -R`.
   - (d) No.
   - (e) Yes: Allow/Deny bubbles, Telegram/Feishu/Slack.
   - (f) Yes: native Windows x64/ARM64.
   - (g) Unknown.
   - Missing: per-session avatars, rooms, prompt dispatch.
6. **morae00/claude-office** — [README](https://github.com/morae00/claude-office)
   - (a) Yes (3D office).
   - (b) Floors = folders, tagged with the remote host.
   - (c) Yes: SSH read, `python3` remote.
   - (d) Only through tmux panes (`--allow-control`).
   - (e) Cross-server "decision waiting" inbox.
   - (f) Node local dashboard; Windows undocumented.
   - (g) No: control requires tmux.
   - Missing: maturity (0 stars, Korean only, last push 2026-11-04).
7. **isisever/agent-office** — [README](https://github.com/isisever/agent-office)
   - (a) Yes.
   - (b) Paired computers in the sidebar.
   - (c) Yes, but the app must run on each computer ("Linux… with a desktop").
   - (d) Yes: HQ requests, terminal per project.
   - (e) Yes: notifications, auto-approve.
   - (f) Windows experimental.
   - Missing: headless-server support and maturity (6 stars).
8. **claude-office (paulrobello)** — [README](https://github.com/paulrobello/claude-office)
   - Strong visual Command Center (Needs-you/Working/Done) and opt-in remote hook backend (`CLAUDE_OFFICE_ALLOW_REMOTE=1`), so several servers could report to one Windows-hosted office.
   - Missing: dispatch and machine-based rooms.
9. **W17ant/Claude-Office** — [README](https://github.com/W17ant/Claude-Office)
   - Allow from office, queued `@agent-office` prompts, Windows desktop app.
   - Missing: remote sessions (hooks talk only to `127.0.0.1`).
10. **Open Space** — [README](https://github.com/Fantomiald/open-space)
    - Best Windows-native "click character → answer/send" UX, with native notifications.
    - Missing: any remote-server notion; it runs the local `claude` via `claude -p` stream-json.

#### Adjacent official feature
- Open Space exposes Anthropic's "Remote Control" ("the session shows up in claude.ai/code and the Claude app") — [README](https://github.com/Fantomiald/open-space). Third-party guides describe `claude remote-control` for driving VM sessions from mobile or web — [pinggy](https://pinggy.io/blog/remote_control_claude_code_codex_on_vm/), [DataCamp](https://www.datacamp.com/tutorial/claude-code-remote-control). Official features are another researcher's scope.

### Inferences
- **Hard blocker shared by all candidates:** none can drive the Claude Code VS Code extension's chat panel. The user's "click character, send prompt" requires sessions the tool hosts (CLI/PTY/tmux/stream-json/Agent SDK) running **on each Linux server**. In practice the user would replace "3 VS Code windows × 3 chat panels" with tool-managed CLI sessions on the 3 servers, and use VS Code only for code review and editing.
- **Most realistic paths today** (all are approximations):
  - (i) **theagentoffice** with `--ssh` for three hosts, if its beta SSH mode and Windows compatibility hold up. Possibly run it inside WSL on the Windows box, since multiplexed ssh is a likely Windows problem (unverified).
  - (ii) **Pixel Agents standalone on each server** behind SSH/Tailscale tunnels: three tabs = three "rooms", mature UI, terminal-based prompting, chimes on input/finish.
  - (iii) **claude-office (paulrobello) or Clawd** as a central notification layer fed by remote hooks, without dispatch.
- **Build vs. adopt.** A fork of Pixel Agents (MIT, AsyncAPI protocol contract, multi-server hook fan-out) plus the ideas in PR #439 (per-source relay keys, origin labels) and theagentoffice (`ssh`-based remote watching, Hire with first prompt) is the most direct route to "rooms = servers". This is an engineering inference, not a documented roadmap item; Pixel Agents' own roadmap emphasizes per-project offices and orchestration, not multi-machine support.

### Gaps
- None of the top candidates was hands-on tested here (Windows 11 plus 3 Remote-SSH hosts plus 9 sessions).
- There is no evidence on how theagentoffice, morae00 or Pixel Agents (standalone per server) behave with sessions started by the Claude Code VS Code extension on the same hosts.
- AgentCraft's ability to aggregate several of one user's own machines (instance per server via Alliance Hall) and its Windows support remain unverified.
