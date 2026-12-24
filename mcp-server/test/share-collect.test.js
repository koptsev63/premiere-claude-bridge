// What exactly goes: after an exclusion, with the origin mark, shapes, the ripple row.
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, readFileSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import * as S from "../lib/share.js";
import * as JR from "../lib/journal.js";

const EMPTY = mkdtempSync(join(tmpdir(), "share-none-"));
process.env.PREMIERE_PREFS_DIR = EMPTY;
process.env.RESOLVE_PREFS_DIR = EMPTY;

const T0 = Date.UTC(2026, 11, 20, 10);
const at = (min, ms = 0) => new Date(T0 + min * 60000 + ms).toISOString();
const row = (min, extra = {}) => ({ id: "e" + min, t: at(min), from: at(min - 1), sequence: "Main cut", sequenceID: "sid", type: "slip", kind: "video", track: 0, name: "a.mov", start: 1, end: 2, frames: min, from_t: at(min - 1), ...extra });
const base = { consent: true, installId: "i", salt: "salt", sharingSince: at(-60), sent: {} };
const h = S.hashWith("salt");

function journal(rows, { origins = [], snapshot = null, project = "Film" } = {}) {
  const root = mkdtempSync(join(tmpdir(), "share-journal-")), dir = join(root, project);
  mkdirSync(join(dir, "snapshots"), { recursive: true });
  writeFileSync(join(dir, JR.EVENTS_FILE), rows.map((r) => JSON.stringify(r)).join("\n") + (rows.length ? "\n" : ""));
  if (origins.length) writeFileSync(join(dir, JR.ORIGIN_FILE), origins.map(([event_id, origin]) => JSON.stringify({ event_id, origin })).join("\n") + "\n");
  if (snapshot) writeFileSync(join(dir, "snapshots", JR.stamp(snapshot.t) + "-aaaa.json"), JSON.stringify(snapshot));
  return { root, dir };
}
const snap = (t) => ({ t, project: "Film.prproj", sequences: [{ name: "Main cut", sequenceID: "sid", fps: 25, width: 1920, height: 1080, end: 10, video: [{ index: 0, clips: [{ name: "a.mov", start: 0, end: 4 }] }], audio: [] }] });
const decisions = (r) => r.items.filter((i) => i.item === "decision");
const shapes = (r) => r.items.filter((i) => i.item === "shape");

// ---- 4. let back in -----------------------------------------------------------

test("4: work done while a Premiere project was out never goes, even if no round ran meanwhile", async () => {
  const home = mkdtempSync(join(tmpdir(), "share-home-"));
  await S.setConsent(true, { home });
  S.updateState((s) => { s.sharingSince = at(-60); }, home);
  S.setExcluded("Film", true, home);
  await new Promise((r) => setTimeout(r, 5));
  S.setExcluded("Film", false, home);
  const inc = Date.parse(S.loadState(home).includedAt.Film);
  assert.ok(inc > Date.now() - 60000);
  const iso = (d) => new Date(inc + d).toISOString();
  const r = (id, t, from) => row(1, { id, t: iso(t), from: iso(from), from_t: iso(from), frames: id });
  const { root } = journal([r(1, -5000, -9000), r(2, 5000, -5000), r(3, 9000, 5000)], { snapshot: snap(iso(9000)) });
  const out = S.collect(S.loadState(home), { root });
  assert.deepEqual(decisions(out).map((i) => i.frames), [3], "not the work done while out, nor the change that spans the moment");
  assert.equal(shapes(out).length, 0, "the whole sequence would show the work done while it was out");
  assert.equal(out.marks.Film.lines, 3);
  S.setExcluded("Film", false, home);
  assert.equal(Date.parse(S.loadState(home).includedAt.Film), inc, "a repeated include changes nothing");
});

test("4: an inclusion made through an older bridge counts from its own moment", () => {
  const { root } = journal([row(1), row(2), row(5)], { snapshot: snap(at(5)) });
  const out = S.collect({ ...base, resolveGap: { "Film.resolve": at(3) } }, { root });
  assert.deepEqual(decisions(out).map((i) => i.frames), [5]);
  assert.equal(shapes(out).length, 0);
});

// ---- 5. the origin mark -------------------------------------------------------

test("5: the mark needs consentVersion 4 and originSince", () => {
  const { root } = journal([row(1)], { origins: [["e1", "via_bridge_ai"]] });
  const o = (s) => decisions(S.collect({ ...base, ...s }, { root }))[0].origin;
  assert.equal(o({ consentVersion: 4, originSince: at(-60) }), "via_bridge_ai");
  assert.equal(o({ consentVersion: 3, originSince: at(-60) }), undefined);
  assert.equal(o({ consentVersion: 4 }), undefined);
  assert.equal(o({ originSince: at(-60) }), undefined);
});

test("5: only a yes to the text that named the mark starts it", async () => {
  const home = mkdtempSync(join(tmpdir(), "share-home-"));
  const st = () => S.loadState(home);
  S.saveState({ ...base, consentVersion: 3 }, home);
  await S.setConsent(true, { home });
  assert.equal(st().originSince, undefined, "repeating the old yes is not a yes to the mark");
  assert.equal(st().consentVersion, 3);
  assert.equal(S.consentStatus(home).originMark, false);
  await S.setConsent(true, { home, originNamed: true });
  assert.ok(st().originSince);
  assert.equal(st().consentVersion, 4);
  assert.equal(st().sharingSince, base.sharingSince);
  assert.equal(S.consentStatus(home).originMark, true);
  const since = st().originSince;
  await S.setConsent(true, { home });
  assert.equal(st().originSince, since, "a later plain yes keeps it");
  // an older bridge: a no and a yes; it does not know originSince and leaves it
  S.saveState({ ...st(), consentVersion: 3, installId: "x", sharingSince: new Date().toISOString() }, home);
  await S.setConsent(true, { home });
  assert.equal(st().originSince, undefined, "a yes through an older bridge does not revive it");
  assert.equal(st().consentVersion, 3);
});

test("5: a first yes through an old panel or a plain sentence does not start the mark", async () => {
  const home = mkdtempSync(join(tmpdir(), "share-home-"));
  await S.setConsent(true, { home, via: "panel" });
  assert.equal(S.consentStatus(home).on, true);
  assert.equal(S.loadState(home).originSince, undefined);
  assert.equal(S.loadState(home).consentVersion, 3);
});

// ---- 9. out of order -----------------------------------------------------------

const PRPROJ = (cut) => { const T = 254016000000; return `<?xml version="1.0"?><PremiereData Version="3">
<Sequence ObjectUID="seq-1" ClassID="x" Version="12"><TrackGroups Version="1"><TrackGroup Version="1" Index="0"><First>228cda18-3625-4d2d-951e-348879e4ed93</First><Second ObjectRef="10"/></TrackGroup></TrackGroups><Name>S</Name></Sequence>
<VideoTrackGroup ObjectID="10" ClassID="x" Version="13"><TrackGroup Version="1"><Tracks Version="1"><Track Index="0" ObjectURef="vt-1"/></Tracks><FrameRate>10160640000</FrameRate></TrackGroup><FrameRect>0,0,1920,1080</FrameRect></VideoTrackGroup>
<VideoClipTrack ObjectUID="vt-1" ClassID="x" Version="1"><ClipTrack Version="2"><ClipItems Version="3"><TrackItems Version="1"><TrackItem Index="0" ObjectRef="101"/></TrackItems></ClipItems></ClipTrack></VideoClipTrack>
<VideoClipTrackItem ObjectID="101" ClassID="x" Version="8"><ClipTrackItem Version="8"><TrackItem Version="4"><Start>${T}</Start><End>${cut * T}</End></TrackItem><SubClip ObjectRef="201"/></ClipTrackItem></VideoClipTrackItem>
<SubClip ObjectID="201" ClassID="x" Version="6"><Clip ObjectRef="301"/><Name>b.mp4</Name></SubClip>
<VideoClip ObjectID="301" ClassID="x" Version="11"><Clip Version="18"><Source ObjectRef="401"/><InPoint>0</InPoint><OutPoint>${(cut - 1) * T}</OutPoint></Clip></VideoClip>
<VideoMediaSource ObjectID="401" ClassID="x" Version="2"><MediaSource Version="4"><Media ObjectURef="m-2"/></MediaSource></VideoMediaSource>
<Media ObjectUID="m-2" ClassID="x" Version="30"><FilePath>/V/b.mp4</FilePath></Media></PremiereData>`; };

test("9: a Premiere save older than one already recorded is kept without a diff", async () => {
  const home = mkdtempSync(join(tmpdir(), "share-home-")), root = mkdtempSync(join(tmpdir(), "share-journal-")), proj = mkdtempSync(join(tmpdir(), "proj-"));
  const file = join(proj, "Film.prproj"), now = Date.now();
  const save = (cut, ms) => { writeFileSync(file, PRPROJ(cut)); utimesSync(file, new Date(ms), new Date(ms)); };
  S.rememberProject(file, home);
  save(8, now + 60e3);
  await S.importNewAutosaves({ home, root });
  save(6, now + 600e3);
  assert.equal((await S.importNewAutosaves({ home, root })).events, 1);
  S.updateState((s) => { s.autosaveSeen = {}; }, home);
  save(7, now + 300e3); // lies between the two already recorded
  assert.equal((await S.importNewAutosaves({ home, root })).events, 0, "8 to 7 is already inside 8 to 6");
  const dir = join(root, "Film");
  assert.equal(JR.readEvents(dir).length, 1);
  assert.equal(JR.listSnapshots(dir).length, 3, "kept");
  save(5, now + 900e3);
  assert.equal((await S.importNewAutosaves({ home, root })).events, 1, "the next one in order counts");
});

// ---- 10. shape id, whole seconds -------------------------------------------------

test("10: a shape joins its decisions by sequenceID and keeps the older name hash; times are whole seconds", () => {
  const { root } = journal([row(1, { t: at(1, 789), from: at(0, 456), from_t: at(0, 456) })], { snapshot: snap(at(1, 789)) });
  const out = S.collect(base, { root });
  const [d] = decisions(out), [s] = shapes(out);
  assert.equal(s.sequenceID, h("sid"));
  assert.equal(s.sequenceID, d.sequenceID);
  assert.equal(s.sequence, h("Main cut"), "as older data had it");
  assert.equal(s.sequence, d.sequence);
  assert.deepEqual([d.t, d.from, d.from_t, s.t], [at(1), at(0), at(0), at(1)]);
  assert.ok(!/T\d\d:\d\d:\d\d\.(?!000Z)/.test(JSON.stringify(out.items)));
});

// ---- 11. the ripple ----------------------------------------------------------------

const move = (id, kind, start, frames = -10, extra = {}) => row(1, { id, type: "move", kind, frames, start: start + frames / 25, end: start + 2 + frames / 25, fromStart: start, fromEnd: start + 2, name: id + ".mov", ...extra });

test("11: three or more equal moves of one save become one shift row; the journal is untouched", () => {
  const rows = [move("v1", "video", 10), row(1, { id: "x", type: "trim_tail", frames: 10 }), move("v2", "video", 12), move("a1", "audio", 10), move("lone", "video", 30, 5), move("other", "video", 40, -10, { sequence: "B", sequenceID: "sid2" })];
  const { root, dir } = journal(rows, { origins: rows.map((r) => [r.id, "via_bridge_ai"]) });
  const before = readFileSync(join(dir, JR.EVENTS_FILE), "utf8");
  const out = decisions(S.collect({ ...base, consentVersion: 4, originSince: at(-60) }, { root }));
  assert.deepEqual(out.map((i) => i.type), ["shift", "trim_tail", "move", "move"]);
  assert.deepEqual(out[0], { item: "decision", project: h("Film"), t: at(1), from: at(0), sequence: h("Main cut"), sequenceID: h("sid"), type: "shift", frames: -10, clips: { video: 2, audio: 1 }, fromStart: 10, toEnd: 13.6, from_t: at(0), origin: "via_bridge_ai" });
  assert.equal(readFileSync(join(dir, JR.EVENTS_FILE), "utf8"), before);
});

test("11: two equal moves stay; moves of different saves do not fold; mixed origins leave the mark out", () => {
  const two = journal([move("v1", "video", 10), move("a1", "audio", 10)]);
  assert.deepEqual(decisions(S.collect(base, { root: two.root })).map((i) => i.type), ["move", "move"]);
  const late = { t: at(2), from: at(1), from_t: at(1) };
  const pairs = journal([move("v1", "video", 10), move("v2", "video", 12), move("v3", "video", 9.6, -10, late), move("v4", "video", 11.6, -10, late)]);
  assert.equal(decisions(S.collect(base, { root: pairs.root })).length, 4);
  const mixed = journal(["a", "b", "c"].map((id, i) => move(id, "video", i * 3)), { origins: [["a", "via_bridge_ai"], ["b", "unresolved"], ["c", "via_bridge_ai"]] });
  const [s] = decisions(S.collect({ ...base, consentVersion: 4, originSince: at(-60) }, { root: mixed.root }));
  assert.equal(s.type, "shift");
  assert.ok(!("origin" in s));
});

test("11: a big save folds once and goes as one batch, every line accounted for", async () => {
  const home = mkdtempSync(join(tmpdir(), "share-home-"));
  const { root } = journal([...Array(50).keys()].map((i) => move("v" + i, "video", i * 3)).concat(row(2)));
  S.saveState({ ...base }, home);
  const r = await S.upload({ home, root, fetchImpl: async () => ({ ok: true, status: 200, json: async () => ({}) }) });
  assert.equal(r.sent, 2);
  assert.equal(S.loadState(home).sent.Film.lines, 51);
});

// ---- 13. origin files ----------------------------------------------------------------

test("13: the origin file is read only when the project has new rows", () => {
  const { root, dir } = journal([row(1)]);
  mkdirSync(join(dir, JR.ORIGIN_FILE)); // reading it would throw
  const st = { ...base, consentVersion: 4, originSince: at(-60) };
  assert.throws(() => S.collect(st, { root }));
  assert.equal(S.collect({ ...st, sent: { Film: { lines: 1, snapshot: null } } }, { root }).items.length, 0);
});

// ---- 12. DATA.md -----------------------------------------------------------------------

test("12: DATA.md names every field that leaves", () => {
  const md = readFileSync(new URL("../../DATA.md", import.meta.url), "utf8");
  const c = (name, start, end, inPoint, outPoint) => ({ name, path: "/p/" + name, start, end, inPoint, outPoint });
  const state = (min, v, markers) => ({ t: at(min), source: "autosave", project: "Film.prproj", sequences: [{ name: "S", sequenceID: "sid", fps: 25, width: 1920, height: 1080, end: 60, markers, video: [0, 1].map((n) => ({ index: n, clipCount: 1, clips: v.filter((x) => (x.track || 0) === n) })), audio: [] }] });
  const root = mkdtempSync(join(tmpdir(), "share-journal-")), dir = join(root, "Film"), meta = { source: "autosave", file: "/secret/x.prproj" };
  const rip = (d) => [0, 2, 4].map((n) => c(`r${n}.mov`, 40 + n + d, 42 + n + d, 0, 2));
  JR.record(dir, state(1, [c("trim.mov", 0, 5, 0, 5), c("slip.mov", 5, 10, 0, 5), c("speed.mov", 10, 15, 0, 5), c("split.mov", 15, 25, 0, 10), c("gone.mov", 25, 27, 0, 2), c("up.mov", 30, 32, 0, 2), c("odd.mov", 33, 36, 0, 3), c("unknown.mov", 55, 57, null, null), ...rip(0)], 1), meta, { recorder: null });
  const next = state(2, [c("trim.mov", 0, 4, 0, 4), c("slip.mov", 5, 10, 1, 6), c("speed.mov", 10, 12, 0, 5), c("split.mov", 15, 19, 0, 4), c("split.mov", 19, 25, 4, 10), c("new.mov", 25, 27, 0, 2), { ...c("up.mov", 30, 32, 0, 2), track: 1 }, c("odd.mov", 34, 37, 0.5, 3.5), c("unknown.mov", 55, 58, null, null), ...rip(1)], 3);
  next.sequences.push({ name: "New", sequenceID: "n", fps: 25, end: 0, video: [], audio: [] });
  JR.record(dir, next, meta, { recorder: null });
  const { items } = S.collect({ ...base, consentVersion: 4, originSince: at(-60) }, { root });
  const types = new Set(items.map((i) => i.type));
  for (const t of ["trim_tail", "slip", "speed", "split", "added", "removed", "move_track", "changed", "shift", "markers", "sequence_added"]) assert.ok(types.has(t), "the sample has " + t);
  for (const k of ["ripple", "shiftFrames"]) assert.ok(md.includes("`" + k + "`"), `DATA.md does not name ${k}`); // not every sample row has them
  for (const k of new Set([...items.flatMap((i) => Object.keys(i)), "installId", "bridgeVersion", "consentVersion"])) assert.ok(md.includes("`" + k + "`"), `DATA.md does not name ${k}`);
  for (const secret of ["trim.mov", "/secret", "/p/", "Film"]) assert.ok(!JSON.stringify(items).includes(secret));
});
