// Which bridge processes ran on this machine, and when (0.9).
//
// An edit can only have come through the bridge while a bridge process was
// alive: an MCP server (server.js, of any version, also an old clone) or a
// pk.js command. The headless recorder lists those processes every time it
// looks (`ps`, on Windows PowerShell; nothing in Premiere) and keeps the history here, in the journal
// root. A window between two snapshots that the recorder watched from start to
// end, with no bridge process alive in it and no logged call, could not have
// had a bridge AI call: lib/origin.js labels its edits not_via_bridge with
// origin_reason "bridge_server_not_running".
//
// Honest by construction: only time the recorder actually watched counts. No
// process list (a sandbox, PowerShell blocked), the recorder not running, or a process that left
// before the first look: the window is not "watched" and nothing is claimed.
// A process gone between two looks counts as alive until the look that missed it.
//
// .ai-server-<pid>-<started ms> markers (lib/aiactions.js registerServer) are
// read as well: a marker means a server of this version is running.
//
// Local only, never shared. One writer: the recorder.

import { execFile } from "node:child_process";
import { mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { promisify } from "node:util";

export const PRESENCE_FILE = ".bridge-presence.json";
const SERVER_PREFIX = ".ai-server-"; // lib/origin.js SERVER_PREFIX (not imported: origin.js imports this file)
export const KEEP_MS = 45 * 24 * 3600 * 1000;
export const GAP_FACTOR = 2.5; // two looks further apart than this many intervals are not one watched stretch
const MAX_WATCHED = 1000, MAX_SEEN = 2000;

const execFileP = promisify(execFile);

// A bridge process from its command line: server.js or pk.js of this bridge
// (a clone's mcp-server/, or the Claude Desktop bundle, which runs server.js
// from a folder named after the bridge). recorder.js is not a caller.
export function bridgeKind(command) {
  const m = /(?:^|[\s/\\"])(server|pk)\.js(?:["\s]|$)/.exec(command || ""); // Windows keeps the quotes around a path
  if (!m) return null;
  return /mcp-server[/\\]|premiere[-_ ]?claude[-_ ]?bridge/i.test(command) ? m[1] : null;
}

// Without this a Russian system prints "четверг, 24 декабря": no date to read.
// Only the dates: the C locale for everything would garble non-English paths.
export const psEnv = (env = process.env) => {
  const { LC_ALL, ...rest } = env;
  return { ...rest, ...(LC_ALL ? { LC_CTYPE: LC_ALL } : {}), LC_TIME: "C" };
};

// No double quotes in it: they would need escaping on the command line.
const WIN_SCRIPT = [
  "$ErrorActionPreference = 'Stop'",
  "[Console]::OutputEncoding = [System.Text.Encoding]::UTF8",
  "$epoch = [DateTime]::new(1970, 1, 1, 0, 0, 0, [DateTimeKind]::Utc)",
  "$rows = @(Get-CimInstance Win32_Process | Where-Object { $_.ProcessId -ne $PID -and ($_.Name -eq 'node.exe' -or $_.CommandLine -match '(server|pk)[.]js') } | ForEach-Object { [PSCustomObject]@{ pid = $_.ProcessId; started = [int64][Math]::Floor(($_.CreationDate.ToUniversalTime() - $epoch).TotalMilliseconds); command = $_.CommandLine } })",
  "ConvertTo-Json -Compress -InputObject $rows",
].join("; ");

// Rows of WIN_SCRIPT -> bridge processes. A node process whose command line
// Windows does not show (another user, administrator) may be a bridge: then
// the answer is "unknown" (throws), not "no bridge".
export function parseWinProcesses(stdout) {
  const rows = JSON.parse(String(stdout).replace(/^\uFEFF/, "").trim() || "null");
  if (!Array.isArray(rows)) throw new Error("no process list from PowerShell");
  if (rows.some((r) => !r.command)) throw new Error("a node process hides its command line");
  return rows.flatMap((r) => { const kind = bridgeKind(r.command); return kind && Number.isFinite(r.started) ? [{ pid: r.pid, started: r.started, kind }] : []; });
}

// PowerShell takes a second or so: calls that come together share one answer.
const WIN_CACHE_MS = 2000;
let winLook = null;
function listWindows(exec) {
  if (winLook && winLook.exec === exec && Date.now() - winLook.at < WIN_CACHE_MS) return winLook.answer;
  const shell = join(process.env.SystemRoot || "C:\\Windows", "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
  const answer = exec(shell, ["-NoProfile", "-NonInteractive", "-Command", WIN_SCRIPT], { maxBuffer: 8 * 1024 * 1024, timeout: 15_000, windowsHide: true, encoding: "utf8" })
    .then(({ stdout }) => parseWinProcesses(stdout));
  winLook = { exec, at: Date.now(), answer };
  answer.catch(() => { winLook = null; });
  return answer;
}

// Running bridge processes: [{ pid, started (ms), kind }]. Throws when the
// system does not say: the caller treats that as "unknown".
export async function listBridgeProcesses({ exec = execFileP, platform = process.platform } = {}) {
  if (platform === "win32") return listWindows(exec);
  const { stdout } = await exec("ps", ["-axo", "pid=,lstart=,command="], { maxBuffer: 8 * 1024 * 1024, env: psEnv() });
  const out = [];
  for (const line of String(stdout).split("\n")) {
    const m = line.match(/^\s*(\d+)\s+(\w{3}\s+\w{3}\s+\d+\s+[\d:]+\s+\d{4})\s+(.*)$/);
    if (!m) continue;
    const kind = bridgeKind(m[3]);
    if (!kind) continue;
    const started = Date.parse(m[2]);
    if (!Number.isNaN(started)) out.push({ pid: Number(m[1]), started, kind });
  }
  return out;
}

// Servers that registered themselves (.ai-server-<pid>-<ms>) in the journal root.
export function serverMarkers(root) {
  let names = [];
  try { names = readdirSync(root).filter((f) => f.startsWith(SERVER_PREFIX)); } catch { return []; }
  return names.flatMap((f) => {
    const m = /^(\d+)-(\d+)$/.exec(f.slice(SERVER_PREFIX.length));
    return m ? [{ pid: Number(m[1]), started: Number(m[2]), kind: "server" }] : [];
  });
}

export function readPresence(root) {
  try {
    const p = JSON.parse(readFileSync(join(root, PRESENCE_FILE), "utf8"));
    if (!p || !Array.isArray(p.watched) || !Array.isArray(p.seen)) return null;
    return p;
  } catch { return null; }
}

const key = (s) => `${s.pid}-${s.started}`;

// One look: `running` is what listBridgeProcesses found now (null = could not
// tell: the watched time is not extended). Returns the new presence.
export function notePresence(root, running, { now = new Date(), everyMs = 60_000 } = {}) {
  const nowMs = new Date(now).getTime(), nowIso = new Date(nowMs).toISOString();
  const p = readPresence(root) || { v: 1, watched: [], seen: [] };
  if (running) {
    const all = [...running, ...serverMarkers(root)];
    const alive = new Map();
    for (const r of all) if (!alive.has(key(r))) alive.set(key(r), r);
    const byKey = new Map(p.seen.map((s) => [key({ pid: s.pid, started: Date.parse(s.started) }), s]));
    for (const [k, r] of alive) {
      const s = byKey.get(k);
      if (s) { s.last_seen = nowIso; s.gone_by = null; }
      else p.seen.push({ kind: r.kind, pid: r.pid, started: new Date(r.started).toISOString(), first_seen: nowIso, last_seen: nowIso, gone_by: null });
    }
    // Not running now: gone at the latest by this look.
    for (const s of p.seen) if (s.gone_by == null && !alive.has(key({ pid: s.pid, started: Date.parse(s.started) }))) s.gone_by = nowIso;
    const last = p.watched[p.watched.length - 1];
    const lastTo = last ? Date.parse(last.to) : NaN;
    const gap = Math.max(GAP_FACTOR * everyMs, Number(p.every_ms) ? GAP_FACTOR * p.every_ms : 0);
    if (last && nowMs >= lastTo && nowMs - lastTo <= gap) last.to = nowIso;
    else if (!last || nowMs > lastTo) p.watched.push({ from: nowIso, to: nowIso });
    p.every_ms = everyMs;
  }
  const keepFrom = nowMs - KEEP_MS;
  p.watched = p.watched.filter((w) => Date.parse(w.to) >= keepFrom).slice(-MAX_WATCHED);
  p.seen = p.seen.filter((s) => s.gone_by == null || Date.parse(s.gone_by) >= keepFrom).slice(-MAX_SEEN);
  p.updated_at = nowIso;
  mkdirSync(root, { recursive: true });
  const file = join(root, PRESENCE_FILE), tmp = `${file}.${process.pid}.tmp`;
  writeFileSync(tmp, JSON.stringify(p));
  renameSync(tmp, file);
  return p;
}

// True only if the recorder watched all of [fromMs, toMs] and no bridge process
// was alive at any moment of it.
export function bridgeQuiet(presence, fromMs, toMs) {
  if (!presence || !Array.isArray(presence.watched) || !Array.isArray(presence.seen)) return false;
  if (!(fromMs <= toMs)) return false;
  const watched = presence.watched.some((w) => Date.parse(w.from) <= fromMs && Date.parse(w.to) >= toMs);
  if (!watched) return false;
  return !presence.seen.some((s) => {
    const start = Date.parse(s.started), end = s.gone_by == null ? Infinity : Date.parse(s.gone_by);
    return !(start > toMs) && !(end < fromMs); // unknown times count as overlapping
  });
}
