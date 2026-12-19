// Other AI agents' session logs (1.0): when did an AI agent outside the
// bridge's own action log call a tool that can change a Premiere or Resolve
// timeline? Read from the logs the agents keep on this computer:
//
//   Claude Code   ~/.claude/projects/<project>/<session>.jsonl (and subagent files below it):
//                 lines of type "assistant" whose content has a "tool_use"
//                 { name, input }, with "timestamp" and "sessionId"
//   Codex         ~/.codex/sessions/YYYY/MM/DD/rollout-*.jsonl: "response_item"
//                 lines whose payload is a function_call / custom_tool_call /
//                 local_shell_call, with "timestamp"; the session id is in "session_meta"
//
// What counts as a possible edit: a call to an MCP tool of a server whose name
// says Premiere, Adobe, Resolve or DaVinci (read-only tools such as get_*,
// list_*, status, ping are left out), and a shell command that drives an
// editor (Resolve's scripting module, pk.js editing commands, osascript to
// Premiere). Only the agent, session id, time, tool name and a short label are
// kept: never the prompt, the code or the command text.
//
// A call in the same time window as an edit is a time match only. It does not
// show that the call made the edit, and the absence of a call does not show
// that a person made it: an agent that keeps no log here (a cloud agent, a
// vendor's built-in assistant, another computer) is not seen at all.
//
// Local only, read only when asked (pk.js journal declare --agent-logs).

import { closeSync, existsSync, openSync, readdirSync, readSync, statSync } from "node:fs";
import { basename, join } from "node:path";
import { homedir } from "node:os";
import { NOT_TIMELINE_TOOLS, TRACKED_TOOLS } from "./aiactions.js";

export const CLAUDE_PROJECTS = process.env.CLAUDE_PROJECTS_DIR || join(homedir(), ".claude", "projects");
export const CODEX_SESSIONS = process.env.CODEX_SESSIONS_DIR || join(homedir(), ".codex", "sessions");

// This bridge's own MCP server, as clients usually name it. Its calls are in
// the bridge's action log when the bridge was 0.9 or newer; an older bridge,
// or a journal built on another computer, has no such log.
export const BRIDGE_SERVERS = new Set(["premiere", "premiere-claude-bridge", "premiere_claude_bridge"]);

// By whole words of a server name: "adobe-premiere-pro", "davinci_resolve", "ppro".
// "adobe" alone is not enough (Photoshop, Illustrator), nor is "resolver".
export function nleOf(text) {
  const words = new Set(String(text || "").toLowerCase().split(/[^a-z0-9]+/).filter(Boolean));
  if (words.has("resolve") || words.has("davinci") || words.has("davinciresolve")) return "resolve";
  if (words.has("premiere") || words.has("ppro") || words.has("premierepro")) return "premiere";
  return null;
}

// Tools that only look. A tool not on this list is counted as one that may edit.
// Other servers' tools that only look, by the first word of the tool name.
const READ_ONLY = /^(get|list|read|status|ping|probe|info|find|search|describe|version|catalog|context|capabilities|help|health|whoami|query|inspect)(_|$)/i;
export const isReadOnlyTool = (tool) => READ_ONLY.test(tool || "");
// This bridge's own tools: the bridge itself keeps the list of those that cannot change the timeline.
const isBridgeReadOnly = (tool) => NOT_TIMELINE_TOOLS.has(tool) || (!TRACKED_TOOLS[tool] && /^pr_(get|list|journal)/.test(tool || ""));

// Shell commands that drive an editor. Each gives the editor and a label.
const SHELL_RULES = [
  [/DaVinciResolveScript|fusionscript|scriptapp\(\s*["']Resolve/i, "resolve", "Resolve scripting API"],
  [/\bpk\.js\s+(make-seq|markers|delete-seq|build|eval|file|motion|motion-keys)\b/, "premiere", "pk.js (premiere-claude-bridge CLI)"],
  [/osascript[\s\S]{0,400}(Premiere|com\.adobe\.PremierePro)/i, "premiere", "osascript to Premiere"],
  [/\bresolve_run\.py\b|\bcore\.adapters\.resolve/i, "resolve", "premiere-claude-bridge Resolve adapter"],
];

export function classifyShell(text) {
  for (const [re, nle, label] of SHELL_RULES) if (re.test(text || "")) return { nle, label };
  return null;
}

// An MCP tool name as clients write it: mcp__<server>__<tool> (Claude Code,
// Codex), or <server>.<tool> / <server>__<tool> with a namespace.
export function parseMcpName(name, namespace = null) {
  const m = /^mcp__(.+?)__(.+)$/.exec(name || "");
  if (m) return { server: m[1], tool: m[2] };
  if (namespace && /mcp|premiere|resolve|davinci|adobe/i.test(namespace)) return { server: namespace.replace(/^mcp__/, ""), tool: name };
  return null;
}

// One possible editing call, or null.
export function classifyCall({ name, namespace = null, text = "" }) {
  const mcp = parseMcpName(name, namespace);
  if (mcp) {
    const nle = nleOf(mcp.server) || (BRIDGE_SERVERS.has(mcp.server) ? "premiere" : null);
    if (!nle) return null;
    if (BRIDGE_SERVERS.has(mcp.server) ? isBridgeReadOnly(mcp.tool) : isReadOnlyTool(mcp.tool)) return null;
    return { kind: "mcp", nle, server: mcp.server, tool: mcp.tool, bridge: BRIDGE_SERVERS.has(mcp.server), label: `MCP ${mcp.server}.${mcp.tool}` };
  }
  // A shell or code-running tool: look into what it ran (and MCP calls made from inside it).
  const inner = /mcp__([A-Za-z0-9_-]+?)__([A-Za-z0-9_]+)/.exec(text || "");
  if (inner && inner[2].length > 3 && !inner[2].endsWith("_")) { const c = classifyCall({ name: inner[0] }); if (c) return { ...c, label: c.label + " (from a script)" }; }
  const sh = classifyShell(text);
  if (sh) return { kind: "shell", nle: sh.nle, server: null, tool: name || "shell", bridge: /pk\.js|premiere-claude-bridge/.test(sh.label), label: sh.label };
  return null;
}

// ---- files -----------------------------------------------------------------

function walk(dir, depth, out = []) {
  let names;
  try { names = readdirSync(dir, { withFileTypes: true }); } catch { return out; }
  for (const d of names) {
    const p = join(dir, d.name);
    if (d.isDirectory()) { if (depth > 0) walk(p, depth - 1, out); }
    else if (d.name.endsWith(".jsonl")) out.push(p);
  }
  return out;
}

const inPeriod = (ms, fromMs, toMs) => !Number.isNaN(ms) && (fromMs == null || ms >= fromMs) && (toMs == null || ms <= toMs);

// Lines of a file read in chunks, so a log of any size is read without loading it whole.
// A single line longer than `maxLine` is passed over (counted), never cut and parsed.
// Returns null when the file cannot be opened, else the number of over-long lines.
export function eachLine(file, fn, { chunk = 4 * 1024 ** 2, maxLine = 64 * 1024 ** 2 } = {}) {
  let fd;
  try { fd = openSync(file, "r"); } catch { return null; }
  const buf = Buffer.alloc(chunk);
  let rest = Buffer.alloc(0), long = 0, skipping = false;
  try {
    for (;;) {
      const n = readSync(fd, buf, 0, chunk, null);
      if (n <= 0) break;
      let data = Buffer.concat([rest, buf.subarray(0, n)]), start = 0, i;
      while ((i = data.indexOf(10, start)) !== -1) {
        if (!skipping) fn(data.toString("utf8", start, i));
        skipping = false;
        start = i + 1;
      }
      rest = data.subarray(start);
      if (rest.length > maxLine) { if (!skipping) long++; skipping = true; rest = Buffer.alloc(0); }
    }
    if (rest.length && !skipping) fn(rest.toString("utf8"));
  } finally { closeSync(fd); }
  return long;
}

function readEach(file, stats, fn) {
  const long = eachLine(file, fn);
  if (long == null) { stats.skipped++; stats.skippedFiles.push({ file: basename(file), reason: "could not be opened" }); return false; }
  if (long) { stats.longLines += long; stats.skippedFiles.push({ file: basename(file), reason: `${long} line(s) over 64 MB passed over` }); }
  stats.files++;
  return true;
}

function claudeCalls(file, fromMs, toMs, stats) {
  const out = [];
  readEach(file, stats, (line) => {
    if (!line || !line.includes('"tool_use"')) return;
    let d;
    try { d = JSON.parse(line); } catch { stats.badLines++; return; }
    if (d.type !== "assistant") return;
    const ms = Date.parse(d.timestamp);
    if (!inPeriod(ms, fromMs, toMs)) return;
    for (const c of d.message?.content || []) {
      if (!c || c.type !== "tool_use") continue;
      const text = typeof c.input?.command === "string" ? c.input.command : typeof c.input?.code === "string" ? c.input.code : "";
      const k = classifyCall({ name: c.name, text });
      if (k) out.push({ agent: "claude_code", session: d.sessionId || basename(file, ".jsonl"), t: new Date(ms).toISOString(), ...k });
    }
  });
  return out;
}

function codexCalls(file, fromMs, toMs, stats) {
  let session = basename(file, ".jsonl").replace(/^rollout-[\dT-]+-/, "");
  const out = [];
  readEach(file, stats, (line) => {
    if (!line) return;
    if (line.includes('"session_meta"')) { try { const d = JSON.parse(line); session = d.payload?.id || d.payload?.session_id || session; } catch {} return; }
    if (!/"(function_call|custom_tool_call|local_shell_call|mcp_tool_call)"/.test(line)) return;
    let d;
    try { d = JSON.parse(line); } catch { stats.badLines++; return; }
    const p = d.payload || {};
    if (!["function_call", "custom_tool_call", "local_shell_call", "mcp_tool_call"].includes(p.type)) return;
    const ms = Date.parse(d.timestamp);
    if (!inPeriod(ms, fromMs, toMs)) return;
    const args = typeof p.arguments === "string" ? p.arguments : typeof p.input === "string" ? p.input : JSON.stringify(p.action || p.arguments || p.input || "");
    const name = p.name || p.invocation?.tool || (p.type === "local_shell_call" ? "shell" : "");
    const k = classifyCall({ name, namespace: p.namespace || p.invocation?.server || null, text: args });
    if (k) out.push({ agent: "codex", session, t: new Date(ms).toISOString(), ...k });
  });
  return out;
}

// Every possible editing call in [from, to] (ISO times; null = open).
// Files last changed before `from` are not opened.
export function scanAgentLogs({ from = null, to = null, claudeDir = CLAUDE_PROJECTS, codexDir = CODEX_SESSIONS, slackMs = 3600e3 } = {}) {
  const fromMs = from ? Date.parse(from) - slackMs : null, toMs = to ? Date.parse(to) + slackMs : null;
  const read = {};
  const calls = [];
  for (const [agent, dir, depth, fn] of [["claude_code", claudeDir, 3, claudeCalls], ["codex", codexDir, 4, codexCalls]]) {
    const stats = { dir, exists: !!dir && existsSync(dir), files: 0, skipped: 0, longLines: 0, skippedFiles: [], badLines: 0, calls: 0 };
    read[agent] = stats;
    if (!stats.exists) continue;
    for (const f of walk(dir, depth)) {
      let mt = 0;
      try { mt = statSync(f).mtimeMs; } catch { continue; }
      if (fromMs != null && mt < fromMs) continue;
      const got = fn(f, fromMs, toMs, stats);
      stats.calls += got.length;
      calls.push(...got);
    }
  }
  calls.sort((a, b) => a.t.localeCompare(b.t));
  return { from, to, read, calls };
}

// Calls of the right editor inside a decision's window [fromIso, toIso].
// An autosave time is cut to whole seconds, so the end gets one more second.
export function callsInWindow(calls, fromIso, toIso, nle) {
  const a = Date.parse(fromIso), b = Date.parse(toIso) + 1000;
  if (Number.isNaN(a) || Number.isNaN(b)) return [];
  return calls.filter((c) => (!nle || c.nle === nle) && Date.parse(c.t) >= a && Date.parse(c.t) <= b);
}

// "Claude Code session 1a2b3c4d: MCP premiere.pr_eval_jsx x3"
export function describeCalls(calls) {
  const by = new Map();
  for (const c of calls) {
    const k = `${c.agent}|${c.session}|${c.label}`;
    by.set(k, (by.get(k) || 0) + 1);
  }
  const AGENT = { claude_code: "Claude Code", codex: "Codex" };
  return [...by].map(([k, n]) => { const [agent, session, label] = k.split("|"); return `${AGENT[agent] || agent} session ${String(session).slice(0, 8)}: ${label}${n > 1 ? ` x${n}` : ""}`; });
}
