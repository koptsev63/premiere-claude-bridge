// A small journal for the AI cue sheet tests and examples/cuesheet-sample.html:
// two sequences (25 and 24 fps), one logged AI trim, edits with no bridge call,
// one edit next to an AI call whose effect is unknown, and one coverage gap.
import { join } from "node:path";
import * as JR from "../../lib/journal.js";
import * as O from "../../lib/origin.js";

export const T = (m, s = 0) => `2026-11-22T10:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}.000Z`;
const clip = (name, start, end, i, o) => ({ name, path: "/Volumes/Media/Film/" + name, start, end, inPoint: i, outPoint: o, duration: end - start });
const track = (kind, index, clips) => ({ kind, index, clipCount: clips.length, clips });
const main = (clips) => ({ name: "Main cut", sequenceID: "seq-main", fps: 25, width: 1920, height: 1080, markers: 0, end: 20, video: [track("video", 0, clips)], audio: [] });
const teaser = (clips) => ({ name: "Teaser", sequenceID: "seq-teaser", fps: 24, width: 1920, height: 1080, markers: 0, end: 10, video: [track("video", 1, clips)], audio: [] });
const snap = (t, m, s) => ({ t, project: "Film.prproj", sequences: [main(m), teaser(s)] });

export const A = clip("a.mp4", 0, 4, 10, 14), B = clip("b.mp4", 4, 10, 20, 26), C = clip('take 3, "alt".mov', 10, 13, 30, 33);
export const D = clip("d.mp4", 0, 5, 0, 5);

export function buildFixture(root) {
  const dir = join(root, "Film");
  O.markTrackingStarted(root, new Date(T(0)));
  const recorder = { session: "rec-1", kind: "watch", every_s: 60, started: T(1) };
  const at = (iso) => ({ recorder, now: () => new Date(iso) });
  const s1 = snap(T(1), [A, B, C], [D]);
  JR.record(dir, s1, {}, at(T(1)));
  JR.record(dir, { ...s1, t: T(2) }, {}, at(T(2))); // unchanged: only a look
  // A logged AI call trims the head of b.mp4.
  const aiState = snap(T(5), [A, clip("b.mp4", 4.4, 10, 20.4, 26), C], [D]);
  const effects = JR.eventRows(JR.diffSnapshots(s1, aiState)).map(({ t, from, from_t, ...e }) => e);
  O.appendAction(dir, { v: 1, id: "a_trim0001", t_start: T(5), t: T(5, 2), tool: "pr_eval_jsx", scope: "structure", channel: "mcp", client: "claude-code", client_version: "2.1.0", model: "claude-opus-5-5", ok: true, sequence: null, sequenceID: null, effects });
  // Recorder away from 10:02 to 10:08: a gap. Meanwhile c is trimmed and d moved, with no bridge call.
  const s2 = snap(T(8), [A, clip("b.mp4", 4.4, 10, 20.4, 26), clip(C.name, 10, 12, 30, 32)], [clip("d.mp4", 1, 6, 0, 5)]);
  JR.record(dir, s2, {}, at(T(8)));
  // An AI call whose effect could not be read, then a.mp4 changes in its window.
  O.appendAction(dir, { v: 1, id: "a_blind0002", t_start: T(9), t: T(9, 5), tool: "pr_eval_jsx", scope: "structure", channel: "mcp", client: "claude-code", client_version: "2.1.0", model: "unknown", ok: false, hung: true, sequence: null, sequenceID: null, effects: null });
  const s3 = snap(T(10), [clip("a.mp4", 0, 3, 10, 13), clip("b.mp4", 4.4, 10, 20.4, 26), clip(C.name, 10, 12, 30, 32)], [clip("d.mp4", 1, 6, 0, 5)]);
  JR.record(dir, s3, {}, at(T(10)));
  return dir;
}
