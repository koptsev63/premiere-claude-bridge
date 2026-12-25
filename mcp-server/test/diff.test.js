import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { diffSequence, diffSnapshots, eventRows, saveSnapshot } from "../lib/journal.js";

const FPS = 25;
const clip = (name, start, end, i, o) => ({ name, path: "/m/" + name, start, end, inPoint: i, outPoint: o, duration: end - start });
const title = (start, end, i = 0, o = end - start) => ({ name: "Title", path: "", start, end, inPoint: i, outPoint: o });
const bare = (name, start, end) => ({ name, path: "/m/" + name, start, end, inPoint: null, outPoint: null });
const track = (index, clips) => ({ kind: "video", index, clipCount: clips.length, clips });
const seq = (clips, extra = {}) => ({ name: "S", sequenceID: "sid", fps: FPS, markers: 0, video: [track(0, clips)], audio: [], ...extra });
const diff = (a, b) => diffSequence(seq(a), seq(b));
const types = (evs) => evs.map((e) => e.type).sort();
const one = (evs, type, name) => { const m = evs.filter((e) => e.type === type && (!name || e.name === name)); assert.equal(m.length, 1, `${type} in ${JSON.stringify(types(evs))}`); return m[0]; };
const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, `${a} vs ${b}`);

const A = clip("a.mp4", 0, 4, 10, 14), B = clip("b.mp4", 4, 10, 20, 26), C = clip("c.mp4", 10, 13, 30, 33);
const shift = (c, d) => ({ ...c, start: c.start + d, end: c.end + d });

// ---- 1. sequences ----------------------------------------------------------

const S = (id, clips, name = "S") => seq(clips, { sequenceID: id, name });
const snaps = (a, b) => diffSnapshots({ t: "1", sequences: a }, { t: "2", sequences: b }).sequences.map((s) => [s.sequenceID, s.events.map((e) => e.type).join()]);

test("a new sequence with the name of one that still exists is added, not compared with it", () => {
  assert.deepEqual(snaps([S("1", [A, B, C])], [S("1", [A, B, C]), S("2", [A])]), [["2", "sequence_added"]]);
});

test("a sequence that came back under a new id is compared by name", () => {
  assert.deepEqual(snaps([S("1", [A, B])], [S("2", [A, B, C])]), [["2", "added"]]);
});

test("one old sequence answers for one new sequence; the closest content wins", () => {
  assert.deepEqual(snaps([S("1", [A, B, C])], [S("2", [A]), S("3", [A, B, C])]), [["2", "sequence_added"]]);
  assert.deepEqual(snaps([S("1", [A]), S("2", [A, B, C])], [S("3", [A, B, C])]), [["1", "sequence_removed"]]);
});

test("equally close candidates are not guessed: added and removed", () => {
  assert.deepEqual(snaps([S("1", [A, B]), S("2", [A, B])], [S("3", [A, B])]), [["3", "sequence_added"], ["1", "sequence_removed"], ["2", "sequence_removed"]]);
});

test("a deleted sequence is reported although another one keeps its name", () => {
  assert.deepEqual(snaps([S("1", [A]), S("2", [B])], [S("1", [A])]), [["2", "sequence_removed"]]);
});

// ---- 2. matching -----------------------------------------------------------

test("identical titles shifted together are moves", () => {
  for (const d of [1, 3, 7]) { // 3 = their own length: each lands on the next one's old place
    const old = [title(0, 3), title(3, 6), title(6, 9)];
    const evs = diff(old, old.map((c) => shift(c, d)));
    assert.deepEqual(types(evs), ["move", "move", "move"]);
    assert.ok(evs.every((e) => e.frames === d * FPS));
  }
});

test("identical clips after an insert, one of them deleted: moves and one removed", () => {
  const X = (s) => clip("x.mp4", s, s + 2, 5, 7);
  const evs = diff([A, X(4), B, X(20), X(30), C].map((c, i) => (i === 2 ? shift(c, 2) : i === 5 ? shift(c, 30) : c)),
    [A, clip("n.mp4", 4, 5, 0, 1), X(5), shift(B, 3), X(31), shift(C, 31)]);
  assert.deepEqual(types(evs), ["added", "move", "move", "move", "move", "removed"]);
  assert.equal(one(evs, "removed").start, 20);
  assert.ok(evs.filter((e) => e.type === "move").every((e) => e.frames === FPS));
});

test("one of two identical clips dragged over the other is one move", () => {
  const X = (s) => clip("x.mp4", s, s + 2, 5, 7);
  const e = one(diff([X(0), X(50), X(100)], [X(50), X(70), X(100)]), "move");
  assert.deepEqual([e.fromStart, e.start], [0, 70]);
});

test("the same track is preferred for identical clips", () => {
  const X = (s) => clip("x.mp4", s, s + 2, 5, 7);
  const s = (v1, v2) => seq([], { video: [track(0, v1), track(1, v2)] });
  assert.deepEqual(types(diffSequence(s([X(0)], [X(0)]), s([X(4)], [X(4)]))), ["move", "move"]);
});

test("a deliberate duplicate is added, whole or trimmed", () => {
  assert.deepEqual(types(diff([A, B], [A, B, shift(B, 10)])), ["added"]);
  assert.deepEqual(types(diff([A, B], [A, B, clip("b.mp4", 20, 22, 21, 23)])), ["added"]);
  assert.deepEqual(types(diff([B], [clip("b.mp4", 4, 9, 20, 25), clip("b.mp4", 20, 24, 21, 25)])), ["added", "trim_tail"]);
});

test("razor in one of two identical clips; razor with the middle taken out", () => {
  const X = (s) => clip("x.mp4", s, s + 10, 5, 15);
  const evs = diff([X(0), X(10)], [X(0), clip("x.mp4", 10, 13, 5, 8), clip("x.mp4", 13, 20, 8, 15)]);
  assert.deepEqual(types(evs), ["split"]); assert.deepEqual([evs[0].parts, evs[0].cutsAt], [2, [13]]);
  const mid = diff([X(0)], [clip("x.mp4", 0, 3, 5, 8), clip("x.mp4", 3, 6, 12, 15)]);
  assert.deepEqual(types(mid), ["split"]); assert.deepEqual(mid[0].cutsAt, [3]);
});

test("parts that leave the old source range are no split", () => {
  assert.deepEqual(types(diff([B], [clip("b.mp4", 4, 10, 20, 26), clip("b.mp4", 10, 14, 24, 28)])), ["added"]);
});

test("neighbours cut from one take keep their own clips after a big roll", () => {
  const evs = diff([clip("t.mp4", 0, 4, 0, 4), clip("t.mp4", 4, 20, 4, 20)], [clip("t.mp4", 0, 12, 0, 12), clip("t.mp4", 12, 20, 12, 20)]);
  assert.deepEqual(types(evs), ["trim_head", "trim_tail"]);
  assert.equal(one(evs, "trim_head").frames, 200); assert.equal(one(evs, "trim_tail").frames, -200);
  assert.ok(evs.every((e) => e.ripple === undefined && e.shiftFrames === undefined));
});

test("clips without in and out points: unchanged, moved, razored, resized", () => {
  assert.deepEqual(diff([bare("n", 0, 4), bare("n", 4, 8)], [bare("n", 0, 4), bare("n", 4, 8)]), []);
  assert.deepEqual(types(diff([bare("n", 0, 4), bare("n", 4, 8)], [bare("n", 2, 6), bare("n", 6, 10)])), ["move", "move"]);
  const cut = diff([bare("n", 0, 10)], [bare("n", 0, 4), bare("n", 4, 10)]);
  assert.deepEqual(types(cut), ["split"]); assert.deepEqual(cut[0].cutsAt, [4]);
  assert.deepEqual(types(diff([bare("n", 0, 10)], [bare("n", 0, 8)])), ["changed"], "which edge was trimmed is not known");
});

test("a freeze with no source length matches itself", () => {
  const F = clip("f.mp4", 0, 2, 5, 5);
  assert.deepEqual(diff([F], [F]), []);
  assert.deepEqual(types(diff([F], [shift(F, 1)])), ["move"]);
});

// ---- 3. trims by the source edges --------------------------------------------

test("ripple trim of the head is a head trim", () => {
  const evs = diff([A, B, C], [A, clip("b.mp4", 4, 9.6, 20.4, 26), shift(C, -0.4)]);
  assert.deepEqual(types(evs), ["move", "trim_head"]);
  const e = one(evs, "trim_head");
  assert.deepEqual([e.frames, e.shortened, e.ripple, e.shiftFrames, e.fromEnd, e.end], [10, true, true, undefined, 10, 9.6]);
  const longer = one(diff([A, B, C], [A, clip("b.mp4", 4, 10.4, 19.6, 26), shift(C, 0.4)]), "trim_head");
  assert.deepEqual([longer.frames, longer.shortened, longer.ripple], [-10, false, true]);
});

test("without a neighbour that moved there is no ripple", () => {
  const last = one(diff([A, B], [A, clip("b.mp4", 4, 9.6, 20.4, 26)]), "trim_head");
  assert.deepEqual([last.frames, last.ripple, last.shiftFrames], [10, undefined, undefined]);
  const lift = one(diff([A, B, C], [A, clip("b.mp4", 4, 9.6, 20, 25.6), C]), "trim_tail");
  assert.deepEqual([lift.frames, lift.shortened, lift.ripple], [10, true, undefined]);
});

test("ripple trim of the tail carries ripple", () => {
  const e = one(diff([A, B, C], [A, clip("b.mp4", 4, 9.6, 20, 25.6), shift(C, -0.4)]), "trim_tail");
  assert.deepEqual([e.frames, e.shortened, e.ripple, e.shiftFrames], [10, true, true, undefined]);
});

test("a roll is not a ripple", () => {
  const evs = diff([A, B, C], [A, clip("b.mp4", 4, 9.6, 20, 25.6), clip("c.mp4", 9.6, 13, 29.6, 33)]);
  assert.deepEqual(types(evs), ["trim_head", "trim_tail"]);
  assert.ok(evs.every((e) => e.ripple === undefined && e.shiftFrames === undefined));
});

test("trims of a clip shifted by an upstream edit name the shift", () => {
  const N = clip("n.mp4", 0, 2, 0, 2), D = clip("d.mp4", 13, 15, 0, 2);
  const run = (b, after) => diff([A, B, C, D], [N, shift(A, 2), b, shift(C, after), shift(D, after)]);
  const headRipple = one(run(clip("b.mp4", 6, 11.6, 20.4, 26), 1.6), "trim_head");
  assert.deepEqual([headRipple.frames, headRipple.ripple, headRipple.shiftFrames], [10, true, 50]);
  const headPlain = one(run(clip("b.mp4", 6.4, 12, 20.4, 26), 2), "trim_head");
  assert.deepEqual([headPlain.frames, headPlain.ripple, headPlain.shiftFrames], [10, undefined, 50]);
  const tailRipple = one(run(clip("b.mp4", 6, 11.6, 20, 25.6), 1.6), "trim_tail");
  assert.deepEqual([tailRipple.frames, tailRipple.ripple, tailRipple.shiftFrames], [10, true, 50]);
  const tailPlain = one(run(clip("b.mp4", 6, 11.6, 20, 25.6), 2), "trim_tail");
  assert.deepEqual([tailPlain.frames, tailPlain.ripple, tailPlain.shiftFrames], [10, undefined, 50]);
});

test("both edges changed: a head row and a tail row", () => {
  const evs = diff([A, B, C], [A, clip("b.mp4", 4, 9, 20.4, 25.4), shift(C, -1)]);
  const h = one(evs, "trim_head"), t = one(evs, "trim_tail");
  assert.deepEqual([h.frames, h.shortened, h.ripple, t.frames, t.shortened, t.ripple], [10, true, true, 15, true, true]);
  const lifted = diff([A, B, C], [A, clip("b.mp4", 4.4, 9.4, 20.4, 25.4), C]);
  assert.deepEqual(types(lifted), ["trim_head", "trim_tail"]);
  assert.ok(lifted.every((e) => e.ripple === undefined && e.shiftFrames === undefined));
});

test("at double speed frames are timeline frames", () => {
  const F = clip("f.mp4", 4, 10, 20, 32);
  const head = one(diff([A, F, C], [A, clip("f.mp4", 4, 9.6, 20.8, 32), shift(C, -0.4)]), "trim_head");
  assert.deepEqual([head.frames, head.shortened, head.ripple], [10, true, true]);
  const tail = one(diff([A, F, C], [A, clip("f.mp4", 4, 10.4, 20, 32.8), shift(C, 0.4)]), "trim_tail");
  assert.deepEqual([tail.frames, tail.shortened, tail.ripple], [-10, false, true]);
});

test("slip stays a slip, also when an upstream edit moved the clip", () => {
  const e = one(diff([A, B, C], [A, clip("b.mp4", 4, 10, 21, 27), C]), "slip");
  assert.deepEqual([e.frames, e.shiftFrames], [25, undefined]);
  const N = clip("n.mp4", 0, 2, 0, 2);
  const s = one(diff([A, B, C], [N, shift(A, 2), clip("b.mp4", 6, 12, 21, 27), shift(C, 2)]), "slip");
  assert.deepEqual([s.frames, s.shiftFrames], [25, 50]);
});

test("a small speed change is a speed change", () => {
  const e = one(diff([clip("l.mp4", 0, 100, 0, 100)], [clip("l.mp4", 0, 99, 0, 100)]), "speed");
  near(e.toSpeed, 1.01);
});

// ---- 4. unknown source points --------------------------------------------------

test("unknown in and out points are null in rows", () => {
  const rows = eventRows(diffSnapshots({ t: "1", sequences: [S("1", [bare("n", 0, 4), bare("gone", 9, 10)])] }, { t: "2", sequences: [S("1", [bare("n", 2, 6), bare("new", 20, 22)])] }));
  assert.deepEqual(rows.map((r) => r.type).sort(), ["added", "move", "removed"]);
  for (const r of rows) { assert.equal(r.inPoint, null); assert.equal(r.outPoint, null); }
  const m = rows.find((r) => r.type === "move");
  assert.equal(m.fromIn, null); assert.equal(m.fromOut, null);
  assert.ok(!JSON.stringify(rows).includes('""'));
});

test("the content hash of stored snapshots stays the same, unknown points included", () => {
  const dir = mkdtempSync(join(tmpdir(), "diff-"));
  try {
    const r = saveSnapshot(dir, { t: "2026-11-02T10:00:00Z", project: "x.prproj", sequences: [S("1", [A, bare("n", 4, 6.12345)])] });
    assert.equal(r.hash, "1b90b435a736e6cc");
  } finally { rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }); }
});

// ---- 5. size -------------------------------------------------------------------

test("3000 clips against 3000 shifted ones: every one a move, in reasonable time", () => {
  const many = (d) => Array.from({ length: 3000 }, (_, i) => clip(`t${i % 40}.mp4`, i * 2 + d, i * 2 + 2 + d, (i % 700) * 3, (i % 700) * 3 + 2));
  const t0 = performance.now();
  const evs = diff(many(0), many(1.2));
  assert.equal(evs.length, 3000); assert.ok(evs.every((e) => e.type === "move" && e.frames === 30));
  assert.ok(performance.now() - t0 < 3000);
});

// ---- the real speed (measured in Premiere 26.0.2) ----------------------------
const oneClip = (c) => ({ t: "2026-12-24T10:00:00.000Z", project: "F.prproj", sequences: [{ name: "S", sequenceID: "s", fps: 25, video: [{ kind: "video", index: 0, clips: [{ name: "a.mov", path: "/a.mov", start: 12, end: 15, inPoint: 4, outPoint: 7, ...c }] }], audio: [] }] });
const only = (a, b) => diffSnapshots(oneClip(a), oneClip(b)).sequences.flatMap((s) => s.events);

test("a script moves a clip's end and Premiere leaves the out point: a tail trim, not a speed change", () => {
  const [e, ...rest] = only({ speed: 1 }, { speed: 1, end: 14.6, outPoint: 6.6 }); // both readers settle the out point
  assert.equal(rest.length, 0);
  assert.equal(e.type, "trim_tail");
  assert.equal(e.frames, 10);
  assert.deepEqual(only({ speed: 2, inPoint: 4, outPoint: 10 }, { speed: 2, inPoint: 4, outPoint: 8, end: 14 }).map((x) => [x.type, x.frames]), [["trim_tail", 25]], "a trim of a fast clip is a trim");
});

test("a real speed change is seen though the length stays the same", () => {
  const [e] = only({ speed: 1 }, { speed: 2, outPoint: 10 });
  assert.equal(e.type, "speed");
  assert.equal(e.fromSpeed, 1); assert.equal(e.toSpeed, 2);
  const dir = mkdtempSync(join(tmpdir(), "speed-"));
  assert.equal(saveSnapshot(dir, oneClip({ speed: 1 })).saved, true);
  assert.equal(saveSnapshot(dir, { ...oneClip({ speed: 2 }), t: "2026-12-24T10:01:00.000Z" }).saved, true);
});

test("the first save that carries the speed is not a change, and speed 1 keeps the old hash", () => {
  assert.deepEqual(only({}, { speed: 2 }), []);
  assert.deepEqual(only({ end: 14.6 }, { speed: 1, end: 14.6, outPoint: 6.6 }), [], "an out point an older version read as Premiere left it");
  const dir = mkdtempSync(join(tmpdir(), "speed-"));
  saveSnapshot(dir, oneClip({}));
  assert.equal(saveSnapshot(dir, { ...oneClip({ speed: 1 }), t: "2026-12-24T10:01:00.000Z" }).saved, false);
});
