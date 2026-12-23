// OpenTimelineIO export with provenance metadata (1.0).
//
// One .otio file per sequence of a journal snapshot: tracks, clips, gaps and
// media references in the plain OTIO JSON format (Timeline.1, Stack.1,
// Track.1, Clip.2, Gap.1), readable by opentimelineio 0.15 or newer and by
// the editors and tools that import OTIO.
//
// The provenance sits in each object's metadata under one key, NAMESPACE, so
// other tools keep it and ignore it:
//
//   timeline.metadata[NAMESPACE]  schema, project, sequence, the record's head
//                                 hash, counts by origin, coverage, a statement
//   clip.metadata[NAMESPACE]      the recorded decisions on this clip's source
//                                 fragment: type, time, origin, reason, tool,
//                                 fate, event id and hash
//
// A record of what was observed, written by this tool. It is not a signature:
// anyone can edit the metadata of an .otio file.

export const NAMESPACE = "premiere_claude_bridge";
export const SCHEMA = "pcb.provenance/1";
export const STATEMENT = "Edit decisions observed by premiere-claude-bridge and their origin as far as it could tell. A record, not a proof of authorship; not_via_bridge does not mean a person made the edit.";

const RT = (value, rate) => ({ OTIO_SCHEMA: "RationalTime.1", rate, value });
const TR = (start, dur, rate) => ({ OTIO_SCHEMA: "TimeRange.1", duration: RT(dur, rate), start_time: RT(start, rate) });
const fr = (sec, fps) => Math.round(Number(sec) * fps);

export function fileUrl(path) {
  if (!path) return "";
  if (/^[a-z]+:\/\//i.test(path)) return path;
  const p = path.replace(/\\/g, "/");
  return "file://" + (p.startsWith("/") ? "" : "/") + p.split("/").map((s) => (/^[A-Za-z]:$/.test(s) ? s : encodeURIComponent(s))).join("/");
}

const norm = (v) => String(v || "").normalize("NFC");
const sameMedia = (a, b) => (a.path && b.path ? norm(a.path) === norm(b.path) : norm(a.name) === norm(b.name));
const num = (v) => (v === "" || v == null ? null : Number(v));
const overlap = (a0, a1, b0, b1) => a0 != null && b0 != null && Math.min(a1, b1) - Math.max(a0, b0) > 0.005;

// Decisions recorded on this clip: same media and an overlapping source
// fragment (or, without source times, the same track and timeline place).
export function decisionsForClip(clip, track, kind, seq, decisions) {
  const mine = decisions.filter((d) => (d.sequenceID && seq.sequenceID ? d.sequenceID === seq.sequenceID : d.sequence === seq.name) && d.kind === kind && sameMedia(d, clip));
  return mine.filter((d) => {
    const din = num(d.inPoint), dout = num(d.outPoint);
    if (clip.inPoint != null && din != null) return overlap(clip.inPoint, clip.outPoint, din, dout) || overlap(clip.inPoint, clip.outPoint, num(d.fromIn), num(d.fromOut));
    return Number(d.track) === track && overlap(clip.start, clip.end, num(d.start), num(d.end));
  });
}

const decisionMeta = (d) => ({
  id: d.id || null, t: d.t || null, from_t: d.from_t || null, type: d.type, origin: d.origin, origin_reason: d.origin_reason || null,
  tool: d.tool || null, fate: d.fate || null, event_hash: d.hash || null,
});

function trackOf(t, kind, fps, seq, decisions, mediaFps) {
  const children = [];
  let cursor = 0;
  const clips = [...(t.clips || [])].sort((a, b) => a.start - b.start);
  for (const c of clips) {
    const s = fr(c.start, fps), e = fr(c.end, fps);
    if (e <= cursor) continue; // fully under the previous clip: OTIO tracks are sequential
    const start = Math.max(s, cursor);
    if (start > cursor) children.push({ OTIO_SCHEMA: "Gap.1", name: "", source_range: TR(0, start - cursor, fps), effects: [], markers: [], metadata: {}, enabled: true });
    const dur = e - start;
    const srcFps = mediaFps || fps;
    const inF = c.inPoint == null ? 0 : fr(c.inPoint, srcFps) + Math.round((start - s) * srcFps / fps);
    const ds = decisionsForClip(c, t.index, kind, seq, decisions);
    const meta = { schema: SCHEMA, decisions: ds.map(decisionMeta) };
    if (ds.length) meta.last_origin = ds[ds.length - 1].origin;
    if (c.reverse) meta.reverse = true;
    const speed = c.inPoint == null || c.end === c.start ? 1 : (c.outPoint - c.inPoint) / (c.end - c.start);
    // A source start before the media's first frame goes to zero; the frame as read stays in the metadata.
    if (inF < 0) meta.source_start_frame = inF;
    if (Math.abs(speed - 1) > 0.02) meta.speed = Math.round(speed * 1000) / 1000;
    children.push({
      OTIO_SCHEMA: "Clip.2", name: c.name || "", enabled: true,
      source_range: TR(Math.max(0, inF), dur, fps),
      media_references: { DEFAULT_MEDIA: { OTIO_SCHEMA: "ExternalReference.1", name: c.name || "", available_range: null, available_image_bounds: null, metadata: {}, target_url: fileUrl(c.path) } },
      active_media_reference_key: "DEFAULT_MEDIA",
      effects: [], markers: [], metadata: { [NAMESPACE]: meta },
    });
    cursor = e;
  }
  return { OTIO_SCHEMA: "Track.1", name: `${kind === "video" ? "V" : "A"}${t.index + 1}`, kind: kind === "video" ? "Video" : "Audio", source_range: null, enabled: true, effects: [], markers: [], metadata: {}, children };
}

// One OTIO timeline for one sequence. `decisions`: journal rows with origin
// (and fate, tool) of the whole project; `record`: timeline-level provenance.
export function timelineFromSequence(seq, { project = "", decisions = [], record = {} } = {}) {
  const fps = Number(seq.fps) > 0 ? Number(seq.fps) : 25;
  const tracks = [
    ...(seq.video || []).map((t) => trackOf(t, "video", fps, seq, decisions)),
    ...(seq.audio || []).map((t) => trackOf(t, "audio", fps, seq, decisions)),
  ];
  const mine = decisions.filter((d) => (d.sequenceID && seq.sequenceID ? d.sequenceID === seq.sequenceID : d.sequence === seq.name));
  const byOrigin = {};
  for (const d of mine) byOrigin[d.origin] = (byOrigin[d.origin] || 0) + 1;
  return {
    OTIO_SCHEMA: "Timeline.1", name: seq.name || "",
    global_start_time: null,
    metadata: { [NAMESPACE]: { schema: SCHEMA, statement: STATEMENT, project, sequence: seq.name || "", sequence_id: seq.sequenceID || null, fps, width: seq.width ?? null, height: seq.height ?? null, decisions: mine.length, by_origin: byOrigin, ...record } },
    tracks: { OTIO_SCHEMA: "Stack.1", name: "tracks", source_range: null, enabled: true, effects: [], markers: [], metadata: {}, children: tracks },
  };
}

// OTIO reads RationalTime rate and value as doubles and refuses a JSON integer
// there ("type mismatch"); JavaScript writes 24.0 as 24, so whole numbers get ".0".
export const toOtio = (timeline) => JSON.stringify(timeline, null, 2).replace(/("(?:rate|value)": )(-?\d+)(?=\s*[,}\n])/g, "$1$2.0") + "\n";
