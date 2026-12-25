import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync, rmSync, existsSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as JR from "../lib/journal.js";
import * as CS from "../lib/cuesheet.js";
import { journalCueSheet } from "../lib/ops.js";
import { buildFixture, T } from "./fixtures/cuesheet-journal.js";

const tmp = () => mkdtempSync(join(tmpdir(), "cuesheet-"));
function withFixture(fn) {
  const root = tmp();
  try { return fn(buildFixture(root), root); } finally { rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }); }
}

test("timecode: 25, 24 and 29.97 non-drop", () => {
  assert.equal(CS.timecode(CS.framesAt(4.4, 25), 25), "00:00:04:10");
  assert.equal(CS.timecode(25 * 3600 + 25 * 61 + 24, 25), "01:01:01:24");
  assert.equal(CS.timecode(CS.framesAt(1.5, 24), 24), "00:00:01:12");
  assert.equal(CS.timecode(24 * 60 * 10, 24), "00:10:00:00");
  // 29.97 non-drop counts 30 frames a "second": one wall-clock minute is 1798 frames = 00:00:59:28.
  assert.equal(CS.timecode(CS.framesAt(60, 30000 / 1001), 30000 / 1001), "00:00:59:28");
  assert.equal(CS.timecode(1800, 29.97), "00:01:00:00");
  assert.equal(CS.timecode(1800, 29.97, { dropFrame: false }), "00:01:00:00");
});

test("timecode: drop-frame only when asked and only at 29.97 / 59.94", () => {
  assert.equal(CS.timecode(1800, 29.97, { dropFrame: true }), "00:01:00;02");
  assert.equal(CS.timecode(17982, 29.97, { dropFrame: true }), "00:10:00;00");
  assert.equal(CS.timecode(1800, 25, { dropFrame: true }), "00:01:12:00"); // 25 fps has no drop-frame
  assert.equal(CS.timecode(null, 25), "");
});

test("CSV quoting follows RFC 4180", () => {
  assert.equal(CS.csvField("plain"), "plain");
  assert.equal(CS.csvField('take 3, "alt".mov'), '"take 3, ""alt"".mov"');
  assert.equal(CS.csvField("two\nlines"), '"two\nlines"');
  assert.equal(CS.csvField(null), "");
  withFixture((dir) => {
    const csv = CS.toCsv(CS.buildCueSheet(dir));
    assert.ok(csv.endsWith("\r\n"));
    const lines = csv.split("\r\n").filter(Boolean);
    assert.equal(lines.length, 5); // header + 4 decisions
    assert.ok(lines[0].startsWith("Sequence,Record in,Record out"));
    assert.ok(csv.includes(',"take 3, ""alt"".mov",'));
  });
});

test("rows: record timecodes per sequence rate, track, basename, origin labels, AI details, fate, hash", () => {
  withFixture((dir) => {
    const s = CS.buildCueSheet(dir);
    const by = Object.fromEntries(s.rows.map((r) => [r.source, r]));
    const ai = by["b.mp4"];
    assert.deepEqual([ai.sequence, ai.recordIn, ai.recordOut, ai.track, ai.type], ["Main cut", "00:00:04:10", "00:00:10:00", "V1", "trim_head"]);
    assert.equal(ai.origin, "via_bridge_ai");
    assert.equal(ai.originText, "AI proposed via bridge (logged)");
    assert.deepEqual([ai.aiClient, ai.aiModel, ai.aiVersion, ai.actionIds, ai.fate], ["claude-code", "claude-opus-5-5", "2.1.0", "a_trim0001", "kept"]);
    assert.match(ai.hash, /^[0-9a-f]{64}$/);
    assert.equal(ai.t, T(8));
    const no = by['take 3, "alt".mov'];
    assert.equal(no.origin, "not_via_bridge");
    assert.equal(no.originText, "No bridge AI call recorded");
    assert.equal(no.aiClient, "");
    const tz = by["d.mp4"];
    assert.deepEqual([tz.sequence, tz.recordIn, tz.recordOut, tz.track, tz.fps], ["Teaser", "00:00:01:00", "00:00:06:00", "V2", 24]);
    const un = by["a.mp4"];
    assert.equal(un.origin, "unresolved");
    assert.equal(un.originText, "Unresolved");
    assert.equal(un.originReason, "ai_action_effect_unknown");
    assert.deepEqual(s.header.counts.byOrigin, { via_bridge_ai: 1, not_via_bridge: 2, unresolved: 1 });
    assert.deepEqual(s.header.counts.byType, { trim_head: 1, trim_tail: 2, move: 1 });
    assert.ok(!s.rows.some((r) => r.source.includes("/")));
    assert.ok(CS.buildCueSheet(dir, { fullPaths: true }).rows.every((r) => r.source.startsWith("/Volumes/Media/Film/")));
  });
});

test("filters: sequence and date range", () => {
  withFixture((dir) => {
    assert.deepEqual(CS.buildCueSheet(dir, { seq: "Teaser" }).rows.map((r) => r.source), ["d.mp4"]);
    assert.deepEqual(CS.buildCueSheet(dir, { seq: "seq-teaser" }).header.sequences, ["Teaser"]);
    const late = CS.buildCueSheet(dir, { from: T(9) });
    assert.deepEqual(late.rows.map((r) => r.source), ["a.mp4"]);
    assert.equal(late.header.period.from, T(9));
    assert.equal(CS.buildCueSheet(dir, { to: T(9) }).rows.length, 3);
  });
});

test("header: coverage windows and the gap, chain OK with head hash", () => {
  withFixture((dir) => {
    const h = CS.buildCueSheet(dir).header;
    assert.equal(h.project, "Film.prproj");
    assert.deepEqual(h.coverage.gaps.map((g) => [g.from, g.to]), [[T(2), T(8)]]);
    assert.deepEqual(h.coverage.windows.map((w) => [w.from, w.to]), [[T(1), T(2)], [T(8), T(10)]]);
    assert.equal(h.coverage.decisionsOutsideCoverage, 3);
    assert.equal(h.chain.events.status, "OK");
    assert.equal(h.chain.events.head, JR.readEvents(dir).at(-1).hash);
    const html = CS.toHtml(CS.buildCueSheet(dir));
    assert.ok(html.includes(`${T(2)} to ${T(8)}`));
  });
});

test("HTML: fixed statement, declared-tools section, signature line, no external URLs or scripts", () => {
  withFixture((dir) => {
    const html = CS.toHtml(CS.buildCueSheet(dir));
    assert.ok(html.includes("<h1>AI cue sheet - edit decision record</h1>"));
    assert.ok(html.includes(CS.STATEMENT.replace(/'/g, "&#39;")));
    assert.ok(html.includes("Other AI tools used in this production (declared by the producer, not recorded)"));
    assert.ok(html.includes("Producer (name)") && html.includes("Signature"));
    assert.ok(html.includes("take 3, &quot;alt&quot;.mov"));
    assert.ok(!/https?:\/\/|file:|\/\/[a-z]/i.test(html), "no URL");
    assert.ok(!/<script|<link|<img|@import|url\(/i.test(html), "no external assets or JS");
    assert.ok(!/certificate of|proves|certified/i.test(html.replace(CS.STATEMENT, "")));
  });
});

test("a broken chain and pre-chain lines show in the header", () => {
  withFixture((dir) => {
    const f = join(dir, JR.EVENTS_FILE);
    const ls = readFileSync(f, "utf8").split("\n").filter(Boolean);
    const i = ls.findIndex((l) => JSON.parse(l).type === "move");
    const o = JSON.parse(ls[i]); o.frames += 3; ls[i] = JSON.stringify(o);
    writeFileSync(f, ls.join("\n") + "\n");
    const s = CS.buildCueSheet(dir);
    assert.equal(s.header.chain.ok, false);
    assert.equal(s.header.chain.events.status, `broken at line ${i + 1}`);
    assert.ok(CS.toHtml(s).includes(`broken at line ${i + 1}`));
  });
  const root = tmp();
  try {
    const dir = join(root, "Old");
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, JR.EVENTS_FILE), JSON.stringify({ t: T(3), from_t: T(1), sequence: "S", type: "removed", kind: "video", track: 0, name: "x.mp4", start: 0, end: 1 }) + "\n");
    JR.appendEvents(dir, [{ t: T(4), from_t: T(3), sequence: "S", type: "added", kind: "video", track: 0, name: "y.mp4", start: 0, end: 1 }]);
    const s = CS.buildCueSheet(dir);
    assert.equal(s.header.chain.events.status, "OK");
    assert.equal(s.header.chain.events.preChain, 1);
    assert.equal(s.header.coverage.noRecorder, true);
    assert.ok(s.rows.every((r) => r.origin === "unresolved" && r.recordIn === "")); // no snapshot: rate unknown, no timecode
    const html = CS.toHtml(s);
    assert.ok(html.includes("1 pre-chain line"));
    assert.ok(html.includes("No recorder wrote coverage"));
  } finally { rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }); }
});

test("journalCueSheet writes cuesheet-<project>-<date>.csv and .html", () => {
  withFixture((dir, root) => {
    const out = join(root, "exports");
    const r = journalCueSheet({ project: "Film.prproj", root, out, now: new Date(2026, 11, 3, 12) });
    assert.equal(r.csv, join(out, "cuesheet-Film-2026-12-03.csv"));
    assert.equal(r.html, join(out, "cuesheet-Film-2026-12-03.html"));
    assert.ok(existsSync(r.csv) && existsSync(r.html));
    assert.equal(r.kind, "record");
    assert.equal(r.decisions, 4);
    assert.equal(r.gaps, 1);
    assert.throws(() => journalCueSheet({ root }), /dir or project/);
    assert.throws(() => journalCueSheet({ project: "Film.prproj", root, from: "yesterday" }), /not a date/);
  });
});
