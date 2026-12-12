/**
 * Present a tool card the ACP layer already stored.
 * Does not touch the protocol. Unknown input stays in the collapsed body.
 */
import type { ToolCard } from "./protocol";

export type ToolStatus = "running" | "done" | "failed";

export interface ToolView {
  title: string;
  summary: string;
  status: ToolStatus;
  body: string;
}

const SUMMARY_CAP = 180;
const BODY_CAP = 8_000;

function obj(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function oneLine(text: string): string {
  const flat = text.replace(/\s+/g, " ").trim();
  if (!flat) return "";
  return flat.length > SUMMARY_CAP ? flat.slice(0, SUMMARY_CAP) + "…" : flat;
}

function capBody(text: string): string {
  const trimmed = text.trim();
  if (trimmed.length <= BODY_CAP) return trimmed;
  return trimmed.slice(0, BODY_CAP) + "…";
}

export function toolStatus(raw: string): ToolStatus {
  const status = raw.trim().toLowerCase().replace(/[\s-]+/g, "_");
  if (["completed", "complete", "success", "succeeded", "done", "ok"].includes(status)) return "done";
  if (["failed", "error", "cancelled", "canceled", "rejected", "denied"].includes(status)) return "failed";
  return "running";
}

function asText(value: unknown): string {
  if (typeof value === "string") return value.trim();
  if (Array.isArray(value) && value.every((part) => typeof part === "string")) {
    return value.map((part) => String(part).trim()).filter(Boolean).join(" ");
  }
  return "";
}

function summaryFrom(value: unknown): string {
  const record = obj(value);
  if (!record) return "";
  const command = asText(record.command ?? record.cmd);
  if (command) return oneLine(command);
  const path = asText(record.path ?? record.file_path ?? record.filePath ?? record.file ?? record.filename ?? record.uri);
  if (path) return oneLine(path);
  const query = asText(record.query ?? record.pattern ?? record.search);
  if (query) return oneLine(query);
  return "";
}

function diffFrom(value: unknown): string {
  const record = obj(value);
  if (!record) return "";
  const patch = asText(record.diff ?? record.patch);
  if (patch) return patch;
  const oldText = record.old_string ?? record.oldString;
  const newText = record.new_string ?? record.newString;
  if (typeof oldText !== "string" && typeof newText !== "string") return "";
  const lines: string[] = [];
  if (typeof oldText === "string" && oldText) {
    for (const line of oldText.split("\n")) lines.push(`- ${line}`);
  }
  if (typeof newText === "string" && newText) {
    for (const line of newText.split("\n")) lines.push(`+ ${line}`);
  }
  return lines.join("\n");
}

function compactJson(value: unknown): string {
  try {
    const text = JSON.stringify(value);
    return text.length > 800 ? text.slice(0, 800) + "…" : text;
  } catch {
    return "";
  }
}

export function presentTool(tool: ToolCard): ToolView {
  const title = oneLine(tool.title && tool.title !== "Tool" ? tool.title : tool.kind || tool.title || "Tool") || "Tool";
  const detail = (tool.detail ?? "").trim();
  let summary = "";
  let jsonBody = "";
  if (detail.startsWith("{") || detail.startsWith("[")) {
    try {
      const parsed = JSON.parse(detail) as unknown;
      summary = summaryFrom(parsed);
      const diff = diffFrom(parsed);
      jsonBody = diff || compactJson(parsed);
    } catch {
      jsonBody = detail;
    }
  } else {
    summary = oneLine(detail);
  }
  const output = (tool.output ?? "").trim();
  const body = output ? capBody(output) : capBody(jsonBody);
  return { title, summary, status: toolStatus(tool.status ?? ""), body };
}
