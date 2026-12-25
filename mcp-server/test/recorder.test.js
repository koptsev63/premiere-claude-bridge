// The headless recorder (0.9): lib/recorder.js with the ExtendScript call
// mocked, the stdio protocol, the CEP helpers (cep-extension/js/locate.js) and
// the manifest. Premiere itself is not here: see docs/install.md for the live test.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, readFileSync, existsSync, writeFileSync, mkdirSync, symlinkSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { PassThrough } from "node:stream";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import * as R from "../lib/recorder.js";
import * as JR from "../lib/journal.js";
import { readVerified } from "../lib/origin.js";

const here = dirname(fileURLToPath(import.meta.url));
const repo = join(here, "..", "..");
const require = createRequire(import.meta.url);
const L = require(join(repo, "cep-extension", "js", "locate.js"));

const tmp = () => mkdtempSync(join(tmpdir(), "rec-"));

function snap(project, clips) {
  return {
    project, projectPath: "/p/" + project, activeSequence: "S",
    sequences: [{ name: "S", sequenceID: "s1", fps: 25, markers: 0, video: [{ kind: "video", index: 0, clipCount: clips.length, clips }], audio: [] }],
  };
}
const clip = (name, start, end, i, o) => ({ name, path: "/m/" + name, start, end, inPoint: i, outPoint: o });
const A = snap("film.prproj", [clip("a.mp4", 0, 4, 0, 4), clip("b.mp4", 4, 8, 0, 4)]);
const B = snap("film.prproj", [clip("a.mp4", 0, 3, 0, 3), clip("b.mp4", 3, 7, 0, 4)]); // a tail trim, b moved

function fakeTimers() {
  let q = [], id = 0;
  return {
    setTimeout(fn, ms) { const t = { id: ++id, fn, ms }; q.push(t); return t; },
    clearTimeout(t) { q = q.filter((x) => x !== t); },
    pending: () => q.map((t) => t.ms),
    // fire the earliest timer
    async fire() { if (!q.length) return false; q.sort((a, b) => a.ms - b.ms); const t = q.shift(); t.fn(); await new Promise((r) => setImmediate(r)); return true; },
    clear() { q = []; },
  };
}

function setup(answers, over = {}) {
  const home = tmp(), root = join(home, "journal"), timers = fakeTimers(), calls = [];
  let i = 0;
  const evalJsx = async (code, opts) => {
    calls.push({ code, opts });
    const a = typeof answers === "function" ? answers(i) : answers[Math.min(i, answers.length - 1)];
    i++;
    if (a instanceof Error) throw a;
    return typeof a === "string" ? a : JSON.stringify(a);
  };
  const rec = R.createRecorder({ mode: "live", evalJsx, home, journalRoot: root, timers, startDelayMs: 0, listProcesses: async () => [], ...over });
  return { home, root, timers, calls, rec, done: () => { rec.stop("test"); rmSync(home, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }); } };
}

test("readJsx: one wrapped, time-bounded snapshot that returns noProject without a saved project", () => {
  const code = R.readJsx({ limitMs: 3000 });
  assert.match(code, /^\(function\(\)\{ try \{/);
  assert.match(code, /new Date\(\)\.getTime\(\) \+ 3000/);
  for (const project of [null, { path: "" }]) {
    const out = vm.runInNewContext(code, { app: { project } });
    assert.deepEqual(JSON.parse(out), { noProject: true });
  }
});

test("start: first look writes recorder_start, a snapshot and the status; unchanged looks save nothing", async () => {
  const s = setup([A, A]);
  try {
    s.rec.start();
    await s.timers.fire();
    const dir = JR.journalDir("film.prproj", s.root);
    const ev = JR.readEvents(dir);
    assert.equal(ev.filter((e) => e.type === "recorder_start").length, 1);
    assert.equal(ev[0].recorder, R.RECORDER_KIND);
    assert.equal(JR.listSnapshots(dir).length, 1);
    const st = R.readStatus(s.home);
    assert.equal(st.project, "film.prproj");
    assert.equal(st.dir, dir);
    assert.ok(st.aliveAt && st.lastLookAt);
    assert.equal(st.summary.decisionsToday, 0);
    assert.equal(st.summary.chain.ok, true);
    assert.equal(s.calls[0].opts.timeoutMs, R.DEFAULTS.limitMs + 30_000);
    // safety poll scheduled at 60 s
    assert.deepEqual(s.timers.pending(), [R.DEFAULTS.pollMs]);
    await s.timers.fire();
    assert.equal(JR.listSnapshots(dir).length, 1, "same timeline: no new snapshot");
    assert.equal(R.readStatus(s.home).skippedUnchanged, 1);
    assert.equal(JR.readEvents(dir).filter((e) => e.type === "recorder_start").length, 1, "one recorder_start per session");
    assert.ok(Object.keys(readVerified(dir)).length, "an unchanged live read marks the snapshot verified");
  } finally { s.done(); }
});

test("a change becomes decisions with origin, counted for today in the status", async () => {
  const s = setup([A, B]);
  try {
    s.rec.start();
    await s.timers.fire();
    await s.rec.tick("test");
    const dir = JR.journalDir("film.prproj", s.root);
    const st = R.readStatus(s.home);
    assert.ok(st.events >= 2, `events ${st.events}`);
    assert.equal(st.summary.decisionsToday, JR.readDecisions(dir).length);
    const o = st.summary.byOrigin;
    assert.equal(o.via_bridge_ai + o.not_via_bridge + o.unresolved, st.summary.decisionsToday);
    assert.equal(st.summary.chain.ok, true);
    assert.ok(JR.readDecisions(dir).every((e) => e.source === "recorder"));
  } finally { s.done(); }
});

test("off switch: recorder-off present = no read at all", async () => {
  const s = setup([A]);
  try {
    R.setOff(true, s.home);
    s.rec.start();
    await s.timers.fire();
    assert.equal(s.calls.length, 0);
    const st = R.readStatus(s.home);
    assert.equal(st.off, true);
    assert.ok(!existsSync(s.root));
    assert.equal(R.setOff(false, s.home), false);
    await s.timers.fire();
    assert.equal(s.calls.length, 1, "back on at the next poll");
  } finally { s.done(); }
});

test("no saved project: nothing written to the journal", async () => {
  const s = setup([{ noProject: true }]);
  try {
    s.rec.start();
    await s.timers.fire();
    assert.ok(!existsSync(s.root));
    assert.equal(R.readStatus(s.home).project, null);
  } finally { s.done(); }
});

test("over the limit or slow: nothing saved, the poll backs off, the error goes to recorder.log once", async () => {
  const s = setup([{ error: "snapshot over the limit", complete: false, rows: 900 }]);
  try {
    s.rec.start();
    await s.timers.fire();
    await s.timers.fire();
    assert.equal(s.rec.pollMs, R.DEFAULTS.maxPollMs);
    assert.ok(!existsSync(s.root));
    const st = R.readStatus(s.home);
    assert.match(st.lastError, /too big/);
    const log = readFileSync(join(s.home, R.LOG_FILE), "utf8");
    assert.equal(log.split("\n").filter((l) => l.includes("error:")).length, 1, "a repeated error is logged once");
  } finally { s.done(); }
  const slow = setup([A], { slowMs: -1 });
  try {
    slow.rec.start();
    await slow.timers.fire();
    assert.equal(slow.rec.pollMs, 2 * R.DEFAULTS.pollMs);
  } finally { slow.done(); }
});

test("no answer from Premiere: logged, nothing thrown, poll continues", async () => {
  const s = setup([new Error("no answer in 33 s")]);
  try {
    s.rec.start();
    await s.timers.fire();
    assert.match(R.readStatus(s.home).lastError, /no answer/);
    assert.equal(s.timers.pending().length, 1);
  } finally { s.done(); }
});

test("events are debounced into one read; a read is forced after maxWaitMs", async () => {
  let t = 0;
  const s = setup([A], { now: () => new Date(Date.UTC(2026, 11, 3, 12) + t) });
  try {
    s.rec.changed("project"); s.rec.changed("structure"); s.rec.changed("project");
    assert.deepEqual(s.timers.pending(), [R.DEFAULTS.debounceMs], "one pending read");
    await s.timers.fire();
    assert.equal(s.calls.length, 1);
    s.timers.clear();
    s.rec.changed("a");
    t = R.DEFAULTS.maxWaitMs - 1000;
    s.rec.changed("b");
    assert.deepEqual(s.timers.pending(), [1000], "capped by maxWaitMs since the first change");
  } finally { s.done(); }
});

test("serveStdio: eval requests out, results and change events in; stdin end stops it", async () => {
  const home = tmp(), input = new PassThrough(), output = new PassThrough();
  let ended = false, buf = "";
  output.on("data", (d) => { buf += d; });
  const rec = R.serveStdio({ mode: "live", input, output, home, journalRoot: join(home, "journal"), startDelayMs: 0, listProcesses: async () => [], onEnd: () => { ended = true; } });
  try {
    await new Promise((r) => setTimeout(r, 20));
    const req = JSON.parse(buf.split("\n")[0]);
    assert.equal(req.type, "eval");
    assert.match(req.code, /noProject/);
    input.write(JSON.stringify({ type: "result", id: req.id, raw: JSON.stringify(A) }) + "\n");
    await new Promise((r) => setTimeout(r, 50));
    assert.equal(R.readStatus(home).project, "film.prproj");
    input.write("not json\n" + JSON.stringify({ type: "changed", kind: "project" }) + "\n");
    await new Promise((r) => setTimeout(r, 20));
    input.end();
    await new Promise((r) => setTimeout(r, 20));
    assert.ok(ended);
    const st = R.readStatus(home);
    assert.equal(st.aliveAt, null);
    assert.ok(st.stoppedAt);
    assert.match(readFileSync(join(home, R.LOG_FILE), "utf8"), /recorder stop \(stdin closed\)/);
  } finally { rec.stop(); rmSync(home, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }); }
});

test("writeBridgeConfig keeps only a real node binary", () => {
  const home = tmp();
  try {
    let c = R.writeBridgeConfig({ home, bridgePath: "/b", node: "/opt/homebrew/bin/node", version: "0.9.0" });
    assert.equal(c.node, "/opt/homebrew/bin/node");
    c = R.writeBridgeConfig({ home, bridgePath: "/b2", node: "/Applications/Claude.app/Contents/MacOS/Claude", version: "0.9.0" });
    assert.equal(c.node, "/opt/homebrew/bin/node", "an Electron binary does not replace a known node");
    assert.equal(JSON.parse(readFileSync(join(home, R.CONFIG_FILE), "utf8")).bridgePath, "/b2");
  } finally { rmSync(home, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }); }
});

test("locate.js: light, off switch, bridge from config or the symlinked extension", () => {
  const now = Date.parse("2026-12-03T12:00:00Z"), ago = (s) => new Date(now - s * 1000).toISOString();
  assert.equal(L.lightState({ aliveAt: ago(30), lastLookAt: ago(60), project: "p", pollMs: 60000 }, now, false).color, "green");
  assert.match(L.lightState({ aliveAt: ago(30), lastLookAt: ago(60), project: "p" }, now, false).text, /last recorded \d\d:\d\d/);
  assert.equal(L.lightState({ aliveAt: ago(30), lastLookAt: ago(200), project: "p" }, now, false).color, "grey");
  assert.equal(L.lightState({ aliveAt: ago(400), lastLookAt: ago(60), project: "p" }, now, false).color, "grey");
  assert.equal(L.lightState({ aliveAt: ago(400), lastLookAt: ago(60), project: "p", pollMs: 300000 }, now, false).color, "green", "a backed-off poll still counts as alive");
  assert.equal(L.lightState(null, now, false).color, "grey");
  assert.match(L.lightState({ aliveAt: ago(30), lastLookAt: ago(60) }, now, true).text, /^Recorder off/);

  const home = realpathSync(tmp());
  try {
    assert.equal(L.isOff(home), false);
    assert.equal(L.setOff(true, home), true);
    assert.equal(R.isOff(home), true, "the panel's flag is the recorder's flag");
    assert.equal(L.setOff(false, home), false);
    // a clone with cep-extension symlinked into CEP's extensions folder
    const clone = join(home, "clone"), ext = join(home, "extensions", "com.koptsev.claude-bridge");
    mkdirSync(join(clone, "mcp-server", "lib"), { recursive: true });
    mkdirSync(join(clone, "cep-extension"), { recursive: true });
    mkdirSync(dirname(ext), { recursive: true });
    writeFileSync(join(clone, "mcp-server", "recorder.js"), "");
    writeFileSync(join(clone, "mcp-server", "lib", "recorder.js"), "");
    symlinkSync(join(clone, "cep-extension"), ext, "junction"); // Windows: no administrator rights needed; elsewhere ignored
    assert.equal(L.findBridge(ext, {}), join(clone, "mcp-server"));
    assert.equal(L.findBridge("/nowhere", { bridgePath: join(clone, "mcp-server") }), join(clone, "mcp-server"));
    assert.equal(L.findBridge("/nowhere", { bridgePath: "/also/nowhere" }), null);
    assert.equal(L.EVENT_TYPE, R.EVENT_TYPE);
  } finally { rmSync(home, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }); }
});

test("manifest: the recorder is a second, invisible extension that starts with Premiere", () => {
  const xml = readFileSync(join(repo, "cep-extension", "CSXS", "manifest.xml"), "utf8");
  assert.match(xml, /<Extension Id="com\.koptsev\.claude-bridge\.panel"/);
  assert.match(xml, /<Extension Id="com\.koptsev\.claude-bridge\.recorder" Version=/);
  const rec = xml.slice(xml.indexOf('<Extension Id="com.koptsev.claude-bridge.recorder">'));
  assert.match(rec, /<MainPath>\.\/recorder\.html<\/MainPath>/);
  assert.match(rec, /<AutoVisible>false<\/AutoVisible>/);
  assert.match(rec, /<Event>com\.adobe\.csxs\.events\.ApplicationActivate<\/Event>/);
  assert.match(rec, /--enable-nodejs/);
  assert.doesNotMatch(rec, /<Menu>/, "no Window > Extensions entry");
  for (const f of ["recorder.html", "js/recorder-cep.js", "js/locate.js", "jsx/recorder.jsx"]) assert.ok(existsSync(join(repo, "cep-extension", f)), f);
  const jsx = readFileSync(join(repo, "cep-extension", "jsx", "recorder.jsx"), "utf8");
  for (const e of ["onProjectChanged", "onActiveSequenceChanged", "onActiveSequenceStructureChanged"]) {
    assert.match(jsx, new RegExp(`app\\.bind\\("${e}"`));
    assert.doesNotMatch(readFileSync(join(repo, "cep-extension", "jsx", "host.jsx"), "utf8"), new RegExp(e), `host.jsx must not bind ${e}`);
  }
  assert.ok(jsx.includes(R.EVENT_TYPE));
});

test("journalSummary counts only today's decisions", () => {
  const home = tmp(), dir = join(home, "j", "p");
  try {
    JR.appendEvents(dir, [
      { type: "recorder_start", kind: "coverage", t: "2026-12-03T09:00:00Z" },
      { type: "trim_tail", kind: "video", t: "2026-12-03T10:00:00Z" },
      { type: "move", kind: "video", t: "2026-12-01T10:00:00Z" },
    ]);
    const sm = R.journalSummary(dir, new Date("2026-12-03T12:00:00Z"));
    assert.equal(sm.decisionsToday, 1);
    assert.equal(sm.byOrigin.unresolved, 1, "no recorded origin counts as unresolved");
    assert.equal(sm.chain.ok, true);
    assert.equal(R.journalSummary(join(home, "none")).decisionsToday, 0);
  } finally { rmSync(home, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }); }
});
