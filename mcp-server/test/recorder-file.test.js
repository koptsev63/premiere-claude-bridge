// The headless recorder in file mode (0.9 default): the timeline is read from
// saved project files and Premiere's auto-saves, in node. Premiere is asked one
// thing only, app.project.path. Also: bridge presence and the
// "bridge_server_not_running" origin, the granularity statement, the parse
// benchmark on a 2,000-clip project.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, readFileSync, writeFileSync, mkdirSync, existsSync, utimesSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as R from "../lib/recorder.js";
import * as JR from "../lib/journal.js";
import * as P from "../lib/presence.js";
import { attributeEvents, readVerified } from "../lib/origin.js";
import { buildCueSheet, toHtml } from "../lib/cuesheet.js";
import { snapshotFromProject } from "../lib/prproj.js";
import { bigProject } from "./fixtures/bigproject.js";

const tmp = () => mkdtempSync(join(tmpdir(), "recf-"));
const AUTOSAVE = "Adobe Premiere Pro Auto-Save";
const UUID = "8847b713-9c97-c6c7-cf6d-99e51c991ea3";
const noTimers = { setTimeout: () => ({}), clearTimeout: () => {} };

// Write a project as Premiere does (gzipped), with its mtime `agoSec` seconds back.
function save(file, opts, agoSec = 10) {
  writeFileSync(file, bigProject({ clips: 8, sequences: 1, fillerPerClip: 0, ...opts }));
  const t = new Date(Date.now() - agoSec * 1000);
  utimesSync(file, t, t);
}
const stampName = (name, d) => {
  const p = (n) => String(n).padStart(2, "0");
  return `${name}--${UUID}-${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}_${p(d.getHours())}-${p(d.getMinutes())}-${p(d.getSeconds())}.prproj`;
};

function setup(over = {}, answer = null) {
  const home = tmp(), root = join(home, "journal"), projDir = join(home, "work");
  mkdirSync(projDir, { recursive: true });
  const project = join(projDir, "Reel.prproj");
  const calls = [];
  const evalJsx = async (code, opts) => {
    calls.push({ code, opts });
    if (answer instanceof Error) throw answer;
    return answer ?? project;
  };
  const rec = R.createRecorder({ mode: "file", evalJsx, home, journalRoot: root, timers: noTimers, bases: [join(home, "prefs")], settleMs: 0, listProcesses: async () => [], ...over });
  return { home, root, projDir, project, calls, rec, dir: JR.journalDir("Reel.prproj", root), done: () => { rec.stop("test"); rmSync(home, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }); } };
}

test("file mode is the default; live is an opt-in in config.json that survives the server rewriting it", () => {
  const home = tmp();
  try {
    assert.equal(R.readMode(home), "file");
    assert.equal(R.createRecorder({ home, journalRoot: join(home, "j"), timers: noTimers }).mode, "file");
    assert.equal(R.setMode("live", home).mode, "live");
    R.writeBridgeConfig({ home, bridgePath: "/b", node: "/opt/homebrew/bin/node", version: "0.9.0" });
    assert.equal(R.readMode(home), "live", "server.js rewriting config.json keeps the mode");
    assert.equal(R.setMode("file", home).mode, "file");
    assert.throws(() => R.setMode("fast", home), /file \| live/);
  } finally { rmSync(home, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }); }
});

test("a save becomes a snapshot and decisions; Premiere is asked only for the project path", async () => {
  const s = setup();
  try {
    save(s.project, {}, 60);
    s.rec.start();
    await s.rec.askPath("start");
    await s.rec.tick(); // sees the file
    await s.rec.tick(); // unchanged since: read it
    assert.equal(JR.listSnapshots(s.dir).length, 1, "the starting point");
    const ev = JR.readEvents(s.dir);
    const start = ev.find((e) => e.type === "recorder_start");
    assert.equal(start.mode, "file");
    assert.equal(start.every_s, R.FILE_DEFAULTS.lookMs / 1000);

    save(s.project, { shift: 0.5 }, 5); // Cmd+S after a trim
    await s.rec.tick();
    await s.rec.tick();
    assert.equal(JR.listSnapshots(s.dir).length, 2);
    const decisions = JR.readDecisions(s.dir);
    assert.ok(decisions.length > 0, "trims recorded");
    assert.ok(decisions.every((e) => e.source === "project"));

    const st = R.readStatus(s.home);
    assert.equal(st.mode, "file");
    assert.equal(st.project, "Reel.prproj");
    assert.equal(st.projectFrom, "extendscript");
    assert.equal(typeof st.lastParseMs, "number");
    assert.equal(st.parses, 2);
    assert.equal(st.extendScriptTimelineReads, 0);
    assert.equal(st.lastIngest.kind, "project");
    assert.ok(st.summary.decisionsToday >= decisions.length - 0);
    // the only ExtendScript sent: the path question, short wait
    assert.equal(s.calls.length, 1);
    assert.equal(s.calls[0].code, R.PATH_JSX);
    assert.equal(s.calls[0].opts.timeoutMs, R.FILE_DEFAULTS.pathTimeoutMs);
    assert.doesNotMatch(R.PATH_JSX, /sequences|videoTracks|clips/);
  } finally { s.done(); }
});

test("Premiere's auto-saves of the project are read too, and a save equal to the last one marks it verified", async () => {
  const s = setup();
  try {
    save(s.project, {}, 120);
    await s.rec.askPath("start");
    await s.rec.tick(); await s.rec.tick();
    const as = join(s.projDir, AUTOSAVE);
    mkdirSync(as);
    const d = new Date(Date.now() - 30_000);
    save(join(as, stampName("Reel", d)), { shift: 0.25 }, 30);
    save(join(as, stampName("Other", d)), { shift: 0.25 }, 30); // another open project: its own journal
    await s.rec.tick(); await s.rec.tick();
    const snaps = JR.listSnapshots(s.dir).map((f) => JR.loadSnapshot(f));
    assert.equal(snaps.length, 2);
    assert.equal(snaps[1].source, "autosave");
    assert.ok(snaps.every((x) => x.project === "Reel.prproj"));
    assert.equal(JR.listSnapshots(JR.journalDir("Other.prproj", s.root)).length, 1, "Premiere auto-saves only open projects: found and kept apart");
    // the same state saved again by hand: nothing new, but the timeline is known unchanged at that moment
    save(s.project, { shift: 0.25 }, 3);
    await s.rec.tick(); await s.rec.tick();
    assert.equal(JR.listSnapshots(s.dir).length, 2);
    assert.ok(Object.keys(readVerified(s.dir)).length, "verified mark");
  } finally { s.done(); }
});

test("an Auto-Save older than what the journal has is not diffed backwards", async () => {
  const s = setup();
  try {
    save(s.project, { shift: 0.5 }, 5);
    await s.rec.askPath("start");
    await s.rec.tick(); await s.rec.tick();
    const as = join(s.projDir, AUTOSAVE);
    mkdirSync(as);
    const old = new Date(Date.now() - 3600_000);
    save(join(as, stampName("Reel", old)), {}, 1); // written now, standing for an hour ago
    await s.rec.tick(); await s.rec.tick();
    assert.equal(JR.listSnapshots(s.dir).length, 1);
    assert.equal(R.readStatus(s.home).skippedOlder, 1);
    assert.equal(JR.readDecisions(s.dir).length, 0);
  } finally { s.done(); }
});

test("no answer to the path question: backoff, no retry storm, the project is found from its new auto-save", async () => {
  const s = setup({}, new Error("no answer in 3 s"));
  try {
    // Premiere's recent-projects list knows the project
    const prefs = join(s.home, "prefs", "26.0", "Profile-x");
    mkdirSync(prefs, { recursive: true });
    writeFileSync(join(prefs, "Adobe Premiere Pro Prefs"), `<x><BE.Prefs.MRU.Document.0>${s.project}</BE.Prefs.MRU.Document.0></x>`);
    save(s.project, {}, 3600);
    const as = join(s.projDir, AUTOSAVE);
    mkdirSync(as);
    await s.rec.askPath("start");
    assert.match(R.readStatus(s.home).lastError, /project path.*no answer/);
    assert.deepEqual(await s.rec.askPath("event:activeSequence"), { skipped: "backoff" });
    assert.equal(s.calls.length, 1);
    await s.rec.tick(); // first look: what is there now is not news
    assert.equal(R.readStatus(s.home).project, null);
    save(join(as, stampName("Reel", new Date(Date.now() - 5000))), { shift: 0.5 }, 5);
    await s.rec.tick(); // found from the auto-save; the scan sees the file
    await s.rec.tick(); // unchanged since: read it
    const st = R.readStatus(s.home);
    assert.equal(st.project, "Reel.prproj");
    assert.equal(st.projectFrom, "autosave");
    assert.ok(st.watching[0].path.endsWith("Reel.prproj"), "the project file is watched too");
    assert.ok(JR.listSnapshots(s.dir).length >= 1);
  } finally { s.done(); }
});

test("events: only an active-sequence change asks, at most once per 30 s; edits are not events in file mode", async () => {
  const s = setup();
  try {
    s.rec.changed("structure");
    s.rec.changed("project");
    await new Promise((r) => setImmediate(r));
    assert.equal(s.calls.length, 0);
    s.rec.changed("activeSequence");
    await new Promise((r) => setImmediate(r));
    assert.equal(s.calls.length, 1);
    assert.deepEqual(await s.rec.askPath("event:activeSequence"), { skipped: "too soon" });
    assert.equal(s.calls.length, 1);
    assert.equal(R.readStatus(s.home).premiereEvents, 3);
  } finally { s.done(); }
});

test("off switch: no question to Premiere, no file read, no journal", async () => {
  const s = setup();
  try {
    save(s.project, {}, 60);
    R.setOff(true, s.home);
    s.rec.start();
    assert.deepEqual(await s.rec.askPath("start"), { skipped: "off" });
    await s.rec.tick(); await s.rec.tick();
    assert.equal(s.calls.length, 0);
    assert.ok(!existsSync(s.root));
    assert.equal(R.readStatus(s.home).off, true);
  } finally { s.done(); }
});

test("serveStdio in file mode: the only eval request is the path question", async () => {
  const { PassThrough } = await import("node:stream");
  const home = tmp(), input = new PassThrough(), output = new PassThrough();
  let buf = "";
  output.on("data", (d) => { buf += d; });
  const rec = R.serveStdio({ mode: "file", input, output, home, journalRoot: join(home, "journal"), startDelayMs: 0, bases: [], listProcesses: async () => [], onEnd: () => {} });
  try {
    await new Promise((r) => setTimeout(r, 30));
    const reqs = buf.split("\n").filter(Boolean).map((l) => JSON.parse(l));
    assert.equal(reqs.length, 1);
    assert.equal(reqs[0].code, R.PATH_JSX);
    input.write(JSON.stringify({ type: "result", id: reqs[0].id, raw: "" }) + "\n"); // no saved project
    input.write(JSON.stringify({ type: "changed", kind: "structure" }) + "\n");
    await new Promise((r) => setTimeout(r, 30));
    assert.equal(buf.split("\n").filter(Boolean).length, 1, "an edit event asks nothing");
    input.end();
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(R.readStatus(home).mode, "file");
  } finally { rec.stop(); rmSync(home, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }); }
});

test("benchmark: a 2,000-clip project parses in node; the recorder reports it as lastParseMs", async (t) => {
  const s = setup();
  try {
    const t0 = performance.now();
    writeFileSync(s.project, bigProject({ clips: 2000, sequences: 4 }));
    const genMs = performance.now() - t0;
    const old = new Date(Date.now() - 60_000);
    utimesSync(s.project, old, old);
    const t1 = performance.now();
    const snap = snapshotFromProject(s.project);
    const parseMs = performance.now() - t1;
    const clips = snap.sequences.reduce((n, q) => n + [...q.video, ...q.audio].reduce((m, tr) => m + tr.clips.length, 0), 0);
    assert.equal(clips, 2000);
    await s.rec.askPath("start");
    await s.rec.tick(); await s.rec.tick();
    const st = R.readStatus(s.home);
    assert.equal(st.parses, 1);
    t.diagnostic(`2,000 clips, ${(readFileSync(s.project).length / 1e6).toFixed(1)} MB gzipped (${Math.round(genMs)} ms to generate): parse ${Math.round(parseMs)} ms direct, recorder lastParseMs ${st.lastParseMs} ms (node process, not Premiere)`);
    assert.ok(st.lastParseMs < 15_000, `parse took ${st.lastParseMs} ms`);
    assert.equal(s.calls.length, 1, "still only the path question");
  } finally { s.done(); }
});

// ---- presence and origin ------------------------------------------------------

test("bridgeKind: server.js and pk.js of the bridge, not the recorder or other servers", () => {
  assert.equal(P.bridgeKind("node /Users/x/Dev/premiere-claude-bridge/mcp-server/server.js"), "server");
  assert.equal(P.bridgeKind("/opt/homebrew/bin/node /w/mcp-server/pk.js file x.jsx"), "pk");
  assert.equal(P.bridgeKind("/Applications/Claude.app/Contents/Helpers/node /Users/x/Library/Application Support/Claude/Claude Extensions/premiere-claude-bridge/server.js"), "server");
  assert.equal(P.bridgeKind("node /w/mcp-server/recorder.js run"), null);
  assert.equal(P.bridgeKind("node /other/app/server.js"), null);
});

test("presence: watched stretches, processes seen and gone, quiet windows", () => {
  const root = tmp();
  try {
    const T = Date.parse("2026-12-03T12:00:00Z"), at = (s) => new Date(T + s * 1000);
    P.notePresence(root, [], { now: at(0), everyMs: 60_000 });
    P.notePresence(root, [], { now: at(60), everyMs: 60_000 });
    P.notePresence(root, [{ pid: 7, started: T + 100_000, kind: "server" }], { now: at(120), everyMs: 60_000 });
    P.notePresence(root, [], { now: at(180), everyMs: 60_000 });
    let p = P.readPresence(root);
    assert.equal(p.watched.length, 1);
    assert.equal(p.seen[0].gone_by, at(180).toISOString());
    assert.equal(P.bridgeQuiet(p, T + 1000, T + 59_000), true, "watched, nobody ran");
    assert.equal(P.bridgeQuiet(p, T + 1000, T + 150_000), false, "the server ran in the window");
    assert.equal(P.bridgeQuiet(p, T - 1000, T + 50_000), false, "started before the recorder watched");
    // ps failed: the watched time does not grow
    P.notePresence(root, null, { now: at(240), everyMs: 60_000 });
    p = P.readPresence(root);
    assert.equal(P.bridgeQuiet(p, T + 190_000, T + 230_000), false);
    // the recorder was away 10 minutes: a new stretch, the time between is not watched
    P.notePresence(root, [], { now: at(900), everyMs: 60_000 });
    p = P.readPresence(root);
    assert.equal(p.watched.length, 2);
    assert.equal(P.bridgeQuiet(p, T + 170_000, T + 900_000), false);
    // a registered server marker counts as running
    writeFileSync(join(root, `.ai-server-99-${T + 950_000}`), "");
    P.notePresence(root, [], { now: at(960), everyMs: 60_000 });
    assert.ok(P.readPresence(root).seen.some((x) => x.pid === 99 && x.gone_by == null));
    assert.equal(P.bridgeQuiet(null, 0, 1), false);
  } finally { rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }); }
});

test("origin: no bridge process in a watched window -> not_via_bridge / bridge_server_not_running, even before tracking", () => {
  const T = Date.parse("2026-12-03T12:00:00Z"), iso = (s) => new Date(T + s * 1000).toISOString();
  const presence = { watched: [{ from: iso(0), to: iso(3600) }], seen: [] };
  const row = { id: "e1", t: iso(600), from_t: iso(60), sequence: "S", sequenceID: "s1", type: "trim_tail", kind: "video", track: 0, name: "a", start: 0, end: 3, inPoint: 0, outPoint: 3, fromStart: 0, fromEnd: 4, fromIn: 0, fromOut: 4 };
  const [a] = attributeEvents([row], [], { since: null, presence });
  assert.deepEqual([a.origin, a.origin_reason], ["not_via_bridge", "bridge_server_not_running"]);
  // without presence: unknown, as before
  assert.deepEqual((({ origin, origin_reason }) => [origin, origin_reason])(attributeEvents([row], [], { since: null })[0]), ["unresolved", "before_tracking"]);
  // a server alive at any moment of the window: the rule does not apply
  const busy = { ...presence, seen: [{ kind: "server", pid: 1, started: iso(-100), gone_by: iso(100) }] };
  assert.equal(attributeEvents([row], [], { since: null, presence: busy })[0].origin_reason, "before_tracking");
  // the window starts before the recorder watched
  assert.equal(attributeEvents([{ ...row, from_t: iso(-60) }], [], { since: null, presence })[0].origin, "unresolved");
  // a logged pk.js call in the window: still the action log's verdict (caller unknown)
  const pkCall = { id: "a1", tool: "pk file", scope: "structure", channel: "pk_cli", t_start: iso(300), t: iso(301), ok: true, effects: null, sequence: null, sequenceID: null };
  assert.deepEqual((({ origin, origin_reason }) => [origin, origin_reason])(attributeEvents([row], [pkCall], { since: iso(-9999), presence })[0]), ["unresolved", "cli_caller_unknown"]);
});

test("record time: a file-mode recorder with presence writes bridge_server_not_running into events.origin.jsonl", async () => {
  const s = setup();
  try {
    save(s.project, {}, 60);
    await s.rec.askPath("start");
    await s.rec.tick(); await s.rec.tick();
    // pretend the recorder had been watching since before the first save
    const pf = join(s.root, P.PRESENCE_FILE), p = JSON.parse(readFileSync(pf, "utf8"));
    p.watched[0].from = new Date(Date.now() - 3600_000).toISOString();
    writeFileSync(pf, JSON.stringify(p));
    save(s.project, { shift: 0.5 }, 2);
    s.rec.state.lastLookAt = null;
    await s.rec.tick(); await s.rec.tick();
    const persisted = JR.readPersistedOrigin(s.dir);
    const rows = Object.values(persisted);
    assert.ok(rows.length > 0);
    assert.ok(rows.every((r) => r.origin === "not_via_bridge" && r.origin_reason === "bridge_server_not_running"));
    const st = R.readStatus(s.home);
    assert.equal(st.summary.byOrigin.not_via_bridge, st.summary.decisionsToday);
  } finally { s.done(); }
});

test("journalSummary works out the origin of rows an older bridge wrote without an id", () => {
  const home = tmp(), root = join(home, "j"), dir = join(root, "p");
  try {
    const T = Date.now();
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, JR.EVENTS_FILE), JSON.stringify({ t: new Date(T - 1000).toISOString(), from_t: new Date(T - 60_000).toISOString(), sequence: "S", type: "removed", kind: "audio", track: 0, name: "a", start: 0, end: 1 }) + "\n");
    writeFileSync(join(root, P.PRESENCE_FILE), JSON.stringify({ watched: [{ from: new Date(T - 3600_000).toISOString(), to: new Date(T).toISOString() }], seen: [] }));
    const sm = R.journalSummary(dir, new Date(T));
    assert.equal(sm.decisionsToday, 1);
    assert.equal(sm.byOrigin.not_via_bridge, 1, "no bridge process ran: not counted as unresolved");
    rmSync(join(root, P.PRESENCE_FILE));
    const sm2 = R.journalSummary(dir, new Date(T));
    assert.equal(sm2.byOrigin.unresolved, 1);
    assert.equal(sm2.unresolvedReasons.before_tracking, 1, "the reason is kept");
  } finally { rmSync(home, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }); }
});

test("cue sheet header: the granularity statement follows the recorder's mode", () => {
  const home = tmp(), dir = join(home, "j", "film");
  try {
    JR.observe(dir, JR.startRecorder({ kind: "cep-recorder", everySec: 60, mode: "file" }));
    const sheet = buildCueSheet(dir, {});
    assert.match(sheet.header.coverage.granularity, /^recorded at each project save \/ Premiere auto-save/);
    assert.match(toHtml(sheet), /Recording granularity<\/dt><dd>Recorded at each project save \/ Premiere auto-save/);
    assert.equal(JR.recorderMode({ recorder: "server" }), "file");
    assert.equal(JR.recorderMode({ recorder: "cep-recorder" }), "live", "a 0.9 preview row without mode was a live recorder");
    assert.match(JR.coverageMarkdown(JR.coverage(dir)), /Granularity: recorded at each project save/);
  } finally { rmSync(home, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }); }
});
