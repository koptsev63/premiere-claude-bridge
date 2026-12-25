// The AI use declaration record (1.0): one command builds, for a film that is
// already edited, the record a producer attaches to an AI-use declaration.
//
//   pk.js journal declare <Auto-Save folder | .prproj ... | .drp | Project.db | Resolve project folder>
//   pk.js journal declare <project name>      (a journal the bridge already keeps)
//
// From saved states of the edit (Premiere auto-saves and project files,
// Resolve project databases, .drp exports and project backups) it builds a
// journal of its own in the output folder (the editor's own journal is never
// touched), works out the origin of each decision as far as the logs on this
// computer allow, and writes:
//
//   declaration.md     the sheet: fields of the Goya 2027 rules (art. 3.4.3:
//                      phase, nature and purpose, tool), a block for the Spanish
//                      cultural certificate (Orden CLT/641/2025) left to the
//                      producer's signature, what the record saw and did not see
//   declaration.json   everything in the sheet plus every decision and source file
//   decisions.csv      one row per decision
//   otio/*.otio        each sequence as it stands, provenance in clip metadata
//   journal/           the journal built for this record, hash chained
//
// The program says nothing about human involvement. It records what it
// observed; conclusions about human contribution are the producer's to sign.
// `pk.js journal declare --check <declaration.json>` re-checks the record's
// integrity: the record digest, the journal's hash chain and, where the files
// are still there, the hashes of the source files.

import { createHash, randomUUID } from "node:crypto";
import { copyFileSync, createReadStream, existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, join, resolve as presolve } from "node:path";
import { homedir, tmpdir } from "node:os";
import * as JR from "./journal.js";
import { snapshotFromProject } from "./prproj.js";
import * as RS from "./drp.js";
import { attributeEvents, fateOf, originContext, ORIGIN_NOTE } from "./origin.js";
import { appendChained, canonical } from "./chain.js";
import { scanAgentLogs, callsInWindow, describeCalls } from "./agentlogs.js";
import { timelineFromSequence, toOtio, NAMESPACE } from "./otio.js";
import { csvField, timecode, framesAt, EXPORT_ROOT } from "./cuesheet.js";

export const SCHEMA = "pcb.declaration/1";
export const TITLE = "AI use in the edit: provenance record";
export const STATEMENT = "This record lists the edit decisions that premiere-claude-bridge could reconstruct from the saved states of this project, and the origin of each one as far as the logs on this computer allow. It is a record of what was observed. It is not a certificate and not a proof of authorship, and it makes no statement about human involvement.";
export const NOT_HUMAN = "not_via_bridge means only that no logged call through the bridge made the edit. It does not mean a person made it: an AI tool used outside the bridge lands there too.";

// Origins in this record: the bridge's three, plus a time match with another agent's session log.
export const ORIGIN_WORDS = {
  via_bridge_ai: "AI call through the bridge (logged, effect matched)",
  other_agent_window: "An AI agent's session log shows a call to an editing tool of this editor in the same window (time match only)",
  not_via_bridge: "No logged bridge AI call made it (not a statement that a person did)",
  unresolved: "Cannot tell",
};
export const DECLARE_ORIGINS = Object.keys(ORIGIN_WORDS);

const REASON_WORDS = {
  before_tracking: "before the bridge's action log started (or no bridge log on this computer)",
  host_not_tracked: "Resolve: the bridge does not log its own Resolve calls yet",
  no_baseline: "no earlier saved state to compare with",
  mixed_with_ai_action: "same clip touched by an AI call and something else",
  ai_action_effect_unknown: "an AI call whose effect could not be read",
  cli_caller_unknown: "a pk.js command, caller unknown",
  action_log_damaged: "a damaged line in the AI action log",
  older_bridge_session: "a bridge session from before 0.9 was running",
  bridge_server_not_running: "no bridge process ran during the whole window",
  first_state: "already in the first saved state: how it got there was not observed",
  no_bridge_log: "the bridge's logs were not used for this record",
};

// Goya 2027 rules, art. 3.4.3: phase, nature and purpose, tool.
const PHASE = "Editing (montaje)";
export const STRONG_WINDOW_S = 3600; // a time match in a longer window between two saves is weak
const AGENT_NAME = { claude_code: "Claude Code", codex: "Codex" };
const TYPE_WORDS = {
  trim_head: "head trims", trim_tail: "tail trims", move: "moves", slip: "slips", split: "cuts (razor)", speed: "speed changes",
  added: "clips placed", removed: "clips removed", move_track: "track changes", changed: "other clip changes", markers: "marker changes",
  sequence_added: "sequences created", sequence_removed: "sequences deleted",
};

const TOOL_VERSION = (() => {
  try { return JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")).version; } catch { return "unknown"; }
})();

const sha256 = (s) => createHash("sha256").update(s).digest("hex");
const pct = (n, of) => (of ? Math.round((n / of) * 1000) / 10 : 0);

export function fileSha256(path) {
  return new Promise((ok, fail) => {
    const h = createHash("sha256");
    createReadStream(path).on("data", (d) => h.update(d)).on("end", () => ok(h.digest("hex"))).on("error", fail);
  });
}

// ---- sources -----------------------------------------------------------------

const isPremiere = (p) => /\.prproj$/i.test(p);
const isResolve = (p) => /\.drp$/i.test(p) || /(^|[\\/])Project\.db$/i.test(p) || (/(^|[\\/])Project\.db\.[^.\\/]+$/i.test(p) && !/-(journal|wal|shm)$/i.test(p));

function walkFiles(dir, depth, out) {
  let names;
  try { names = readdirSync(dir, { withFileTypes: true }); } catch { return out; }
  for (const d of names) {
    if (d.name.startsWith(".")) continue;
    const p = join(dir, d.name);
    if (d.isDirectory()) { if (depth > 0) walkFiles(p, depth - 1, out); }
    else if (isPremiere(p) || isResolve(p)) out.push(p);
  }
  return out;
}

// Inputs to a list of saved-state files with their editor.
export function collectSources(inputs) {
  const files = new Set();
  for (const raw of inputs) {
    const p = presolve(raw);
    let st;
    try { st = statSync(p); } catch { throw new Error(`declare: not found: ${raw}`); }
    if (st.isDirectory()) for (const f of walkFiles(p, 4, [])) files.add(f);
    else if (isPremiere(p) || isResolve(p)) files.add(p);
    else throw new Error(`declare: not a Premiere project, Premiere auto-save, .drp or Resolve Project.db: ${raw}`);
  }
  return [...files].sort().map((f) => ({ path: f, nle: isPremiere(f) ? "premiere" : "resolve" }));
}

function readSnapshot(src, scratch) {
  const st = statSync(src.path);
  if (src.nle === "premiere") return snapshotFromProject(src.path, { mtime: st.mtime });
  const live = /(^|[\\/])Project\.db$/i.test(src.path);
  return RS.snapshotFromResolve(src.path, { mtime: st.mtime, scratch, source: live ? "resolve-db" : "resolve-backup", live });
}

// ---- build -------------------------------------------------------------------

// A journal of this record's own from the snapshots, oldest first. Origin is
// written later, once it is worked out, so the chained origin file matches the sheet.
function buildJournal(dir, snaps) {
  let previous = null;
  const rows = [];
  for (const snap of snaps) {
    const r = JR.saveSnapshot(dir, snap);
    if (!r.saved) continue;
    if (previous) {
      const diff = JR.diffSnapshots(previous, snap);
      const add = JR.eventRows(diff, { source: snap.source, file: basename(snap.file || "") }).map((e) => ({ id: randomUUID(), ...e }));
      JR.appendEvents(dir, add);
      rows.push(...add);
    }
    previous = snap;
  }
  return JR.readDecisions(dir);
}

const roundS = (ms) => Math.round(ms / 1000);

// How often the edit was saved, and what was not seen.
export function savesCoverage(snaps) {
  const times = snaps.map((s) => s.t).filter(Boolean).sort();
  const gaps = [];
  for (let i = 1; i < times.length; i++) gaps.push({ from: times[i - 1], to: times[i], seconds: roundS(Date.parse(times[i]) - Date.parse(times[i - 1])) });
  const sorted = gaps.map((g) => g.seconds).sort((a, b) => a - b);
  const median = sorted.length ? sorted[Math.floor(sorted.length / 2)] : null;
  const first = snaps[0];
  const clipsAtFirst = first ? (first.sequences || []).reduce((n, q) => n + [...(q.video || []), ...(q.audio || [])].reduce((m, t) => m + (t.clips || []).length, 0), 0) : 0;
  return {
    saves: times.length, first: times[0] || null, last: times[times.length - 1] || null,
    medianSecondsBetweenSaves: median,
    longest: [...gaps].sort((a, b) => b.seconds - a.seconds).slice(0, 5),
    over1h: gaps.filter((g) => g.seconds > 3600).length,
    over24h: gaps.filter((g) => g.seconds > 86400).length,
    firstState: { t: first?.t || null, sequences: (first?.sequences || []).length, clips: clipsAtFirst },
  };
}

function groupBy(xs, key) {
  const m = new Map();
  for (const x of xs) { const k = key(x); m.set(k, [...(m.get(k) || []), x]); }
  return m;
}

function typesText(rows) {
  const c = {};
  for (const r of rows) c[r.type] = (c[r.type] || 0) + 1;
  return Object.entries(c).sort((a, b) => b[1] - a[1]).map(([t, n]) => `${n} ${TYPE_WORDS[t] || t}`).join(", ");
}

function bridgeTool(actions, ids) {
  const a = ids.map((id) => actions.get(id)).filter(Boolean);
  const uniq = (xs) => [...new Set(xs.filter((x) => x && x !== "unknown"))].join("; ");
  const client = uniq(a.map((x) => x.client)) || "AI client not reported";
  const ver = uniq(a.map((x) => x.client_version));
  const model = uniq(a.map((x) => x.model)) || "model not reported (MCP does not pass it)";
  return `${client}${ver ? " " + ver : ""} via premiere-claude-bridge (MCP); ${model}`;
}

// Everything the record shows, for one project.
export async function buildRecord({ project, nle, snaps, sources, out, journalDir = null, useBridgeLog = true, agentLogs = false, agentDirs = {}, agentScan = null, root = JR.JOURNAL_ROOT, now = new Date() }) {
  const dir = journalDir || join(out, "journal");
  const rebuilt = !journalDir;
  const decisions = rebuilt ? buildJournal(dir, snaps) : JR.readDecisions(dir);
  if (!rebuilt) snaps = JR.listSnapshots(dir).map((f) => { try { return JR.loadSnapshot(f); } catch { return null; } }).filter(Boolean);
  const latest = snaps[snaps.length - 1] || null;

  // Origin from the bridge's own logs on this computer (its action log, when tracking began, which bridge processes ran).
  let rows, actions = new Map(), bridgeLog = { used: false, dir: null, actions: 0 };
  const realDir = journalDir || (nle === "resolve" ? join(root, JR.slug(project) + ".resolve") : JR.journalDir(project, root));
  if (useBridgeLog) {
    const ctx = originContext(realDir, { ownFolder: true });
    // An existing journal keeps the origin worked out when each decision was recorded; the rest is worked out now.
    const persisted = rebuilt ? {} : JR.readPersistedOrigin(dir);
    const kept = (e) => { const p = typeof e.id === "string" ? persisted[e.id] : null; return p && typeof p.origin === "string" && p.by !== "declare" ? p : null; };
    const computed = attributeEvents(decisions.filter((e) => !kept(e)), ctx.actions, { since: ctx.since, trackedHost: ctx.trackedHost, oldSessions: ctx.oldSessions, verified: ctx.verified, presence: ctx.presence });
    let k = 0;
    rows = decisions.map((e) => { const p = kept(e); return p ? { ...e, origin: p.origin, origin_reason: p.origin_reason ?? null, action_ids: Array.isArray(p.action_ids) ? p.action_ids : [] } : computed[k++]; });
    actions = new Map(ctx.actions.filter((a) => !a.damaged).map((a) => [a.id, a]));
    bridgeLog = { used: true, dir: realDir, actions: ctx.actions.length, trackingSince: ctx.since || null };
  } else {
    rows = decisions.map((e) => ({ ...e, origin: "unresolved", origin_reason: "no_bridge_log", action_ids: [] }));
  }

  // Other agents' session logs: a time match in the decision's window.
  let agents = { read: false };
  if (agentLogs) {
    const from = snaps[0]?.t || null, to = latest?.t || null;
    const scan = agentScan || scanAgentLogs({ from, to, ...agentDirs });
    const mine = scan.calls.filter((c) => (!from || Date.parse(c.t) >= Date.parse(from) - 3600e3) && (!to || Date.parse(c.t) <= Date.parse(to) + 3600e3));
    agents = { read: true, from, to, sources: scan.read, calls: mine.length, byAgent: Object.fromEntries([...groupBy(mine, (c) => c.agent)].map(([k, v]) => [k, v.length])) };
    rows = rows.map((r) => {
      if (r.origin === "via_bridge_ai") return r;
      const base = typeof r.from_t === "string" ? r.from_t : typeof r.from === "string" ? r.from : null; // journals before 0.8.5 have only "from"
      if (!base) return r;
      // A call to this bridge made while its action log was running is already judged by that log.
      const logged = (c) => c.bridge && c.kind === "mcp" && bridgeLog.used && bridgeLog.trackingSince && c.t >= bridgeLog.trackingSince;
      const win = callsInWindow(scan.calls, base, r.t, nle).filter((c) => !logged(c));
      if (!win.length) return r;
      const window_s = Math.round((Date.parse(r.t) - Date.parse(base)) / 1000);
      return { ...r, bridge_origin: r.origin, bridge_reason: r.origin_reason, origin: "other_agent_window", origin_reason: "time_overlap", agent_calls: describeCalls(win), agents_in_window: [...new Set(win.map((c) => c.agent))], window_s };
    });
  }

  // What became of each AI decision, newest first so two cannot claim one clip.
  const claimed = new Set();
  for (let i = rows.length - 1; i >= 0; i--) {
    const r = rows[i];
    if (r.origin !== "via_bridge_ai" && r.origin !== "other_agent_window") continue;
    try { r.fate = fateOf(r, latest, claimed); } catch { r.fate = null; }
  }
  for (const r of rows) {
    if (r.origin === "via_bridge_ai") r.tool = bridgeTool(actions, r.action_ids || []);
    else if (r.origin === "other_agent_window") r.tool = (r.agent_calls || []).join("; ");
    else r.tool = "";
  }

  // The record's own journal gets the origin as it stands in this sheet.
  if (rebuilt && rows.length) appendChained(join(dir, JR.ORIGIN_FILE), rows.map((r) => ({ event_id: r.id, t: r.t, origin: r.origin, origin_reason: r.origin_reason, action_ids: r.action_ids || [], attributed_at: new Date(now).toISOString(), by: "declare" })));
  const chainDir = rebuilt ? dir : join(out, "journal"); // an existing journal is checked in the copy kept with the record
  const chain = JR.verify(chainDir);
  let head = null;
  try { head = JSON.parse(readFileSync(join(chainDir, JR.EVENTS_FILE) + ".head", "utf8")).hash || null; } catch {}

  // Counts.
  const byOrigin = Object.fromEntries(DECLARE_ORIGINS.map((o) => [o, 0]));
  const reasons = {};
  for (const r of rows) {
    byOrigin[r.origin] = (byOrigin[r.origin] || 0) + 1;
    if (r.origin === "unresolved" || r.origin === "not_via_bridge") { const k = `${r.origin}:${r.origin_reason || "none"}`; reasons[k] = (reasons[k] || 0) + 1; }
  }
  const fates = (o) => { const f = { kept: 0, changed: 0, removed: 0, unknown: 0 }; for (const r of rows.filter((x) => x.origin === o)) f[r.fate in f ? r.fate : "unknown"]++; return f; };

  // Goya 3.4.3 rows: what the record saw of AI use, by tool.
  const goya = [];
  // A time match in a window longer than an hour is weak: it stays out of this table (section 4 counts it).
  const strong = (r) => r.origin === "via_bridge_ai" || (r.origin === "other_agent_window" && r.window_s <= STRONG_WINDOW_S);
  for (const o of ["via_bridge_ai", "other_agent_window"]) {
    const key = (r) => (o === "via_bridge_ai" ? r.tool : (r.agents_in_window || []).map((a) => AGENT_NAME[a] || a).sort().join(" + "));
    for (const [k, rs] of groupBy(rows.filter((r) => r.origin === o && strong(r)), key)) {
      const times = rs.map((r) => r.t).sort();
      const labels = [...new Set(rs.flatMap((r) => (r.agent_calls || []).map((x) => x.replace(/ x\d+$/, "").replace(/^.*?session \S+: /, "").replace(/ \(from a script\)$/, ""))))].sort();
      const tool = o === "via_bridge_ai" ? k : `${k} (session logs on this computer): ${labels.slice(0, 8).join("; ")}${labels.length > 8 ? `; and ${labels.length - 8} more` : ""}`;
      const nature = o === "via_bridge_ai"
        ? `Timeline edits made by AI tool calls: ${typesText(rs)}; ${rs.length} decisions, ${times[0]} to ${times[times.length - 1]}`
        : `Time match, not an attributed edit: timeline changes saved within an hour of a call by this AI agent to an editing tool of this editor (the call may have been on another project or undone): ${typesText(rs)}; ${rs.length} decisions, ${times[0]} to ${times[times.length - 1]}`;
      goya.push({ phase: PHASE, nature, purpose: "", tool, origin: o, decisions: rs.length, ...(o === "other_agent_window" ? { strength: "time match, window of an hour or less" } : {}) });
    }
  }

  const otherShort = rows.filter((r) => r.origin === "other_agent_window" && r.window_s <= STRONG_WINDOW_S).length;
  const cov = savesCoverage(snaps);
  const sequences = latest ? (latest.sequences || []).map((q) => q.name) : [];
  return {
    schema: SCHEMA, title: TITLE, statement: STATEMENT, kind: "record",
    project, nle, generated: new Date(now).toISOString(), tool: `premiere-claude-bridge ${TOOL_VERSION}`,
    mode: rebuilt ? "rebuilt from saved states" : "existing bridge journal",
    sources, journal: { dir: rebuilt ? dir : join(out, "journal"), source: rebuilt ? null : dir, rebuilt, chain: { ok: chain.ok, events: chain.events.ok, origin: chain.origin.ok, preChain: chain.events.preChain, firstBroken: chain.events.firstBroken || chain.origin.firstBroken || null }, head },
    sequences, coverage: cov, bridgeLog, agents,
    counts: { decisions: rows.length, byOrigin, reasons, fateBridgeAi: fates("via_bridge_ai"), fateOtherAgent: fates("other_agent_window"), timeMatches: byOrigin.other_agent_window || 0, otherAgentShortWindows: otherShort, otherAgentWeak: (byOrigin.other_agent_window || 0) - otherShort },
    goya, rows, snaps, latest,
  };
}

// ---- outputs -----------------------------------------------------------------

const CSV_COLUMNS = [
  ["sequence", "Sequence"], ["recordIn", "Record in"], ["recordOut", "Record out"], ["track", "Track"], ["source", "Source clip"],
  ["type", "Decision"], ["origin", "Origin"], ["originReason", "Origin reason"], ["bridgeOrigin", "Origin from bridge logs"], ["tool", "Tool (as logged)"],
  ["fate", "Fate"], ["windowS", "Window between saves (s)"], ["fromT", "Window from (UTC)"], ["t", "Window to (UTC)"], ["id", "Event id"], ["hash", "Event hash"],
];

function rowsOut(rec) {
  const rate = new Map();
  for (const s of rec.snaps) for (const q of s.sequences || []) if (q.fps) { rate.set("id:" + q.sequenceID, Number(q.fps)); rate.set("name:" + q.name, Number(q.fps)); }
  return rec.rows.map((e) => {
    const fps = rate.get("id:" + e.sequenceID) || rate.get("name:" + e.sequence) || null;
    const has = fps && e.start !== "" && e.start != null && e.end !== "" && e.end != null;
    return {
      sequence: e.sequence || "", recordIn: has ? timecode(framesAt(e.start, fps), fps) : "", recordOut: has ? timecode(framesAt(e.end, fps), fps) : "",
      track: e.kind === "video" ? `V${Number(e.track) + 1}` : e.kind === "audio" ? `A${Number(e.track) + 1}` : "",
      source: e.path ? basename(e.path) : e.name || "", type: e.type || "", origin: e.origin, originReason: e.origin_reason || "",
      bridgeOrigin: e.bridge_origin ? `${e.bridge_origin}${e.bridge_reason ? " (" + e.bridge_reason + ")" : ""}` : "", tool: e.tool || "", fate: e.fate || "",
      fromT: e.from_t || "", t: e.t || "", id: e.id || "", hash: e.hash || "", windowS: e.window_s ?? null,
    };
  });
}

export function toCsv(rec) {
  const L = [CSV_COLUMNS.map(([, h]) => csvField(h)).join(",")];
  for (const r of rowsOut(rec)) L.push(CSV_COLUMNS.map(([k]) => csvField(r[k])).join(","));
  return L.join("\r\n") + "\r\n";
}

const dur = (s) => (s == null ? "-" : s < 120 ? `${s} s` : s < 7200 ? `${Math.round(s / 60)} min` : s < 172800 ? `${Math.round(s / 360) / 10} h` : `${Math.round(s / 8640) / 10} days`);
const mdCell = (v) => String(v == null ? "" : v).replace(/\|/g, "\\|").replace(/\r?\n/g, " ");

export function toMarkdown(rec, { maxRows = 200 } = {}) {
  const c = rec.counts, n = c.decisions, cov = rec.coverage;
  const L = [];
  L.push(`# ${TITLE}`, "", `**${rec.project}** (${rec.nle === "resolve" ? "DaVinci Resolve" : "Adobe Premiere Pro"})`, "", `> ${STATEMENT}`, "");
  L.push("## 1. About this record", "");
  L.push(`- Built: ${rec.generated} by ${rec.tool}, ${rec.mode}.`);
  L.push(`- Saved states read: ${cov.saves}, from ${cov.first || "-"} to ${cov.last || "-"} (${rec.sources.length} files).`);
  L.push(`- Sequences in the last saved state: ${rec.sequences.length ? rec.sequences.map((s) => `"${s}"`).join(", ") : "none"}.`);
  L.push(`- Edit decisions reconstructed: ${n}.`);
  L.push(`- Bridge logs: ${rec.bridgeLog.used ? `used (${rec.bridgeLog.actions} logged AI calls; logging on this computer since ${rec.bridgeLog.trackingSince || "never"})` : "not used"}.`);
  const skippedLogs = rec.agents.read ? (rec.agents.sources.claude_code?.skippedFiles?.length ?? 0) + (rec.agents.sources.codex?.skippedFiles?.length ?? 0) : 0;
  L.push(`- Other agents' session logs: ${rec.agents.read ? `read (Claude Code ${rec.agents.sources.claude_code?.files ?? 0} files, Codex ${rec.agents.sources.codex?.files ?? 0} files${skippedLogs ? `; ${skippedLogs} not read in full, see section 4` : ""}; ${rec.agents.calls} possible editing calls in the period)` : "not read (run with --agent-logs to read Claude Code and Codex logs on this computer)"}.`);
  L.push("");

  L.push("## 2. Use of AI in the edit, as recorded (Goya 2027 rules, art. 3.4.3)", "");
  L.push("Phase, nature and purpose, tool. Rows below are what the record observed. The purpose is for the producer to state. Add rows for any AI use the record cannot see (generated images, video, voice or music, script, VFX, colour, sound mix, subtitles).", "");
  L.push("| Phase | Nature (observed) | Purpose (producer) | Tool (as logged) |", "|---|---|---|---|");
  for (const g of rec.goya) L.push(`| ${mdCell(g.phase)} | ${mdCell(g.nature)} | ${mdCell(g.purpose)} | ${mdCell(g.tool)} |`);
  if (!rec.goya.length) {
    const un = c.byOrigin.unresolved || 0;
    const why = un === n && n ? `Origin cannot be determined for ${un} of ${n} decisions from the logs on this computer` : `No decision was attributed to an AI call through the bridge or matched an AI agent's call within an hour`;
    L.push(`| Editing (montaje) | ${why}; agent session logs ${rec.agents.read ? "were read" : "were not read"}${c.otherAgentWeak ? `; ${c.otherAgentWeak} weak time matches (windows over an hour) are in section 4` : ""}. See section 4 for what was not seen. | | |`);
  } else if (c.otherAgentWeak) L.push(`| | ${c.otherAgentWeak} more decisions have only a weak time match with an AI agent (window between saves over an hour): counted in section 4, not listed here | | |`);
  for (let i = 0; i < 4; i++) L.push("|  |  |  |  |");
  L.push("");

  L.push("## 3. Declaration for the Spanish cultural certificate (Orden CLT/641/2025)", "");
  L.push("The application model includes a declaration by the producer that \"la obra no ha sido creada íntegra y exclusivamente por inteligencia artificial generativa\" and, where generative AI models were used, that \"ha existido una intervención humana relevante\" (the work was not created wholly and exclusively by generative AI; there was relevant human intervention). Check the wording against the current form.", "");
  L.push("**This program makes no statement about human involvement.** The statements below are the producer's. This record can be attached as supporting material; sections 2 and 4 say what it saw and what it could not see.", "");
  L.push("- [ ] The work was not created wholly and exclusively by generative AI.");
  L.push("- [ ] Where generative AI was used, there was relevant human intervention.");
  L.push("", "Producer (name): ______________________  Signature: ______________________  Date: ____________", "");

  L.push("## 4. What the record saw and did not see", "");
  L.push("### Origin of the recorded decisions", "");
  for (const o of DECLARE_ORIGINS) L.push(`- ${ORIGIN_WORDS[o]}: **${c.byOrigin[o] || 0}** (${pct(c.byOrigin[o] || 0, n)}%)`);
  const rs = Object.entries(c.reasons).sort((a, b) => b[1] - a[1]);
  if (rs.length) { L.push("", "Why not attributed further:"); for (const [k, v] of rs) { const [o, r] = k.split(":"); L.push(`- ${o}, ${REASON_WORDS[r] || r}: ${v}`); } }
  if (c.timeMatches) L.push("", `Time matches with an AI agent's session log: ${c.timeMatches} decisions, ${c.otherAgentShortWindows} strong (window between two saves of an hour or less, listed in section 2) and ${c.otherAgentWeak} weak (longer windows, not in section 2). A match says an agent called an editing tool of this editor while the change was being made; it does not say the call made it. A weak match may come from a call on another project open at the time, or one undone before the save.`);
  if (skippedLogs) { L.push("", `Agent session logs not read in full: ${skippedLogs} file(s); calls in the parts not read are not counted:`); for (const x of [...(rec.agents.sources.claude_code?.skippedFiles || []), ...(rec.agents.sources.codex?.skippedFiles || [])].slice(0, 10)) L.push(`- ${x.file}: ${x.reason}`); }
  L.push("", `> ${NOT_HUMAN}`, "");
  L.push("### What became of these decisions (in the last saved state)", "");
  const f1 = c.fateBridgeAi, f2 = c.fateOtherAgent;
  const fateLine = (label, f, total) => !total ? `- ${label}: none recorded.` : `- ${label}: ${total} decisions; kept as made ${f.kept}, changed later ${f.changed} (${pct(f.changed, total)}%), removed later ${f.removed} (${pct(f.removed, total)}%)${f.unknown ? `, not traceable ${f.unknown}` : ""}.`;
  L.push(fateLine("AI calls through the bridge", f1, c.byOrigin.via_bridge_ai || 0));
  if (rec.agents.read) L.push(fateLine("Decisions with a time match only (not attributed)", f2, c.timeMatches));
  L.push("", "Changed or removed later means the clip in the last saved state differs from what the decision left; the record does not say who changed it.", "");
  L.push("### Time coverage", "");
  L.push(`- The record sees the edit only at its saved states: ${cov.saves} saves${cov.medianSecondsBetweenSaves != null ? `, median ${dur(cov.medianSecondsBetweenSaves)} apart` : ""}. Edits made between two saves show up as one change at the later save, and an edit undone before the next save is not seen at all.`);
  L.push(`- Before the first saved state (${cov.firstState.t || "-"}): not observed. ${cov.firstState.clips} clips in ${cov.firstState.sequences} sequence${cov.firstState.sequences === 1 ? "" : "s"} were already there; how they got there is not in this record.`);
  if (cov.longest.length) { L.push(`- Longest stretches between saves (${cov.over1h} over an hour, ${cov.over24h} over a day):`); for (const g of cov.longest) L.push(`  - ${g.from} to ${g.to}: ${dur(g.seconds)}`); }
  L.push(rec.nle === "resolve"
    ? "- Resolve keeps earlier states only as project backups (when they are switched on), exported .drp files or saved versions of the project: each one read is one saved state, and nothing between them is seen."
    : "- Premiere keeps only the most recent auto-saves (20 by default): older history may be gone before this record was made.");
  L.push("");
  if (rec.unreadable?.length) { L.push(`- ${rec.unreadable.length} saved state file(s) could not be read; the stretches around them are longer than they look:`); for (const u of rec.unreadable.slice(0, 10)) L.push(`  - ${basename(u.path)}: ${u.error}`); L.push(""); }
  L.push("### Not observed at all", "");
  L.push("- Effects, colour, titles, audio levels and mixing, keyframes: the record compares clip placement only.");
  L.push("- Whether any footage, image, voice or music was generated by AI: the record sees file names, not content.");
  L.push("- AI tools that keep no log on this computer: cloud assistants, a vendor's built-in AI, work on another machine.");
  L.push("- Who sat at the keyboard: there is no \"human\" label in this record, by design.");
  L.push("");

  L.push("## 5. Integrity of this record", "");
  L.push(`- The journal built for this record is hash chained (SHA-256 per line): ${rec.journal.chain.ok ? "chain OK" : "chain BROKEN"}${rec.journal.chain.preChain ? `, ${rec.journal.chain.preChain} lines from before the chain` : ""}.`);
  L.push(`- Head hash of the journal: \`${rec.journal.head || "none"}\``);
  L.push(`- Source files: ${rec.sources.length}, each with its SHA-256 in declaration.json; digest of the list: \`${rec.sourcesDigest || "-"}\``);
  L.push(`- Record digest (SHA-256 of the canonical JSON of declaration.json, keys sorted and no spaces, without the digest field): \`${rec.digest || "-"}\``);
  L.push("- Check: `node mcp-server/pk.js journal declare --check declaration.json`. This shows whether this sheet, declaration.json, decisions.csv, the OTIO files or the record's journal changed after it was made, and which source files have changed since (a project file keeps changing as the editor saves; that alone does not touch the record). It is an integrity check, not a signature: whoever can rewrite every file can rewrite the hashes too. To fix the record in time, send the record digest to someone else (an email to the production, a notary) when you make it.");
  L.push("");

  const out = rowsOut(rec);
  const table = (title, rows, extra) => {
    L.push(`## ${title} (${rows.length}${rows.length > maxRows ? `, first ${maxRows} shown` : ""}; every decision is in decisions.csv)`, "");
    if (!rows.length) { L.push("None recorded.", ""); return; }
    L.push(`| # | Sequence | Record in | Track | Source clip | Decision | ${extra[0]} | Fate | Saved at (UTC) |`, "|---|---|---|---|---|---|---|---|---|");
    rows.slice(0, maxRows).forEach((r, i) => L.push(`| ${i + 1} | ${mdCell(r.sequence)} | ${r.recordIn} | ${r.track} | ${mdCell(r.source)} | ${r.type} | ${extra[1](r)} | ${r.fate || ""} | ${r.t} |`));
    L.push("");
  };
  table("6. Decisions made by AI calls through the bridge", out.filter((r) => r.origin === "via_bridge_ai"), ["Tool", (r) => mdCell(r.tool)]);
  if (rec.agents.read) table("7. Decisions with a time match to an AI agent's call (not attributed)", out.filter((r) => r.origin === "other_agent_window"), ["Window", (r) => (r.windowS <= STRONG_WINDOW_S ? "strong" : "weak") + ` (${dur(r.windowS)})`]);
  L.push("", "---", `${STATEMENT}`, "");
  return L.join("\n");
}

function jsonOf(rec) {
  const { snaps, latest, rows, ...rest } = rec;
  return { ...rest, decisions: rows.map((r) => ({ id: r.id, t: r.t, from_t: r.from_t, sequence: r.sequence, sequenceID: r.sequenceID, kind: r.kind, track: r.track, type: r.type, name: r.name, path: r.path, start: r.start, end: r.end, inPoint: r.inPoint, outPoint: r.outPoint, origin: r.origin, origin_reason: r.origin_reason, bridge_origin: r.bridge_origin, bridge_reason: r.bridge_reason, action_ids: r.action_ids, agent_calls: r.agent_calls, window_s: r.window_s, tool: r.tool || undefined, fate: r.fate || undefined, hash: r.hash })) };
}

// The digest line of the sheet: hashed with "-" in place of the digest, which is known only after.
const DIGEST_LINE = /(- Record digest [^`\n]*`)(-|[0-9a-f]{64})(`)/;

export function recordDigest(obj) {
  const { digest, ...rest } = obj;
  return sha256(canonical(rest));
}

const today = (d) => new Date(d).toISOString().slice(0, 10);

// Every string that names a place in this user's home gets "~" instead of the home folder.
export function stripHome(v, home = homedir()) {
  if (!home || home === "/") return v;
  if (typeof v === "string") return v.split(home + "/").join("~/").split(home + "\\").join("~\\").replace(new RegExp("^" + home.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "$"), "~");
  if (Array.isArray(v)) return v.map((x) => stripHome(x, home));
  if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, stripHome(x, home)]));
  return v;
}
const expandHome = (p) => (typeof p === "string" && /^~[\/\\]/.test(p) ? join(homedir(), p.slice(2)) : p);

// A record made from a journal the bridge keeps gets a copy of its chained
// files as they are now: the live journal grows, the record must not.
function copyJournal(from, to) {
  mkdirSync(to, { recursive: true });
  for (const f of [JR.EVENTS_FILE, JR.ORIGIN_FILE]) for (const n of [f, f + ".head"]) if (existsSync(join(from, n))) copyFileSync(join(from, n), join(to, n));
}

// The whole command: sources (or a journal) in, a folder of outputs out.
export async function declare(inputs, { out = null, as = null, agentLogs = false, useBridgeLog = true, otio = true, journal = null, agentDirs = {}, root = JR.JOURNAL_ROOT, scratch = join(tmpdir(), "pcb-declare"), now = new Date() } = {}) {
  let groups;
  if (journal) {
    const latest = JR.latestSnapshot(journal);
    const project = as || latest?.project || basename(journal);
    groups = [{ project, nle: /\.resolve$/.test(basename(journal)) ? "resolve" : "premiere", snaps: null, sources: [], journalDir: journal }];
  } else {
    const srcs = collectSources(inputs);
    if (!srcs.length) throw new Error("declare: no Premiere projects, auto-saves, .drp files or Resolve project databases found");
    const read = [], errors = [];
    for (const s of srcs) {
      try { read.push({ s, snap: readSnapshot(s, scratch) }); } catch (e) { errors.push({ path: s.path, nle: s.nle, error: e.message }); }
    }
    if (!read.length) throw new Error(`declare: none of the ${srcs.length} files could be read: ${errors[0]?.error}`);
    const by = new Map();
    for (const x of read) {
      const project = as || String(x.snap.project || "project").replace(/\.prproj$/i, "").normalize("NFC"); // macOS file names come decomposed
      const k = `${x.s.nle}|${project}`;
      if (!by.has(k)) by.set(k, { project, nle: x.s.nle, items: [] });
      by.get(k).items.push(x);
    }
    groups = [...by.values()].map((g) => ({ project: g.project, nle: g.nle, items: g.items.sort((a, b) => a.snap.t.localeCompare(b.snap.t)), errors: errors.filter((e) => e.nle === g.nle) }));
  }

  // Other agents' logs are read once for every project in this run.
  let agentScan = null;
  if (agentLogs && groups.every((g) => g.items)) {
    const ts = groups.flatMap((g) => g.items.map((x) => x.snap.t)).filter(Boolean).sort();
    agentScan = scanAgentLogs({ from: ts[0] || null, to: ts[ts.length - 1] || null, ...agentDirs });
  }
  const results = [];
  for (const g of groups) {
    const folder = out ? (groups.length > 1 ? join(out, JR.slug(g.project)) : out) : join(EXPORT_ROOT, `declaration-${JR.slug(g.project)}-${today(now)}`);
    let dir = folder;
    for (let n = 2; existsSync(join(dir, "declaration.json")); n++) dir = `${folder}-${n}`;
    mkdirSync(dir, { recursive: true });
    const sources = [];
    for (const x of g.items || []) {
      const st = statSync(x.s.path);
      sources.push({ path: x.s.path, nle: x.s.nle, size: st.size, mtime: st.mtime.toISOString(), state_time: x.snap.t, sha256: await fileSha256(x.s.path) });
    }
    if (g.journalDir) copyJournal(g.journalDir, join(dir, "journal"));
    const rec = await buildRecord({ project: g.project, nle: g.nle, snaps: (g.items || []).map((x) => x.snap), sources, out: dir, journalDir: g.journalDir || null, useBridgeLog, agentLogs, agentDirs, agentScan, root, now });
    rec.sourcesDigest = sources.length ? sha256(canonical(sources.map((s) => [stripHome(s.path), s.sha256]))) : null;
    if (g.errors?.length) rec.unreadable = g.errors;

    // OTIO of each sequence as it stands in the last saved state.
    const otioFiles = [];
    if (otio && rec.latest) {
      mkdirSync(join(dir, "otio"), { recursive: true });
      const used = new Set();
      for (const q of rec.latest.sequences || []) {
        let name = JR.slug(q.name || "sequence");
        for (let n = 2; used.has(name); n++) name = `${JR.slug(q.name || "sequence")}_${n}`;
        used.add(name);
        const f = join(dir, "otio", name + ".otio");
        writeFileSync(f, toOtio(timelineFromSequence(q, { project: g.project, decisions: rec.rows, record: { record_head_hash: rec.journal.head, generated: rec.generated, tool: rec.tool, saved_state: rec.latest.t } })));
        otioFiles.push(f);
      }
    }
    rec.outputs = { folder: dir, markdown: join(dir, "declaration.md"), json: join(dir, "declaration.json"), csv: join(dir, "decisions.csv"), otio: otioFiles, otioNamespace: NAMESPACE };
    rec.digest = null;
    const mdBody = toMarkdown(rec);
    rec.outputHashes = { markdown: sha256(mdBody), csv: sha256(toCsv(rec)), otio: Object.fromEntries(otioFiles.map((f) => [basename(f), sha256(readFileSync(f))])) };
    // declaration.json is meant to be handed on: no absolute paths into this user's home.
    const json = stripHome({ ...jsonOf(rec), outputs: { markdown: "declaration.md", json: "declaration.json", csv: "decisions.csv", otio: otioFiles.map((f) => "otio/" + basename(f)), otioNamespace: NAMESPACE }, journal: { ...rec.journal, dir: "journal" } });
    json.digest = recordDigest(json);
    rec.digest = json.digest;
    writeFileSync(rec.outputs.csv, toCsv(rec));
    writeFileSync(rec.outputs.json, JSON.stringify(json, null, 2) + "\n");
    writeFileSync(rec.outputs.markdown, mdBody.replace(DIGEST_LINE, `$1${rec.digest}$3`));
    results.push({
      project: g.project, nle: g.nle, folder: dir, markdown: rec.outputs.markdown, json: rec.outputs.json, csv: rec.outputs.csv, otio: otioFiles.length ? { folder: join(dir, "otio"), files: otioFiles.length } : null,
      saves: rec.coverage.saves, decisions: rec.counts.decisions, byOrigin: rec.counts.byOrigin, digest: rec.digest, chainOk: rec.journal.chain.ok,
      unreadable: rec.unreadable?.length || 0, note: STATEMENT,
    });
  }
  return { kind: "record", projects: results };
}

// ---- check -------------------------------------------------------------------

// Re-check a declaration.json: its digest, its journal's chain and head, the
// CSV and OTIO it wrote, and the source files that are still where they were.
export async function checkDeclaration(file) {
  const json = JSON.parse(readFileSync(file, "utf8"));
  const dir = dirname(presolve(file));
  const res = { file, digest: { ok: recordDigest(json) === json.digest, stored: json.digest || null } };
  const jdir = join(dir, "journal"); // always the copy next to this file: a moved or copied record is checked against itself
  if (existsSync(jdir)) {
    const v = JR.verify(jdir);
    let head = null;
    try { head = JSON.parse(readFileSync(join(jdir, JR.EVENTS_FILE) + ".head", "utf8")).hash || null; } catch {}
    res.journal = { dir: jdir, chainOk: v.ok, firstBroken: v.events.firstBroken || v.origin.firstBroken || null, headMatches: !json.journal?.head || head === json.journal.head, head };
  } else res.journal = { dir: jdir, missing: true };
  const md = join(dir, "declaration.md");
  res.markdown = existsSync(md) ? { ok: sha256(readFileSync(md, "utf8").replace(DIGEST_LINE, "$1-$3")) === json.outputHashes?.markdown } : { missing: true };
  const csv = join(dir, "decisions.csv");
  res.csv = existsSync(csv) ? { ok: sha256(readFileSync(csv, "utf8")) === json.outputHashes?.csv } : { missing: true };
  res.otio = Object.entries(json.outputHashes?.otio || {}).map(([n, h]) => { const f = join(dir, "otio", n); return existsSync(f) ? { file: n, ok: sha256(readFileSync(f)) === h } : { file: n, missing: true }; });
  const src = { checked: 0, same: 0, changed: [], missing: 0 };
  for (const s of json.sources || []) {
    const sp = expandHome(s.path);
    if (!existsSync(sp)) { src.missing++; continue; }
    src.checked++;
    if ((await fileSha256(sp)) === s.sha256) src.same++; else src.changed.push(s.path);
  }
  res.sources = src;
  // A source changed since is information, not a fault of the record: a project file changes on every save.
  // A missing output is a fault: deleting the sheet or a file it lists must not pass.
  res.ok = res.digest.ok && !!res.journal.chainOk && res.journal.headMatches !== false && res.markdown.ok === true && res.csv.ok === true && res.otio.every((o) => o.ok === true);
  res.note = "An integrity check of this record: it shows changes to the record made after it was written, and which source files changed since. It is not a signature and does not prove authorship.";
  return res;
}

export { ORIGIN_NOTE };
