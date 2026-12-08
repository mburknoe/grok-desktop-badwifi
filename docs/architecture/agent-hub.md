# Agent hub: multi-agent Terminal, session messaging, remote control

**Status**: design, 2026-12-07. Owner: Archi. Features: F-040 to F-044 in `FEATURES.md`.
**Goal**: Terminal runs any ACP agent, not only grok. Every session has a stable ID and lives in one in-app hub, sessions can message each other with guardrails, and the hub can later be served to the user's own devices. No cloud: the user runs everything.

## 1. Today (baseline at e9726ce)

- `src-tauri/src/terminal.rs` spawns one fixed binary, `grok agent --no-leader stdio`, with piped stdio and no PTY or shell. Rust only moves newline-delimited JSON lines: commands `terminal_open(cwd)`, `terminal_write(id, line)`, `terminal_close(id)`, and `terminal-output` events (`stdout`, `stderr` redacted, `error`, `exit`). Lines are capped at 1 MiB. Each child gets its own process group (Windows: `CREATE_NO_WINDOW`), so close kills its whole tree.
- ACP itself lives in TypeScript (`src/lib/terminal/runtime.ts`, `protocol.ts`): `initialize` (protocol 1, `fs` and `terminal` client capabilities off), `session/new` or `session/load` with `mcpServers: []`, `session/prompt`, `session/cancel`, `session/close`, and answers to `session/request_permission`. Other agent-to-client requests get "Method not found". `reduceUpdate` turns `session/update` into blocks (user, agent, thought, tool, plan, usage).
- Session model: TS `Session` with a UUID `id`, a `procId` (Rust process), and `acpSessionId` (the agent's own). The list and transcripts persist in `terminal-sessions.json`, at most 3 live processes (`MAX_LIVE`), and the phases are draft, saved, starting, ready, busy, ended, readonly, error. Schedules (F-008) start normal sessions. When the Terminal view isn't mounted, nothing routes messages.

## 2. Agent registry and picker (phase 1)

**Definition** (built-in or user plugin):

```json
{
  "schema": 1,
  "id": "claude",
  "name": "Claude Code",
  "command": "claude-agent-acp",
  "args": [],
  "env": {},
  "envPassthrough": ["ANTHROPIC_API_KEY"],
  "icon": "claude.svg",
  "install": "npm i -g @agentclientprotocol/claude-agent-acp",
  "docs": "https://github.com/agentclientprotocol/claude-agent-acp",
  "capabilities": { "mcp": ["acp", "http", "stdio"], "loadSession": true }
}
```

- `command` is a bare name resolved on `PATH` (plus a per-agent path override in Settings, like the F-029 grok path) or an absolute path. `args` is a fixed argv: no shell, and never built from prompt text. `env` holds literal non-secret values. `envPassthrough` names variables copied from the app's environment; their values are never shown, logged or persisted.
- `capabilities` are only hints for the picker. The truth is the `initialize` result (`loadSession`, `mcpCapabilities`, `sessionCapabilities`, `authMethods`), and the UI adapts: when there is no `loadSession`, saved sessions are read-only, as today.
- **Built-ins** (first launch; the commands come from the ACP agent list and registry, checked 2026-12-07):

| id | Agent | Launch | Notes |
| --- | --- | --- | --- |
| grok | Grok Build (grok CLI) | `grok agent --no-leader stdio` | Current default; tested |
| claude | Claude Code | `claude-agent-acp` (npm `@agentclientprotocol/claude-agent-acp`) | Node 22+, uses the `claude` login; tested on gpu1 |
| codex | Codex CLI | `codex-acp` (npm `@agentclientprotocol/codex-acp`) | Adapter |
| gemini | Gemini CLI | `gemini --acp` | Native |
| copilot | GitHub Copilot CLI | `copilot --acp` | Native, public preview |
| cursor | Cursor CLI | `cursor-agent acp` | Native |
| opencode | OpenCode | `opencode acp` | Native |
| goose | goose | `goose acp` | Native |
| qwen | Qwen Code | `qwen --acp` | Native |
| kimi | Kimi Code | `kimi acp` | Native |

  Anything else (Auggie `auggie --acp`, Mistral `vibe-acp`, Kiro `kiro-cli acp`, Junie, Cline, and more) is added as a plugin manifest. A later option is an "Add from ACP Registry" list read from `https://cdn.agentclientprotocol.com/registry/v1/latest/registry.json`, which has pinned packages and binaries per platform.
- **Install policy.** The app detects binaries and shows the `install` hint; it never downloads or runs `npx` on its own. An opt-in "Run with npx (pinned version)" may come later.
- **Windows shims.** Most adapters install as npm `.cmd` shims, and F-029 refuses shims on purpose. Phase 1 must settle this: resolve the shim to `node <script>` with a fixed argv (preferred), or allow `cmd.exe /d /s /c` with strict quoting for registry-known agents only.
- **User plugins** are files in `<config>/agents/*.json`, validated in Rust in the same style as `ext.rs` (size caps, id `^[a-z0-9-]{1,40}$`, argv items without control characters, at most 32 agents). Unlike themes, a manifest **executes a program**. It stays disabled until the user approves its exact command, args and env names in a confirm dialog, as the ACP spec advises for stdio servers. A content hash is stored, and any edit asks again.
- **Picker.** "New session" becomes a split button: the default agent, plus a menu of detected agents (with icon and name, greyed with the install hint when missing). Each session row and header shows its agent badge. Settings > Terminal sets the default agent, per-agent paths, and enables or disables each agent. Sign-in stays the agent's job: show `authMethods`/auth errors as a hint ("run `claude` once to sign in"), and never handle its credentials.
- **Rust change.** `terminal_open(agentId, cwd)` resolves the definition and spawns it with the existing supervision. The old `GROK_ARGS` constant becomes the `grok` built-in.

## 3. Session hub and IDs (phase 2)

- **Stable session ID**: `ses_<uuid>`. Existing TS UUIDs are migrated as they are. The ID is separate from `procId` (one process run) and `acpSessionId` (the agent's handle), and it survives restarts, reloads and agent restarts.
- **The hub moves into Rust** (`src-tauri/src/hub/`): a session registry, ACP connections (JSON-RPC ids, lifecycle, permission requests), a router, and an event bus (`tokio::sync::broadcast`). This is a deliberate exception to "Rust stays thin": routing has to work when the Terminal view is unmounted, and the remote server needs the same stream. Rust parses only the JSON-RPC envelope (`id`, `method`, `sessionId`, `stopReason`) with `serde_json`. It forwards `session/update` payloads untouched, so `reduceUpdate` in TS keeps rendering. The official Rust SDK (`agent-client-protocol`) is optional later; adding it is a new dependency.
- **Commands** (one set for the UI, MCP and remote): `session.create {agent, cwd, title?}`, `session.prompt {session, content}`, `session.cancel`, `session.close`, `permission.answer {session, requestId, optionId}`, `chain.stop {chain}`, `subscribe {sessions|all, fromSeq}`.
- **Events**: `{ v: 1, seq, ts, session, kind, chain?, data }`. The kinds are `session.created|state|update|ended`, `permission.ask|answered`, `message.queued|delivered|replied|denied`, and `chain.hop|paused|stopped`. `seq` is global and monotonic.
- **Event log**: an append-only JSONL file per session in `<data>/hub/log/`, capped at 16 MB per session with the oldest half dropped, and pruned when a session is deleted. It is scrubbed with the same rules as today (no tokens or auth paths). Subscribers replay from `fromSeq`. `terminal-sessions.json` keeps only metadata, and transcripts come from the log.
- **Process cap**: `MAX_LIVE` stays (configurable, default 3). Messaging a saved but not live session starts it with `session/load` if a slot is free; otherwise it fails with "session not running".

## 4. Cross-session messaging (phase 3)

**Transport.** In every ACP session the app offers its own MCP server, named `grok-desktop`, in `mcpServers`, using the best transport the agent advertises:
1. `{"type":"acp","serverId":"gd-hub"}` (MCP-over-ACP, RFD draft) when `mcpCapabilities.acp` is true. (Checked 2026-12-08: `claude-agent-acp` 0.64.2 advertises `http` and `sse`, not `acp`, so Claude uses transport 2.) It needs no port and no extra process, and calls arrive as `mcp/message` on the pipe we already own.
2. `{"type":"http","url":"http://127.0.0.1:<random>/mcp/<session>","headers":[{"name":"Authorization","value":"Bearer <per-session token>"}]}` when `mcpCapabilities.http` is true (grok and Claude both do). The server listens only on loopback, the port is random per app run, and each token is tied to one session, which is how the hub knows the caller.
3. Stdio fallback, which every ACP agent must support: the app binary in a shim mode (`grok-desktop --mcp-shim <session-token>`) relays stdio to the hub over a local socket or named pipe.

The ACP spec allows clients to "provide tools directly to the underlying language model by including their own MCP server" ([session setup](https://agentclientprotocol.com/protocol/session-setup)).

**Tools**
- `list_sessions()` returns `[{id, name, agent, project, state: idle|busy|queued|stopped, self}]`, the live and saved sessions the caller may address.
- `send_to_session({to, message, wait = true, timeout_s = 600})` takes `to` as an ID or a unique session name (an ambiguous name is an error). With `wait`, it returns the target's final answer for that turn, `{reply, stopReason, from}`. Without it, it returns `{messageId, status: delivered|queued}`, and the reply appears later in `read_session`.
- `read_session({session, last = 20})` returns recent user and agent messages as text, with tool output trimmed. It needs the same pair permission as sending.

**Sender labeling.** The delivered prompt starts with a header text block, for example: `[Message from "Grok · api-repo" (ses_…) via Grok Desktop · chain chn_… · hop 2/8. Your final answer this turn goes back to the sender.]`. `_meta.grokDesktop = {from, chain, hop}` carries the same data. The UI shows a "from Grok · api-repo" chip instead of a user block.

**Reply routing.** The hub collects the target's `agent_message_chunk` text for that turn and returns it as the tool result when `session/prompt` ends. A timeout returns `{status: "pending"}`, and the reply is logged.

**Chains.** A human prompt starts a new chain. A message sent during a turn that a delivered message started inherits that turn's chain and gets `hop + 1`.

**Cycle guard.** When A waits on B and B sends to A, the hub refuses with "A is waiting for your reply; finish your turn instead" rather than deadlocking.

## 5. Guardrails (phase 3)

- **Hop limit**: default **8 hops per chain**, which is four round trips. Settings > Terminal accepts 1 to 32. A hop is one delivered `send_to_session`; returning a reply doesn't count. At the limit, the chain pauses and a banner reads "Agents exchanged 8 messages · Continue (+8) · Stop".
- **Busy queue**: one FIFO per target, depth 5. Messages are delivered when the target's turn ends, and the session row shows the queued count. A human prompt always goes ahead of queued agent messages. When the queue is full, `send_to_session` returns `queue full`.
- **First-contact permission**: for each ordered pair (sender to target), the target session and the app bar show "Grok · api-repo wants to message Claude · web-repo: Allow once · Always for this pair · Deny". With no answer in 5 minutes, it's denied. "Always" grants are stored per pair and revocable from the session menu. Schedules never get automatic grants. A global switch, "Let sessions message each other", is on by default, and every first contact still asks.
- **Visible state and stop**: rows in an active chain show a link glyph. The app bar shows "2 agents talking · hop 3/8 · Stop". Stop sends `session/cancel` to every session in the chain and clears its queue. A rebindable `hub.stopAll` action (default Ctrl+Shift+.) does the same.
- **Limits**: at most 3 active chains at once; a message's text is capped at 32 KB; agent permission prompts for tools still go to a person.

## 6. Web chat and bot bridge (phase 4)

**grok.com web chat: human in the loop only.** xAI's consumer terms ban "using bots to access" the Service and scraping Output, and the AUP bans access "through unauthorized automated or non-human means, whether through a bot, script, or otherwise" ([terms](https://x.ai/legal/terms-of-service), [AUP](https://x.ai/legal/acceptable-use-policy)). An agent that types into the composer and reads replies by itself would put the user's account at risk, and it would break whenever grok.com's DOM changes. It also conflicts with the chat pane's zero-IPC, pull-only rule. What we build instead:
- "Send to Chat" on a Terminal message or selection fills the grok.com composer through a fixed script (text passed as a JSON-encoded argument, never interpolated). The user reviews it and presses Enter.
- "Send last answer to session…" in Chat reuses the F-035 last-answer reader (Rust-side, never in the `ui` webview). The user picks a session, and the message arrives labeled "from grok.com chat (sent by you)".
- No tool lets an agent drive the web chat.

**Autonomous Grok participant.** Grok Build (`grok agent stdio`) is xAI's official agent and is already a Terminal agent, so "a Claude tab talks to Grok" works today through the phase 3 tools. Optionally, a built-in "Grok API" agent could be a small ACP wrapper of our own over the xAI Responses API with the user's own `XAI_API_KEY`, billed separately. It would call hub tools locally as function tools. xAI's hosted remote MCP works only with public HTTP or SSE URLs ([docs](https://docs.grok.com/developers/tools/remote-mcp)).

**Grok Bots: async, using official surfaces only, after phase 5.** No public API exists to message a Bot or read its reply. Cursor staff confirmed this on the forum in October 2026 ([thread](https://forum.cursor.com/t/grok-bot-official-api-to-create-bots-and-send-receive-chat-for-companion-uis/170985)). What exists:
- In: a routine **webhook** trigger, an HTTP POST with `Authorization: Bearer <key>` and an optional JSON body. A 200 means a run started; the reply is not returned ([routine triggers](https://docs.grok.com/grok-bot/routine-triggers)).
- Out: a Bot can call **custom MCP servers**, either Remote HTTPS (reachable from the public internet) or a stdio Command that runs on the Bot's cloud computer ([MCP support](https://docs.grok.com/grok-bot/mcp)).
- The bridge combines the two. A "Bot contact" stores a routine's webhook URL and key in the OS keychain, and messaging it POSTs `{from, chain, hop, message, replyTo}`. The Bot answers by calling the remote hub's MCP endpoint (section 7), reached through Tailscale Funnel or a stdio shim on a tailnet-joined Bot computer, with a scoped token that can only `send_to_session`/`read_session` to sessions the user allowed. Replies are async and count as hops. Every run spends Bot usage (200 runs per hour per routine). This is experimental and opt-in.

## 7. Remote control hub (phase 5, later)

- **Toggle**: "Remote control hub" in Settings, plus a footer icon that shows on, off, or the connected device count. It's off by default and stops when it's turned off or the app quits.
- **Server**: inside the app, `axum` on the Tauri tokio runtime (a new dependency). Routes: `GET /` serves a small web client (Svelte, bundled, mobile-first, installable as a PWA), `GET /ws` carries the section 3 event and command protocol, and `POST /mcp` is the MCP Streamable HTTP endpoint for external agents and Bots, with its own scoped tokens.
- **Bind**: the Tailscale interface address (100.x / MagicDNS) when one is present, otherwise one chosen LAN address. It never binds `0.0.0.0` unless the user picks "All interfaces". The port is configurable.
- **Pairing**: a QR code holding the URL, a one-time 8-digit code that expires in 5 minutes, and the TLS fingerprint. The client trades it for a random 256-bit device token, which the app stores hashed. A device list shows name and last seen, with Revoke. Each device has a role, view or control; only control devices can prompt, cancel, or answer permissions. Pairing attempts are rate limited, and the Origin header is checked.
- **TLS**: on a tailnet, WireGuard already encrypts the traffic, and `tailscale cert` can provide real HTTPS for the MagicDNS name. On a plain LAN, use a self-signed certificate whose fingerprint is pinned through the QR code. Plain HTTP on a LAN is never the default.
- **Data**: everything stays on the user's machine, with no cloud relay or telemetry. The event log is the only history, and remote clients replay it with `fromSeq`.

## 8. Phases

| Phase | Feature | Delivers | Boundary |
| --- | --- | --- | --- |
| 1 | F-040 | Agent registry (built-ins + plugin manifests), picker, per-session agent, Windows shim policy, Claude and Grok tested | ACP stays in TS; no hub |
| 2 | F-041 | `ses_` IDs, Rust hub owning ACP connections, event bus + JSONL log, TS as subscriber | Same behavior as phase 1; no messaging |
| 3 | F-042 | Injected `grok-desktop` MCP server, three tools, labeling, reply routing, hop limit, queue, permissions, indicator and Stop | Local sessions only |
| 4 | F-043 | Web chat handoff (human in the loop), optional Grok API agent; Bot bridge after phase 5 | No autonomous web chat |
| 5 | F-044 | Remote control hub toggle, server, pairing, web client, external MCP endpoint | Opt-in, user-hosted |

Each phase ships on its own and keeps `npm test`, `npm run check` and `cargo test --lib` green.

## 9. Open questions for Mike

1. New dependencies: `axum` (phase 5), and possibly the ACP Rust SDK (phase 2).
2. The Windows `.cmd` shim policy (changes the F-029 decision).
3. Whether the bot bridge's public exposure (Tailscale Funnel) is acceptable, or the bridge stays tailnet-only.
