import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync, appendFileSync, existsSync, rmSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as JR from "../lib/journal.js";
import * as O from "../lib/origin.js";
import * as S from "../lib/share.js";
import { appendChained, canonical, lineHash } from "../lib/chain.js";
import { journalVerify } from "../lib/ops.js";

const clip = (name, start, end, i, o) => ({ name, path: "/m/" + name, start, end, inPoint: i, outPoint: o, duration: end - start });
const seq = (clips) => ({ name: "S", sequenceID: "sid", fps: 25, width: 1920, height: 1080, markers: 0, end: 20, video: [{ kind: "video", index: 0, clipCount: clips.length, clips }], audio: [] });
const snap = (t, clips) => ({ t, project: "Film.prproj", sequences: [seq(clips)] });
const T = (m, s = 0) => `2026-11-22T10:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}.000Z`;
const A = clip("a.mp4", 0, 4, 10, 14), B = clip("b.mp4", 4, 10, 20, 26), C = clip("c.mp4", 10, 13, 30, 33);
const tmp = () => mkdtempSync(join(tmpdir(), "chain-"));
const lines = (f) => readFileSync(f, "utf8").split("\n").filter(Boolean);
const write = (f, ls) => writeFileSync(f, ls.join("\n") + "\n");

// Four recorded snapshots: three diffs, one decision each.
function journal(root) {
  const dir = join(root, "Film");
  JR.record(dir, snap(T(1), [A, B, C]), {}, { recorder: null });
  JR.record(dir, snap(T(2), [A, clip("b.mp4", 4.4, 10, 20.4, 26), C]), {}, { recorder: null });
  JR.record(dir, snap(T(3), [A, clip("b.mp4", 4.4, 10, 20.4, 26), clip("c.mp4", 10, 12, 30, 32)]), {}, { recorder: null });
  JR.record(dir, snap(T(4), [clip("a.mp4", 0, 3, 10, 13), clip("b.mp4", 4.4, 10, 20.4, 26), clip("c.mp4", 10, 12, 30, 32)]), {}, { recorder: null });
  return dir;
}

test("canonical JSON does not depend on key order", () => {
  assert.equal(canonical({ b: 1, a: { d: [1, { y: 2, x: 1 }], c: null } }), canonical({ a: { c: null, d: [1, { x: 1, y: 2 }] }, b: 1 }));
});

test("intact chain: every new line has an id, prev_hash and hash; verify says ok", () => {
  const root = tmp();
  try {
    const dir = journal(root);
    const ev = JR.readEvents(dir);
    assert.equal(ev.length, 3);
    for (const e of ev) { assert.match(e.id, /^[0-9a-f-]{36}$/); assert.match(e.hash, /^[0-9a-f]{64}$/); assert.match(e.prev_hash, /^[0-9a-f]{64}$/); }
    assert.equal(ev[1].prev_hash, ev[0].hash);
    const v = JR.verify(dir);
    assert.equal(v.ok, true);
    assert.deepEqual({ lines: v.events.lines, chained: v.events.chained, preChain: v.events.preChain, broken: v.events.firstBroken, head: v.events.head }, { lines: 3, chained: 3, preChain: 0, broken: null, head: "ok" });
    assert.equal(v.origin.ok, true);
    assert.equal(v.origin.chained, 3);
  } finally { rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }); }
});

test("an edited line is found, at its own line number", () => {
  const root = tmp();
  try {
    const dir = journal(root), f = join(dir, JR.EVENTS_FILE);
    const ls = lines(f);
    const o = JSON.parse(ls[1]); o.frames = (o.frames || 0) + 5; ls[1] = JSON.stringify(o);
    write(f, ls);
    const v = JR.verify(dir);
    assert.equal(v.ok, false);
    assert.equal(v.events.firstBroken.line, 2);
    assert.match(v.events.firstBroken.reason, /changed/);
  } finally { rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }); }
});

test("an edit with its hash recomputed is found at the next line", () => {
  const root = tmp();
  try {
    const dir = journal(root), f = join(dir, JR.EVENTS_FILE);
    const ls = lines(f);
    const o = JSON.parse(ls[0]); o.frames = 99;
    const { hash, prev_hash, ...body } = o;
    ls[0] = JSON.stringify({ ...body, prev_hash, hash: lineHash(prev_hash, body) });
    write(f, ls);
    assert.equal(JR.verify(dir).events.firstBroken.line, 2);
  } finally { rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }); }
});

test("a deleted line is found: in the middle by the next line, at the end by the head", () => {
  const root = tmp();
  try {
    const dir = journal(root), f = join(dir, JR.EVENTS_FILE);
    const ls = lines(f);
    write(f, [ls[0], ls[2]]);
    let v = JR.verify(dir);
    assert.equal(v.ok, false);
    assert.equal(v.events.firstBroken.line, 2);
    assert.match(v.events.firstBroken.reason, /removed/);
    write(f, [ls[0], ls[1]]);
    v = JR.verify(dir);
    assert.equal(v.ok, false);
    assert.equal(v.events.head, "mismatch");
  } finally { rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }); }
});

test("lines from before 0.9 are a pre-chain segment, and are covered by the first chained line", () => {
  const root = tmp();
  try {
    const dir = join(root, "Film"), f = join(dir, JR.EVENTS_FILE);
    mkdirSync(dir, { recursive: true });
    const old = [JSON.stringify({ t: T(0), type: "move", kind: "video", frames: 3 }), JSON.stringify({ t: T(0, 30), type: "split", kind: "video" })];
    write(f, old);
    JR.appendEvents(dir, [{ t: T(1), type: "move", kind: "video", frames: 4 }]);
    let v = JR.verify(dir);
    assert.equal(v.ok, true);
    assert.equal(v.events.preChain, 2);
    assert.equal(v.events.chained, 1);
    // an older bridge running next to this one appends a line without a hash: allowed, counted
    appendFileSync(f, JSON.stringify({ t: T(2), type: "move", kind: "video", frames: 1 }) + "\n");
    JR.appendEvents(dir, [{ t: T(3), type: "move", kind: "video", frames: 2 }]);
    v = JR.verify(dir);
    assert.equal(v.ok, true);
    assert.equal(v.events.unchainedAfterStart, 1);
    // but changing a pre-chain line, or removing the unchained one, shows
    const ls = lines(f);
    write(f, [old[0].replace('"frames":3', '"frames":30'), ...ls.slice(1)]);
    v = JR.verify(dir);
    assert.equal(v.events.firstBroken.line, 3);
    assert.match(v.events.firstBroken.reason, /before the chain/);
    write(f, [...ls.slice(0, 3), ...ls.slice(4)]);
    assert.equal(JR.verify(dir).events.firstBroken.line, 4);
  } finally { rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }); }
});

test("journal verify for every journal under the root", () => {
  const root = tmp();
  try {
    journal(root);
    const r = journalVerify({ root });
    assert.equal(r.ok, true);
    assert.equal(r.journals.length, 1);
    assert.equal(journalVerify({ root, project: "Film.prproj" }).events.chained, 3);
  } finally { rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }); }
});

test("origin is kept at record time in a sidecar, keyed by event id, never in events.jsonl", () => {
  const root = tmp();
  try {
    O.markTrackingStarted(root, new Date(T(0)));
    const dir = journal(root);
    const ev = JR.readEvents(dir);
    for (const e of ev) for (const k of ["origin", "origin_reason", "action_ids"]) assert.ok(!(k in e), `${k} in events.jsonl`);
    const kept = JR.readPersistedOrigin(dir);
    assert.deepEqual(Object.keys(kept).sort(), ev.map((e) => e.id).sort());
    for (const e of ev) assert.equal(kept[e.id].origin, "not_via_bridge");
    const r = JR.report(dir);
    assert.deepEqual(r.origin.attributed, { atRecordTime: 3, atReportTime: 0 });
    assert.equal(r.origin.counts.not_via_bridge, 3);
  } finally { rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }); }
});

test("the report uses the origin as recorded, and works out events from before 0.9", () => {
  const root = tmp();
  try {
    O.markTrackingStarted(root, new Date(T(0)));
    const dir = journal(root);
    const ev = JR.readEvents(dir);
    // a sidecar line saying the second edit came through the bridge wins over what would be worked out now
    appendChained(join(dir, JR.ORIGIN_FILE), [{ event_id: ev[1].id, t: ev[1].t, origin: "via_bridge_ai", origin_reason: null, action_ids: ["x1"] }]);
    // a line from before 0.9: no id, worked out when the report is read
    appendFileSync(join(dir, JR.EVENTS_FILE), JSON.stringify({ t: T(5), from_t: T(4), sequence: "S", sequenceID: "sid", type: "move", kind: "video", track: 0, name: "a.mp4", path: "/m/a.mp4", start: 1, end: 4, inPoint: 10, outPoint: 13, fromStart: 0, fromEnd: 3, fromIn: 10, fromOut: 13, frames: 25 }) + "\n");
    const r = JR.report(dir);
    assert.deepEqual(r.origin.attributed, { atRecordTime: 3, atReportTime: 1 });
    assert.equal(r.origin.counts.via_bridge_ai, 1);
    assert.equal(r.origin.counts.not_via_bridge, 3);
  } finally { rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }); }
});

test("share: no origin, no event id, no hash chain and no coverage markers leave, even with the sidecar there", () => {
  const root = tmp();
  try {
    O.markTrackingStarted(root, new Date(T(0)));
    const dir = join(root, "Film");
    const rec = JR.startRecorder({ kind: "server", everySec: 60, now: new Date(T(0)) });
    JR.record(dir, snap(T(1), [A, B, C]), {}, { recorder: rec, now: () => new Date(T(1)) });
    JR.record(dir, snap(T(30), [A, clip("b.mp4", 4.4, 10, 20.4, 26), C]), {}, { recorder: rec, now: () => new Date(T(30)) });
    assert.ok(existsSync(join(dir, JR.ORIGIN_FILE)));
    const all = JR.readEvents(dir);
    assert.deepEqual(all.map((e) => e.type), ["recorder_start", "coverage_gap", "trim_head"]);
    const state = { installId: "i", salt: "s", sharingSince: T(0), sent: {} };
    const { items, marks } = S.collect(state, { root });
    const decisions = items.filter((i) => i.item === "decision");
    assert.equal(decisions.length, 1);
    assert.equal(decisions[0].type, "trim_head");
    assert.equal(marks.Film.lines, 3, "markers still count as lines read");
    const wire = JSON.stringify(items);
    for (const k of [...O.LOCAL_ONLY_KEYS, "id", "prev_hash", "hash", "event_id", "session", "recorder_start", "coverage_gap"]) assert.ok(!wire.includes(`"${k}"`), `${k} must not leave`);
    for (const k of ["via_bridge", "not_via_bridge", "unresolved"]) assert.ok(!wire.includes(k), k);
    assert.ok(!wire.includes(all[2].id) && !wire.includes(all[2].hash));
  } finally { rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }); }
});

test("coverage: recorder_start once per recorder, a gap after more than twice the interval, windows in the report", () => {
  const root = tmp();
  try {
    const dir = join(root, "Film");
    const r1 = JR.startRecorder({ kind: "server", everySec: 60, now: new Date(T(0)) });
    const at = (m) => ({ recorder: r1, now: () => new Date(T(m)) });
    JR.record(dir, snap(T(1), [A, B, C]), {}, at(1));
    JR.record(dir, snap(T(2), [A, B, C]), {}, at(2)); // unchanged: still a look
    JR.record(dir, snap(T(4), [A, B, C]), {}, at(4)); // 2 min = twice the interval: not a gap
    assert.deepEqual(JR.readEvents(dir).map((e) => e.type), ["recorder_start"]);
    JR.record(dir, snap(T(9), [A, clip("b.mp4", 4.4, 10, 20.4, 26), C]), {}, at(9)); // 5 min: a gap
    // a restart: a new recorder writes its own start
    const r2 = JR.startRecorder({ kind: "watch", everySec: 120, now: new Date(T(20)) });
    JR.record(dir, snap(T(21), [A, clip("b.mp4", 4.4, 10, 20.4, 26), C]), {}, { recorder: r2, now: () => new Date(T(21)) });
    JR.record(dir, snap(T(22), [A, clip("b.mp4", 4.4, 10, 20.4, 26), C]), {}, { recorder: null }); // a one-off is not a recorder
    const ev = JR.readEvents(dir);
    assert.deepEqual(ev.map((e) => e.type), ["recorder_start", "coverage_gap", "trim_head", "recorder_start", "coverage_gap"]);
    assert.deepEqual([ev[1].from, ev[1].to, ev[1].expected_every_s], [T(4), T(9), 60]);
    assert.deepEqual([ev[4].from, ev[4].to, ev[4].expected_every_s], [T(9), T(21), 120]);
    const r = JR.report(dir);
    assert.equal(r.hand.events, 1, "markers are not decisions");
    assert.equal(r.coverage.since, T(0));
    assert.equal(r.coverage.lastSeen, T(21));
    assert.deepEqual(r.coverage.windows, [{ from: T(0), to: T(4) }, { from: T(9), to: T(9) }, { from: T(21), to: T(21) }]);
    assert.equal(r.coverage.gaps.length, 2);
    assert.equal(r.coverage.decisionsOutsideCoverage, 1, "the trim's window (1..9) crosses the first gap");
    assert.match(JR.reportMarkdown(r), /## Coverage[\s\S]*gap: /);
    assert.equal(JR.verify(dir).ok, true);
  } finally { rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }); }
});

test("coverage: a journal that no recorder wrote to says so", () => {
  const root = tmp();
  try {
    const dir = journal(root);
    const r = JR.report(dir);
    assert.equal(r.coverage.since, null);
    assert.deepEqual(r.coverage.windows, []);
    assert.match(JR.reportMarkdown(r), /No recorder has written/);
  } finally { rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }); }
});
