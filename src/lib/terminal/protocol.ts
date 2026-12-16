/**
 * ACP message shapes observed from `grok agent --no-leader stdio` (grok 1.0.98)
 * plus the Agent Client Protocol fields that stream carries.
 *
 * Live shapes this code is built against:
 * - initialize result: protocolVersion 1, agentCapabilities.loadSession,
 *   sessionCapabilities.list/resume/close, authMethods[].id
 * - session/new result: sessionId, configOptions, models
 * - session/update params.update.sessionUpdate:
 *   user_message_chunk | agent_message_chunk | agent_thought_chunk |
 *   tool_call | tool_call_update | session_info_update | plan | usage_update
 *   content is { type: "text", text }
 *   tool content is [{ type: "content", content: { type: "text", text } }]
 * - session/prompt result: { stopReason, _meta.usage.{inputTokens,outputTokens,
 *   totalTokens,cachedReadTokens,reasoningTokens,costUsdTicks,...} }
 * - _x.ai/session_notification update.usage uses snake_case token counts
 * - session/request_permission params: { sessionId, toolCall, options[{optionId,name,kind}] }
 *   result: { outcome: { outcome: "selected", optionId } | { outcome: "cancelled" } }
 *
 * The session hub (src-tauri/src/hub) speaks the protocol; this file renders it.
 * Nothing here reads credentials. Text that mentions an auth file or a token is replaced.
 */

import { editsFrom, touchedFrom, type ToolEdit } from "./changes.ts";
import { diffTexts, type Diff } from "./diff.ts";
import { changesFrom, type FileChange } from "./toolChanges.ts";

export const LOGIN_HINT = "run `grok login` in a terminal";

export interface UsageSnapshot {
  inputTokens: number | null;
  outputTokens: number | null;
  totalTokens: number | null;
  cachedReadTokens: number | null;
  reasoningTokens: number | null;
  /** 1e10 ticks per USD, as the CLI reports costUsdTicks. Null when absent. */
  costUsdTicks: number | null;
  /** Context tokens currently in the window, when a usage_update says so. */
  used: number | null;
  /** Context window size, when a usage_update says so. */
  size: number | null;
  updatedAt: string;
  /** F-063: the session's cost so far, as a usage_update states it. Absent when it did not. */
  cost?: { amount: number; currency: string };
}

export interface ToolCard {
  id: string;
  title: string;
  status: string;
  kind: string;
  detail: string;
  output: string;
  /** F-064: files the call's diffs touched. Absent when it sent none. */
  changes?: FileChange[];
  /** F-060: the diffs themselves, and files an edit tool names. Absent when none. */
  edits?: ToolEdit[];
  touched?: string[];
}

/** F-065: one step of the agent's plan. */
export interface PlanEntry {
  content: string;
  priority: string;
  status: "pending" | "in_progress" | "completed";
}

export type Block =
  /** `from: "chat"` marks a prompt the person brought over from grok.com (F-043). */
  | { key: string; kind: "user" | "agent" | "thought" | "status" | "plan"; text: string; from?: "chat"; entries?: PlanEntry[] }
  | { key: string; kind: "tool"; tool: ToolCard }
  /** Another session (F-042): its message to this one, ours to it, its reply, or a refusal. */
  | {
      key: string;
      kind: "peer";
      text: string;
      dir: "in" | "out" | "reply" | "denied";
      name: string;
      /** F-081: the other session's agent id, for its mark. */
      agent?: string;
      /** F-081: hop and limit of the chain, when the hub event carried them. */
      hop?: number;
      limit?: number;
    };

export interface PermissionOption {
  optionId: string;
  name: string;
  kind: string;
  /** F-059: how long the agent says an "always" rule lasts. */
  lifetime?: "session" | "longer";
  /** F-059: the agent's own description of what the option allows. */
  hint?: string;
}

export interface PermissionAsk {
  rpcId: number | string;
  title: string;
  detail: string;
  options: PermissionOption[];
  // F-059: what the request's toolCall carries. Each is absent when the agent sent nothing.
  kind?: string;
  paths?: string[];
  diffs?: PermissionDiff[];
  command?: string;
  cwd?: string;
  notes?: string[];
}

export interface PermissionDiff {
  path: string;
  /** Already scrubbed. */
  diff: Diff;
  /** Line the compared text starts at; null when it is a snippet and the agent gave no line. */
  startLine: number | null;
}

export interface ReduceResult {
  blocks: Block[];
  title: string | null;
  usage: UsageSnapshot | null;
}

const TEXT_CAP = 20_000;

export function scrub(text: string): string {
  if (/auth\.json|access_token|refresh_token|api[_-]?key|authorization:\s*\S|bearer\s+\S/i.test(text)) {
    return "[redacted]";
  }
  return text;
}

function cap(text: string): string {
  return text.length > TEXT_CAP ? text.slice(0, TEXT_CAP) + "…" : text;
}

function obj(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function num(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function firstNum(source: Record<string, unknown>, keys: string[]): number | null {
  for (const key of keys) {
    const value = num(source[key]);
    if (value !== null) return value;
  }
  return null;
}

export function contentText(content: unknown): string {
  if (typeof content === "string") return scrub(content);
  const record = obj(content);
  if (!record) return "";
  if (typeof record.text === "string") return scrub(record.text);
  return "";
}

function toolOutput(content: unknown): string {
  if (!Array.isArray(content)) return contentText(content);
  const parts: string[] = [];
  for (const part of content) {
    const record = obj(part);
    if (!record) continue;
    if (record.type === "content" || record.content) {
      const text = contentText(record.content);
      if (text) parts.push(text);
      continue;
    }
    const text = contentText(record);
    if (text) parts.push(text);
  }
  return parts.join("\n");
}

export function summarizeInput(raw: unknown): string {
  const record = obj(raw);
  if (!record) return "";
  if (typeof record.command === "string") return scrub(record.command);
  const path = record.path ?? record.file_path ?? record.filePath;
  if (typeof path === "string") return scrub(path);
  try {
    const text = JSON.stringify(raw);
    return scrub(text.length > 2_000 ? text.slice(0, 2_000) + "…" : text);
  } catch {
    return "";
  }
}

function costFrom(value: unknown): { amount: number; currency: string } | null {
  const record = obj(value);
  const amount = record ? num(record.amount) : null;
  const currency = record?.currency;
  return amount !== null && amount >= 0 && typeof currency === "string" && /^[A-Z]{3}$/.test(currency) ? { amount, currency } : null;
}

export function usageFromFields(source: Record<string, unknown>): UsageSnapshot | null {
  const inputTokens = firstNum(source, ["inputTokens", "input_tokens"]);
  const outputTokens = firstNum(source, ["outputTokens", "output_tokens"]);
  const totalTokens = firstNum(source, ["totalTokens", "total_tokens"]);
  const cachedReadTokens = firstNum(source, ["cachedReadTokens", "cache_read_input_tokens", "cached_read_tokens"]);
  const reasoningTokens = firstNum(source, ["reasoningTokens", "reasoning_tokens"]);
  const costUsdTicks = firstNum(source, ["costUsdTicks", "cost_usd_ticks"]);
  const used = firstNum(source, ["used"]);
  const size = firstNum(source, ["size"]);
  const cost = costFrom(source.cost);
  if (!cost && [inputTokens, outputTokens, totalTokens, cachedReadTokens, reasoningTokens, costUsdTicks, used, size].every((v) => v === null)) {
    return null;
  }
  return {
    inputTokens,
    outputTokens,
    totalTokens,
    cachedReadTokens,
    reasoningTokens,
    costUsdTicks,
    used,
    size,
    updatedAt: new Date().toISOString(),
    ...(cost ? { cost } : {}),
  };
}

/** Pull a usage snapshot out of a prompt result or a session notification. */
export function usageFromValue(value: unknown): UsageSnapshot | null {
  const root = obj(value);
  if (!root) return null;
  const meta = obj(root._meta);
  const update = obj(root.update);
  const candidates: Record<string, unknown>[] = [];
  const usage = obj(root.usage);
  const metaUsage = meta && obj(meta.usage);
  const updateUsage = update && obj(update.usage);
  if (usage) candidates.push(usage);
  if (metaUsage) candidates.push(metaUsage);
  if (updateUsage) candidates.push(updateUsage);
  if (root.sessionUpdate === "usage_update") candidates.push(root);
  if (update?.sessionUpdate === "usage_update") candidates.push(update);
  for (const candidate of candidates) {
    const snap = usageFromFields(candidate);
    if (snap) return snap;
  }
  return null;
}

/** The agent's own words about signing in, from the `initialize` result. */
export function authHint(initializeResult: unknown): string {
  const root = obj(initializeResult);
  const methods = root && Array.isArray(root.authMethods) ? root.authMethods : [];
  const first = obj(methods[0]);
  const text = first?.description ?? first?.name;
  return typeof text === "string" ? scrub(text).trim().slice(0, 200) : "";
}

export function errorMessage(error: unknown): string {
  const record = obj(error);
  if (record && typeof record.message === "string" && record.message.trim()) return record.message.trim();
  if (error instanceof Error && error.message) return error.message;
  if (typeof error === "string") return error;
  return "something went wrong";
}

/**
 * Scrub a diff line by line, so unchanged secrets do not hide the rest of it.
 * A match that only shows across lines, or a sensitive file, hides every line.
 */
export function redactDiff(diff: Diff, path = ""): Diff {
  const whole = diff.lines.map((line) => line.text).join("\n");
  let lines = diff.lines.map((line) => ({ ...line, text: scrub(line.text) }));
  const left = lines.map((line) => line.text).join("\n");
  if (scrub(path) !== path || (scrub(whole) !== whole && scrub(left) !== left)) {
    lines = lines.map((line) => ({ ...line, text: "[redacted]" }));
  }
  return { ...diff, lines };
}

/** "Always" options may say how long their rule lasts (claude-agent-acp `_meta.permission`). */
function optionScope(option: Record<string, unknown>): Pick<PermissionOption, "lifetime" | "hint"> {
  const changes = obj(obj(option._meta)?.permission)?.changes;
  if (!Array.isArray(changes) || changes.length === 0) return {};
  const session = changes.every((change) => obj(obj(change)?.lifetime)?.scope === "session");
  const hint = changes
    .map((change) => obj(change)?.description)
    .filter((text): text is string => typeof text === "string")
    .join("; ");
  return { lifetime: session ? "session" : "longer", ...(hint ? { hint: cap(scrub(hint)) } : {}) };
}

function toolRequest(tool: Record<string, unknown> | null): Partial<PermissionAsk> {
  if (!tool) return {};
  const out: Partial<PermissionAsk> = {};
  const kind = typeof tool.kind === "string" ? tool.kind : "";
  if (kind) out.kind = kind;
  const input = obj(tool.rawInput);

  const lines = new Map<string, number>();
  const paths: string[] = [];
  for (const location of Array.isArray(tool.locations) ? tool.locations : []) {
    const record = obj(location);
    if (!record || typeof record.path !== "string") continue;
    const line = num(record.line);
    if (line !== null && line >= 1) lines.set(record.path, Math.floor(line));
    if (!paths.includes(scrub(record.path))) paths.push(scrub(record.path));
  }
  if (paths.length) out.paths = paths;

  // Edit tools that send old and new strings compare a snippet, not the file.
  const snippet = !!input && ("old_string" in input || "oldString" in input || "edits" in input);
  const diffs: PermissionDiff[] = [];
  const notes: string[] = [];
  for (const part of Array.isArray(tool.content) ? tool.content : []) {
    const record = obj(part);
    if (!record) continue;
    if (record.type === "diff") {
      if (typeof record.path !== "string" || typeof record.newText !== "string") continue;
      const oldText = typeof record.oldText === "string" ? record.oldText : null;
      diffs.push({
        path: scrub(record.path),
        diff: redactDiff(diffTexts(oldText, record.newText), record.path),
        startLine: snippet ? (lines.get(record.path) ?? null) : 1,
      });
    } else if (record.type === "content") {
      const text = contentText(record.content);
      if (text) notes.push(cap(text));
    }
  }
  if (input?.replace_all === true) notes.push("Replaces every occurrence in the file.");
  if (diffs.length) out.diffs = diffs;
  if (notes.length) out.notes = notes;

  if (input && (kind === "execute" || kind === "")) {
    const raw = input.command;
    const command = Array.isArray(raw) && raw.every((arg) => typeof arg === "string") ? raw.join(" ") : raw;
    if (typeof command === "string" && command) {
      out.command = cap(scrub(command));
      const cwd = input.cwd ?? input.workdir ?? input.working_directory;
      if (typeof cwd === "string" && cwd) out.cwd = scrub(cwd);
    }
  }
  return out;
}

export function permissionFromRequest(message: unknown): PermissionAsk | null {
  const root = obj(message);
  const params = root && obj(root.params);
  if (!root || !params || root.method !== "session/request_permission") return null;
  if (typeof root.id !== "number" && typeof root.id !== "string") return null;
  const tool = obj(params.toolCall);
  const options = Array.isArray(params.options) ? params.options : [];
  const parsed: PermissionOption[] = [];
  for (const option of options) {
    const record = obj(option);
    if (!record || typeof record.optionId !== "string" || typeof record.name !== "string") continue;
    parsed.push({
      optionId: record.optionId,
      name: record.name,
      kind: typeof record.kind === "string" ? record.kind : "",
      ...optionScope(record),
    });
  }
  if (parsed.length === 0) return null;
  return {
    rpcId: root.id,
    title: scrub(String(tool?.title ?? tool?.name ?? "Permission")),
    detail: summarizeInput(tool?.rawInput),
    options: parsed,
    ...toolRequest(tool),
  };
}

function nextKey(keys: { n: number }): string {
  keys.n += 1;
  return `b${keys.n}`;
}

function textKind(update: string): "user" | "agent" | "thought" | null {
  if (update === "user_message_chunk") return "user";
  if (update === "agent_message_chunk") return "agent";
  if (update === "agent_thought_chunk") return "thought";
  return null;
}

function appendText(blocks: Block[], kind: "user" | "agent" | "thought", text: string, keys: { n: number }): Block[] {
  const last = blocks[blocks.length - 1];
  if (last && last.kind === kind) {
    // A live turn already inserted the full user prompt. Skip a replay of it,
    // including a chunk that is a prefix of that prompt. Real deltas still append.
    if (kind === "user" && (last.text === text || last.text.startsWith(text))) return blocks;
    return [...blocks.slice(0, -1), { ...last, text: cap(last.text + text) }];
  }
  return [...blocks, { key: nextKey(keys), kind, text: cap(text) }];
}

function upsertTool(blocks: Block[], tool: ToolCard, keys: { n: number }, merge: boolean): Block[] {
  const index = blocks.findIndex((block) => block.kind === "tool" && block.tool.id === tool.id);
  if (index === -1) {
    return [...blocks, { key: nextKey(keys), kind: "tool", tool }];
  }
  const current = blocks[index];
  if (current.kind !== "tool") return blocks;
  const next: ToolCard = merge
    ? {
        id: current.tool.id,
        title: tool.title || current.tool.title,
        status: tool.status || current.tool.status,
        kind: tool.kind || current.tool.kind,
        detail: tool.detail || current.tool.detail,
        output: tool.output || current.tool.output,
        ...(tool.changes || current.tool.changes ? { changes: tool.changes ?? current.tool.changes } : {}),
        ...(tool.edits || current.tool.edits ? { edits: tool.edits ?? current.tool.edits } : {}),
        ...(tool.touched || current.tool.touched ? { touched: tool.touched ?? current.tool.touched } : {}),
      }
    : tool;
  const copy = blocks.slice();
  copy[index] = { ...current, tool: next };
  return copy;
}

function planText(update: Record<string, unknown>): string {
  if (!Array.isArray(update.entries)) return "";
  const lines: string[] = [];
  for (const entry of update.entries) {
    const record = obj(entry);
    if (!record) continue;
    const status = typeof record.status === "string" ? record.status : "";
    const content = typeof record.content === "string" ? record.content : "";
    const line = scrub(`${status} ${content}`.trim());
    if (line) lines.push(line);
  }
  return lines.join("\n");
}

/** F-065: the plan as data. `text` stays beside it for blocks saved before this. */
function planEntries(update: Record<string, unknown>): PlanEntry[] {
  const out: PlanEntry[] = [];
  for (const entry of Array.isArray(update.entries) ? update.entries : []) {
    const record = obj(entry);
    const content = record && typeof record.content === "string" ? cap(scrub(record.content.trim())) : "";
    if (!record || !content) continue;
    const status = record.status === "completed" || record.status === "in_progress" ? record.status : "pending";
    out.push({ content, status, priority: typeof record.priority === "string" ? record.priority : "" });
  }
  return out;
}

/** The plan block of the current agent session: the one after the last "Continued" line. */
function currentPlan(blocks: Block[]): number {
  for (let index = blocks.length - 1; index >= 0; index -= 1) {
    if (blocks[index].key.startsWith("cont")) return -1;
    if (blocks[index].kind === "plan") return index;
  }
  return -1;
}

/**
 * F-063: ACP `compaction_update` as one status line per compaction, rewritten as it
 * moves on. A status this client does not know changes nothing.
 */
function compaction(blocks: Block[], update: Record<string, unknown>): Block[] {
  const id = typeof update.compactionId === "string" ? update.compactionId.slice(0, 80) : "";
  const why = typeof update.error === "string" ? cap(scrub(update.error.trim())) : "";
  const lines: Record<string, string> = {
    in_progress: "Compacting the context…",
    completed: "Context compacted.",
    failed: why ? `Compaction failed: ${why}` : "Compaction failed.",
    cancelled: "Compaction was cancelled.",
  };
  const status = String(update.status);
  if (!id || !Object.hasOwn(lines, status)) return blocks;
  const key = `compaction:${id}`;
  const block: Block = { key, kind: "status", text: lines[status] };
  // A continued agent session may use the same id again; its line is its own.
  let index = blocks.length - 1;
  while (index >= 0 && blocks[index].key !== key) index -= 1;
  if (index === -1) return [...blocks, block];
  if (blocks.slice(index).some((other) => other.key.startsWith("cont"))) return [...blocks, { ...block, key: `${key}:${blocks.length}` }];
  const copy = blocks.slice();
  copy[index] = block;
  return copy;
}

/** Apply one session/update payload. `keys.n` allocates stable block ids. */
export function reduceUpdate(blocks: Block[], update: unknown, keys: { n: number }): ReduceResult {
  const record = obj(update);
  if (!record || typeof record.sessionUpdate !== "string") {
    return { blocks, title: null, usage: null };
  }
  const kind = textKind(record.sessionUpdate);
  if (kind) {
    const text = contentText(record.content);
    if (!text) return { blocks, title: null, usage: null };
    return { blocks: appendText(blocks, kind, text, keys), title: null, usage: null };
  }
  if (record.sessionUpdate === "tool_call" || record.sessionUpdate === "tool_call_update") {
    const id = String(record.toolCallId ?? "");
    if (!id) return { blocks, title: null, usage: null };
    const tool: ToolCard = {
      id,
      title: scrub(String(record.title ?? record.name ?? "Tool")),
      status: typeof record.status === "string" ? record.status : record.sessionUpdate === "tool_call" ? "running" : "",
      kind: typeof record.kind === "string" ? record.kind : "",
      detail: summarizeInput(record.rawInput),
      output: cap(toolOutput(record.content)),
    };
    const changes = changesFrom(record.content);
    if (changes.length) tool.changes = changes;
    const edits = editsFrom(record.content);
    if (edits.length) tool.edits = edits;
    // An update may leave out the kind its first call had.
    const known = blocks.find((block) => block.kind === "tool" && block.tool.id === id);
    const touched = touchedFrom(tool.kind || (known?.kind === "tool" ? known.tool.kind : ""), record.locations);
    if (touched.length) tool.touched = touched;
    return {
      blocks: upsertTool(blocks, tool, keys, record.sessionUpdate === "tool_call_update"),
      title: null,
      usage: null,
    };
  }
  if (record.sessionUpdate === "plan") {
    const text = planText(record);
    const index = currentPlan(blocks);
    if (!text) {
      // A plan replaces the last one whole, so an empty list takes the card away.
      const cleared = index >= 0 && Array.isArray(record.entries) && record.entries.length === 0;
      return { blocks: cleared ? blocks.filter((_, i) => i !== index) : blocks, title: null, usage: null };
    }
    const entries = planEntries(record);
    if (index === -1) {
      return { blocks: [...blocks, { key: nextKey(keys), kind: "plan", text, entries }], title: null, usage: null };
    }
    const copy = blocks.slice();
    const current = copy[index];
    if (current.kind === "plan") copy[index] = { ...current, text, entries };
    return { blocks: copy, title: null, usage: null };
  }
  if (record.sessionUpdate === "session_info_update") {
    const title = typeof record.title === "string" && record.title.trim() ? record.title.trim() : null;
    return { blocks, title, usage: null };
  }
  if (record.sessionUpdate === "compaction_update") {
    return { blocks: compaction(blocks, record), title: null, usage: null };
  }
  if (record.sessionUpdate === "usage_update") {
    return { blocks, title: null, usage: usageFromFields(record) };
  }
  return { blocks, title: null, usage: null };
}
