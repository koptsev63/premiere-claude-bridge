#!/usr/bin/env node
// premiere-claude-bridge: MCP server connecting Claude Code <-> Adobe Premiere Pro CEP panel
// Architecture:
//   Claude Code  <--stdio JSON-RPC-->  this server  <--WebSocket-->  CEP panel  <--evalScript-->  Premiere host.jsx

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { isAbsolute, extname, basename, resolve } from "node:path";
import { z } from "zod";
import { PanelPort } from "./lib/port.js";
import { PanelQueue } from "./lib/panelqueue.js";
import { prepareEvalCode } from "./lib/evalcode.js";
import { resolveEffect, normalizeName, EN_TO_LOCAL } from "./lib/effects.js";
import { exportPresetProblem } from "./lib/presets.js";
import {
  importOneCaptionJsx, captionTrackJsx, listVideoEffectsJsx, addVideoEffectJsx, CAPTION_FORMATS,
} from "./lib/jsx.js";
import * as ops from "./lib/ops.js";
import * as share from "./lib/share.js";
import * as upd from "./lib/update.js";
import * as aiLog from "./lib/aiactions.js";
import * as JR from "./lib/journal.js";
import * as panelSetup from "./lib/panel-install.js";
import { writeBridgeConfig } from "./lib/recorder.js";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
import http from "node:http";

// 0.8.5: read from package.json; a hand-typed number stayed 0.8.3 in the 0.8.4 release
const VERSION = JSON.parse(readFileSync(new URL("./package.json", import.meta.url), "utf8")).version;
const CEF_DEBUG_PORT = Number(process.env.PK_PORT || 8088);
const WS_HOST = "127.0.0.1";
const WS_PORT = Number(process.env.PREMIERE_BRIDGE_PORT || 9876);
const REQUEST_TIMEOUT_MS = 60_000;
// The panel retries its connection every 2 s; give it a few rounds after we take the port.
const PANEL_WAIT_MS = Number(process.env.PREMIERE_BRIDGE_PANEL_WAIT_MS || 8000);

// ---- the panel in Premiere: is it installed? ---------------------------------

const SERVER_DIR = dirname(fileURLToPath(import.meta.url));
const bundledPanel = panelSetup.sourcePanel(SERVER_DIR);
const panelPlace = panelSetup.panelPaths({ source: bundledPanel?.dir || null });
const installer = [resolve(SERVER_DIR, "..", "install.mjs")].find((f) => bundledPanel?.kind === "clone" && existsSync(f)) || null;

function whyNoPanel() {
  try {
    const info = panelSetup.inspectPanel(panelPlace, { version: VERSION });
    return panelSetup.whyNoPanel(info, { debug: panelSetup.readDebug(panelPlace), version: VERSION, installer });
  } catch (e) { return `could not check whether the panel is installed (${e.message}). In Premiere: Window > Extensions > Claude Bridge`; }
}

// `node server.js --check`: what is ready and what is not, in words. Starts
// nothing, writes nothing. Exit code 0 = ready, 1 = something to fix.
async function check() {
  const lines = [], fix = [];
  const node = process.versions.node;
  lines.push(`Bridge:  ${VERSION} (${SERVER_DIR})`);
  lines.push(`Node:    ${node}${Number(node.split(".")[0]) >= 20 ? "" : " - too old"}`);
  if (Number(node.split(".")[0]) < 20) fix.push("Install Node.js 20 or newer (the LTS version) from https://nodejs.org");
  const info = panelSetup.inspectPanel(panelPlace, { version: VERSION });
  lines.push(`Panel:   ${info.installed ? "installed" : "NOT installed"} (${info.at}${info.target ? ` -> ${info.target}` : ""})`);
  const debug = panelSetup.readDebug(panelPlace);
  lines.push(`Unsigned panels in Premiere: ${debug === null ? "not checked" : debug ? "allowed" : "NOT allowed"}`);
  if (!info.installed || debug === false) fix.push(installer ? `Run: node "${installer}"` : "Ask Claude: install the Premiere panel (pr_install_panel)");
  const stale = panelSetup.panelUpdateNote(info, VERSION);
  if (stale) lines.push(`         ${stale}`);
  const holder = await new PanelPort({ host: WS_HOST, port: WS_PORT, version: VERSION }).request("GET", "/bridge");
  const bridge = holder.json?.bridge === "premiere-claude-bridge";
  const free = holder.status === 0 && /ECONNREFUSED/.test(holder.error || "");
  lines.push(`Port:    ${WS_PORT} ${free ? "free (no bridge is running now)" : bridge ? `used by a running bridge ${holder.json.version} (pid ${holder.json.pid}), as it should be` : "used by ANOTHER program"}`);
  if (!free && !bridge) fix.push(`Something else uses port ${WS_PORT}. Close that program, or restart the computer`);
  let sharing;
  try { sharing = share.consentStatus().on ? "on" : "off"; } catch (e) { sharing = `unknown (${e.message})`; }
  lines.push(`Sharing the journal: ${sharing}`);
  lines.push("", ...(fix.length ? ["To fix:", ...fix.map((f, i) => `${i + 1}. ${f}`)] : ["Ready. Open the panel in Premiere: Window > Extensions > " + info.menu]));
  await new Promise((done) => process.stdout.write(lines.join("\n") + "\n", done));
  return fix.length ? 1 : 0;
}
if (process.argv.includes("--check")) {
  process.exit(await check().catch((e) => { process.stderr.write(`check failed: ${e.message}\n`); return 1; }));
}

let panelSocket = null;
let activeTools = 0; // tool calls in progress: while > 0 we do not hand the port over
const pending = new Map();
const abandoned = new PanelQueue(); // timed out here, still running in Premiere
let sendSeq = 0; // order of sending: an answer proves that everything sent before it has finished

function log(...args) {
  const line = args.map((a) => (typeof a === "string" ? a : JSON.stringify(a))).join(" ");
  process.stderr.write(`[premiere-mcp] ${line}\n`);
}

const port = new PanelPort({
  host: WS_HOST,
  port: WS_PORT,
  version: VERSION,
  log,
  onConnection: attachConnectionHandler,
  isBusy: () => activeTools > 0 || pending.size > 0 || !!abandoned.busy(), // an abandoned script still runs: do not hand the port over
});

// The panel closed (Premiere quit, the panel was reloaded): its answers will
// never come. Without this a request waited out its whole timeout and was then
// taken for a script still running, and the NEXT Premiere was refused as busy.
function panelGone(ws, forget = true) {
  if (forget) abandoned.reset();
  for (const [id, p] of pending) if (p.sock === ws) {
    clearTimeout(p.timer);
    pending.delete(id);
    p.reject(Object.assign(new Error(`The panel closed before it answered (${p.fn}): Premiere quit or the panel was reloaded. The request may or may not have been carried out: look before you repeat it.`), { code: "PANEL_TIMEOUT", gone: true }));
  }
}

function attachConnectionHandler(ws) {
  log("CEP panel connected");
  if (panelSocket && panelSocket !== ws) {
    log("Replacing previous panel socket");
    try { panelSocket.close(); } catch {}
    panelGone(panelSocket);
  }
  panelSocket = ws;
  sendShareState(ws);

  ws.on("message", (data) => {
    let msg;
    try { msg = JSON.parse(data.toString()); }
    catch { log("invalid msg from panel:", data.toString().slice(0, 200)); return; }
    if (msg.type === "share-set") { onPanelConsent(ws, msg); return; }
    if (msg.type === "share-get") { sendShareState(ws); return; }
    if (msg.type === "share-exclude") { onPanelExclude(ws, msg); return; }
    if (!msg.id) return;
    const p = pending.get(msg.id);
    if (!p) { abandoned.answered(msg.id); return; } // a late answer: nobody waits for it
    clearTimeout(p.timer);
    pending.delete(msg.id);
    abandoned.answeredAfter(p.seq); // it ran, so whatever was sent before it has finished
    if (msg.ok) p.resolve(msg.result);
    else p.reject(new Error(msg.error || "Unknown panel error"));
  });

  ws.on("close", () => {
    log("CEP panel disconnected");
    if (panelSocket === ws) panelSocket = null;
    panelGone(ws, !panelSocket);
  });

  ws.on("error", (e) => log("WS client error:", e.message));
}

function getActiveSocket() {
  // Self-healing: prefer cached panelSocket if alive, otherwise scan wss.clients
  // for any open socket and adopt it. Avoids stale state after panel reload races.
  if (!port.bound) return null;
  if (panelSocket && panelSocket.readyState === 1) return panelSocket;
  for (const ws of port.wss?.clients || []) {
    if (ws.readyState === 1) {
      if (panelSocket !== ws) {
        log("Adopting live socket from wss.clients (stale panelSocket recovered)");
        panelSocket = ws;
      }
      return ws;
    }
  }
  return null;
}

// The session that calls a tool gets the panel: take the port if another
// bridge holds it, then wait for the panel to reconnect to us.
async function ensurePanel() {
  let sock = getActiveSocket();
  if (sock) return sock;
  await port.acquire();
  sock = getActiveSocket();
  if (sock) return sock;
  await port.waitForConnection(PANEL_WAIT_MS);
  sock = getActiveSocket();
  if (sock) return sock;
  throw new Error(
    `Premiere panel not connected (waited ${PANEL_WAIT_MS / 1000}s on port ${WS_PORT}): ${whyNoPanel()}`
  );
}

// probe: true goes through even while an abandoned script runs (the dialog check).
async function callPanel(fn, args = [], { timeoutMs = REQUEST_TIMEOUT_MS, probe = false } = {}) {
  abandoned.check({ probe });
  const sock = await ensurePanel();
  return new Promise((resolve, reject) => {
    const id = randomUUID(), seq = ++sendSeq, sentAt = Date.now();
    const timer = setTimeout(() => {
      pending.delete(id);
      abandoned.timedOut(id, fn, sentAt, seq);
      reject(Object.assign(
        new Error(`Panel request "${fn}" timed out after ${timeoutMs}ms`),
        { code: "PANEL_TIMEOUT" }
      ));
    }, timeoutMs);
    pending.set(id, { resolve, reject, timer, seq, sock, fn });
    sock.send(JSON.stringify({ id, fn, args }));
  });
}

function parseResult(raw) {
  if (typeof raw !== "string") return raw;
  try { return JSON.parse(raw); } catch { return raw; }
}

// Run a function body (with its own top-level `return`) through the panel.
async function runJsx(body, opts) {
  return parseResult(await callPanel("evalRaw", [body], opts));
}

function ok(data) {
  const text = typeof data === "string" ? data : JSON.stringify(data, null, 2);
  return { content: [{ type: "text", text }] };
}

function err(message) {
  const text = typeof message === "string" ? message : JSON.stringify(message, null, 2);
  return { isError: true, content: [{ type: "text", text }] };
}

const server = new McpServer({
  name: "premiere-claude-bridge",
  version: VERSION,
});

// From here on, edits made through this bridge are logged (lib/aiactions.js).
try { aiLog.startTracking(); } catch (e) { log("AI action log not started:", e.message); }

const clientInfo = () => server.server.getClientVersion();

// Every tool counts as "in progress" for the port hand-over check.
function tool(name, description, schema, handler) {
  server.tool(name, description, schema, async (args) => {
    activeTools++;
    try { return await aiLog.trackTool(name, args, { run: runJsx, clientInfo }, () => handler(args)); }
    catch (e) { return err(e.message); }
    finally { activeTools--; }
  });
}

tool(
  "pr_status",
  "Check connection to Premiere Pro and return basic project info. Use this first to verify the bridge is alive. If another Claude session's bridge holds the panel, this session takes it over.",
  {},
  async () => {
    try { await ensurePanel(); }
    catch (e) {
      const diagnosis = await ops.dialogCheck(runJsx, { pingPort: cefPortAlive }).catch(() => null);
      return ok({
        ...(await extrasForStatus()),
        connected: false,
        reason: e.message,
        waitingForClick: !!(diagnosis && diagnosis.blocked),
        hint: diagnosis ? diagnosis.message : "Open panel in Premiere: Window > Extensions > Claude Bridge",
        diagnosis,
      });
    }
    const data = parseResult(await callPanel("getStatus", []));
    ops.rememberBaseline().catch(() => {}); // a responsive Premiere: remember its windows for the dialog check
    try { share.rememberProject(data && data.project && data.project.path); } catch {}
    return ok({ connected: true, waitingForClick: false, bridgePid: process.pid, ...data, ...(await extrasForStatus()) });
  }
);

tool(
  "pr_get_project_info",
  "Get the current Premiere project: name, file path, and a flat list of all project items (bins, clips, sequences) with nodeId for later reference.",
  {},
  async () => ok(parseResult(await callPanel("getProjectInfo", [])))
);

tool(
  "pr_get_active_sequence",
  "Get info about the active sequence: name, duration in seconds, frame rate, dimensions, track counts.",
  {},
  async () => ok(parseResult(await callPanel("getActiveSequenceInfo", [])))
);

tool(
  "pr_list_timeline",
  "List all video and audio tracks of active sequence with every clip on each track (name, in/out points, start/end times, duration).",
  {},
  async () => ok(parseResult(await callPanel("listTimeline", [])))
);

tool(
  "pr_get_selected",
  "Get currently selected clips on the timeline.",
  {},
  async () => ok(parseResult(await callPanel("getSelected", [])))
);

tool(
  "pr_get_playhead",
  "Get current playhead time (CTI) on the active sequence in seconds and ticks.",
  {},
  async () => ok(parseResult(await callPanel("getCTI", [])))
);

tool(
  "pr_set_playhead",
  "Move the playhead to a given time on the active sequence.",
  { seconds: z.number().describe("Target time in seconds (e.g. 12.5)") },
  async ({ seconds }) => ok(parseResult(await callPanel("setCTI", [seconds])))
);

tool(
  "pr_add_marker",
  "Add a marker on the active sequence at given time.",
  {
    seconds: z.number().describe("Time in seconds where to place the marker"),
    name: z.string().optional().describe("Marker name (label)"),
    comment: z.string().optional().describe("Marker comment"),
  },
  async ({ seconds, name, comment }) =>
    ok(parseResult(await callPanel("addSequenceMarker", [seconds, name || "", comment || ""])))
);

tool(
  "pr_export_ame",
  "Queue active sequence export to Adobe Media Encoder (non-blocking). Provide absolute output path and absolute path to a .epr preset file. Use a Match Source preset: ingest/proxy presets force their own frame size (a 1080x1920 sequence came out 1280x720) and are refused unless allowProxyPreset is true.",
  {
    outPath: z.string().describe("Absolute output path including filename and extension"),
    eprPath: z.string().describe("Absolute path to .epr Adobe Media Encoder preset (Match Source presets keep the sequence frame size)"),
    allowProxyPreset: z.boolean().optional().describe("Allow an IngestPresets/Proxy preset on purpose (default false)"),
  },
  async ({ outPath, eprPath, allowProxyPreset }) => {
    const problem = exportPresetProblem(eprPath);
    if (problem && !(allowProxyPreset && problem.kind === "proxy")) return err(problem.message);
    return ok(parseResult(await callPanel("exportAME", [outPath, eprPath])));
  }
);

tool(
  "pr_eval_jsx",
  "ESCAPE HATCH: run arbitrary ExtendScript code inside Premiere when no specific tool fits. Returns the value of the last expression (like eval), or of an explicit top-level `return` if the code has one. Objects are auto-stringified.",
  {
    code: z.string().describe(
      "ExtendScript (ES3) code. Either end with an expression (`app.project.name`) or use `return` at top level (`var s = app.project.activeSequence; return s.name;`). Both return the value."
    ),
  },
  async ({ code }) => {
    const prepared = prepareEvalCode(code);
    return ok(parseResult(await aiLog.runEval(code, prepared.code, { call: (body) => callPanel("evalRaw", [body]), clientInfo })));
  }
);

// ---- captions -------------------------------------------------------------

const CAPTION_EXTS = new Set([".srt", ".scc", ".mcc", ".xml", ".dfxp", ".stl"]);

tool(
  "pr_import_captions",
  "Import caption files (.srt etc.) into the project ONE AT A TIME and, by default, put each on a new caption track of the active sequence. Safe path for a known hang: importFiles with several .srt and suppressUI=true froze Premiere on 'Import files'. Each file is a separate panel call with its own timeout; on a timeout the tool stops and says which file.",
  {
    paths: z.array(z.string()).min(1).describe("Absolute paths of caption files, imported in this order"),
    bin: z.string().optional().describe("Bin at project root to import into (created if missing). Default: project root"),
    createTracks: z.boolean().optional().describe("Create a caption track on the active sequence for each file (default true)"),
    startSeconds: z.number().optional().describe("Where the caption track starts on the sequence, seconds (default 0)"),
    format: z.enum(Object.keys(CAPTION_FORMATS)).optional().describe("Caption format (default subtitle)"),
    reuseExisting: z.boolean().optional().describe("If the file is already in the project, use that item instead of importing again (default true)"),
    perFileTimeoutSec: z.number().optional().describe("Seconds to wait for Premiere per file (default 60)"),
  },
  async ({ paths, bin, createTracks = true, startSeconds = 0, format = "subtitle", reuseExisting = true, perFileTimeoutSec = 60 }) => {
    const bad = [];
    for (const p of paths) {
      if (!isAbsolute(p)) bad.push(`${p}: not an absolute path`);
      else if (!CAPTION_EXTS.has(extname(p).toLowerCase())) bad.push(`${p}: not a caption file (${[...CAPTION_EXTS].join(" ")})`);
      else if (!existsSync(p)) bad.push(`${p}: file not found`);
    }
    if (bad.length) return err({ error: "Nothing imported", problems: bad });

    const timeoutMs = perFileTimeoutSec * 1000;
    const done = [];
    for (const path of paths) {
      const entry = { path };
      try {
        const imp = await runJsx(importOneCaptionJsx({ path, bin, reuse: reuseExisting }), { timeoutMs });
        if (!imp || imp.error) {
          entry.error = imp?.error || "empty answer from Premiere";
          done.push(entry);
          return err({ error: `Import failed on ${basename(path)}; later files were not touched`, done });
        }
        Object.assign(entry, imp);
        if (createTracks) {
          const tr = await runJsx(captionTrackJsx({ nodeId: imp.nodeId, startSeconds, format }), { timeoutMs });
          if (!tr || tr.error) {
            entry.trackError = tr?.error || "empty answer from Premiere";
            done.push(entry);
            return err({ error: `Imported ${basename(path)} but could not create its caption track; later files were not touched`, done });
          }
          entry.track = tr;
        }
        done.push(entry);
      } catch (e) {
        entry.error = e.message;
        done.push(entry);
        const hint = e.code === "PANEL_TIMEOUT"
          ? `Premiere did not answer within ${perFileTimeoutSec}s on ${basename(path)}. It may be waiting on a dialog ("Import files" / "Импорт файлов..."). Look at Premiere before retrying; later files were not touched.`
          : `Stopped on ${basename(path)}; later files were not touched.`;
        return err({ error: hint, done });
      }
    }
    return ok({ imported: done.length, done });
  }
);

// ---- effects --------------------------------------------------------------

let effectListCache = null;
async function videoEffectList() {
  if (effectListCache) return effectListCache;
  const list = await runJsx(listVideoEffectsJsx());
  if (!Array.isArray(list)) throw new Error(`Could not read the effect list: ${JSON.stringify(list)}`);
  effectListCache = list;
  return list;
}

tool(
  "pr_list_video_effects",
  "List video effect names exactly as this Premiere knows them (localized: a Russian UI has 'Черное и белое', not 'Black & White'). Pass these names to pr_add_video_effect.",
  { filter: z.string().optional().describe("Substring to filter by, any case") },
  async ({ filter }) => {
    const list = await videoEffectList();
    const en = {};
    for (const table of Object.values(EN_TO_LOCAL)) {
      for (const [k, v] of Object.entries(table)) if (list.includes(v)) en[v] = k;
    }
    const f = normalizeName(filter || "");
    const rows = list
      .filter((n) => !f || normalizeName(n).includes(f) || (en[n] && normalizeName(en[n]).includes(f)))
      .map((n) => (en[n] ? { name: n, en: en[n] } : { name: n }));
    return ok({ count: rows.length, effects: rows });
  }
);

tool(
  "pr_add_video_effect",
  "Add a video effect to clips of the active sequence and VERIFY it was added (components counted before and after). Takes an English or localized name; resolves it against this Premiere's own effect list, because getVideoEffectByName with an English name in a Russian UI returns an object and then silently adds nothing.",
  {
    effect: z.string().describe("Effect name, English ('Black & White') or as shown in Premiere ('Черное и белое')"),
    target: z.enum(["clip", "track", "selected"]).optional().describe("clip = one clip by index (default), track = every clip on the track, selected = selected video clips"),
    trackIndex: z.number().int().min(0).optional().describe("Video track, 0 = V1 (default 0)"),
    clipIndex: z.number().int().min(0).optional().describe("Clip on that track, 0-based, gaps not counted (as in pr_list_timeline). Default 0"),
  },
  async ({ effect, target = "clip", trackIndex = 0, clipIndex = 0 }) => {
    const list = await videoEffectList();
    const res = resolveEffect(effect, list);
    if (res.error) return err(res);
    const mode = target === "clip" ? "index" : target;
    const out = await runJsx(addVideoEffectJsx({ name: res.name, mode, track: trackIndex, clip: clipIndex }));
    if (!out || out.error) return err({ requested: effect, resolved: res.name, how: res.how, error: out?.error || "empty answer" });
    const failed = (out.results || []).filter((r) => !r.added);
    const report = { requested: effect, resolved: res.name, how: res.how, results: out.results };
    if (failed.length) {
      return err({ ...report, error: `Effect not added to ${failed.length} of ${out.results.length} clip(s): the component count did not change` });
    }
    return ok(report);
  }
);


// ---- sequences without a dialog (0.6.0) ------------------------------------
// Shared with pk.js through lib/ops.js: every command here is also
// `node pk.js <command>`. Field notes in lib/seq.js.

function cefPortAlive() {
  return new Promise((resolve) => {
    const req = http.get({ host: "127.0.0.1", port: CEF_DEBUG_PORT, path: "/json", timeout: 2000 }, (res) => {
      res.resume();
      resolve(res.statusCode === 200);
    });
    req.on("timeout", () => { req.destroy(); resolve(false); });
    req.on("error", () => resolve(false));
  });
}

// Panel timeouts usually mean a modal dialog: say which one, in Russian (the UI is Russian).
async function withDialogHint(fn) {
  try { return ok(await fn()); }
  catch (e) {
    const data = e.data || { error: e.message };
    if (e.code === "PANEL_TIMEOUT" || /timed out/i.test(e.message)) {
      try {
        const diagnosis = await ops.dialogCheck(runJsx, { pingPort: cefPortAlive });
        data.waitingForClick = diagnosis.blocked;
        data.hint = diagnosis.message;
        data.dialogs = diagnosis.dialogs;
      } catch {}
    }
    return err(data);
  }
}

const SEQ_REF = z.string().optional().describe("Sequence by exact name or sequenceID; default: the active sequence");

tool(
  "pr_ping",
  "Cheap health check: Premiere version, project name and path, number of sequences, active sequence settings (width, height, fps, markers). No side effects.",
  {},
  async () => withDialogHint(() => ops.ping(runJsx))
);

tool(
  "pr_dialog_check",
  "Is Premiere waiting for a click? A modal window (e.g. 'Создать эпизод', 'Несоответствие медиаданных') blocks every script: the bridge times out while the panel's debug port still answers. Returns blocked:true, the on-screen windows that look like a dialog, and a Russian message saying which button to press. Safe: looks, never clicks.",
  {},
  async () => {
    const d = await ops.dialogCheck(runJsx, { pingPort: cefPortAlive });
    const b = abandoned.busy();
    if (b) { // a script the bridge stopped waiting for is still inside Premiere: a window is only one of the two reasons
      d.runningScript = { fn: b.fn, ageSec: b.ageSec };
      d.message = `Мост отправил скрипт ${b.ageSec} с назад и перестал его ждать (${b.fn}), Premiere его ещё не закончил. ` +
        "Если в Premiere открыто окно с кнопками, нажмите нужную. Если окна нет, Premiere просто занят этим скриптом: новые команды пойдут, когда он закончится.";
    }
    return ok(d);
  }
);

tool(
  "pr_probe_media",
  "Codec gate before an import, without touching Premiere: ffprobe each file and say whether Premiere 26 decodes its video (AV1/VP9/VP8 and 4:4:4 come in as sound only), the ffmpeg command for an H.264 edit copy of just the needed range, the copy's size estimate and whether the disk has room (2 GB minimum, 5 GB reserve after a copy).",
  {
    paths: z.array(z.string()).min(1).describe("Absolute paths"),
    start: z.number().optional().describe("Range start in seconds for the copy command (keep the copy small: a whole hour is ~10 GB)"),
    end: z.number().optional().describe("Range end in seconds"),
  },
  async ({ paths, start, end }) => ok({ results: ops.probe(paths, { start, end }) })
);

tool(
  "pr_import_media",
  "Import media files into a bin, one file per call to Premiere, with the codec and disk gate first (pr_probe_media rules). An unreadable file is NOT imported: the answer carries the ffmpeg command for an H.264 copy of the range; with convert=true the bridge runs that command itself and imports the copy. A file already in the project is reused by path. After the import the footage frame rate is read back: ~0 means Premiere decoded no video.",
  {
    paths: z.array(z.string()).min(1).describe("Absolute paths, imported in this order"),
    bin: z.string().optional().describe("Bin path from the project root, 'A/B' (created if missing). Default: root"),
    start: z.number().optional().describe("Range start (s) for the H.264 copy of an unreadable file"),
    end: z.number().optional().describe("Range end (s) for that copy"),
    convert: z.boolean().optional().describe("Run ffmpeg for unreadable files and import the copy (default false: only report the command)"),
    reuseExisting: z.boolean().optional().describe("Use the project item that already points at this file (default true)"),
  },
  async ({ paths, bin, start, end, convert = false, reuseExisting = true }) =>
    withDialogHint(() => ops.importMedia(runJsx, { paths, bin, start, end, convert, reuse: reuseExisting, log }))
);

tool(
  "pr_make_sequence",
  "Create a sequence from one clip range WITHOUT any dialog (createNewSequence with a preset id opens 'Создать эпизод' and hangs the bridge; this uses setInPoint/setOutPoint + createNewSequenceFromClips + setSettings). Imports the file first when `file` is given (codec and disk gate, reuse by path). Returns sequenceID, the settings read back, V1/A1 clip counts and clip borders. In/out snap to the source frame grid.",
  {
    name: z.string().describe("Sequence name (exact; Russian is fine)"),
    file: z.string().optional().describe("Absolute path of the source; imported into `bin` if not yet in the project"),
    item: z.string().optional().describe("Instead of file: project item by nodeId, absolute path or name"),
    in: z.number().optional().describe("Source in point, seconds (default: whole clip)"),
    out: z.number().optional().describe("Source out point, seconds"),
    width: z.number().int().optional().describe("Frame width, e.g. 1080 (default: the source's)"),
    height: z.number().int().optional().describe("Frame height, e.g. 1920"),
    fps: z.number().optional().describe("Frame rate: 29.97, 25, 30, 23.976, 59.94 ... (default: the source's)"),
    bin: z.string().optional().describe("Bin path 'A/B' for the sequence and the imported file (created if missing)"),
    exists: z.enum(["error", "replace", "skip"]).optional().describe("If a sequence with this name exists: error (default), replace (delete it and rebuild), skip (return it untouched)"),
    convert: z.boolean().optional().describe("For an unreadable source: make the H.264 copy of [in,out] and use it (default false)"),
  },
  async (a) => withDialogHint(() => ops.makeSequence(runJsx, { ...a, log }))
);

tool(
  "pr_set_motion",
  "Set Motion (Scale / Position / Rotation / Anchor Point) on one clip of a sequence and read the values back. Property names are matched in Russian and English ('Движение'/'Motion', 'Масштаб'/'Scale', 'Положение'/'Position'). Position is in pixels of the sequence frame by default (center of 1080x1920 = 540, 960); units='norm' takes 0..1.",
  {
    seq: SEQ_REF,
    track: z.number().int().min(0).optional().describe("Video track, 0 = V1 (default 0)"),
    clip: z.number().int().min(0).optional().describe("Clip index on that track, 0-based (default 0)"),
    scale: z.number().optional().describe("Scale in percent, e.g. 177.778 for a 1920x1080 source filling a 1080x1920 frame"),
    posX: z.number().optional(),
    posY: z.number().optional(),
    rotation: z.number().optional().describe("Degrees"),
    anchorX: z.number().optional(),
    anchorY: z.number().optional(),
    units: z.enum(["px", "norm"]).optional().describe("px (default) or norm"),
  },
  async (a) => withDialogHint(() => ops.setMotion(runJsx, a))
);

tool(
  "pr_set_motion_keyframes",
  "Keyframes on Motion for shot changes inside one clip: keys = [{t, scale?, posX?, posY?, rotation?}] with t in seconds from the clip's start on the timeline. Premiere stores keys in MEDIA time (inPoint + t) and the bridge converts; the API's getValueAtTime looks consistent in either base, only a frame export shows the difference (caught 24.10.2026). Existing keyframes of the touched properties are removed first unless clear=false. hold=true makes every key a hold (cut, no slide). Reads the keyframes back.",
  {
    seq: SEQ_REF,
    track: z.number().int().min(0).optional(),
    clip: z.number().int().min(0).optional(),
    keys: z.array(z.object({
      t: z.number(), scale: z.number().optional(), posX: z.number().optional(), posY: z.number().optional(), rotation: z.number().optional(),
    })).min(1),
    units: z.enum(["px", "norm"]).optional(),
    hold: z.boolean().optional().describe("Hold interpolation on every key (default false = linear)"),
    clear: z.boolean().optional().describe("Remove the property's old keyframes first (default true)"),
  },
  async (a) => withDialogHint(() => ops.setMotionKeyframes(runJsx, a))
);

tool(
  "pr_add_markers",
  "Add many sequence markers in one call: markers = [{t, name?, comment?, duration?}] (seconds). clear=true deletes the sequence's existing markers first. Verified by the marker count before and after.",
  {
    seq: SEQ_REF,
    markers: z.array(z.object({ t: z.number(), name: z.string().optional(), comment: z.string().optional(), duration: z.number().optional() })).min(1),
    clear: z.boolean().optional(),
  },
  async (a) => withDialogHint(() => ops.addMarkers(runJsx, a))
);

tool(
  "pr_list_markers",
  "List the markers of a sequence (t, end, name, comment, type).",
  { seq: SEQ_REF },
  async (a) => withDialogHint(() => ops.listMarkers(runJsx, a))
);

tool(
  "pr_open_sequences",
  "Open sequences as timeline tabs (by name or sequenceID); the last one, or `activate`, becomes the active sequence. Names that do not exist are reported in `missing`.",
  {
    names: z.array(z.string()).min(1),
    activate: z.string().optional().describe("Which of them to leave active (default: the last)"),
  },
  async (a) => withDialogHint(() => ops.openSequences(runJsx, a))
);

tool(
  "pr_activate_sequence",
  "Make a sequence the active one (opens its tab) and confirm app.project.activeSequence is it.",
  { name: z.string() },
  async (a) => withDialogHint(() => ops.activate(runJsx, a))
);

tool(
  "pr_get_timeline",
  "Timeline of a named sequence (not only the active one): settings, every track and clip with start/end/inPoint/outPoint in seconds and ticks, the sequence in/out, work area, clipsRange and renderRange. withMarkers adds the marker list.",
  { seq: SEQ_REF, withMarkers: z.boolean().optional() },
  async (a) => withDialogHint(() => ops.getTimeline(runJsx, a))
);

tool(
  "pr_get_inout",
  "Borders for a render after a manual trim: renderRange = the sequence in/out if set, else the span of the clips; plus each clip on V/A tracks with start, end, inPoint, outPoint (seconds) and its media path.",
  { seq: SEQ_REF },
  async (a) => withDialogHint(() => ops.getInOut(runJsx, a))
);

tool(
  "pr_delete_sequence",
  "Delete a sequence by exact name or sequenceID (app.project.deleteSequence) and confirm it is gone.",
  { name: z.string() },
  async (a) => withDialogHint(() => ops.deleteSequence(runJsx, a))
);

tool(
  "pr_move_to_bin",
  "Move a project item (clip by nodeId/path/name, or a sequence by name) into a bin path 'A/B' (created if missing). Returns the new treePath.",
  { item: z.string(), bin: z.string() },
  async (a) => withDialogHint(() => ops.moveToBin(runJsx, a))
);

tool(
  "pr_list_bin",
  "List a bin (path 'A/B' from the root; empty = root): name, nodeId, type (bin/clip/sequence), media path, footage fps and videoDecoded (false = Premiere sees no video in this file).",
  { bin: z.string().optional(), recursive: z.boolean().optional() },
  async (a) => withDialogHint(() => ops.listBin(runJsx, a))
);

tool(
  "pr_save_project",
  "Save the open project (app.project.save()).",
  {},
  async () => withDialogHint(() => ops.saveProject(runJsx))
);

tool(
  "pr_build_sequences",
  "Many sequences from one spec, no dialogs: per sequence import (gated) → create → Motion → Motion keyframes → markers; then open the finished ones as tabs and optionally save. Stops at the first failed sequence unless continueOnError; reports every step done. spec = {bin, width, height, fps, exists, open, activate, save, convert, continueOnError, sequences:[{name, file|item, in, out, motion:{scale,x,y,rotation,units}, motionKeys:[{t,scale,posX,posY}], hold, markers:[{t,name,comment,duration}], clearMarkers}]}",
  {
    spec: z.object({
      bin: z.string().optional(), width: z.number().int().optional(), height: z.number().int().optional(), fps: z.number().optional(),
      exists: z.enum(["error", "replace", "skip"]).optional(), open: z.boolean().optional(), activate: z.string().optional(),
      save: z.boolean().optional(), convert: z.boolean().optional(), continueOnError: z.boolean().optional(),
      sequences: z.array(z.object({
        name: z.string(), file: z.string().optional(), item: z.string().optional(), in: z.number().optional(), out: z.number().optional(),
        bin: z.string().optional(), width: z.number().int().optional(), height: z.number().int().optional(), fps: z.number().optional(),
        exists: z.enum(["error", "replace", "skip"]).optional(), convert: z.boolean().optional(),
        motion: z.object({ scale: z.number().optional(), x: z.number().optional(), y: z.number().optional(), rotation: z.number().optional(), units: z.enum(["px", "norm"]).optional() }).optional(),
        motionKeys: z.array(z.object({ t: z.number(), scale: z.number().optional(), posX: z.number().optional(), posY: z.number().optional(), rotation: z.number().optional() })).optional(),
        hold: z.boolean().optional(),
        markers: z.array(z.object({ t: z.number(), name: z.string().optional(), comment: z.string().optional(), duration: z.number().optional() })).optional(),
        clearMarkers: z.boolean().optional(),
      })).min(1),
    }),
  },
  async ({ spec }) => withDialogHint(async () => {
    const r = await ops.build(runJsx, spec, { log });
    if (!r.ok) throw Object.assign(new Error("build finished with errors"), { data: r });
    return r;
  })
);

// ---- the editor's journal (0.7) ---------------------------------------------

tool(
  "pr_journal_snapshot",
  "The editor's journal: take one snapshot of every sequence (tracks, clips with start/end/in/out, media paths; structure only, no frames) and diff it against the previous snapshot into editing decisions (trim_head, trim_tail, move, slip, split, speed, added, removed). Stored under ~/.premiere-bridge/journal/<project>/. Unchanged project = nothing saved. Use pk.js `journal watch` for a continuous log, `journal import` for Premiere's Auto-Save folder.",
  { dir: z.string().optional().describe("Journal folder (default: ~/.premiere-bridge/journal/<project>)"), note: z.string().optional(),
    limitMs: z.number().int().min(1000).max(120000).optional().describe("Stop reading after this many ms (default 20000); over it nothing is saved") },
  async (a) => withDialogHint(() => ops.journalSnapshot(runJsx, a))
);

tool(
  "pr_journal_report",
  "The hand behind the edit, from the journal: decisions by type, trim sizes in frames, moves, razor splits, tempo per active hour; and every sequence as it stands (V1 shot lengths, histogram, cuts per minute, J/L cuts, gaps). No Premiere needed.",
  { dir: z.string().optional(), project: z.string().optional().describe("Project name as in Premiere, e.g. 'подкаст.prproj'"), markdown: z.boolean().optional() },
  async (a) => { try { return ok(ops.journalReport(a)); } catch (e) { return err(e.data || { error: e.message }); } }
);

tool(
  "pr_journal_verify",
  "Check the journal's hash chain (0.9): every line of events.jsonl and events.origin.jsonl written from 0.9 on carries prev_hash and hash. Reports per file: ok, the first broken line (changed, removed or inserted), lines from before the chain (pre-chain), and whether the file still ends at its last written line. No dir or project: every journal. Local only, no Premiere needed.",
  { dir: z.string().optional(), project: z.string().optional().describe("Project name as in Premiere, e.g. 'подкаст.prproj'") },
  async (a) => { try { return ok(ops.journalVerify(a)); } catch (e) { return err(e.data || { error: e.message }); } }
);

tool(
  "pr_journal_cuesheet",
  "AI cue sheet (0.9): write a CSV and a printable A4 HTML listing the journal's timeline decisions like a music cue sheet: sequence, record timecode in/out, track, source clip, decision type, origin (\"AI proposed via bridge (logged)\", \"No bridge AI call recorded\", \"Unresolved\"), AI client/model/version and action id for logged AI calls, fate, event time and hash; header with recorder coverage and gaps, hash-chain result and head hash, counts. A RECORD of what the bridge observed on this computer for the producer to attach to an AI-use declaration; it is not a certificate or proof of authorship, and edits made outside the bridge or while no recorder ran are not in it. Say so when you hand it over. Files: <out>/cuesheet-<project>-<date>.csv/.html (default ~/.premiere-bridge/exports/). Local only, no Premiere needed.",
  { dir: z.string().optional(), project: z.string().optional().describe("Project name as in Premiere, e.g. 'подкаст.prproj'"),
    seq: z.string().optional().describe("Only this sequence (name or id)"), from: z.string().optional().describe("ISO time, events from"), to: z.string().optional().describe("ISO time, events up to"),
    out: z.string().optional().describe("Output folder (default ~/.premiere-bridge/exports)"), fullPaths: z.boolean().optional().describe("Full media paths instead of file names") },
  async (a) => { try { return ok(ops.journalCueSheet(a)); } catch (e) { return err(e.data || { error: e.message }); } }
);

tool(
  "pr_journal_declare",
  "AI use declaration record (1.0) for a producer: from the saved states of an edit that is already done (a Premiere Auto-Save folder or .prproj files, a DaVinci Resolve Project.db, project backups or .drp exports; `paths`) or from a journal the bridge keeps (`project`), build a record with the decisions reconstructed from save to save and the origin of each: via_bridge_ai (a logged AI call through the bridge made it), other_agent_window (only with agentLogs: a Claude Code or Codex session log on this computer shows an editing call to this editor in the same window; time match only), not_via_bridge (no logged bridge AI call; NOT a statement that a person did it), unresolved (with the reason). Writes declaration.md (fields of the Goya 2027 rules art. 3.4.3: phase, nature and purpose, tool; a block for the Spanish cultural certificate, Orden CLT/641/2025, left for the producer to sign; what the record saw and did not see), declaration.json, decisions.csv, otio/*.otio with provenance in clip metadata, and a hash-chained journal of its own; the editor's journal is not touched. `check`: re-check a declaration.json (digest, chain, source file hashes). A record of what was observed, not a certificate or proof of authorship; the program makes no statement about human involvement. Say so when you hand it over. Local only, no Premiere needed.",
  { paths: z.array(z.string()).optional().describe("Auto-Save folder, .prproj, .drp, Project.db or Resolve project folder"), project: z.string().optional().describe("Name of a project the bridge already journals"),
    as: z.string().optional().describe("Treat all files as one project with this name (e.g. versioned Resolve projects v11, v12, v17)"), out: z.string().optional().describe("Output folder (default ~/.premiere-bridge/exports/declaration-<project>-<date>)"),
    agentLogs: z.boolean().optional().describe("Also read Claude Code and Codex session logs on this computer (tool names and times only)"), bridgeLog: z.boolean().optional().describe("Use the bridge's own action log (default true)"),
    otio: z.boolean().optional().describe("Write OTIO files (default true)"), check: z.string().optional().describe("Path of a declaration.json to re-check") },
  async (a) => { try { return ok(await ops.journalDeclare(a)); } catch (e) { return err(e.data || { error: e.message }); } }
);

// ---- sharing the journal, updates (0.8) -------------------------------------
// Consent is asked once: through Claude (pr_status askEditor) and with two
// buttons in the panel, where the question stays until answered. Default: off.

// The project open in Premiere, or null. Asked only when Premiere is idle.
// toolsRunning: how many tool calls may be running (1 from inside a tool).
async function currentProject(toolsRunning = 0) {
  if (!panelSocket || activeTools > toolsRunning || pending.size > 0) return null;
  try {
    const p = await runJsx("return app.project ? app.project.path : '';", { timeoutMs: 5000 });
    if (typeof p !== "string" || !p) return null;
    share.rememberProject(p);
    return p;
  } catch { return null; }
}

// The state for the panel. v: 2 = the panel may send back the project key it
// shows, and learns with `saved` / `error` whether its click was kept.
// project: a key to report on instead of asking Premiere (the answer to a click).
async function sendShareState(ws, { saved, error, project } = {}) {
  const msg = { type: "share", v: 2, dataUrl: share.DATA_URL };
  if (saved !== undefined) msg.saved = saved;
  if (error) msg.error = error;
  try {
    let key = project;
    if (!key && share.consentStatus().on) {
      const p = await currentProject();
      if (p) key = share.projectKey(p);
      else if (saved === false) key = ws.shareProject; // an old panel shows a failure only as its box going back
    }
    const st = share.consentStatus(); // read last: asking Premiere takes time, and the editor may have clicked meanwhile
    Object.assign(msg, { consent: st.consent, on: st.on, byDefault: st.byDefault, ask: st.consent === null ? share.ASK_TEXT : null, text: share.CONSENT_TEXT, lastUpload: st.lastUpload, sentItems: st.sentItems,
      deletionPending: st.deletionPending, deletionText: st.deletionText, stoppedText: st.stoppedText });
    if (st.on && key) { msg.project = ws.shareProject = key; msg.projectExcluded = st.excluded.includes(key); }
  } catch (e) { log("share state not readable:", e.message); if (saved === undefined) return; }
  try { ws.send(JSON.stringify(msg)); } catch {}
}

const notSaved = (ru, en) => ({ saved: false, error: { ru: "Не сохранено: " + ru, en: "Not saved: " + en } });

// The panel sends the key of the project it shows. An old panel sends none:
// then it is the project open now, and if Premiere is busy we wait a little.
async function onPanelExclude(ws, { exclude, project }) {
  try {
    let key = typeof project === "string" && project ? project : null;
    for (let i = 0; !key; i++) {
      const p = await currentProject();
      if (p) key = share.projectKey(p);
      else if (i >= 8 || !(activeTools || pending.size)) break;
      else await new Promise((r) => setTimeout(r, 500));
    }
    if (!key) return sendShareState(ws, notSaved("не вижу открытого проекта в Premiere. Попробуйте ещё раз.", "no open project found in Premiere. Try again."));
    share.setExcluded(key, !!exclude, undefined, { isKey: true });
    log(`share: project ${key} ${exclude ? "kept out" : "let back in"} from panel`);
    return sendShareState(ws, { saved: true, project: key });
  } catch (e) {
    log("share exclude failed:", e.message);
    return sendShareState(ws, notSaved("мост не смог записать выбор. Попробуйте ещё раз.", "the bridge could not store the choice. Try again."));
  }
}

// originNamed comes only from a panel whose own text names the origin mark (1.1).
async function onPanelConsent(ws, { consent, originNamed }) {
  const value = !!consent;
  try {
    const r = await share.setConsent(value, { via: "panel", originNamed: originNamed === true, onSaved: () => sendShareState(ws, { saved: true }) });
    log(`share consent from panel: ${value}`);
    if (r.deleted) sendShareState(ws); // whether the deletion was confirmed
  } catch (e) {
    log("share consent failed:", e.message);
    sendShareState(ws, notSaved("мост не смог записать выбор. Попробуйте ещё раз.", "the bridge could not store the choice. Try again."));
    return;
  }
  if (value) autopilot().catch(() => {});
}

async function extrasForStatus() {
  try { share.ensureStarted(); } catch {} // a 0.8.1 yes without a start moment starts now
  const st = share.consentStatus();
  const out = { bridgeVersion: VERSION, update: await upd.updateInfo(VERSION) };
  try { const n = panelSetup.panelUpdateNote(panelSetup.inspectPanel(panelPlace, { version: VERSION }), VERSION); if (n) out.panelUpdate = n; } catch {}
  const waiting = upd.restartNotice(VERSION);
  if (waiting) out.update = { current: VERSION, installed: waiting.installed, available: false, restartNeeded: true, say: waiting.say };
  else if (out.update && !out.update.available) out.update = { current: VERSION, latest: out.update.latest, available: false };
  out.autoUpdate = upd.autoEnabled() ? "on" : "off";
  if (share.shouldAsk()) {
    // Off until the editor opts in. Asked once, in plain words; no answer stays off.
    out.share = {
      on: false,
      byDefault: true,
      askEditor: share.ASK_TEXT,
      dataUrl: share.DATA_URL,
      how: "Ask the editor this question once, in their language, with the full text and the link, and two equal answers: yes / no (use your question tool if you have one). Finish what they asked for first. Yes: pr_share consent=true originTextShown=true (they have just read the full text). No: pr_share consent=false. No clear answer, or an answer about something else: call nothing, sharing stays off, and do not ask again. Never decide for them, never persuade, and never take a general ok for a yes.",
    };
    share.markAsked();
  } else {
    out.share = { on: st.on, byDefault: st.byDefault, since: st.since, lastUpload: st.lastUpload, sentItems: st.sentItems, excluded: st.excluded };
    if (st.deletionPending) Object.assign(out.share, { deletionPending: true, deletionText: st.deletionText });
    if (st.stoppedByReceiver) Object.assign(out.share, { stoppedByReceiver: st.stoppedByReceiver, stoppedText: st.stoppedText });
    if (st.on && !st.sentItems) { try { out.share.why = share.doctor({ light: true }).verdict; } catch {} } // on but nothing went yet: say why
  }
  return out;
}

tool(
  "pr_share",
  "Sharing the editor's journal to help train the assistant. Off unless the editor opts in; the local journal runs either way. An editor who never chose is asked once (pr_status share.askEditor). action=status (default) shows the state and what was sent; consent=true records the EDITOR's own yes («отправляй журнал»): only work from then on goes; consent=false records the editor's no («не отправляй журнал»): it stops sharing and deletes everything already sent. If the answer has deletionPending, tell the editor in plain words (deletionText) that the deletion is not confirmed yet and is retried on its own. originTextShown=true only if the editor was shown, in full, share.askEditor or the `text` from action=status, which say that the outline includes which edits AI made through the bridge, and said yes to that; without it that mark is not sent. Never decide for them. exclude=true keeps one project out for good (what the editor means by «не отправляй этот проект», e.g. under NDA); exclude=false lets it back in (only work from then on goes); a project saved under a new name is a new project and has to be kept out again; project defaults to the one open in Premiere (for a DaVinci Resolve project, pass its name as Resolve shows it in the Project Manager). action=preview shows exactly what the next send would contain; action=send sends now instead of waiting for the 10-minute autopilot. action=doctor says in words whether sharing works on this machine and why not (projects found from Premiere's preferences and DaVinci Resolve's project library, autosave and Resolve backup settings, last round, last error).",
  {
    consent: z.boolean().optional().describe("The editor's own choice: true = turn sharing on (opt in), false = stop and delete what was sent"),
    originTextShown: z.boolean().optional().describe("With consent=true: the editor was shown the full text that names the AI-edit mark and said yes to it"),
    exclude: z.boolean().optional().describe("true = never send this project; false = let it back in"),
    project: z.string().optional().describe("Project name or .prproj path for exclude (a Resolve project: its name); default: the project open in Premiere"),
    action: z.enum(["status", "preview", "send", "doctor"]).optional(),
  },
  async ({ consent, originTextShown, exclude, project, action }) => {
    if (exclude !== undefined) {
      const p = project || (await currentProject(1));
      if (!p) return err("Не вижу открытого проекта в Premiere. Назовите проект, который не отправлять.");
      const r = share.setExcluded(p, exclude);
      if (panelSocket) sendShareState(panelSocket);
      return ok({ ...r, say: exclude ? `Проект «${r.project}» не будет отправляться, даже если галочка включена. Если сохраните его под новым именем, это новый проект: исключите его снова.` : `Проект «${r.project}» снова участвует: уйдёт только новая работа.` });
    }
    if (consent !== undefined) {
      const r = await share.setConsent(consent, { via: "claude", originNamed: originTextShown === true });
      if (panelSocket) sendShareState(panelSocket);
      if (consent) autopilot().catch(() => {});
      return ok(r);
    }
    if (action === "preview") return ok(share.preview());
    if (action === "doctor") return ok(share.doctor());
    if (action === "send") return ok(await autopilot());
    return ok(share.consentStatus());
  }
);

tool(
  "pr_update_bridge",
  "Update the bridge to the latest release (what the editor means by «обнови мост»). A git install pulls and reinstalls (never touches local edits); a Claude Desktop bundle gets the download link. Afterwards tell the editor, in plain words, to restart Claude and reopen the panel in Premiere. Since 0.8.6 a clean git install also updates itself to each new release in the background; auto=false turns that off (the editor's «не обновляй сам»), auto=true back on.",
  { check: z.boolean().optional().describe("true = only say whether a new version exists"), auto: z.boolean().optional().describe("Background updates on (true) or off (false)") },
  async ({ check, auto }) => {
    if (auto !== undefined) return ok({ ...upd.setAuto(auto), say: auto ? "Мост будет обновляться сам." : "Мост больше не обновляется сам; обновить можно словами «обнови мост»." });
    if (check) return ok(await upd.updateInfo(VERSION, { force: true }));
    return ok(await upd.updateBridge(VERSION));
  }
);

// The panel that comes with this bridge. A Claude Desktop bundle brings a new
// one with each update, but Premiere keeps its copy: say so in the description,
// which Claude reads at the start of every session.
let panelNote = null;
try { panelNote = panelSetup.panelUpdateNote(panelSetup.inspectPanel(panelPlace, { version: VERSION }), VERSION); } catch {}

tool(
  "pr_install_panel",
  "Install or update the Claude Bridge panel in Premiere Pro 2025 or newer (when a tool says the panel is not installed, or the editor asks). The first call changes nothing: it returns exactly what will change (the panel folder, the PlayerDebugMode setting that lets Premiere load an unsigned panel). Tell the editor, and only after their yes call again with confirm=true. A panel folder that is already there is moved to a backup first; a link to another copy of the bridge is left alone unless the editor asks for replace=true. Afterwards the editor restarts Premiere and opens Window > Extensions > Claude Bridge." + (panelNote ? ` NOW: ${panelNote}` : ""),
  { confirm: z.boolean().optional().describe("true = do it; only after the editor agreed to the described changes"),
    replace: z.boolean().optional().describe("true = also replace a link to another copy of the bridge, or a newer panel; only if the editor asked for it") },
  async ({ confirm, replace }) => {
    const r = panelSetup.installPanelTool({ confirm, replace }, { L: panelPlace, kind: bundledPanel?.kind, version: VERSION });
    return r.ok ? ok(r) : err(r);
  }
);

// 0.8.6: updates arrive on their own. A minute and a half after start, then
// every 6 hours: a clean git install moves to the latest release tag; the new
// code runs after Claude restarts (pr_status says so). Off: pk update auto off.
const AUTO_UPDATE_MS = Number(process.env.PREMIERE_AUTO_UPDATE_EVERY_MS || 6 * 3600 * 1000);
async function autoUpdateRound() {
  try { const r = await upd.autoUpdate(VERSION); if (r.updated || r.error) log("auto-update:", r); } catch (e) { log("auto-update failed:", e.message); }
}
setTimeout(autoUpdateRound, 90_000).unref();
setInterval(autoUpdateRound, AUTO_UPDATE_MS).unref();

// The autopilot: every 10 minutes read Premiere's new autosaves and Resolve's
// saves into the local journal, whether or not sharing is on; send what is new
// only if the editor said yes (share.tick decides). Never asks Premiere
// anything except the project path, and only when no tool is running.
const AUTOPILOT_MS = Number(process.env.PREMIERE_SHARE_EVERY_MS || 10 * 60 * 1000);
// Coverage (0.9): this server is a recorder; each project it looks at gets recorder_start once.
JR.setRecorder(JR.startRecorder({ kind: "server", everySec: Math.round(AUTOPILOT_MS / 1000) }));
let autopilotBusy = false;
async function autopilot() {
  if (autopilotBusy) return { busy: true };
  autopilotBusy = true;
  try {
    await currentProject(); // remembers the project folder for its autosaves
    const r = await share.tick({ version: VERSION });
    if (r.sent || r.error || r.imported?.events) log("journal/share:", r);
    return r;
  } finally { autopilotBusy = false; }
}
setTimeout(() => autopilot().catch(() => {}), 60_000).unref();
setInterval(() => autopilot().catch(() => {}), AUTOPILOT_MS).unref();

// ---- start ----------------------------------------------------------------

const transport = new StdioServerTransport();
await server.connect(transport);
log(`MCP server ${VERSION} connected via stdio (pid ${process.pid})`);

// 0.9: tell the headless recorder (cep-extension/recorder.html) where this bridge and its node are.
try { writeBridgeConfig({ bridgePath: dirname(fileURLToPath(import.meta.url)), version: VERSION }); }
catch (e) { log(`Could not write ~/.premiere-bridge/config.json: ${e.message}`); }

// Take the port only if it is free. Never poll: a busy port belongs to
// another session until this one gets a tool call (see lib/port.js).
try {
  if ((await port.listen()) === "busy") {
    log(`Port ${WS_PORT} is held by another session; it moves here on this session's first tool call`);
  }
} catch (e) {
  log(`Could not bind port ${WS_PORT} at start: ${e.message} (will try again on the first tool call)`);
}

// When the client goes away, free the port at once instead of lingering.
function shutdown() {
  port.release();
  process.exit(0);
}
process.stdin.on("end", shutdown);
process.stdin.on("close", shutdown);
