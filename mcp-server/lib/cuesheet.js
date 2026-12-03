// The AI cue sheet: the journal's timeline decisions as a list a producer can
// attach to an AI-use declaration, laid out like a music cue sheet (one row
// per decision, record timecode in/out, source, origin).
//
// It is a RECORD of what the bridge observed on this computer, never a
// certificate or a proof of authorship: edits made with tools outside the
// bridge, or while no recorder was running, are not in it. The wording in
// every output says so.
//
// Reads only local files: events.jsonl, events.origin.jsonl, ai-actions.jsonl,
// snapshots. Writes the CSV and HTML only where asked.

import { mkdirSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import { basename, join } from "node:path";
import { homedir } from "node:os";
import * as JR from "./journal.js";
import { attributeEvents, fateOf, originContext, ORIGINS } from "./origin.js";
import { headFile } from "./chain.js";

export const EXPORT_ROOT = process.env.PREMIERE_EXPORT_DIR || join(homedir(), ".premiere-bridge", "exports");

export const TITLE = "AI cue sheet - edit decision record";
export const STATEMENT = "This document lists edit decisions recorded by premiere-claude-bridge on this computer. It records what was observed; it is not a certificate or proof of authorship. Edits made with tools outside the bridge, or while the recorder was not running, are not observed.";
export const ORIGIN_TEXT = {
  via_bridge_ai: "AI proposed via bridge (logged)",
  not_via_bridge: "No bridge AI call recorded",
  unresolved: "Unresolved",
};
export const DECLARED_TITLE = "Other AI tools used in this production (declared by the producer, not recorded)";

const TOOL_VERSION = (() => {
  try { return JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")).version; } catch { return "unknown"; }
})();

// ---- timecode --------------------------------------------------------------

// Drop-frame only for 29.97 / 59.94 and only when the sequence says so.
const isDropRate = (fps) => Math.abs(fps - 29.97) < 0.01 || Math.abs(fps - 59.94) < 0.01;

export function framesAt(seconds, fps) {
  return Math.round(Number(seconds) * fps);
}

// HH:MM:SS:FF for a frame count. Non-drop counts frames against the rounded
// rate (29.97 counts as 30 frames a "second", so the clock runs slow against
// the wall); drop-frame skips frame numbers 0 and 1 (0-3 at 59.94) at the
// start of every minute except each tenth, and uses ';' before the frames.
export function timecode(frames, fps, { dropFrame = false } = {}) {
  if (frames == null || !Number.isFinite(frames) || !fps) return "";
  const neg = frames < 0;
  let f = Math.abs(Math.round(frames));
  const base = Math.round(fps);
  const drop = dropFrame && isDropRate(fps);
  if (drop) {
    const d = base === 60 ? 4 : 2;
    const per10 = base * 600 - d * 9, per1 = base * 60 - d;
    const tens = Math.floor(f / per10), rem = f % per10;
    f += d * 9 * tens + (rem > d ? d * Math.floor((rem - d) / per1) : 0);
  }
  const ff = f % base, s = Math.floor(f / base), ss = s % 60, mm = Math.floor(s / 60) % 60, hh = Math.floor(s / 3600);
  const p = (n) => String(n).padStart(2, "0");
  return `${neg ? "-" : ""}${p(hh)}:${p(mm)}:${p(ss)}${drop ? ";" : ":"}${p(ff)}`;
}

// ---- data ------------------------------------------------------------------

const isOwnFolder = (dir, project) => !!project && basename(dir) === JR.slug(project);

// Frame rate and drop-frame flag per sequence, the newest snapshot that has it winning.
function sequenceRates(dir) {
  const rates = new Map();
  for (const f of JR.listSnapshots(dir)) {
    let s;
    try { s = JR.loadSnapshot(f); } catch { continue; }
    for (const q of s.sequences || []) {
      if (!q.fps) continue;
      const v = { fps: Number(q.fps), dropFrame: q.dropFrame === true || q.dropframe === true };
      if (q.sequenceID) rates.set("id:" + q.sequenceID, v);
      if (q.name) rates.set("name:" + q.name, v);
    }
  }
  return rates;
}

const trackLabel = (e) => (e.kind === "video" ? "V" : e.kind === "audio" ? "A" : "") + (e.kind === "video" || e.kind === "audio" ? (Number(e.track) || 0) + 1 : "");

const inRange = (t, from, to) => {
  const ms = Date.parse(t);
  if (Number.isNaN(ms)) return !from && !to;
  return (!from || ms >= Date.parse(from)) && (!to || ms <= Date.parse(to));
};

const overlapsPeriod = (a, b, from, to) => (!to || a <= to) && (!from || b >= from);

function readHead(file) {
  try { const h = JSON.parse(readFileSync(headFile(file), "utf8")); return typeof h.hash === "string" ? h.hash : null; } catch { return null; }
}

function chainSummary(v, file) {
  const status = !v.exists ? "missing" : v.ok ? "OK" : `broken at line ${v.firstBroken?.line ?? "?"}`;
  return { file: basename(file), status, ok: v.ok, brokenLine: v.firstBroken?.line ?? null, brokenReason: v.firstBroken?.reason ?? null,
    lines: v.lines, preChain: v.preChain, chained: v.chained, head: readHead(file), headCheck: v.head };
}

// Everything the cue sheet shows, for one journal folder.
// seq: sequence name or id; from/to: ISO times on the event time; fullPaths: media paths instead of file names.
export function buildCueSheet(dir, { seq = null, from = null, to = null, fullPaths = false, now = new Date() } = {}) {
  if (!existsSync(dir)) throw new Error(`cue sheet: no journal at ${dir}`);
  const all = JR.readEvents(dir);
  const latest = JR.latestSnapshot(dir);
  const project = latest?.project || basename(dir);
  const persisted = JR.readPersistedOrigin(dir);

  // Origin: as recorded with the event; worked out now for events recorded before 0.9.
  let ctx = null;
  try { ctx = originContext(dir, { ownFolder: isOwnFolder(dir, project) }); } catch {}
  const decisions = all.filter((e) => !JR.isMarker(e));
  const kept = (e) => { const p = typeof e.id === "string" ? persisted[e.id] : null; return p && ORIGINS.includes(p.origin) ? p : null; };
  let computed = [];
  try {
    computed = ctx ? attributeEvents(decisions.filter((e) => !kept(e)), ctx.actions, { since: ctx.since, trackedHost: ctx.trackedHost, oldSessions: ctx.oldSessions, verified: ctx.verified, presence: ctx.presence }) : [];
  } catch { computed = []; }
  let k = 0;
  const attributed = decisions.map((e) => {
    const p = kept(e);
    if (p) return { ...e, origin: p.origin, origin_reason: p.origin_reason ?? null, action_ids: Array.isArray(p.action_ids) ? p.action_ids : [], originAt: "record" };
    const c = computed[k++];
    return c ? { ...c, originAt: "report" } : { ...e, origin: "unresolved", origin_reason: "no_origin", action_ids: [], originAt: "report" };
  });

  // What became of each AI edit, newest first so two edits cannot claim one clip.
  const fates = new Map(), claimed = new Set();
  for (let i = attributed.length - 1; i >= 0; i--) {
    const r = attributed[i];
    if (r.origin !== "via_bridge_ai") continue;
    try { fates.set(i, fateOf(r, latest, claimed)); } catch {}
  }

  const actions = new Map((ctx?.actions || []).filter((a) => !a.damaged).map((a) => [a.id, a]));
  const rates = sequenceRates(dir);
  const seqMatch = (e) => !seq || e.sequence === seq || e.sequenceID === seq;

  const rows = [];
  attributed.forEach((e, i) => {
    if (!seqMatch(e) || !inRange(e.t, from, to)) return;
    const rate = rates.get("id:" + e.sequenceID) || rates.get("name:" + e.sequence) || null;
    const fps = rate?.fps || null, df = !!rate?.dropFrame;
    const hasTime = fps && e.start !== "" && e.start != null && e.end !== "" && e.end != null;
    const ai = e.origin === "via_bridge_ai" ? (e.action_ids || []).map((id) => actions.get(id)).filter(Boolean) : [];
    const uniq = (xs) => [...new Set(xs.filter((x) => x && x !== "unknown"))].join("; ") || (ai.length ? "unknown" : "");
    rows.push({
      sequence: e.sequence || "",
      recordIn: hasTime ? timecode(framesAt(e.start, fps), fps, { dropFrame: df }) : "",
      recordOut: hasTime ? timecode(framesAt(e.end, fps), fps, { dropFrame: df }) : "",
      fps: fps ? Math.round(fps * 1000) / 1000 : null,
      dropFrame: !!(df && fps && isDropRate(fps)),
      track: trackLabel(e),
      source: e.path ? (fullPaths ? e.path : basename(e.path)) : (e.name || ""),
      type: e.type || "",
      origin: e.origin,
      originText: ORIGIN_TEXT[e.origin] || ORIGIN_TEXT.unresolved,
      originReason: e.origin_reason || "",
      aiClient: e.origin === "via_bridge_ai" ? uniq(ai.map((a) => a.client)) : "",
      aiModel: e.origin === "via_bridge_ai" ? uniq(ai.map((a) => a.model)) : "",
      aiVersion: e.origin === "via_bridge_ai" ? uniq(ai.map((a) => a.client_version)) : "",
      actionIds: e.origin === "via_bridge_ai" ? (e.action_ids || []).join("; ") : "",
      fate: fates.get(i) || "",
      t: e.t || "",
      hash: e.hash || "",
      id: e.id || "",
      fromT: typeof e.from_t === "string" ? e.from_t : e.t || "",
    });
  });

  // Without --from, the period starts at the earliest snapshot a listed decision was compared against.
  const starts = rows.map((r) => r.fromT).filter(Boolean).sort(), times = rows.map((r) => r.t).filter(Boolean).sort();
  const period = { from: from || starts[0] || null, to: to || times[times.length - 1] || null };
  const cov = JR.coverage(dir, all, (() => { const f = JR.listSnapshots(dir)[0]; try { return f ? JR.loadSnapshot(f).t : null; } catch { return null; } })());
  const pf = period.from, pt = period.to;
  const v = JR.verify(dir);

  const spansGap = (r) => !cov.since || r.fromT < cov.since || cov.gaps.some((g) => r.fromT < g.to && r.t > g.from);
  const outside = rows.filter(spansGap).length;

  const byOrigin = Object.fromEntries(ORIGINS.map((o) => [o, 0]));
  const byType = {};
  for (const r of rows) { byOrigin[r.origin] = (byOrigin[r.origin] || 0) + 1; byType[r.type] = (byType[r.type] || 0) + 1; }

  return {
    title: TITLE, statement: STATEMENT, kind: "record",
    header: {
      project, journal: dir,
      sequences: [...new Set(rows.map((r) => r.sequence).filter(Boolean))],
      sequenceFilter: seq, period,
      coverage: {
        since: cov.since, lastSeen: cov.lastSeen,
        windows: cov.windows.filter((w) => overlapsPeriod(w.from, w.to, pf, pt)),
        gaps: cov.gaps.filter((g) => overlapsPeriod(g.from, g.to, pf, pt)),
        notCoveredBefore: cov.notCoveredBefore,
        noRecorder: !cov.since,
        granularity: JR.granularity(cov),
        decisionsOutsideCoverage: outside,
      },
      chain: { ok: v.ok, events: chainSummary(v.events, join(dir, JR.EVENTS_FILE)), origin: chainSummary(v.origin, join(dir, JR.ORIGIN_FILE)) },
      counts: { decisions: rows.length, byOrigin, byType },
      toolVersion: TOOL_VERSION, generated: new Date(now).toISOString(), fullPaths: !!fullPaths,
    },
    rows,
  };
}

// ---- CSV -------------------------------------------------------------------

export const CSV_COLUMNS = [
  ["sequence", "Sequence"], ["recordIn", "Record in"], ["recordOut", "Record out"], ["fps", "FPS"], ["track", "Track"],
  ["source", "Source clip"], ["type", "Decision type"], ["origin", "Origin"], ["originText", "Origin (plain)"],
  ["originReason", "Origin reason"], ["aiClient", "AI client"], ["aiModel", "AI model"], ["aiVersion", "AI client version"],
  ["actionIds", "AI action id"], ["fate", "Fate"], ["t", "Event time (UTC)"], ["hash", "Event hash"],
];

// RFC 4180: fields with a comma, quote, CR or LF are quoted, quotes doubled; lines end with CRLF.
export function csvField(v) {
  const s = v == null ? "" : String(v);
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function toCsv(sheet) {
  const lines = [CSV_COLUMNS.map(([, h]) => csvField(h)).join(",")];
  for (const r of sheet.rows) lines.push(CSV_COLUMNS.map(([k]) => csvField(r[k])).join(","));
  return lines.join("\r\n") + "\r\n";
}

// ---- HTML ------------------------------------------------------------------

export const esc = (v) => String(v == null ? "" : v).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");

const CSS = `
@page { size: A4 landscape; margin: 12mm; }
* { box-sizing: border-box; }
body { font-family: -apple-system, "Helvetica Neue", Arial, sans-serif; font-size: 10pt; color: #111; margin: 0 auto; max-width: 297mm; padding: 8mm; }
h1 { font-size: 16pt; margin: 0 0 4mm; }
h2 { font-size: 11.5pt; margin: 6mm 0 2mm; border-bottom: 1px solid #999; padding-bottom: 1mm; }
.statement { border: 1.5px solid #111; padding: 3mm 4mm; margin: 0 0 4mm; font-size: 10pt; }
dl.meta { display: grid; grid-template-columns: 48mm 1fr; gap: 1mm 4mm; margin: 0; }
dl.meta dt { font-weight: 600; }
dl.meta dd { margin: 0; overflow-wrap: anywhere; }
ul { margin: 1mm 0 1mm 5mm; padding: 0; }
.bad { font-weight: 700; }
.mono { font-family: Menlo, Consolas, monospace; font-size: 8pt; overflow-wrap: anywhere; }
table { border-collapse: collapse; width: 100%; font-size: 8pt; }
th, td { border: 0.6px solid #888; padding: 1mm 1.4mm; vertical-align: top; text-align: left; }
th { background: #eee; }
thead { display: table-header-group; }
tr { page-break-inside: avoid; break-inside: avoid; }
td.tc { font-family: Menlo, Consolas, monospace; white-space: nowrap; }
td.hash { font-family: Menlo, Consolas, monospace; font-size: 6.5pt; overflow-wrap: anywhere; max-width: 30mm; }
.o-via_bridge_ai { background: #f3f3f3; }
table.declared td { height: 9mm; }
.sign { margin-top: 10mm; display: grid; grid-template-columns: 1fr 1fr 1fr; gap: 8mm; }
.sign div { border-top: 1px solid #111; padding-top: 1mm; font-size: 9pt; }
.foot { margin-top: 6mm; font-size: 8pt; color: #444; }
@media print { body { padding: 0; max-width: none; } h2 { break-after: avoid; } }
`;

function chainLine(c) {
  const parts = [c.status];
  if (c.preChain) parts.push(`${c.preChain} pre-chain line${c.preChain === 1 ? "" : "s"} (written before the chain started)`);
  if (c.brokenReason) parts.push(c.brokenReason);
  return parts.join("; ");
}

export function toHtml(sheet) {
  const h = sheet.header, c = h.coverage;
  const L = [];
  L.push("<!DOCTYPE html>", '<html lang="en">', "<head>", '<meta charset="utf-8">', `<title>${esc(TITLE)} - ${esc(h.project)}</title>`, `<style>${CSS}</style>`, "</head>", "<body>");
  L.push(`<h1>${esc(TITLE)}</h1>`);
  L.push(`<p class="statement">${esc(STATEMENT)}</p>`);

  L.push("<h2>Header</h2>", '<dl class="meta">');
  const row = (k, v, cls = "") => L.push(`<dt>${esc(k)}</dt><dd${cls ? ` class="${cls}"` : ""}>${v}</dd>`);
  row("Project", esc(h.project));
  row("Sequences covered", esc(h.sequences.length ? h.sequences.join(", ") : "none") + (h.sequenceFilter ? ` (filtered: ${esc(h.sequenceFilter)})` : ""));
  row("Period", `${esc(h.period.from || "-")} to ${esc(h.period.to || "-")}`);
  row("Recorder coverage", c.noRecorder ? "No recorder wrote coverage to this journal: when it was watched is not known."
    : c.windows.length ? "<ul>" + c.windows.map((w) => `<li>${esc(w.from)} to ${esc(w.to)}</li>`).join("") + "</ul>" : "none in this period");
  if (c.granularity) row("Recording granularity", esc(c.granularity.charAt(0).toUpperCase() + c.granularity.slice(1)));
  row("Gaps (not observed)", (c.notCoveredBefore ? `<ul><li>${esc(c.notCoveredBefore.from)} to ${esc(c.notCoveredBefore.to)} (before the first recorder)</li></ul>` : "")
    + (c.gaps.length ? "<ul>" + c.gaps.map((g) => `<li>${esc(g.from)} to ${esc(g.to)} (${esc(g.seconds ?? "?")} s without a look)</li>`).join("") + "</ul>" : (c.notCoveredBefore ? "" : "none recorded")), c.gaps.length ? "bad" : "");
  row("Decisions spanning a gap", `${esc(c.decisionsOutsideCoverage)} of ${esc(h.counts.decisions)} (made at some time in a window that was not fully observed)`);
  row("Hash chain, events.jsonl", esc(chainLine(h.chain.events)), h.chain.events.ok ? "" : "bad");
  row("Hash chain, events.origin.jsonl", esc(chainLine(h.chain.origin)), h.chain.origin.ok ? "" : "bad");
  row("Head hash", `<span class="mono">${esc(h.chain.events.head || "none")}</span>`);
  row("Tool", `premiere-claude-bridge ${esc(h.toolVersion)}`);
  row("Generated", esc(h.generated));
  L.push("</dl>");

  L.push("<h2>Summary</h2>", `<p>${esc(h.counts.decisions)} timeline decisions recorded in this period.</p>`, "<ul>");
  for (const o of ORIGINS) L.push(`<li>${esc(ORIGIN_TEXT[o])}: ${esc(h.counts.byOrigin[o] || 0)}</li>`);
  L.push("</ul>", "<p>By decision type: " + (Object.entries(h.counts.byType).sort((a, b) => b[1] - a[1]).map(([t, n]) => `${esc(t)} ${esc(n)}`).join(", ") || "none") + "</p>");
  L.push("<p>\"No bridge AI call recorded\" means only that no logged call through the bridge touched the edit; it does not say a person made it. \"AI proposed via bridge (logged)\" says how the edit reached the timeline, not who decided to keep it.</p>");

  L.push("<h2>Decisions</h2>", "<table>", "<thead><tr>" + ["#", "Sequence", "Record in", "Record out", "Track", "Source clip", "Decision", "Origin", "AI client / model / version", "AI action id", "Fate", "Event time (UTC)", "Event hash"].map((x) => `<th>${esc(x)}</th>`).join("") + "</tr></thead>", "<tbody>");
  sheet.rows.forEach((r, i) => {
    const ai = r.origin === "via_bridge_ai" ? [r.aiClient, r.aiModel, r.aiVersion].map((x) => x || "unknown").join(" / ") : "";
    L.push(`<tr class="o-${esc(r.origin)}"><td>${i + 1}</td><td>${esc(r.sequence)}</td><td class="tc">${esc(r.recordIn)}</td><td class="tc">${esc(r.recordOut)}</td><td>${esc(r.track)}</td><td>${esc(r.source)}</td><td>${esc(r.type)}</td><td>${esc(r.originText)}${r.originReason ? ` <span class="mono">(${esc(r.originReason)})</span>` : ""}</td><td>${esc(ai)}</td><td class="mono">${esc(r.actionIds)}</td><td>${esc(r.fate)}</td><td class="mono">${esc(r.t)}</td><td class="hash">${esc(r.hash)}</td></tr>`);
  });
  if (!sheet.rows.length) L.push('<tr><td colspan="13">No decisions recorded in this period.</td></tr>');
  L.push("</tbody>", "</table>");

  L.push(`<h2>${esc(DECLARED_TITLE)}</h2>`);
  L.push("<p>To be filled in by the producer: the phases of production, the nature and purpose of the use, and the tools (as asked by art. 3.4.3 of the Goya 2027 rules). The bridge did not observe these.</p>");
  L.push('<table class="declared"><thead><tr><th style="width:28%">Tool</th><th style="width:22%">Phase</th><th>Nature and purpose</th></tr></thead><tbody>');
  for (let i = 0; i < 8; i++) L.push("<tr><td></td><td></td><td></td></tr>");
  L.push("</tbody></table>");
  L.push('<div class="sign"><div>Producer (name)</div><div>Signature</div><div>Date</div></div>');
  L.push(`<p class="foot">${esc(STATEMENT)} Generated by premiere-claude-bridge ${esc(h.toolVersion)} from the local journal.</p>`);
  L.push("</body>", "</html>");
  return L.join("\n") + "\n";
}

// ---- files -----------------------------------------------------------------

const today = (d) => { const x = new Date(d); const p = (n) => String(n).padStart(2, "0"); return `${x.getFullYear()}-${p(x.getMonth() + 1)}-${p(x.getDate())}`; };

export function writeCueSheet(dir, { out = EXPORT_ROOT, now = new Date(), ...opts } = {}) {
  const sheet = buildCueSheet(dir, { ...opts, now });
  mkdirSync(out, { recursive: true });
  const name = `cuesheet-${JR.slug(sheet.header.project)}-${today(now)}`;
  const csv = join(out, name + ".csv"), html = join(out, name + ".html");
  writeFileSync(csv, toCsv(sheet));
  writeFileSync(html, toHtml(sheet));
  const hd = sheet.header;
  return {
    csv, html, kind: "record", note: STATEMENT,
    project: hd.project, sequences: hd.sequences, period: hd.period, decisions: hd.counts.decisions, byOrigin: hd.counts.byOrigin,
    gaps: hd.coverage.gaps.length, noRecorder: hd.coverage.noRecorder, granularity: hd.coverage.granularity,
    chain: { ok: hd.chain.ok, events: hd.chain.events.status, origin: hd.chain.origin.status, preChain: hd.chain.events.preChain, head: hd.chain.events.head },
  };
}
