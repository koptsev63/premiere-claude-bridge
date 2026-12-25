// The editor's journal: snapshots of every sequence over time, the diff
// between two snapshots as editing decisions (cut, trim, move, slip, split,
// speed), and a report of the hand behind them (shot lengths, trim sizes,
// J/L cuts, tempo). Snapshots come live from the bridge (seq.js
// snapshotJsx) or from Premiere's Auto-Save folder (prproj.js); both have
// the same shape, so a day of autosaves reads like a day of watching.
//
// Structure only: timecodes, clip names, media paths. No frames, no sound.

import { mkdirSync, writeFileSync, readFileSync, readdirSync, existsSync, statSync, renameSync } from "node:fs";
import { join, basename } from "node:path";
import { homedir } from "node:os";
import { createHash, randomUUID } from "node:crypto";
import { attributeEvents, originContext, originMarkdown, originReport } from "./origin.js";
import { appendChained, verifyFile } from "./chain.js";

export const JOURNAL_ROOT = process.env.PREMIERE_JOURNAL_DIR || join(homedir(), ".premiere-bridge", "journal");

export function slug(name) {
  return String(name || "project").replace(/\.prproj$/i, "").replace(/[\/\\:\s]+/g, "_").slice(0, 80) || "project";
}

export function journalDir(project, root = JOURNAL_ROOT) {
  return join(root, slug(project));
}

// ---- storage ---------------------------------------------------------------

function contentHash(snap) {
  const h = createHash("sha1");
  for (const s of snap.sequences || []) {
    h.update(s.sequenceID || s.name);
    for (const t of [...(s.video || []), ...(s.audio || [])]) {
      h.update(`|${t.kind}${t.index}`);
      for (const c of t.clips) h.update(`;${c.name}|${r3(c.start)}|${r3(c.end)}|${r3(c.inPoint)}|${r3(c.outPoint)}|${c.path}${sped(c)}`);
    }
    h.update(`|m${s.markers}`);
  }
  return h.digest("hex").slice(0, 16);
}

// Only a speed other than 1 enters the hash, so snapshots without one keep theirs.
const sped = (c) => (c.speed && Math.abs(c.speed - 1) > 0.005 ? `|x${Math.round(c.speed * 100)}` : "");
const r3 = (v) => (v == null ? "" : Math.round(v * 1000) / 1000);

export function stamp(t) {
  return new Date(t).toISOString().replace(/[-:]/g, "").replace(/\.\d+Z$/, "Z");
}

// Save a snapshot unless its content equals the last saved one. Returns
// { saved, file, hash, previous } - previous is the last saved snapshot.
// `previous` is the nearest EARLIER snapshot (autosaves are imported after
// live snapshots and must diff against their own neighbour, not the newest).
export function saveSnapshot(dir, snap) {
  mkdirSync(join(dir, "snapshots"), { recursive: true });
  const hash = contentHash(snap);
  const st = stamp(snap.t || Date.now());
  // File names carry whole seconds. A snapshot saved in the same second is not
  // newer than this one: left out, the comparison went to the one before it,
  // and a change made in between was dropped or an edit showed up as "nothing changed".
  const earlier = listSnapshots(dir).filter((f) => basename(f) < st + "~");
  const prevFile = newestOf(earlier, snap.t);
  const previous = prevFile ? { ...loadSnapshot(prevFile), file: prevFile } : null;
  if (previous && previous.hash === hash) return { saved: false, hash, previous, file: previous.file };
  let file = join(dir, "snapshots", `${st}-${hash}.json`);
  // The same content twice within one second with another state in between
  // (A, B, A): the name is taken by the first A, and this one is still a change.
  for (let n = 2; existsSync(file); n++) file = join(dir, "snapshots", `${st}-${hash}-${n}.json`);
  writeFileSync(file, JSON.stringify({ ...snap, hash }));
  const latest = latestSnapshot(dir);
  writeFileSync(join(dir, "latest.json"), JSON.stringify({ file: latest.file, hash: latest.hash, t: latest.t }));
  return { saved: true, hash, previous, file };
}

// The newest of a sorted list of snapshot files. Files of the same second sort
// by their hash, so among those the time inside decides (and, with `notAfter`,
// one taken later than that moment is passed over).
function newestOf(files, notAfter) {
  if (!files.length) return null;
  const last = files[files.length - 1];
  const second = basename(last).split("-")[0];
  const same = files.filter((f) => basename(f).split("-")[0] === second);
  if (same.length === 1) return last;
  const limit = notAfter ? new Date(notAfter).toISOString() : null;
  const timed = same.map((f) => { try { return { f, t: String(loadSnapshot(f).t || "") }; } catch { return { f, t: "" }; } }).sort((a, b) => a.t.localeCompare(b.t));
  const fit = limit ? timed.filter((x) => x.t <= limit) : timed;
  if (fit.length) return fit[fit.length - 1].f;
  const before = files.filter((f) => basename(f).split("-")[0] < second);
  return before.length ? newestOf(before) : timed[0].f;
}

export function listSnapshots(dir) {
  const d = join(dir, "snapshots");
  if (!existsSync(d)) return [];
  return readdirSync(d).filter((f) => f.endsWith(".json")).sort().map((f) => join(d, f));
}

export function loadSnapshot(file) {
  return JSON.parse(readFileSync(file, "utf8"));
}

export function latestSnapshot(dir) {
  const file = newestOf(listSnapshots(dir));
  if (!file) return null;
  const snap = loadSnapshot(file);
  return { ...snap, file };
}

export const EVENTS_FILE = "events.jsonl";
// Origin of each event as worked out when it was recorded, keyed by the event
// id. A file of its own, local only: share.js reads events.jsonl and never this.
export const ORIGIN_FILE = "events.origin.jsonl";
// When a recorder last looked at this project (for coverage gaps). Local state, not a record.
export const COVERAGE_FILE = ".coverage.json";

// 0.9: every row gets a stable id, and every line a place in the hash chain (lib/chain.js).
export function appendEvents(dir, events) {
  if (!events.length) return 0;
  appendChained(join(dir, EVENTS_FILE), events.map((e) => (e.id ? e : { id: randomUUID(), ...e })));
  return events.length;
}

export function readEvents(dir) {
  const f = join(dir, EVENTS_FILE);
  if (!existsSync(f)) return [];
  return readFileSync(f, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l));
}

// Lines in events.jsonl that are about the recorder, not about the edit.
export const MARKER_TYPES = new Set(["recorder_start", "coverage_gap"]);
export const isMarker = (e) => !!e && MARKER_TYPES.has(e.type);
export const readDecisions = (dir) => readEvents(dir).filter((e) => !isMarker(e));

// { <event id>: { origin, origin_reason, action_ids, attributed_at } }, the last line per id winning.
export function readPersistedOrigin(dir) {
  const f = join(dir, ORIGIN_FILE), out = {};
  if (!existsSync(f)) return out;
  for (const l of readFileSync(f, "utf8").split("\n")) {
    if (!l) continue;
    try { const o = JSON.parse(l); if (o && typeof o.event_id === "string") out[o.event_id] = o; } catch {}
  }
  return out;
}

// ---- diff ------------------------------------------------------------------

const near = (a, b, tol) => a != null && b != null && Math.abs(a - b) <= tol;
// For rows: an unknown time stays null. r3 gives "" instead, and contentHash depends on that.
const r3n = (v) => (v == null ? null : r3(v));

function flat(seq, kind) {
  const out = [];
  for (const t of seq[kind] || []) for (const c of t.clips) out.push({ ...c, track: t.index, kind });
  return out;
}


function srcKey(c) { return c.path || c.name || ""; }
const hasSrc = (c) => c.inPoint != null && c.outPoint != null;
const push = (map, key, v) => { const l = map.get(key); if (l) l.push(v); else map.set(key, [v]); };

// One id for all values that lie within half a millisecond of their neighbour:
// two readers of one project round differently far behind the point.
function valueIds(values) {
  const ids = new Map();
  let id = 0, last = null;
  for (const v of [...new Set(values)].sort((a, b) => a - b)) { if (last != null && v - last > 5e-4) id++; ids.set(v, id); last = v; }
  return ids;
}

// Where a clip is expected if it only followed the clips around it: the shifts
// of the nearest known pairs before and after it, on its own track if possible.
function shiftField(A, B, matches) {
  const all = [], byTrack = new Map();
  for (const [bi, ai] of matches) {
    const p = { s: A[ai].start, d: B[bi].start - A[ai].start };
    all.push(p);
    if (A[ai].track === B[bi].track) push(byTrack, A[ai].track, p);
  }
  for (const l of [all, ...byTrack.values()]) l.sort((x, y) => x.s - y.s);
  return (c) => {
    const l = byTrack.get(c.track) || all;
    let lo = 0, hi = l.length;
    while (lo < hi) { const m = (lo + hi) >> 1; if (l[m].s <= c.start) lo = m + 1; else hi = m; }
    return [lo ? l[lo - 1].d : 0, lo < l.length ? l[lo].d : 0];
  };
}

// Pair clips with one and the same source range and length. `as` and `bs` are
// indexes in timeline order; `expect` gives the shifts around a clip.
function pairSame(A, B, as, bs, expect, tol, link) {
  const shifts = new Map(as.map((ai) => [ai, [...expect(A[ai]), 0]]));
  const usedA = new Set(), usedB = new Set();
  const take = (ai, bi) => { usedA.add(ai); usedB.add(bi); link(ai, bi); };
  const free = (track) => [as.filter((i) => !usedA.has(i) && (track == null || A[i].track === track)), bs.filter((i) => !usedB.has(i) && (track == null || B[i].track === track))];
  // As many before as after: in order, unless that needs several different shifts.
  const inOrder = (la, lb) => {
    if (!la.length || la.length !== lb.length) return;
    let odd = null;
    for (let i = 0; i < la.length; i++) {
      const d = B[lb[i]].start - A[la[i]].start;
      if (shifts.get(la[i]).some((s) => near(d, s, tol))) continue;
      if (odd != null && !near(d, odd, tol)) return;
      odd = d;
    }
    la.forEach((ai, i) => take(ai, lb[i]));
  };
  // A clip that stands where the clips around it say it should.
  const expected = (la, lb) => {
    for (let k = 0; k < 3; k++) {
      let j = 0;
      const want = la.filter((ai) => !usedA.has(ai)).map((ai) => [ai, A[ai].start + shifts.get(ai)[k]]).sort((x, y) => x[1] - y[1]);
      const have = lb.filter((bi) => !usedB.has(bi));
      for (const [ai, s] of want) {
        while (j < have.length && B[have[j]].start < s - tol) j++;
        if (j < have.length && B[have[j]].start <= s + tol) take(ai, have[j++]);
      }
    }
  };
  // The rest: nearest, keeping the order.
  const nearest = (la, lb) => {
    const flip = la.length > lb.length;
    const few = flip ? lb : la, many = flip ? la : lb;
    const F = flip ? B : A, M = flip ? A : B;
    let j = 0;
    few.forEach((fi, i) => {
      const last = many.length - (few.length - i), s = F[fi].start;
      while (j < last && Math.abs(M[many[j + 1]].start - s) < Math.abs(M[many[j]].start - s)) j++;
      if (flip) take(many[j], fi); else take(fi, many[j]);
      j++;
    });
  };
  const tracks = [...new Set(as.map((ai) => A[ai].track))];
  for (const t of tracks) inOrder(...free(t));
  for (const t of tracks) expected(...free(t));
  inOrder(...free());
  expected(...free());
  for (const t of tracks) nearest(...free(t));
  nearest(...free());
}

const TOP = 8; // candidates kept per clip before the sort

// Which old clip each new clip was. Returns the new clips per old clip: none =
// removed, one = the same clip, several = razor parts.
function matchClips(A, B, tol) {
  const parts = A.map(() => []), taken = new Uint8Array(B.length), matches = new Map();
  const link = (ai, bi) => { parts[ai].push(bi); taken[bi] = 1; if (!matches.has(bi)) matches.set(bi, ai); };
  const media = new Map(); // source -> its clips on both sides
  const order = (X) => X.map((_, i) => i).sort((x, y) => X[x].start - X[y].start);
  for (const [X, side] of [[A, "a"], [B, "b"]]) for (const i of order(X)) {
    const k = srcKey(X[i]);
    if (!media.has(k)) media.set(k, { a: [], b: [] });
    media.get(k)[side].push(i);
  }

  // 1. One to one: the same source range and length.
  const several = [];
  for (const { a, b } of media.values()) {
    if (!a.length || !b.length) continue;
    const both = [...a.map((i) => A[i]), ...b.map((i) => B[i])];
    const src = valueIds(both.filter(hasSrc).flatMap((c) => [c.inPoint, c.outPoint])), len = valueIds(both.map((c) => c.end - c.start));
    const key = (c) => `${hasSrc(c) ? `${src.get(c.inPoint)}|${src.get(c.outPoint)}` : "-"}|${len.get(c.end - c.start)}`;
    const groups = new Map();
    for (const i of a) { const k = key(A[i]); if (!groups.has(k)) groups.set(k, { as: [], bs: [] }); groups.get(k).as.push(i); }
    for (const i of b) groups.get(key(B[i]))?.bs.push(i);
    for (const g of groups.values()) {
      if (g.as.length === 1 && g.bs.length === 1) link(g.as[0], g.bs[0]);
      else if (g.bs.length) several.push(g);
    }
  }
  const sure = shiftField(A, B, matches);
  for (const g of several) pairSame(A, B, g.as, g.bs, sure, tol, link);

  // 2. The rest by source overlap, best first. A new clip whose old clip is
  // already taken may still be a razor part of it.
  const expect = shiftField(A, B, matches);
  // Plain number arrays: this may run over millions of pairs.
  const columns = (X) => {
    const col = (f) => Float64Array.from(X, f);
    return { start: col((c) => c.start), end: col((c) => c.end), track: col((c) => c.track), in: col((c) => (hasSrc(c) ? c.inPoint : NaN)), out: col((c) => (hasSrc(c) ? c.outPoint : NaN)) };
  };
  const a_ = columns(A), b_ = columns(B);
  const around = A.map(expect), before = Float64Array.from(around, (x) => x[0]), after = Float64Array.from(around, (x) => x[1]);
  const fits = (ai, bi) => {
    const a = A[ai], b = B[bi];
    if (hasSrc(a) !== hasSrc(b)) return false;
    // Without source points only a razor in place can be told: by the timeline.
    const [lo, hi] = hasSrc(a) ? ["inPoint", "outPoint"] : ["start", "end"];
    const inside = (c, s) => c[lo] >= a[lo] + s - tol && c[hi] <= a[hi] + s + tol && c[hi] - c[lo] > tol;
    const all = [bi, ...parts[ai]].map((i) => B[i]);
    if (!(hasSrc(a) ? [0] : [0, ...expect(a)]).some((s) => all.every((c) => inside(c, s)))) return false;
    return all.slice(1).every((c) => Math.min(c[hi], b[hi]) - Math.max(c[lo], b[lo]) <= tol);
  };
  for (const { a, b } of media.values()) {
    const olds = a.filter((i) => !parts[i].length);
    let news = b.filter((i) => !taken[i]);
    if (!olds.length || !news.length) continue;
    // Still starting at the same place, from the same source point: that clip, resized.
    const place = (track, start) => `${track}|${Math.round(start / tol / 2)}`;
    const stood = new Map(olds.map((i) => [place(a_.track[i], a_.start[i] + before[i]), i]));
    news = news.filter((bi) => {
      const ai = stood.get(place(b_.track[bi], b_.start[bi]));
      if (ai == null || parts[ai].length || hasSrc(A[ai]) !== hasSrc(B[bi]) || Math.abs(a_.in[ai] - b_.in[bi]) > tol) return true;
      link(ai, bi);
      return false;
    });
    if (!news.length) continue;
    const blind = olds.filter((i) => !hasSrc(A[i]));
    const known = olds.filter((i) => hasSrc(A[i])).sort((x, y) => A[x].inPoint - A[y].inPoint);
    // The latest out point so far: going back from the last possible clip, stop when nothing before can reach.
    const reach = [];
    known.forEach((i, n) => reach.push(Math.max(A[i].outPoint, n ? reach[n - 1] : -Infinity)));
    const score = (ai, bi) => {
      const xi = a_.in[ai], xo = a_.out[ai], yi = b_.in[bi], yo = b_.out[bi];
      let s = 0;
      if (xi === xi && yi === yi) { // NaN = not known
        const ov = Math.min(xo, yo) - Math.max(xi, yi);
        const point = xo - xi <= tol || yo - yi <= tol; // a freeze has no length to overlap
        if (point ? ov < -tol : ov <= tol) return -1;
        s = point ? 0 : ov / (Math.max(xo, yo) - Math.min(xi, yi));
        if (Math.abs(xi - yi) <= tol || Math.abs(xo - yo) <= tol) s += 0.2;
      }
      if (a_.track[ai] === b_.track[bi]) s += 0.1;
      const ds = b_.start[bi] - a_.start[ai], de = b_.end[bi] - a_.end[ai], s0 = before[ai], s1 = after[ai];
      const off = Math.min(Math.abs(ds), Math.abs(de), Math.abs(ds - s0), Math.abs(de - s0), Math.abs(ds - s1), Math.abs(de - s1));
      if (off <= tol) s += 0.1;
      return s + 1e-3 / (1 + off);
    };
    const candidates = (bi, fn) => {
      const y = B[bi];
      if (!hasSrc(y)) { for (const i of olds) fn(i); return; }
      for (const i of blind) fn(i);
      let lo = 0, hi = known.length;
      while (lo < hi) { const m = (lo + hi) >> 1; if (A[known[m]].inPoint <= y.outPoint + tol) lo = m + 1; else hi = m; }
      for (let n = lo - 1; n >= 0 && reach[n] >= y.inPoint - tol; n--) fn(known[n]);
    };
    const pairs = [], topS = new Float64Array(TOP), topA = new Int32Array(TOP);
    for (const bi of news) {
      let n = 0;
      candidates(bi, (ai) => {
        const s = score(ai, bi);
        if (s < 0 || (n === TOP && s <= topS[TOP - 1])) return;
        let k = n < TOP ? n++ : TOP - 1;
        for (; k && topS[k - 1] < s; k--) { topS[k] = topS[k - 1]; topA[k] = topA[k - 1]; }
        topS[k] = s; topA[k] = ai;
      });
      for (let k = 0; k < n; k++) pairs.push({ s: topS[k], ai: topA[k], bi });
    }
    pairs.sort((x, y) => y.s - x.s || x.bi - y.bi || x.ai - y.ai);
    const usable = (ai, bi) => !parts[ai].length || fits(ai, bi);
    for (const { ai, bi } of pairs) if (!taken[bi] && usable(ai, bi)) link(ai, bi);
    // Many alike: all kept candidates may be gone by now.
    for (const bi of news) {
      if (taken[bi]) continue;
      let best = -1, bestS = -1;
      candidates(bi, (ai) => { const s = score(ai, bi); if (s > bestS && usable(ai, bi)) { bestS = s; best = ai; } });
      if (best >= 0) link(best, bi);
    }
  }
  return parts;
}

// For every old clip the nearest surviving clips before and after it on its
// track, as { dStart, dEnd, dIn }: what the content around it did.
function neighbours(A, B, parts) {
  const tracks = new Map(), out = A.map(() => ({ prev: null, next: null }));
  A.forEach((a, i) => push(tracks, a.track, i));
  const moved = A.map((a, i) => {
    const bs = parts[i].map((bi) => B[bi]).filter((b) => b.track === a.track).sort((x, y) => x.start - y.start);
    if (!bs.length) return null;
    return { dStart: bs[0].start - a.start, dEnd: bs[bs.length - 1].end - a.end, dIn: hasSrc(a) && hasSrc(bs[0]) ? bs[0].inPoint - a.inPoint : 0 };
  });
  for (const l of tracks.values()) {
    l.sort((x, y) => A[x].start - A[y].start);
    let last = null;
    for (const i of l) { out[i].prev = last; last = moved[i] || last; }
    last = null;
    for (const i of l.reverse()) { out[i].next = last; last = moved[i] || last; }
  }
  return out;
}

// Decisions between two states of one sequence. tol = half a frame.
export function diffSequence(prev, next, { fps } = {}) {
  const rate = fps || next.fps || prev.fps || 25;
  const tol = 0.5 / rate;
  const frames = (s) => Math.round(s * rate) || 0; // never -0
  const events = [];
  for (const kind of ["video", "audio"]) {
    const A = flat(prev, kind), B = flat(next, kind);
    const matched = matchClips(A, B, tol), around = neighbours(A, B, matched), used = new Set();
    A.forEach((a, ai) => {
      const bs = matched[ai];
      for (const bi of bs) used.add(bi);
      if (!bs.length) { events.push(ev("removed", kind, a, null, frames)); return; }
      if (bs.length > 1) {
        const parts = bs.map((bi) => B[bi]).sort((x, y) => x.start - y.start);
        events.push({ ...ev("split", kind, a, parts[0], frames), parts: parts.length, cutsAt: parts.slice(1).map((p) => r3(p.start)) });
        return;
      }
      events.push(...compare(a, B[bs[0]], kind, tol, frames, around[ai]));
    });
    B.forEach((b, bi) => { if (!used.has(bi)) events.push(ev("added", kind, null, b, frames)); });
  }
  if (prev.markers != null && next.markers != null && prev.markers !== next.markers) {
    events.push({ type: "markers", kind: "sequence", from: prev.markers, to: next.markers });
  }
  return events;
}

function ev(type, kind, a, b, frames) {
  const c = b || a;
  return { type, kind, track: c.track, name: c.name, path: c.path, start: r3n(c.start), end: r3n(c.end),
    inPoint: r3n(c.inPoint), outPoint: r3n(c.outPoint), durationFrames: frames(c.end - c.start) };
}

// What happened to one clip. Trims are told by the SOURCE edges: a ripple trim
// of the head moves the end on the timeline, not the start. `frames` are
// timeline frames, positive = shorter. `around`: see neighbours().
function compare(a, b, kind, tol, frames, around = { prev: null, next: null }) {
  const zero = (v) => Math.abs(v) <= tol;
  const known = hasSrc(a) && hasSrc(b);
  const dStart = b.start - a.start, dEnd = b.end - a.end;
  const dIn = known ? b.inPoint - a.inPoint : 0, dOut = known ? b.outPoint - a.outPoint : 0;
  const out = [];
  const row = (type, extra) => out.push({ ...ev(type, kind, a, b, frames), fromStart: r3n(a.start), fromEnd: r3n(a.end), fromIn: r3n(a.inPoint), fromOut: r3n(a.outPoint), ...extra });
  if (a.track !== b.track) row("move_track", { fromTrack: a.track });
  // The real speed, when both saves carry it (since 1.1): in/out do not show it.
  if (a.speed && b.speed && Math.abs(a.speed - b.speed) > 0.005) { row("speed", { fromSpeed: r3(a.speed), toSpeed: r3(b.speed) }); return out; }
  // One save from before 1.1, without the speed: its in/out were read in another way, so on a clip that stayed in place they prove nothing.
  if (!a.speed !== !b.speed && zero(dStart) && zero(dEnd)) return out;
  if (zero(dStart) && zero(dEnd) && zero(dIn) && zero(dOut)) return out;

  const lenA = a.end - a.start, lenB = b.end - b.start, shorter = lenA - lenB;
  const speedOf = (c, len) => (c.outPoint - c.inPoint) / Math.max(len, 1e-9);
  const speedA = known ? speedOf(a, lenA) : 1, speedB = known ? speedOf(b, lenB) : 1;
  const speed = () => { row("speed", { fromSpeed: r3(speedA), toSpeed: r3(speedB) }); return out; };
  // The source edges of a short clip sit on its own frames, so its speed is only known roughly.
  const rough = 2 * tol * (1 / Math.max(lenA, 1e-9) + 1 / Math.max(lenB, 1e-9));
  const constant = Math.abs(speedA - speedB) <= Math.max(0.02, Math.min(rough, 0.1));
  if (!constant) return speed();

  if (zero(dIn) && zero(dOut) && zero(shorter)) { row("move", { frames: frames(dStart) }); return out; }
  const rate = lenA > lenB ? speedA : speedB; // the longer clip gives the better speed
  if (known && rate > 1e-6) {
    // Timeline length taken off each edge.
    const headCut = !zero(dIn / rate), tailCut = !zero(dOut / rate);
    const head = !headCut ? 0 : tailCut ? dIn / rate : shorter;
    const tail = shorter - head;
    const content = dStart - head; // how far the material itself moved
    if (headCut && tailCut && zero(shorter) && near(dIn, dOut, tol) && !zero(content)) {
      row("slip", { frames: frames(dIn), ...(zero(dStart) ? {} : { shiftFrames: frames(dStart) }) });
      return out;
    }
    if ((headCut || tailCut) && !(headCut !== tailCut && zero(shorter))) {
      const { prev, next } = around;
      // Did the clip keep its start (ripple) or its material (plain trim)? When
      // both moved, the clip before it tells which shift came from upstream.
      const upstream = (d) => !!prev && (near(prev.dEnd, d, tol) || near(prev.dStart, d, tol));
      const heldStart = !zero(content) && (zero(dStart) || (!upstream(content) && upstream(dStart)));
      const shift = heldStart ? dStart : content;
      // The next clip followed the new end; in a roll its head was trimmed instead and its end stayed.
      const roll = !!next && !zero(next.dIn) && near(next.dEnd, shift, tol);
      const ripple = !!next && !near(dEnd, shift, tol) && near(next.dStart, dEnd, tol) && !roll;
      const more = (rip) => ({ ...(rip ? { ripple: true } : {}), ...(zero(shift) ? {} : { shiftFrames: frames(shift) }) });
      if (headCut) row("trim_head", { frames: frames(head), shortened: head > 0, ...more(ripple && heldStart) });
      if (tailCut) row("trim_tail", { frames: frames(tail), shortened: tail > 0, ...more(ripple) });
      return out;
    }
    if (!zero(shorter) || headCut !== tailCut) return speed(); // the same source in another length, or the other way round
  }
  row("changed", { dStartFrames: frames(dStart), dEndFrames: frames(dEnd), dInFrames: frames(dIn), dOutFrames: frames(dOut) });
  return out;
}

// ---- pairing sequences

// How alike two sequences are: the share of clips with the same source range. 0..1.
function likeness(a, b) {
  const keys = (s) => ["video", "audio"].flatMap((k) => flat(s, k).map((c) => `${k}|${srcKey(c)}|${r3(c.inPoint)}|${r3(c.outPoint)}`));
  const count = new Map(), A = keys(a), B = keys(b);
  for (const k of A) count.set(k, (count.get(k) || 0) + 1);
  let common = 0;
  for (const k of B) { const n = count.get(k); if (n) { common++; count.set(k, n - 1); } }
  return A.length + B.length ? (2 * common) / (A.length + B.length) : 1;
}

// new id -> old id. The id decides; the name only for an old sequence whose id is gone.
function pairSequences(A, B) {
  const pairs = new Map(), names = new Map();
  const at = (name) => { if (!names.has(name)) names.set(name, { olds: [], news: [] }); return names.get(name); };
  for (const [id, a] of A) if (!B.has(id)) at(a.name).olds.push(id);
  for (const [id, b] of B) { if (A.has(id)) pairs.set(id, id); else at(b.name).news.push(id); }
  for (const { olds, news } of names.values()) {
    if (olds.length === 1 && news.length === 1) { pairs.set(news[0], olds[0]); continue; }
    let left = news.flatMap((n) => olds.map((o) => ({ n, o, s: likeness(A.get(o), B.get(n)) }))).filter((c) => c.s > 0).sort((x, y) => y.s - x.s);
    while (left.length) {
      const best = left.filter((c) => c.s === left[0].s), doneN = new Set(), doneO = new Set();
      for (const c of best) {
        doneN.add(c.n); // equally close to several: not guessed, it stays an added one
        if (best.some((d) => d !== c && (d.n === c.n || d.o === c.o))) continue;
        pairs.set(c.n, c.o); doneO.add(c.o);
      }
      left = left.filter((c) => !doneN.has(c.n) && !doneO.has(c.o));
    }
  }
  return pairs;
}

// All sequences between two snapshots.
export function diffSnapshots(prev, next) {
  const byId = (snap) => { const m = new Map(); for (const s of snap.sequences || []) m.set(s.sequenceID || s.name, s); return m; };
  const A = byId(prev), B = byId(next), pairs = pairSequences(A, B), kept = new Set(pairs.values());
  const out = { from: prev.t, to: next.t, sequences: [] };
  for (const [id, b] of B) {
    const a = A.get(pairs.get(id));
    if (!a) { out.sequences.push({ sequence: b.name, sequenceID: id, events: [{ type: "sequence_added", kind: "sequence", clips: flat(b, "video").length }] }); continue; }
    const events = diffSequence(a, b);
    if (events.length) out.sequences.push({ sequence: b.name, sequenceID: id, events });
  }
  for (const [id, a] of A) if (!kept.has(id)) out.sequences.push({ sequence: a.name, sequenceID: id, events: [{ type: "sequence_removed", kind: "sequence" }] });
  out.count = out.sequences.reduce((n, s) => n + s.events.length, 0);
  return out;
}

// Flatten a diff into journal rows.
export function eventRows(diff, meta = {}) {
  const rows = [];
  for (const s of diff.sequences) for (const e of s.events) rows.push({ t: diff.to, from: diff.from, sequence: s.sequence, sequenceID: s.sequenceID, ...e, ...meta, from_t: diff.from }); // from_t: the baseline time, even when an event uses from/to for values
  return rows;
}

// A diff with each edit's origin, for showing. A copy: what record() writes to
// events.jsonl stays without these fields, because that file is what gets shared
// (record() keeps origin in events.origin.jsonl instead).
// The action log sits in <root>/<project>: a journal kept anywhere else cannot
// say an edit did not come through the bridge.
const isOwnFolder = (dir, project) => !!project && basename(dir) === slug(project);

export function attributeDiff(dir, diff, project) {
  try {
    const { actions, since, trackedHost, oldSessions, verified, presence } = originContext(dir, { ownFolder: isOwnFolder(dir, project ?? latestSnapshot(dir)?.project) });
    const opts = { since, trackedHost, oldSessions, verified, presence };
    return { ...diff, sequences: diff.sequences.map((s) => ({ ...s, events: s.events.map((e) => {
      const [a] = attributeEvents([{ t: diff.to, sequence: s.sequence, sequenceID: s.sequenceID, ...e, from_t: diff.from }], actions, opts);
      return { ...e, origin: a.origin, origin_reason: a.origin_reason, action_ids: a.action_ids };
    }) })) };
  } catch { return diff; } // a report of origins must never break the journal itself
}

// Origin as recorded when each event was written (events.origin.jsonl); events
// recorded before 0.9 have none and are worked out now.
function safeOrigin(dir, events, latest) {
  try { return originReport(dir, events, latest, { ownFolder: isOwnFolder(dir, latest?.project), persisted: readPersistedOrigin(dir) }); }
  catch { return null; }
}

// The origin of journal rows as known now, written nowhere (status counts).
export function attributeRows(dir, rows) {
  const { actions, since, trackedHost, oldSessions, verified, presence } = originContext(dir, { ownFolder: isOwnFolder(dir, latestSnapshot(dir)?.project) });
  return attributeEvents(rows, actions, { since, trackedHost, oldSessions, verified, presence });
}

// Work out and keep the origin of new events, in the sidecar, as known now.
function persistOrigin(dir, rows, project) {
  try {
    const { actions, since, trackedHost, oldSessions, verified, presence } = originContext(dir, { ownFolder: isOwnFolder(dir, project) });
    const at = new Date().toISOString();
    const out = attributeEvents(rows, actions, { since, trackedHost, oldSessions, verified, presence })
      .map((a) => ({ event_id: a.id, t: a.t, origin: a.origin, origin_reason: a.origin_reason, action_ids: a.action_ids, attributed_at: at }));
    appendChained(join(dir, ORIGIN_FILE), out);
    return out;
  } catch { return null; } // origin must never stop the journal itself
}

// ---- coverage --------------------------------------------------------------
// A recorder is a running bridge server (its autopilot reads saves every few
// minutes) or `pk.js journal watch`. Each one that looks at a project writes
// recorder_start once into its events.jsonl; a look that comes more than
// GAP_FACTOR expected intervals after the last look by any recorder writes
// coverage_gap {from, to}. One-off snapshots and imports are not recorders.

export const GAP_FACTOR = 2;
let currentRecorder = null;

// `mode`: how this recorder sees the edit - "file" (project saves and Premiere's
// auto-saves) or "live" (reads of the open timeline). Kept in recorder_start.
export function startRecorder({ kind, everySec = null, now = new Date(), mode = null } = {}) {
  return { session: randomUUID(), kind: kind || "unknown", every_s: everySec, started: new Date(now).toISOString(), ...(mode ? { mode } : {}) };
}
export function setRecorder(rec) { currentRecorder = rec || null; return currentRecorder; }
export const activeRecorder = () => currentRecorder;

function readCoverageState(dir) {
  try { const st = JSON.parse(readFileSync(join(dir, COVERAGE_FILE), "utf8")); return st && typeof st === "object" ? st : null; } catch { return null; }
}

// A recorder looked at this project now. Returns the marker rows written.
export function observe(dir, rec, now = new Date()) {
  if (!rec || !rec.session) return [];
  mkdirSync(dir, { recursive: true });
  const st = readCoverageState(dir);
  const nowIso = new Date(now).toISOString(), nowMs = Date.parse(nowIso);
  const lastT = typeof st?.t === "string" ? st.t : null;
  const known = Array.isArray(st?.sessions) ? st.sessions : [];
  const expected = Math.max(Number(rec.every_s) || 0, Number(st?.every_s) || 0);
  const rows = [];
  if (!known.includes(rec.session)) rows.push({ type: "recorder_start", kind: "coverage", t: rec.started, recorder: rec.kind, session: rec.session, every_s: rec.every_s, ...(rec.mode ? { mode: rec.mode } : {}) });
  if (lastT && expected && nowMs - Date.parse(lastT) > GAP_FACTOR * expected * 1000) {
    rows.push({ type: "coverage_gap", kind: "coverage", t: nowIso, from: lastT, to: nowIso, seconds: Math.round((nowMs - Date.parse(lastT)) / 1000), expected_every_s: expected });
  }
  if (rows.length) appendEvents(dir, rows);
  const next = { t: lastT && lastT > nowIso ? lastT : nowIso, session: rec.session, every_s: rec.every_s, sessions: [...known.filter((s) => s !== rec.session), rec.session].slice(-50) };
  const file = join(dir, COVERAGE_FILE), tmp = `${file}.${process.pid}.tmp`;
  writeFileSync(tmp, JSON.stringify(next));
  renameSync(tmp, file);
  return rows;
}

// Covered windows and gaps, from the markers in events.jsonl and the last look.
export function coverage(dir, events = readEvents(dir), firstSnapshotT = null) {
  const decisions = events.filter((e) => !isMarker(e));
  const starts = events.filter((e) => e.type === "recorder_start" && typeof e.t === "string").sort((a, b) => a.t.localeCompare(b.t));
  const gaps = events.filter((e) => e.type === "coverage_gap" && typeof e.from === "string" && typeof e.to === "string")
    .map((g) => ({ from: g.from, to: g.to, seconds: g.seconds, expected_every_s: g.expected_every_s })).sort((a, b) => a.from.localeCompare(b.from));
  const lastSeen = readCoverageState(dir)?.t || null;
  const since = starts.length ? starts[0].t : null;
  const windows = [];
  if (since) {
    let cur = since;
    for (const g of gaps) { if (g.from >= cur) windows.push({ from: cur, to: g.from }); if (g.to > cur) cur = g.to; }
    const end = lastSeen && lastSeen > cur ? lastSeen : cur;
    windows.push({ from: cur, to: end });
  }
  // A decision whose window (from_t..t) reaches outside the covered time.
  const outside = decisions.filter((e) => {
    const from = typeof e.from_t === "string" ? e.from_t : e.t;
    if (!since || from < since) return true;
    return gaps.some((g) => from < g.to && e.t > g.from);
  }).length;
  return {
    since, lastSeen, recorders: starts.map((s) => ({ t: s.t, recorder: s.recorder, every_s: s.every_s ?? null, mode: recorderMode(s) })),
    windows, gaps, notCoveredBefore: since && firstSnapshotT && firstSnapshotT < since ? { from: firstSnapshotT, to: since } : null,
    decisionsOutsideCoverage: outside, decisions: decisions.length,
  };
}

// How a recorder saw the edit. The server's autopilot and the file-mode recorder
// read saved files; `journal watch` and the live-mode recorder read the timeline.
export function recorderMode(start) {
  if (start.mode === "file" || start.mode === "live") return start.mode;
  if (start.recorder === "server") return "file";
  if (start.recorder === "watch" || start.recorder === "cep-recorder") return "live";
  return null;
}

// The granularity statement for a cue sheet or report: what one recorded change stands for.
export const GRANULARITY = {
  file: "recorded at each project save / Premiere auto-save: edits made between two saves show up as one change at the later save",
  live: "recorded at each look at the open timeline (about once a minute, and after Premiere reports a change)",
};
export function granularity(c) {
  const modes = [...new Set((c.recorders || []).map((r) => r.mode).filter(Boolean))].sort();
  return modes.map((m) => GRANULARITY[m]).join("; ") || null;
}

export function coverageMarkdown(c) {
  const L = ["## Coverage"];
  if (!c.since) { L.push("No recorder has written to this journal yet (recorders write coverage from 0.9 on): nothing is known about when it was watched."); return L.join("\n"); }
  L.push(`Recorders looked at this project from ${c.since}${c.lastSeen ? ` to ${c.lastSeen}` : ""}. A gap is a time when no recorder looked; edits made then show up later as one diff.`);
  const g = granularity(c);
  if (g) L.push(`Granularity: ${g}.`);
  if (c.notCoveredBefore) L.push(`- not covered: ${c.notCoveredBefore.from} to ${c.notCoveredBefore.to} (before the first recorder)`);
  for (const w of c.windows) L.push(`- covered: ${w.from} to ${w.to}`);
  for (const g of c.gaps) L.push(`- gap: ${g.from} to ${g.to} (${g.seconds ?? "?"} s, expected a look every ${g.expected_every_s ?? "?"} s)`);
  L.push(`- decisions whose window reaches outside covered time: ${c.decisionsOutsideCoverage} of ${c.decisions}`);
  return L.join("\n");
}

// ---- verify ----------------------------------------------------------------

export function verify(dir) {
  const events = verifyFile(join(dir, EVENTS_FILE)), origin = verifyFile(join(dir, ORIGIN_FILE));
  return { dir, ok: events.ok && origin.ok, events, origin };
}

// ---- the hand report -------------------------------------------------------

function quantile(sorted, q) {
  if (!sorted.length) return null;
  const pos = (sorted.length - 1) * q, lo = Math.floor(pos), hi = Math.ceil(pos);
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo);
}

function stats(values) {
  const s = [...values].filter((v) => v != null && !Number.isNaN(v)).sort((a, b) => a - b);
  if (!s.length) return { n: 0 };
  const mean = s.reduce((a, b) => a + b, 0) / s.length;
  return { n: s.length, min: r3(s[0]), p10: r3(quantile(s, 0.1)), median: r3(quantile(s, 0.5)), mean: r3(mean), p90: r3(quantile(s, 0.9)), max: r3(s[s.length - 1]) };
}

const BUCKETS = [[0, 1, "<1s"], [1, 2, "1-2s"], [2, 4, "2-4s"], [4, 8, "4-8s"], [8, Infinity, ">8s"]];

// Shape of one sequence as it stands: shot lengths on V1, gaps, J/L cuts.
export function sequenceShape(seq) {
  const fps = seq.fps || 25;
  const v1 = (seq.video || []).find((t) => t.index === 0) || { clips: [] };
  const a1 = (seq.audio || []).find((t) => t.index === 0) || { clips: [] };
  const shots = v1.clips.map((c) => c.end - c.start);
  const hist = {};
  for (const [lo, hi, label] of BUCKETS) hist[label] = shots.filter((d) => d >= lo && d < hi).length;
  const gaps = [];
  for (let i = 1; i < v1.clips.length; i++) { const g = v1.clips[i].start - v1.clips[i - 1].end; if (g > 0.5 / fps) gaps.push(r3(g)); }
  const vCuts = v1.clips.slice(1).map((c) => c.start);
  const aCuts = a1.clips.slice(1).map((c) => c.start);
  const jl = [];
  for (const ac of aCuts) {
    const nearest = vCuts.reduce((best, vc) => (best == null || Math.abs(vc - ac) < Math.abs(best - ac) ? vc : best), null);
    if (nearest != null) { const off = Math.round((ac - nearest) * fps); if (Math.abs(off) >= 2 && Math.abs(off) <= fps * 3) jl.push(off); }
  }
  const duration = seq.end || (v1.clips.length ? v1.clips[v1.clips.length - 1].end : 0);
  return {
    sequence: seq.name, fps: r3(fps), width: seq.width, height: seq.height, duration: r3(duration),
    shotsV1: v1.clips.length, shotLength: stats(shots), shotLengthFrames: stats(shots.map((d) => Math.round(d * fps))), histogram: hist,
    cutsPerMinute: duration ? r3(Math.max(v1.clips.length - 1, 0) / (duration / 60)) : null,
    gapsV1: gaps.length, gapSeconds: gaps.slice(0, 20),
    videoTracksUsed: (seq.video || []).filter((t) => t.clipCount).length, audioTracksUsed: (seq.audio || []).filter((t) => t.clipCount).length,
    jlCuts: { count: jl.length, ofAudioCuts: aCuts.length, offsetsFrames: stats(jl.map(Math.abs)), jLeading: jl.filter((o) => o < 0).length, lTrailing: jl.filter((o) => o > 0).length },
  };
}

// What the events say about the hand: how much is trimmed and where,
// how often cuts move, how many razors, at what tempo.
export function handReport(events, snapshots) {
  const byType = {};
  for (const e of events) byType[e.type] = (byType[e.type] || 0) + 1;
  const heads = events.filter((e) => e.type === "trim_head"), tails = events.filter((e) => e.type === "trim_tail");
  const times = [...new Set(events.map((e) => e.t))].sort();
  let activeMinutes = 0;
  for (let i = 1; i < times.length; i++) { const d = (new Date(times[i]) - new Date(times[i - 1])) / 60000; if (d <= 30) activeMinutes += d; }
  const rep = {
    events: events.length, byType, snapshots: snapshots.length,
    period: times.length ? { from: times[0], to: times[times.length - 1], activeMinutes: Math.round(activeMinutes) } : null,
    editsPerActiveHour: activeMinutes ? r3(events.length / (activeMinutes / 60)) : null,
    trimHead: { n: heads.length, shortened: heads.filter((e) => e.shortened).length, framesAbs: stats(heads.map((e) => Math.abs(e.frames))) },
    trimTail: { n: tails.length, shortened: tails.filter((e) => e.shortened).length, framesAbs: stats(tails.map((e) => Math.abs(e.frames))) },
    moves: stats(events.filter((e) => e.type === "move").map((e) => Math.abs(e.frames))),
    splits: events.filter((e) => e.type === "split").length,
    removedShotFrames: stats(events.filter((e) => e.type === "removed" && e.kind === "video").map((e) => e.durationFrames)),
    addedShotFrames: stats(events.filter((e) => e.type === "added" && e.kind === "video").map((e) => e.durationFrames)),
    videoVsAudioEdits: { video: events.filter((e) => e.kind === "video").length, audio: events.filter((e) => e.kind === "audio").length },
    bySequence: {},
  };
  for (const e of events) rep.bySequence[e.sequence] = (rep.bySequence[e.sequence] || 0) + 1;
  return rep;
}

export function report(dir) {
  const files = listSnapshots(dir);
  const all = readEvents(dir);
  const events = all.filter((e) => !isMarker(e));
  const latest = files.length ? loadSnapshot(files[files.length - 1]) : null;
  return {
    dir, snapshots: files.length, first: files.length ? loadSnapshot(files[0]).t : null, last: latest ? latest.t : null,
    project: latest ? latest.project : null,
    shapes: latest ? latest.sequences.map(sequenceShape) : [],
    hand: handReport(events, files),
    origin: safeOrigin(dir, events, latest),
    coverage: coverage(dir, all, files.length ? loadSnapshot(files[0]).t : null),
  };
}

export function reportMarkdown(r) {
  const L = [];
  L.push(`# Editor's journal: ${r.project || basename(r.dir)}`);
  L.push(`${r.snapshots} snapshots, ${r.first || "-"} to ${r.last || "-"}; ${r.hand.events} decisions recorded.`);
  if (r.hand.period) L.push(`Active editing: ~${r.hand.period.activeMinutes} min, ${r.hand.editsPerActiveHour ?? "-"} decisions per active hour.`);
  L.push("");
  L.push("## Decisions");
  for (const [k, v] of Object.entries(r.hand.byType).sort((a, b) => b[1] - a[1])) L.push(`- ${k}: ${v}`);
  const th = r.hand.trimHead, tt = r.hand.trimTail;
  if (th.n) L.push(`- head trims: ${th.n} (${th.shortened} shortened), median ${th.framesAbs.median} frames, p90 ${th.framesAbs.p90}`);
  if (tt.n) L.push(`- tail trims: ${tt.n} (${tt.shortened} shortened), median ${tt.framesAbs.median} frames, p90 ${tt.framesAbs.p90}`);
  if (r.hand.moves.n) L.push(`- moves: ${r.hand.moves.n}, median ${r.hand.moves.median} frames`);
  if (r.hand.splits) L.push(`- razor splits: ${r.hand.splits}`);
  L.push("");
  L.push("## Sequences as they stand");
  for (const s of r.shapes) {
    L.push(`### ${s.sequence} (${s.width}x${s.height}, ${s.fps} fps, ${s.duration} s)`);
    L.push(`- V1 shots: ${s.shotsV1}, length median ${s.shotLength.median ?? "-"} s (p10 ${s.shotLength.p10 ?? "-"}, p90 ${s.shotLength.p90 ?? "-"}), ${s.cutsPerMinute ?? "-"} cuts/min`);
    L.push(`- histogram: ${Object.entries(s.histogram).map(([k, v]) => `${k} ${v}`).join(", ")}`);
    L.push(`- J/L cuts: ${s.jlCuts.count} of ${s.jlCuts.ofAudioCuts} audio cuts (J ${s.jlCuts.jLeading}, L ${s.jlCuts.lTrailing}), median offset ${s.jlCuts.offsetsFrames.median ?? "-"} frames`);
    if (s.gapsV1) L.push(`- gaps on V1: ${s.gapsV1}`);
    L.push(`- tracks used: V ${s.videoTracksUsed}, A ${s.audioTracksUsed}`);
  }
  if (r.origin) { L.push(""); L.push(originMarkdown(r.origin)); }
  if (r.coverage) { L.push(""); L.push(coverageMarkdown(r.coverage)); }
  return L.join("\n");
}

// Add a snapshot to the journal: save it, diff against the previous one,
// append the events. Returns what happened.
// `recorder`: the running recorder making this look (default: the one this
// process set with setRecorder; null for a one-off). Origin of the new events
// goes to events.origin.jsonl, never into events.jsonl.
export function record(dir, snap, meta = {}, { recorder, now } = {}) {
  const rec = recorder === undefined ? currentRecorder : recorder;
  if (rec) { try { observe(dir, rec, now ? now() : new Date()); } catch {} }
  const r = saveSnapshot(dir, snap);
  if (!r.saved) return { saved: false, file: r.file, hash: r.hash, events: 0 };
  let events = 0, diff = null;
  if (r.previous) {
    diff = diffSnapshots(r.previous, snap);
    const rows = eventRows(diff, meta).map((e) => ({ id: randomUUID(), ...e }));
    events = appendEvents(dir, rows);
    if (rows.length) persistOrigin(dir, rows, snap.project);
  }
  return { saved: true, file: r.file, hash: r.hash, events, diff };
}

export function fileMtime(path) {
  try { return statSync(path).mtime; } catch { return null; }
}
