// The headless recorder (0.9): keeps the local journal while the editor works,
// with no Claude session open and nothing to click.
//
// An invisible CEP extension (cep-extension/recorder.html) starts with
// Premiere and spawns `node recorder.js run`. That process runs this module
// and owns all the logic: what to read and when, the off switch, status, log.
//
// Two modes (config.json "recorder": {"mode": ...}, `node recorder.js mode`):
//
//   file (default)  Premiere is never asked to read the timeline. The recorder
//                   watches the project file (every Cmd+S) and Premiere's
//                   Auto-Save folders for it, parses each new save here in node
//                   (lib/prproj.js, the parser of `journal import`) and records
//                   it. The only ExtendScript it sends is one property read,
//                   app.project.path, when the recorder starts and when Premiere
//                   reports another active sequence (a project opened or a tab
//                   switched): at most once per 30 s, with a 3 s wait. Without
//                   an answer the project is found from its new saves.
//   live (opt-in)   the 0.9 preview behaviour: a time-bounded snapshotJsx read
//                   of the open timeline after change events and on a poll.
//                   ExtendScript runs on Premiere's main thread, so on a big
//                   project every read holds the editor's UI for up to limitMs.
//
// Wire protocol, one JSON object per line:
//   CEP -> node   {"type":"changed","kind":"activeSequence"}  a Premiere event
//                 {"type":"result","id":7,"raw":"..."}  the answer to eval 7
//   node -> CEP   {"type":"eval","id":7,"code":"..."}   evaluate with cs.evalScript
//
// Files, all under ~/.premiere-bridge (PREMIERE_BRIDGE_HOME for tests):
//   recorder-status.json  what the panel shows (alive, last look, today's decisions, chain, lastParseMs)
//   recorder.log          errors and start/stop lines only, rotated at 512 KB
//   recorder-off          present = the recorder reads nothing and asks Premiere nothing
//   config.json           where the bridge and node live (server.js / `recorder.js config`), and the mode
//   journal/.bridge-presence.json  which bridge processes ran when (lib/presence.js)

import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { join, basename, dirname } from "node:path";
import { homedir } from "node:os";
import { createInterface } from "node:readline";
import * as JR from "./journal.js";
import * as J from "./seq.js";
import { wrapBodyForEvalScript } from "./evalcode.js";
import { recordLiveSnapshot } from "./ops.js";
import { autosaveStamp, readProjectXml, snapshotFromProject } from "./prproj.js";
import * as SH from "./share.js";
import { markVerified } from "./origin.js";
import { listBridgeProcesses, notePresence } from "./presence.js";

export const BRIDGE_HOME = process.env.PREMIERE_BRIDGE_HOME || join(homedir(), ".premiere-bridge");
export const STATUS_FILE = "recorder-status.json";
export const LOG_FILE = "recorder.log";
export const OFF_FILE = "recorder-off";
export const CONFIG_FILE = "config.json";
export const LOG_MAX_BYTES = 512 * 1024;

// Live mode (opt-in).
export const DEFAULTS = {
  debounceMs: 5_000, // quiet time after the last change event before a read
  maxWaitMs: 60_000, // a read at least this often while changes keep coming
  pollMs: 60_000, // safety poll while a project is open
  maxPollMs: 300_000, // the poll backs off to this when reads are slow
  limitMs: 3_000, // the ExtendScript read stops itself after this (UI thread budget)
  slowMs: 1_500, // a read slower than this doubles the poll interval
  startDelayMs: 3_000, // first look after load
};

// File mode (default). Everything here runs in node; only askPath touches Premiere.
export const FILE_DEFAULTS = {
  scanMs: 5_000, // stat the watched files this often
  settleMs: 3_000, // a save is read once it has not changed for this long (Premiere may still be writing)
  lookMs: 60_000, // coverage look, bridge process list, status at least this often
  askPath: true, // ask Premiere for app.project.path on start and on an active-sequence change
  pathTimeoutMs: 3_000, // wait for that answer at most this long
  pathMinGapMs: 30_000, // at most one path question per this
  pathBackoffMs: 600_000, // after a question that got no answer, none for this long
  foldersEveryMs: 600_000, // re-read Premiere's preferences for the auto-save folders this often
  maxRetries: 3, // a save that does not parse is tried this many times
  startDelayMs: 3_000,
};

export const MODES = ["file", "live"];
export const RECORDER_KIND = "cep-recorder";
export const EVENT_TYPE = "com.koptsev.claude-bridge.recorder.changed";

// The read: nothing when no saved project is open, else the bounded snapshot.
export function readJsx({ limitMs = DEFAULTS.limitMs } = {}) {
  return wrapBodyForEvalScript("if (!app.project || !app.project.path) return { noProject: true };\n" + J.snapshotJsx({ limitMs }));
}

// The one ExtendScript of file mode: a property read, nothing walked.
export const PATH_JSX = '(function(){try{return (app.project && app.project.path) ? String(app.project.path) : "";}catch(e){return "";}})()';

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
  if (prev?.recorder && typeof prev.recorder === "object") cfg.recorder = prev.recorder; // the editor's choice of mode survives
  writeJsonAtomic(join(home, CONFIG_FILE), cfg);
  return cfg;
}

// The recorder's mode: "file" unless config.json says "live".
export function readMode(home = BRIDGE_HOME) {
  try { return JSON.parse(readFileSync(join(home, CONFIG_FILE), "utf8"))?.recorder?.mode === "live" ? "live" : "file"; } catch { return "file"; }
}

export function setMode(mode, home = BRIDGE_HOME) {
  if (!MODES.includes(mode)) throw new Error(`recorder mode: ${MODES.join(" | ")}`);
  mkdirSync(home, { recursive: true });
  let cfg = {};
  try { cfg = JSON.parse(readFileSync(join(home, CONFIG_FILE), "utf8")) || {}; } catch {}
  cfg.recorder = { ...(cfg.recorder || {}), mode, set_at: new Date().toISOString() };
  writeJsonAtomic(join(home, CONFIG_FILE), cfg);
  return { mode: readMode(home), note: "takes effect when the recorder starts again (restart Premiere)" };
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

// Decisions recorded today (local day) by origin, and the chain check. Origin as
// recorded with the event (events.origin.jsonl); an event without one (written
// by an older bridge, which keeps no record-time origin) is worked out now,
// the same way a report does, instead of being counted as unresolved.
export function journalSummary(dir, now = new Date()) {
  const day = localDay(now);
  const out = { dir, day, decisionsToday: 0, byOrigin: { via_bridge_ai: 0, not_via_bridge: 0, unresolved: 0 }, unresolvedReasons: {}, lastSnapshot: null, chain: null };
  if (!dir || !existsSync(dir)) return out;
  const persisted = JR.readPersistedOrigin(dir);
  const today = JR.readDecisions(dir).filter((e) => typeof e.t === "string" && localDay(e.t) === day);
  const missing = today.filter((e) => !(persisted[e.id]?.origin in out.byOrigin));
  let worked = [];
  if (missing.length) { try { worked = JR.attributeRows(dir, missing); } catch { worked = []; } }
  const late = new Map(worked.map((r, i) => [missing[i], r]));
  for (const e of today) {
    out.decisionsToday++;
    const p = persisted[e.id]?.origin in out.byOrigin ? persisted[e.id] : late.get(e) || { origin: "unresolved", origin_reason: "no_origin" };
    const o = p.origin in out.byOrigin ? p.origin : "unresolved";
    out.byOrigin[o]++;
    if (o === "unresolved") out.unresolvedReasons[p.origin_reason || "unknown"] = (out.unresolvedReasons[p.origin_reason || "unknown"] || 0) + 1;
  }
  try { out.lastSnapshot = JR.latestSnapshot(dir)?.t || null; } catch {}
  try { const v = JR.verify(dir); out.chain = { ok: v.ok, firstBroken: v.events.firstBroken || v.origin.firstBroken || null, lines: v.events.lines }; }
  catch (e) { out.chain = { ok: false, error: e.message }; }
  return out;
}

// ---- the recorder -------------------------------------------------------------

// evalJsx(code, { timeoutMs }) -> Promise<string>: the raw evalScript answer.
// mode: "file" (default) or "live"; without it, config.json decides.
export function createRecorder({ mode, home = BRIDGE_HOME, ...opts } = {}) {
  const m = mode || readMode(home);
  return m === "live" ? createLiveRecorder({ home, ...opts }) : createFileRecorder({ home, ...opts });
}

// Which bridge processes run now, into journal/.bridge-presence.json. Never throws.
async function lookPresence(root, listProcesses, now, everyMs) {
  let running = null;
  try { running = await listProcesses(); } catch {}
  try { notePresence(root, running, { now, everyMs }); } catch {}
  return running;
}

export function createLiveRecorder({
  evalJsx, home = BRIDGE_HOME, journalRoot = JR.JOURNAL_ROOT, now = () => new Date(),
  timers = { setTimeout, clearTimeout }, listProcesses = listBridgeProcesses, ...over
} = {}) {
  if (typeof evalJsx !== "function") throw new Error("createRecorder: evalJsx is required");
  const cfg = { ...DEFAULTS, ...over };
  const recorder = JR.startRecorder({ kind: RECORDER_KIND, everySec: Math.round(cfg.pollMs / 1000), now: now(), mode: "live" });
  const st = {
    v: 1, mode: "live", pid: process.pid, session: recorder.session, startedAt: recorder.started, aliveAt: null, off: false,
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
    if (res && typeof res === "object" && !res.error) await lookPresence(journalRoot, listProcesses, now(), pollMs); // before origin is worked out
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

// ---- file mode (default) ------------------------------------------------------
// A "look" is checking the files: the coverage marks (recorder_start,
// coverage_gap) say when the recorder was watching the saves, and a recorded
// change stands for everything done between two saves.

const normPath = (p) => String(p || "").replace(/^\\\\\?\\/, ""); // Windows long-path prefix
const stripExt = (n) => String(n || "").replace(/\.prproj$/i, "");

export function createFileRecorder({
  evalJsx = null, home = BRIDGE_HOME, journalRoot = JR.JOURNAL_ROOT, now = () => new Date(),
  timers = { setTimeout, clearTimeout }, listProcesses = listBridgeProcesses, bases = undefined, ...over
} = {}) {
  const cfg = { ...FILE_DEFAULTS, ...over };
  const startedMs = now().getTime();
  const recorder = JR.startRecorder({ kind: RECORDER_KIND, everySec: Math.round(cfg.lookMs / 1000), now: now(), mode: "file" });
  const st = {
    v: 1, mode: "file", pid: process.pid, session: recorder.session, startedAt: recorder.started, aliveAt: null, off: false,
    pollMs: cfg.lookMs, project: null, projectPath: null, projectFrom: null, dir: null, watching: [],
    lastLookAt: null, lastSavedAt: null, lastParseMs: null, maxParseMs: null, lastIngest: null,
    parses: 0, saved: 0, events: 0, skippedUnchanged: 0, skippedOlder: 0, premiereEvents: 0,
    pathAsks: 0, lastPathAskMs: null, lastPathAskAt: null, extendScriptTimelineReads: 0,
    lastError: null, lastErrorAt: null, summary: null,
  };
  const prefsBases = () => (bases === undefined ? SH.prefsBases() : bases);
  const watched = new Map(); // project name (no .prproj) -> { name, path | null, folders, foldersAt }
  const stats = new Map(); // file -> "mtimeMs:size" at the last scan
  const done = new Map(); // file -> mtimeMs already read (or given up on)
  const tries = new Map(); // "file|mtimeMs" -> failed reads
  let seenAtStart = null; // auto-save names present when the recorder started: not news
  let scanTimer = null, pathTimer = null, busy = null, stopped = false;
  let lastLookMs = 0, lastAskMs = -Infinity, askBackoffUntil = 0, lastErrorMsg = null;
  const log = (m) => logLine(home, m, now());
  const nowMs = () => now().getTime();

  function writeStatus() {
    st.aliveAt = now().toISOString();
    st.watching = [...watched.values()].map((w) => ({ project: w.name + ".prproj", path: w.path, autosaveFolders: w.folders || [] }));
    try { mkdirSync(home, { recursive: true }); writeJsonAtomic(join(home, STATUS_FILE), st); } catch {}
  }

  function fail(msg) {
    st.lastError = msg; st.lastErrorAt = now().toISOString();
    if (msg !== lastErrorMsg) log(`error: ${msg}`);
    lastErrorMsg = msg;
  }

  function refreshSummary() {
    try { st.summary = st.dir ? journalSummary(st.dir, now()) : null; } catch (e) { fail(`summary: ${e.message}`); }
  }

  function current(name, path, from) {
    st.project = name + ".prproj"; st.dir = JR.journalDir(st.project, journalRoot);
    if (path) st.projectPath = path;
    if (from) st.projectFrom = from;
  }

  // Start watching a project (its file, when known, and its auto-saves).
  function watch(name, path, from) {
    name = stripExt(name);
    if (!name) return null;
    let w = watched.get(name);
    if (!w) {
      w = { name, path: path || null, folders: null, seenIn: new Set(), fresh: true };
      watched.set(name, w);
      if (path) { try { SH.rememberProject(path, home); } catch {} } // the server's autopilot reads it too
    } else if (path && w.path !== path) w.path = path;
    current(name, w.path, from);
    return w;
  }

  // Premiere's preferences (recent projects, auto-save folders), read at most every foldersEveryMs.
  let prefsCache = null;
  function prefs() {
    if (!prefsCache || nowMs() - prefsCache.at >= cfg.foldersEveryMs) {
      let state = null, known = [], folders = [];
      try { state = SH.loadState(home); } catch {}
      try { known = SH.knownProjects(state, { bases: prefsBases() }); } catch {}
      try { folders = SH.autosaveFoldersFor(null, { bases: prefsBases() }); } catch {}
      try { folders = [...new Set([...folders, ...SH.autosaveFolders(state || {})])]; } catch {}
      prefsCache = { at: nowMs(), known, folders };
    }
    return prefsCache;
  }

  // The folder next to the project is checked on every scan: Premiere makes it at the first auto-save.
  function foldersOf(w) {
    const out = new Set([...prefs().folders, ...w.seenIn]);
    if (w.path) { const f = join(dirname(w.path), SH.AUTOSAVE_DIR); if (existsSync(f)) out.add(f); }
    w.folders = [...out];
    return w.folders;
  }

  // The files of one watched project: { f, kind: "project" | "autosave" }.
  function filesOf(w) {
    const out = w.path ? [{ f: w.path, kind: "project" }] : [];
    for (const folder of foldersOf(w)) {
      let names = [];
      try { names = readdirSync(folder); } catch { continue; }
      for (const n of names) { const a = autosaveStamp(n); if (a && a.project === w.name) out.push({ f: join(folder, n), kind: "autosave" }); }
    }
    return out;
  }

  // Projects found from their saves, without asking Premiere: an auto-save that
  // appeared after the recorder started, or a known project saved since then.
  function discover() {
    const { known, folders: base } = prefs();
    const folders = new Set(base);
    for (const p of known) { const f = join(dirname(p), SH.AUTOSAVE_DIR); if (existsSync(f)) folders.add(f); }
    const first = seenAtStart == null;
    if (first) seenAtStart = new Set();
    for (const folder of folders) {
      let names = [];
      try { names = readdirSync(folder); } catch { continue; }
      for (const n of names) {
        const a = autosaveStamp(n);
        if (!a) continue;
        const f = join(folder, n);
        if (first) { seenAtStart.add(f); continue; }
        if (seenAtStart.has(f) || watched.has(a.project)) continue;
        seenAtStart.add(f);
        const w = watch(a.project, known.find((p) => stripExt(basename(p)) === a.project) || null, "autosave");
        if (w) w.seenIn.add(folder); // its auto-saves go on landing here
      }
    }
    for (const p of known) {
      const name = stripExt(basename(p));
      if (watched.has(name)) continue;
      let m; try { m = statSync(p).mtimeMs; } catch { continue; }
      if (m > startedMs) watch(name, p, "saved");
    }
  }

  // The time a save stands for: the auto-save's own stamp, else the file's mtime.
  const timeOf = (x) => (x.kind === "autosave" && autosaveStamp(x.f)?.t) || new Date(x.m).toISOString();

  // Which saves are new and finished being written.
  function scanFiles() {
    const due = [];
    for (const w of watched.values()) {
      const files = [];
      for (const x of filesOf(w)) {
        let s; try { s = statSync(x.f); } catch { continue; }
        files.push({ ...x, m: s.mtimeMs, sig: `${s.mtimeMs}:${s.size}` });
      }
      if (w.fresh) {
        // First sight: only the newest save is read (the starting point); older ones are history.
        w.fresh = false;
        files.sort((a, b) => timeOf(a).localeCompare(timeOf(b)));
        const newest = files[files.length - 1];
        for (const x of files) { if (x !== newest) done.set(x.f, x.m); }
      }
      for (const x of files) {
        const prev = stats.get(x.f);
        stats.set(x.f, x.sig);
        if (done.get(x.f) === x.m) continue;
        if (prev !== x.sig) continue; // new or still changing: look again next scan
        if (nowMs() - x.m < cfg.settleMs) continue;
        due.push(x);
      }
    }
    return due.sort((a, b) => timeOf(a).localeCompare(timeOf(b)));
  }

  // Parse here in node and record. Premiere is not involved.
  function ingest(due) {
    const release = SH.acquireLock(home); // one writer at a time with the server's autopilot
    if (!release) return { busy: true };
    const touched = new Set();
    try {
      for (const x of due) {
        const key = `${x.f}|${x.m}`;
        let snap, parseMs;
        try {
          const t0 = performance.now();
          snap = snapshotFromProject(x.f, { mtime: new Date(x.m) });
          if ((snap.sequences || []).every((q) => !(q.video || []).length && !(q.audio || []).length) && /<(Video|Audio)ClipTrackItem\s/.test(readProjectXml(x.f))) {
            throw new Error("clips on tracks that the parser did not read (new Premiere format or a damaged file)");
          }
          parseMs = Math.round(performance.now() - t0);
        } catch (e) {
          const n = (tries.get(key) || 0) + 1;
          tries.set(key, n);
          if (n >= cfg.maxRetries) { done.set(x.f, x.m); tries.delete(key); fail(`could not read ${basename(x.f)}: ${e.message}`); }
          continue; // a half-written save: next scan
        }
        st.parses++; st.lastParseMs = parseMs; st.maxParseMs = Math.max(st.maxParseMs || 0, parseMs);
        const dir = JR.journalDir(snap.project, journalRoot);
        let latest = null;
        try { latest = JR.latestSnapshot(dir); } catch {}
        let entry;
        if (latest && typeof latest.t === "string" && snap.t <= latest.t) {
          st.skippedOlder++; // the journal already has a later state (the server's autopilot read it first)
          entry = { saved: false, older: true, events: 0 };
        } else {
          const t1 = performance.now();
          const r = JR.record(dir, snap, { source: snap.source, file: x.f }, { recorder, now });
          entry = { saved: r.saved, events: r.events || 0, recordMs: Math.round(performance.now() - t1) };
          if (r.saved) { st.saved++; st.events += r.events || 0; st.lastSavedAt = now().toISOString(); }
          else {
            st.skippedUnchanged++;
            // The save equals the last snapshot: the timeline was unchanged at that moment (lib/origin.js markVerified).
            try { const L = JR.latestSnapshot(dir); if (L && L.hash === r.hash && snap.t > L.t) markVerified(dir, L.t, snap.t); } catch {}
          }
        }
        done.set(x.f, x.m); tries.delete(key);
        touched.add(dir);
        current(stripExt(snap.project), x.kind === "project" ? x.f : null, null);
        st.lastIngest = { at: now().toISOString(), file: basename(x.f), kind: x.kind, t: snap.t, parseMs, ...entry };
        lastErrorMsg = null;
      }
    } finally { release(); }
    if (touched.size) refreshSummary();
    return { touched: touched.size };
  }

  // A look: which bridge processes run, and a coverage mark for every watched project.
  async function look() {
    lastLookMs = nowMs();
    await lookPresence(journalRoot, listProcesses, now(), cfg.lookMs);
    if (stopped) return;
    for (const w of watched.values()) { try { JR.observe(JR.journalDir(w.name + ".prproj", journalRoot), recorder, now()); } catch {} }
    st.lastLookAt = now().toISOString();
    if (!st.summary || st.summary.dir !== st.dir || st.summary.day !== localDay(now())) refreshSummary();
  }

  async function scan() {
    st.off = isOff(home);
    if (st.off) { writeStatus(); return { skipped: "off" }; }
    if (nowMs() - lastLookMs >= cfg.lookMs) await look();
    if (stopped) return { skipped: "stopped" };
    // New projects from their saves: every scan (a readdir of a few folders), so a project
    // Premiere did not name is found within seconds of its first auto-save.
    const before = watched.size;
    try { discover(); } catch (e) { fail(`discover: ${e.message}`); }
    if (watched.size > before) await look(); // coverage starts at once for a new project
    const due = scanFiles();
    let r = null;
    if (due.length) {
      if (nowMs() - lastLookMs > cfg.scanMs) await look(); // the process list right before origin is worked out
      r = ingest(due);
    }
    writeStatus();
    return { due: due.length, ...(r || {}) };
  }

  function schedule(ms = cfg.scanMs) {
    if (stopped) return;
    if (scanTimer) timers.clearTimeout(scanTimer);
    scanTimer = timers.setTimeout(() => { scanTimer = null; tick(); }, ms);
  }

  function tick() {
    if (stopped) return Promise.resolve({ skipped: "stopped" });
    if (busy) return busy;
    busy = scan().catch((e) => { fail(`scan: ${e.message}`); return { error: e.message }; }).finally(() => { busy = null; schedule(); });
    return busy;
  }

  // The one question to Premiere: which project is open. A property read.
  async function askPath(reason = "event") {
    if (stopped || !cfg.askPath || typeof evalJsx !== "function") return { skipped: "no asking" };
    if (isOff(home)) return { skipped: "off" };
    const t = nowMs();
    if (t < askBackoffUntil) return { skipped: "backoff" };
    if (t - lastAskMs < cfg.pathMinGapMs) {
      if (!pathTimer) pathTimer = timers.setTimeout(() => { pathTimer = null; askPath(reason); }, lastAskMs + cfg.pathMinGapMs - t);
      return { skipped: "too soon" };
    }
    lastAskMs = t;
    st.pathAsks++;
    const t0 = Date.now();
    let raw;
    try { raw = await evalJsx(PATH_JSX, { timeoutMs: cfg.pathTimeoutMs }); }
    catch (e) {
      askBackoffUntil = nowMs() + cfg.pathBackoffMs;
      fail(`project path (${reason}): ${e.message}; finding the project from its saves`);
      writeStatus();
      return { error: e.message };
    } finally { st.lastPathAskMs = Date.now() - t0; st.lastPathAskAt = now().toISOString(); }
    const p = normPath(typeof raw === "string" ? raw : "");
    if (/\.prproj$/i.test(p)) watch(stripExt(basename(p)), p, "extendscript");
    else { st.project = null; st.projectPath = null; st.dir = null; st.summary = null; } // no saved project open
    writeStatus();
    if (!busy) tick();
    return { path: p || null };
  }

  // A Premiere event. Only "another active sequence" (a project opened, a tab
  // switched) is worth a question; edits are seen when they are saved.
  function changed(kind = "change") {
    if (stopped) return;
    st.premiereEvents++;
    if (kind === "activeSequence") askPath(`event:${kind}`); // a live-mode page may still send "project" and "structure": ignored
  }

  function start() {
    stopped = false;
    st.off = isOff(home);
    log(`recorder start (file mode) pid ${process.pid} session ${recorder.session}${st.off ? " (off: recorder-off present)" : ""}`);
    writeStatus();
    if (scanTimer) timers.clearTimeout(scanTimer);
    scanTimer = timers.setTimeout(async () => { scanTimer = null; await askPath("start"); tick(); }, cfg.startDelayMs);
  }

  function stop(why = "stop") {
    if (stopped) return;
    stopped = true;
    for (const t of [scanTimer, pathTimer]) if (t) timers.clearTimeout(t);
    scanTimer = pathTimer = null;
    log(`recorder stop (${why})`);
    st.aliveAt = null; st.stoppedAt = now().toISOString();
    try { writeJsonAtomic(join(home, STATUS_FILE), st); } catch {}
  }

  return { start, stop, tick, changed, askPath, state: st, recorder, mode: "file", get pollMs() { return cfg.lookMs; }, get idle() { return !busy; } };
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
