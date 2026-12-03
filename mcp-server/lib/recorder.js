// The headless recorder (0.9): keeps the local journal while the editor works,
// with no Claude session open and nothing to click.
//
// An invisible CEP extension (cep-extension/recorder.html) starts with
// Premiere, binds Premiere's change events and spawns `node recorder.js run`.
// That process runs this module. It owns all the logic - debounce, safety
// poll, off switch, status, log - and asks the CEP page for exactly one
// thing: "evaluate this ExtendScript and give me the string back". The read
// is snapshotJsx (the same time-bounded dump pr_journal_snapshot uses), so
// Premiere's UI thread is never held longer than `limitMs`.
//
// Wire protocol, one JSON object per line:
//   CEP -> node   {"type":"changed","kind":"project"}  a Premiere change event
//                 {"type":"result","id":7,"raw":"..."}  the answer to eval 7
//   node -> CEP   {"type":"eval","id":7,"code":"..."}   evaluate with cs.evalScript
//
// Files, all under ~/.premiere-bridge (PREMIERE_BRIDGE_HOME for tests):
//   recorder-status.json  what the panel shows (alive, last look, today's decisions, chain)
//   recorder.log          errors and start/stop lines only, rotated at 512 KB
//   recorder-off          present = the recorder reads nothing (panel toggle or by hand)
//   config.json           where the bridge and node live (written by server.js / `recorder.js config`)

import { appendFileSync, existsSync, mkdirSync, readFileSync, realpathSync, renameSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { join, basename } from "node:path";
import { homedir } from "node:os";
import { createInterface } from "node:readline";
import * as JR from "./journal.js";
import * as J from "./seq.js";
import { wrapBodyForEvalScript } from "./evalcode.js";
import { recordLiveSnapshot } from "./ops.js";

export const BRIDGE_HOME = process.env.PREMIERE_BRIDGE_HOME || join(homedir(), ".premiere-bridge");
export const STATUS_FILE = "recorder-status.json";
export const LOG_FILE = "recorder.log";
export const OFF_FILE = "recorder-off";
export const CONFIG_FILE = "config.json";
export const LOG_MAX_BYTES = 512 * 1024;

export const DEFAULTS = {
  debounceMs: 5_000, // quiet time after the last change event before a read
  maxWaitMs: 60_000, // a read at least this often while changes keep coming
  pollMs: 60_000, // safety poll while a project is open
  maxPollMs: 300_000, // the poll backs off to this when reads are slow
  limitMs: 3_000, // the ExtendScript read stops itself after this (UI thread budget)
  slowMs: 1_500, // a read slower than this doubles the poll interval
  startDelayMs: 3_000, // first look after load
};

export const RECORDER_KIND = "cep-recorder";
export const EVENT_TYPE = "com.koptsev.claude-bridge.recorder.changed";

// The read: nothing when no saved project is open, else the bounded snapshot.
export function readJsx({ limitMs = DEFAULTS.limitMs } = {}) {
  return wrapBodyForEvalScript("if (!app.project || !app.project.path) return { noProject: true };\n" + J.snapshotJsx({ limitMs }));
}

// ---- files ------------------------------------------------------------------

export const isOff = (home = BRIDGE_HOME) => existsSync(join(home, OFF_FILE));

export function setOff(off, home = BRIDGE_HOME) {
  mkdirSync(home, { recursive: true });
  const f = join(home, OFF_FILE);
  if (off) writeFileSync(f, `recorder off since ${new Date().toISOString()}\n`);
  else { try { unlinkSync(f); } catch {} }
  return isOff(home);
}

export function logLine(home, msg, now = new Date()) {
  try {
    mkdirSync(home, { recursive: true });
    const f = join(home, LOG_FILE);
    try { if (statSync(f).size > LOG_MAX_BYTES) renameSync(f, f + ".1"); } catch {}
    appendFileSync(f, `${new Date(now).toISOString()} ${msg}\n`);
  } catch {} // the log must never stop the recorder
}

function writeJsonAtomic(file, value) {
  const tmp = `${file}.${process.pid}.tmp`;
  writeFileSync(tmp, JSON.stringify(value));
  renameSync(tmp, file);
}

export function readStatus(home = BRIDGE_HOME) {
  try { return JSON.parse(readFileSync(join(home, STATUS_FILE), "utf8")); } catch { return null; }
}

// Where the bridge lives, for the CEP pages: they cannot import ES modules and
// need a real node to run this file. Written by server.js on every start and
// by `node recorder.js config`.
export function writeBridgeConfig({ home = BRIDGE_HOME, bridgePath, node = process.execPath, version = null } = {}) {
  mkdirSync(home, { recursive: true });
  const cfg = { bridgePath, version, written_at: new Date().toISOString() };
  // Claude Desktop runs bundled servers with its own binary: only a real node is any use to the recorder.
  if (node && /^node(\.exe)?$/i.test(basename(node))) cfg.node = stableNode(node);
  let prev = null;
  try { prev = JSON.parse(readFileSync(join(home, CONFIG_FILE), "utf8")); } catch {}
  if (!cfg.node && prev?.node) cfg.node = prev.node;
  writeJsonAtomic(join(home, CONFIG_FILE), cfg);
  return cfg;
}

// Homebrew's process.execPath is the versioned Cellar path, gone after the next
// upgrade: keep the stable link that points at it instead, when there is one.
function stableNode(node) {
  for (const link of ["/opt/homebrew/bin/node", "/usr/local/bin/node"]) {
    try { if (link !== node && realpathSync(link) === realpathSync(node)) return link; } catch {}
  }
  return node;
}

// ---- today's numbers for the panel -----------------------------------------

const localDay = (d) => { const x = new Date(d); const p = (n) => String(n).padStart(2, "0"); return `${x.getFullYear()}-${p(x.getMonth() + 1)}-${p(x.getDate())}`; };

// Decisions recorded today (local day) by origin as recorded, and the chain check.
export function journalSummary(dir, now = new Date()) {
  const day = localDay(now);
  const out = { dir, day, decisionsToday: 0, byOrigin: { via_bridge_ai: 0, not_via_bridge: 0, unresolved: 0 }, lastSnapshot: null, chain: null };
  if (!dir || !existsSync(dir)) return out;
  const persisted = JR.readPersistedOrigin(dir);
  for (const e of JR.readDecisions(dir)) {
    if (typeof e.t !== "string" || localDay(e.t) !== day) continue;
    out.decisionsToday++;
    const o = persisted[e.id]?.origin;
    out.byOrigin[o in out.byOrigin ? o : "unresolved"]++;
  }
  try { out.lastSnapshot = JR.latestSnapshot(dir)?.t || null; } catch {}
  try { const v = JR.verify(dir); out.chain = { ok: v.ok, firstBroken: v.events.firstBroken || v.origin.firstBroken || null, lines: v.events.lines }; }
  catch (e) { out.chain = { ok: false, error: e.message }; }
  return out;
}

// ---- the recorder -------------------------------------------------------------

// evalJsx(code, { timeoutMs }) -> Promise<string>: the raw evalScript answer.
export function createRecorder({
  evalJsx, home = BRIDGE_HOME, journalRoot = JR.JOURNAL_ROOT, now = () => new Date(),
  timers = { setTimeout, clearTimeout }, ...over
} = {}) {
  if (typeof evalJsx !== "function") throw new Error("createRecorder: evalJsx is required");
  const cfg = { ...DEFAULTS, ...over };
  const recorder = JR.startRecorder({ kind: RECORDER_KIND, everySec: Math.round(cfg.pollMs / 1000), now: now() });
  const st = {
    v: 1, pid: process.pid, session: recorder.session, startedAt: recorder.started, aliveAt: null, off: false,
    pollMs: cfg.pollMs, project: null, dir: null, lastLookAt: null, lastSavedAt: null, lastReadMs: null,
    reads: 0, saved: 0, events: 0, skippedUnchanged: 0, lastError: null, lastErrorAt: null, summary: null,
  };
  let pollTimer = null, debounceTimer = null, firstDirtyAt = null, busy = null, again = false, stopped = false;
  let pollMs = cfg.pollMs, lastErrorMsg = null;
  const log = (m) => logLine(home, m, now());

  function writeStatus() {
    st.aliveAt = now().toISOString();
    st.pollMs = pollMs;
    try { mkdirSync(home, { recursive: true }); writeJsonAtomic(join(home, STATUS_FILE), st); } catch {}
  }

  function fail(msg) {
    st.lastError = msg; st.lastErrorAt = now().toISOString();
    if (msg !== lastErrorMsg) log(`error: ${msg}`); // the same error every minute is one line
    lastErrorMsg = msg;
  }

  function refreshSummary() {
    try { st.summary = st.dir ? journalSummary(st.dir, now()) : null; } catch (e) { fail(`summary: ${e.message}`); }
  }

  function schedulePoll() {
    if (stopped) return;
    if (pollTimer) timers.clearTimeout(pollTimer);
    pollTimer = timers.setTimeout(() => { pollTimer = null; tick("poll"); }, pollMs);
  }

  async function read(reason) {
    st.off = isOff(home);
    if (st.off) { writeStatus(); return { skipped: "off" }; }
    const t0 = Date.now();
    let raw;
    try { raw = await evalJsx(readJsx({ limitMs: cfg.limitMs }), { timeoutMs: cfg.limitMs + 30_000 }); }
    catch (e) { fail(`no answer from Premiere (${reason}): ${e.message}`); writeStatus(); return { error: e.message }; }
    const took = Date.now() - t0;
    st.lastReadMs = took; st.reads++;
    // A slow read costs the editor; read less often until reads are quick again.
    pollMs = took > cfg.slowMs ? Math.min(cfg.maxPollMs, pollMs * 2) : cfg.pollMs;
    let res = raw;
    if (typeof res === "string") { try { res = JSON.parse(res); } catch {} }
    if (res && res.noProject) {
      st.project = null; st.dir = null; st.summary = null; writeStatus();
      return { skipped: "no project" };
    }
    if (res && res.error === "snapshot over the limit") pollMs = cfg.maxPollMs;
    let r;
    try {
      const asked = new Date(now().getTime() - took);
      r = recordLiveSnapshot(res, { source: "recorder", limitMs: cfg.limitMs, recorder, asked, root: journalRoot });
    } catch (e) {
      fail((e.data && e.data.error) || e.message);
      writeStatus();
      return { error: (e.data && e.data.error) || e.message };
    }
    const changedProject = r.dir !== st.dir;
    st.project = r.project; st.dir = r.dir; st.lastLookAt = now().toISOString();
    lastErrorMsg = null;
    if (r.saved) { st.saved++; st.events += r.events; st.lastSavedAt = st.lastLookAt; }
    else st.skippedUnchanged++;
    if (r.saved || changedProject || !st.summary || st.summary.day !== localDay(now())) refreshSummary();
    writeStatus();
    return { saved: r.saved, events: r.events, dir: r.dir, project: r.project, took };
  }

  // One read at a time; a change during a read means one more read after it.
  function tick(reason = "poll") {
    if (stopped) return Promise.resolve({ skipped: "stopped" });
    if (busy) { again = true; return busy; }
    if (debounceTimer) { timers.clearTimeout(debounceTimer); debounceTimer = null; }
    firstDirtyAt = null;
    busy = read(reason).catch((e) => { fail(`read: ${e.message}`); return { error: e.message }; }).finally(() => {
      busy = null;
      if (again && !stopped) { again = false; changed("again"); }
      schedulePoll();
    });
    return busy;
  }

  // A Premiere change event: read once things go quiet, or after maxWaitMs at most.
  function changed(kind = "change") {
    if (stopped) return;
    if (busy) { again = true; return; }
    const t = now().getTime();
    if (firstDirtyAt == null) firstDirtyAt = t;
    if (debounceTimer) timers.clearTimeout(debounceTimer);
    const wait = Math.max(0, Math.min(cfg.debounceMs, firstDirtyAt + cfg.maxWaitMs - t));
    debounceTimer = timers.setTimeout(() => { debounceTimer = null; tick(`event:${kind}`); }, wait);
  }

  function start() {
    stopped = false;
    st.off = isOff(home);
    log(`recorder start pid ${process.pid} session ${recorder.session}${st.off ? " (off: recorder-off present)" : ""}`);
    writeStatus();
    if (pollTimer) timers.clearTimeout(pollTimer);
    pollTimer = timers.setTimeout(() => { pollTimer = null; tick("start"); }, cfg.startDelayMs);
  }

  function stop(why = "stop") {
    if (stopped) return;
    stopped = true;
    for (const t of [pollTimer, debounceTimer]) if (t) timers.clearTimeout(t);
    pollTimer = debounceTimer = null;
    log(`recorder stop (${why})`);
    st.aliveAt = null; st.stoppedAt = now().toISOString();
    try { writeJsonAtomic(join(home, STATUS_FILE), st); } catch {}
  }

  return { start, stop, tick, changed, state: st, recorder, get pollMs() { return pollMs; }, get idle() { return !busy; } };
}

// ---- the stdio side (`node recorder.js run`) --------------------------------

export function serveStdio({ input = process.stdin, output = process.stdout, onEnd, ...opts } = {}) {
  let nextId = 1;
  const waiting = new Map();
  const send = (o) => { try { output.write(JSON.stringify(o) + "\n"); } catch {} };
  const evalJsx = (code, { timeoutMs = 60_000 } = {}) => new Promise((resolve, reject) => {
    const id = nextId++;
    const timer = setTimeout(() => { waiting.delete(id); reject(new Error(`no answer in ${Math.round(timeoutMs / 1000)} s`)); }, timeoutMs);
    waiting.set(id, { resolve, reject, timer });
    send({ type: "eval", id, code });
  });
  const rec = createRecorder({ evalJsx, ...opts });
  const rl = createInterface({ input });
  rl.on("line", (line) => {
    let m;
    try { m = JSON.parse(line); } catch { return; }
    if (!m || typeof m !== "object") return;
    if (m.type === "result" && waiting.has(m.id)) {
      const w = waiting.get(m.id); waiting.delete(m.id); clearTimeout(w.timer);
      if (m.raw === "EvalScript error.") w.reject(new Error("EvalScript error"));
      else w.resolve(m.raw);
    } else if (m.type === "changed") rec.changed(String(m.kind || "change"));
    else if (m.type === "stop") { rec.stop("asked"); rl.close(); }
  });
  rl.on("close", () => {
    rec.stop("stdin closed");
    for (const [, w] of waiting) { clearTimeout(w.timer); w.reject(new Error("closed")); }
    waiting.clear();
    if (onEnd) onEnd();
  });
  rec.start();
  return rec;
}
