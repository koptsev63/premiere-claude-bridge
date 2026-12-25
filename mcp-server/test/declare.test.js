import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync, readdirSync, appendFileSync, existsSync, cpSync, utimesSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import * as D from "../lib/declare.js";
import * as JR from "../lib/journal.js";
import { autosaveStamp } from "../lib/prproj.js";
import { journalDeclare } from "../lib/ops.js";
import { NAMESPACE } from "../lib/otio.js";
import { buildFixture } from "./fixtures/cuesheet-journal.js";
import { SQL, drp, projectDb } from "./fixtures/resolve.js";

// A minimal Premiere 26 project (as in prproj.test.js): b.mp4 on V1 from 1 s to 3 s.
// bStart / bIn in ticks: the second auto-save trims b's head by half a second.
const TICK = 254016000000;
const xml = ({ bStart = TICK, bIn = 0 } = {}) => `<?xml version="1.0"?><PremiereData Version="3">
<Sequence ObjectUID="seq-1" ClassID="x" Version="12"><Node/><TrackGroups Version="1">
 <TrackGroup Version="1" Index="0"><First>228cda18-3625-4d2d-951e-348879e4ed93</First><Second ObjectRef="10"/></TrackGroup>
 <TrackGroup Version="1" Index="1"><First>80b8e3d5-6dca-4195-aefb-cb5f407ab009</First><Second ObjectRef="20"/></TrackGroup>
</TrackGroups><Name>Main cut</Name></Sequence>
<VideoTrackGroup ObjectID="10" ClassID="x" Version="13"><TrackGroup Version="1"><Tracks Version="1"><Track Index="0" ObjectURef="vt-1"/></Tracks><FrameRate>10160640000</FrameRate></TrackGroup><FrameRect>0,0,1920,1080</FrameRect></VideoTrackGroup>
<AudioTrackGroup ObjectID="20" ClassID="x" Version="13"><TrackGroup Version="1"><Tracks Version="1"></Tracks></TrackGroup></AudioTrackGroup>
<VideoClipTrack ObjectUID="vt-1" ClassID="x" Version="1"><ClipTrack Version="2"><ClipItems Version="3"><TrackItems Version="1"><TrackItem Index="0" ObjectRef="100"/><TrackItem Index="1" ObjectRef="101"/></TrackItems></ClipItems></ClipTrack></VideoClipTrack>
<VideoClipTrackItem ObjectID="100" ClassID="x" Version="8"><ClipTrackItem Version="8"><TrackItem Version="4"><End>${TICK}</End></TrackItem><SubClip ObjectRef="200"/></ClipTrackItem></VideoClipTrackItem>
<VideoClipTrackItem ObjectID="101" ClassID="x" Version="8"><ClipTrackItem Version="8"><TrackItem Version="4"><Start>${bStart}</Start><End>${3 * TICK}</End></TrackItem><SubClip ObjectRef="201"/></ClipTrackItem></VideoClipTrackItem>
<SubClip ObjectID="200" ClassID="x" Version="6"><Clip ObjectRef="300"/><Name>a.mp4</Name></SubClip>
<SubClip ObjectID="201" ClassID="x" Version="6"><Clip ObjectRef="301"/><Name>b.mp4</Name></SubClip>
<VideoClip ObjectID="300" ClassID="x" Version="11"><Clip Version="18"><Source ObjectRef="400"/><InPoint>${10 * TICK}</InPoint><OutPoint>${11 * TICK}</OutPoint></Clip></VideoClip>
<VideoClip ObjectID="301" ClassID="x" Version="11"><Clip Version="18"><Source ObjectRef="401"/><InPoint>${bIn}</InPoint><OutPoint>${2 * TICK}</OutPoint></Clip></VideoClip>
<VideoMediaSource ObjectID="400" ClassID="x" Version="2"><MediaSource Version="4"><Media ObjectURef="m-1"/></MediaSource></VideoMediaSource>
<VideoMediaSource ObjectID="401" ClassID="x" Version="2"><MediaSource Version="4"><Media ObjectURef="m-2"/></MediaSource></VideoMediaSource>
<Media ObjectUID="m-1" ClassID="x" Version="30"><FilePath>/Volumes/Film/a.mp4</FilePath><Title>a.mp4</Title></Media>
<Media ObjectUID="m-2" ClassID="x" Version="30"><FilePath>/Volumes/Film/b.mp4</FilePath><Title>b.mp4</Title></Media>
</PremiereData>`;

const UUID = "7484d369-9d81-91b1-59dd-ca3fd86a2e81";
const NAME1 = `Film--${UUID}-2026-10-26_15-09-10.prproj`, NAME2 = `Film--${UUID}-2026-10-26_15-20-00.prproj`;

function setup() {
  const base = mkdtempSync(join(tmpdir(), "declare-"));
  const auto = join(base, "Adobe Premiere Pro Auto-Save");
  mkdirSync(auto);
  writeFileSync(join(auto, NAME1), gzipSync(xml()));
  writeFileSync(join(auto, NAME2), gzipSync(xml({ bStart: 1.5 * TICK, bIn: 0.5 * TICK })));
  writeFileSync(join(auto, "notes.txt"), "not a project");
  const root = join(base, "journal-root"); // an empty bridge home: no logs
  const claude = join(base, "claude"), codex = join(base, "codex");
  mkdirSync(claude); mkdirSync(codex);
  return { base, auto, root, claude, codex, out: join(base, "out") };
}

const mid = () => { const a = Date.parse(autosaveStamp(NAME1).t), b = Date.parse(autosaveStamp(NAME2).t); return new Date((a + b) / 2).toISOString(); };

test("declare: two auto-saves give one head trim, a sheet with the Goya and ICAA blocks, csv, json, otio", async () => {
  const s = setup();
  try {
    const r = await D.declare([s.auto], { out: s.out, root: s.root, agentDirs: { claudeDir: s.claude, codexDir: s.codex } });
    assert.equal(r.kind, "record");
    assert.equal(r.projects.length, 1);
    const p = r.projects[0];
    assert.equal(p.project, "Film"); assert.equal(p.saves, 2); assert.equal(p.decisions, 1);
    assert.deepEqual(p.byOrigin, { via_bridge_ai: 0, other_agent_window: 0, not_via_bridge: 0, unresolved: 1 });
    assert.ok(p.chainOk);

    const md = readFileSync(p.markdown, "utf8");
    assert.match(md, /Goya 2027 rules, art\. 3\.4\.3/);
    assert.match(md, /Orden CLT\/641\/2025/);
    assert.match(md, /no ha sido creada íntegra y exclusivamente por inteligencia artificial generativa/);
    assert.match(md, /intervención humana relevante/);
    assert.match(md, /This program makes no statement about human involvement/);
    assert.match(md, /does not mean a person made it/);
    assert.match(md, /What the record saw and did not see/);
    assert.match(md, /Before the first saved state .*2 clips in 1 sequence were already there/);
    assert.match(md, /not read \(run with --agent-logs/);
    assert.doesNotMatch(md, /\b(certified|proves|signed journal)\b/i);

    const json = JSON.parse(readFileSync(p.json, "utf8"));
    assert.equal(json.schema, D.SCHEMA);
    assert.equal(json.decisions.length, 1);
    assert.equal(json.decisions[0].type, "trim_head");
    assert.equal(json.decisions[0].origin, "unresolved");
    assert.equal(json.decisions[0].origin_reason, "before_tracking");
    assert.equal(json.sources.length, 2); // notes.txt is not a source
    assert.ok(json.sources.every((x) => /^[0-9a-f]{64}$/.test(x.sha256)));
    assert.equal(json.digest, D.recordDigest(json));

    const csv = readFileSync(p.csv, "utf8").split("\r\n").filter(Boolean);
    assert.equal(csv.length, 2);
    assert.ok(csv[1].includes("b.mp4") && csv[1].includes("trim_head"));

    const otio = readdirSync(join(p.folder, "otio"));
    assert.deepEqual(otio, ["Main_cut.otio"]);
    const tl = JSON.parse(readFileSync(join(p.folder, "otio", otio[0]), "utf8"));
    assert.equal(tl.OTIO_SCHEMA, "Timeline.1");
    const b = tl.tracks.children[0].children.find((c) => c.name === "b.mp4");
    assert.equal(b.metadata[NAMESPACE].decisions[0].type, "trim_head");
    assert.equal(tl.metadata[NAMESPACE].record_head_hash, json.journal.head);

    // The editor's own journal root is not touched.
    assert.equal(existsSync(s.root), false);
  } finally { rmSync(s.base, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }); }
});

test("declare --check: holds, then shows a changed sheet, csv, journal line; a changed source is reported, not a fault; a copied record is checked against itself", async () => {
  const s = setup();
  try {
    const p = (await D.declare([s.auto], { out: s.out, root: s.root, agentDirs: { claudeDir: s.claude, codexDir: s.codex } })).projects[0];
    let c = await D.checkDeclaration(p.json);
    assert.equal(c.ok, true, JSON.stringify(c));
    assert.equal(c.sources.same, 2);
    assert.match(c.note, /not a signature/);

    const mdText = readFileSync(p.markdown, "utf8");
    assert.match(mdText, /Record digest [^`]*`[0-9a-f]{64}`/);
    writeFileSync(p.markdown, mdText.replace("- [ ] The work was not created", "- [x] The work was not created"));
    c = await D.checkDeclaration(p.json);
    assert.equal(c.ok, false); assert.equal(c.markdown.ok, false);
    writeFileSync(p.markdown, mdText);
    assert.equal((await D.checkDeclaration(p.json)).ok, true);

    writeFileSync(join(s.auto, NAME1), gzipSync(xml({ bStart: 2 * TICK })));
    c = await D.checkDeclaration(p.json);
    assert.equal(c.sources.changed.length, 1);
    assert.equal(c.ok, true); // the source changed after the record; the record itself did not

    // A copy of the record, tampered: checked against its own journal, not the original's.
    const copy = join(s.base, "copy");
    cpSync(p.folder, copy, { recursive: true });
    const cev = join(copy, "journal", JR.EVENTS_FILE);
    writeFileSync(cev, readFileSync(cev, "utf8").replace("trim_head", "trim_tail"));
    assert.equal((await D.checkDeclaration(join(copy, "declaration.json"))).journal.chainOk, false);
    assert.equal((await D.checkDeclaration(p.json)).ok, true);

    appendFileSync(p.csv, "x\r\n");
    c = await D.checkDeclaration(p.json);
    assert.equal(c.ok, false); assert.equal(c.csv.ok, false); assert.equal(c.digest.ok, true);

    const ev = join(p.folder, "journal", JR.EVENTS_FILE);
    writeFileSync(ev, readFileSync(ev, "utf8").replace("trim_head", "trim_tail"));
    c = await D.checkDeclaration(p.json);
    assert.equal(c.journal.chainOk, false);

    const j = JSON.parse(readFileSync(p.json, "utf8"));
    j.counts.decisions = 99;
    writeFileSync(p.json, JSON.stringify(j));
    c = await D.checkDeclaration(p.json);
    assert.equal(c.digest.ok, false);
  } finally { rmSync(s.base, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }); }
});

test("declare --agent-logs: an editing call in the window is a time match; read-only calls and other editors are not", async () => {
  const s = setup();
  try {
    const t = mid();
    const line = (name, input = {}) => JSON.stringify({ type: "assistant", timestamp: t, sessionId: "sess-claude-1", message: { content: [{ type: "tool_use", id: "x", name, input }] } });
    mkdirSync(join(s.claude, "-proj"));
    writeFileSync(join(s.claude, "-proj", "a.jsonl"), [line("mcp__premiere__pr_status"), line("mcp__premiere__pr_get_timeline"), line("Bash", { command: "ls" })].join("\n") + "\n");
    // Codex drove Resolve, not Premiere, in the same minute: not counted for a Premiere project.
    mkdirSync(join(s.codex, "2026", "10", "26"), { recursive: true });
    writeFileSync(join(s.codex, "2026", "10", "26", "rollout-1.jsonl"), [
      JSON.stringify({ timestamp: t, type: "session_meta", payload: { id: "codex-sess-1" } }),
      JSON.stringify({ timestamp: t, type: "response_item", payload: { type: "function_call", name: "shell", arguments: JSON.stringify({ command: ["python3", "-c", "import DaVinciResolveScript as d"] }) } }),
    ].join("\n") + "\n");
    let p = (await D.declare([s.auto], { out: join(s.out, "a"), root: s.root, agentLogs: true, agentDirs: { claudeDir: s.claude, codexDir: s.codex } })).projects[0];
    assert.equal(p.byOrigin.other_agent_window, 0);

    appendFileSync(join(s.claude, "-proj", "a.jsonl"), line("mcp__premiere__pr_eval_jsx", { code: "secret prompt text" }) + "\n");
    p = (await D.declare([s.auto], { out: join(s.out, "b"), root: s.root, agentLogs: true, agentDirs: { claudeDir: s.claude, codexDir: s.codex } })).projects[0];
    assert.equal(p.byOrigin.other_agent_window, 1);
    const json = JSON.parse(readFileSync(p.json, "utf8"));
    const d = json.decisions[0];
    assert.equal(d.origin, "other_agent_window"); assert.equal(d.origin_reason, "time_overlap");
    assert.equal(d.bridge_origin, "unresolved");
    assert.match(d.agent_calls[0], /^Claude Code session sess-cla: MCP premiere\.pr_eval_jsx$/);
    assert.ok(!readFileSync(p.json, "utf8").includes("secret prompt text"));
    const md = readFileSync(p.markdown, "utf8");
    assert.match(md, /time match only/);
    assert.match(md, /Claude Code \(session logs on this computer\)/);
    assert.match(md, /1 strong \(window between two saves of an hour or less/);
    assert.match(md, /Time match, not an attributed edit/);
  } finally { rmSync(s.base, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }); }
});

test("declare on an existing bridge journal keeps the recorded origin: a logged AI trim with its client and model, kept", async () => {
  const root = mkdtempSync(join(tmpdir(), "declare-j-"));
  try {
    const dir = buildFixture(root);
    const r = await journalDeclare({ paths: ["Film.prproj"], root, out: join(root, "out") });
    const p = r.projects[0];
    assert.equal(p.byOrigin.via_bridge_ai, 1);
    const json = JSON.parse(readFileSync(p.json, "utf8"));
    assert.equal(json.mode, "existing bridge journal");
    assert.equal(json.journal.source, dir);
    assert.equal(json.journal.dir, "journal"); // a copy kept with the record, relative to it
    const ai = json.decisions.find((d) => d.origin === "via_bridge_ai");
    assert.equal(ai.fate, "kept");
    assert.match(ai.tool, /claude-code 2\.1\.0 via premiere-claude-bridge \(MCP\); claude-opus-5-5/);
    const md = readFileSync(p.markdown, "utf8");
    assert.match(md, /Timeline edits made by AI tool calls: 1 head trims/);
    assert.match(md, /AI calls through the bridge: 1 decisions; kept as made 1/);
    assert.equal((await D.checkDeclaration(p.json)).ok, true);
    // The bridge's journal is not rewritten by a declaration, and the record still holds after it grows.
    assert.equal(JR.verify(dir).ok, true);
    JR.appendEvents(dir, [{ type: "recorder_start", kind: "coverage", t: "2026-11-22T11:00:00.000Z", recorder: "watch", session: "rec-2" }]);
    assert.equal((await D.checkDeclaration(p.json)).ok, true);
  } finally { rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }); }
});

test("declare: clear errors for a wrong input", async () => {
  await assert.rejects(() => journalDeclare({ paths: ["/no/such/thing"], root: mkdtempSync(join(tmpdir(), "declare-e-")) }), /no such file or folder, and no journal named/);
  const base = mkdtempSync(join(tmpdir(), "declare-e-"));
  try {
    writeFileSync(join(base, "x.txt"), "");
    await assert.rejects(() => D.declare([join(base, "x.txt")], { out: join(base, "o") }), /not a Premiere project/);
    await assert.rejects(() => D.declare([base], { out: join(base, "o") }), /no Premiere projects/);
  } finally { rmSync(base, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }); }
});

test("savesCoverage: saves, median interval, long stretches, what was already in the first state", () => {
  const snap = (t, clips) => ({ t, sequences: [{ video: [{ clips: Array(clips).fill({}) }], audio: [] }] });
  const c = D.savesCoverage([snap("2026-10-01T10:00:00.000Z", 3), snap("2026-10-01T10:10:00.000Z", 3), snap("2026-10-03T10:10:00.000Z", 4)]);
  assert.equal(c.saves, 3); assert.equal(c.medianSecondsBetweenSaves, 172800);
  assert.equal(c.over1h, 1); assert.equal(c.over24h, 1);
  assert.equal(c.longest[0].seconds, 172800);
  assert.deepEqual(c.firstState, { t: "2026-10-01T10:00:00.000Z", sequences: 1, clips: 3 });
});

test("declare --agent-logs: a bridge call already judged by the bridge's own log is not counted again; old rows use 'from'", async () => {
  const s = setup();
  try {
    const t = mid();
    // The bridge logged from before these saves: its MCP calls are judged by its action log.
    mkdirSync(s.root, { recursive: true });
    writeFileSync(join(s.root, ".ai-tracking.json"), JSON.stringify({ since: "2026-01-01T00:00:00.000Z" }));
    mkdirSync(join(s.claude, "-p"));
    writeFileSync(join(s.claude, "-p", "a.jsonl"), JSON.stringify({ type: "assistant", timestamp: t, sessionId: "s", message: { content: [{ type: "tool_use", name: "mcp__premiere__pr_eval_jsx", input: {} }] } }) + "\n");
    let p = (await D.declare([s.auto], { out: join(s.out, "a"), root: s.root, agentLogs: true, agentDirs: { claudeDir: s.claude, codexDir: s.codex } })).projects[0];
    assert.equal(p.byOrigin.other_agent_window, 0);
    assert.equal(p.byOrigin.not_via_bridge, 1);
    // The same call through pk.js eval in a shell is not in the bridge's MCP log: it counts.
    appendFileSync(join(s.claude, "-p", "a.jsonl"), JSON.stringify({ type: "assistant", timestamp: t, sessionId: "s", message: { content: [{ type: "tool_use", name: "Bash", input: { command: "node pk.js eval 'x'" } }] } }) + "\n");
    p = (await D.declare([s.auto], { out: join(s.out, "b"), root: s.root, agentLogs: true, agentDirs: { claudeDir: s.claude, codexDir: s.codex } })).projects[0];
    assert.equal(p.byOrigin.other_agent_window, 1);
  } finally { rmSync(s.base, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }); }
});

test("declare without --agent-logs reads no agent logs, even with a matching call on disk", async () => {
  const s = setup();
  try {
    mkdirSync(join(s.claude, "-proj"));
    writeFileSync(join(s.claude, "-proj", "a.jsonl"), JSON.stringify({ type: "assistant", timestamp: mid(), sessionId: "s", message: { content: [{ type: "tool_use", name: "mcp__premiere__pr_eval_jsx", input: {} }] } }) + "\n");
    const p = (await D.declare([s.auto], { out: s.out, root: s.root, agentDirs: { claudeDir: s.claude, codexDir: s.codex } })).projects[0];
    assert.equal(p.byOrigin.other_agent_window, 0);
    const json = JSON.parse(readFileSync(p.json, "utf8"));
    assert.equal(json.agents.read, false);
    assert.equal(json.decisions[0].origin, "unresolved");
    const md = readFileSync(p.markdown, "utf8");
    assert.match(md, /Origin cannot be determined for 1 of 1 decisions/);
    assert.match(md, /agent session logs were not read/);
    assert.doesNotMatch(md, /No AI edit was recorded/);
  } finally { rmSync(s.base, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }); }
});

test("declare --check: a deleted sheet, csv or OTIO file is a failure", async () => {
  const s = setup();
  try {
    const p = (await D.declare([s.auto], { out: s.out, root: s.root, agentDirs: { claudeDir: s.claude, codexDir: s.codex } })).projects[0];
    assert.equal((await D.checkDeclaration(p.json)).ok, true);
    const otio = join(p.folder, "otio", "Main_cut.otio");
    for (const f of [p.markdown, p.csv, otio]) {
      const keep = readFileSync(f);
      rmSync(f);
      const c = await D.checkDeclaration(p.json);
      assert.equal(c.ok, false, `${f} deleted`);
      writeFileSync(f, keep);
      assert.equal((await D.checkDeclaration(p.json)).ok, true);
    }
  } finally { rmSync(s.base, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }); }
});

test("declare --agent-logs: a match in a window over an hour is weak and stays out of the Goya table", async () => {
  const s = setup();
  try {
    // The second save is two hours after the first: the window is long.
    rmSync(join(s.auto, NAME2));
    const late = `Film--${UUID}-2026-10-26_17-20-00.prproj`;
    writeFileSync(join(s.auto, late), gzipSync(xml({ bStart: 1.5 * TICK, bIn: 0.5 * TICK })));
    const t = new Date(Date.parse(autosaveStamp(NAME1).t) + 3600e3).toISOString();
    mkdirSync(join(s.claude, "-proj"));
    writeFileSync(join(s.claude, "-proj", "a.jsonl"), JSON.stringify({ type: "assistant", timestamp: t, sessionId: "s", message: { content: [{ type: "tool_use", name: "mcp__premiere__pr_eval_jsx", input: {} }] } }) + "\n");
    const p = (await D.declare([s.auto], { out: s.out, root: s.root, agentLogs: true, agentDirs: { claudeDir: s.claude, codexDir: s.codex } })).projects[0];
    assert.equal(p.byOrigin.other_agent_window, 1);
    const json = JSON.parse(readFileSync(p.json, "utf8"));
    assert.equal(json.counts.otherAgentWeak, 1);
    assert.ok(json.decisions[0].window_s > D.STRONG_WINDOW_S);
    const md = readFileSync(p.markdown, "utf8");
    const goya = md.split("## 3.")[0].split("## 2.")[1];
    assert.doesNotMatch(goya, /Time match, not an attributed edit/);
    assert.match(goya, /1 weak time matches \(windows over an hour\) are in section 4/);
    assert.match(md, /0 strong .* and 1 weak/);
    assert.match(md, /\| weak \(2\.2 h\)/);
  } finally { rmSync(s.base, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }); }
});

test("declare.json carries no home folder paths: stripHome maps them to ~", () => {
  const home = "/Users/someone";
  const v = D.stripHome({ a: `${home}/Movies/Film.prproj`, b: [home, `x ${home}/y and ${home}/z`], c: "/Users/someoneelse/f", n: 3 }, home);
  assert.deepEqual(v, { a: "~/Movies/Film.prproj", b: ["~", "x ~/y and ~/z"], c: "/Users/someoneelse/f", n: 3 });
});

const at = (f, iso) => utimesSync(f, new Date(iso), new Date(iso));

test("declare on Resolve .drp exports: two saved states give one head trim, Resolve wording, check holds", async () => {
  const base = mkdtempSync(join(tmpdir(), "declare-drp-"));
  try {
    const dir = join(base, "exports"); mkdirSync(dir);
    const a = join(dir, "Promo v1.drp"), b = join(dir, "Promo v2.drp");
    writeFileSync(a, drp()); at(a, "2026-11-15T10:00:00Z");
    writeFileSync(b, drp({ trim: 6 })); at(b, "2026-11-15T10:20:00Z");
    const r = await D.declare([dir], { out: join(base, "out"), root: join(base, "root") });
    assert.equal(r.projects.length, 1);
    const p = r.projects[0];
    assert.equal(p.project, "Клиент Промо"); assert.equal(p.saves, 2);
    const json = JSON.parse(readFileSync(p.json, "utf8"));
    assert.equal(json.nle, "resolve");
    assert.ok(json.decisions.length >= 1);
    assert.ok(json.decisions.some((d) => d.type === "trim_head" && /B002_crowd/.test(JSON.stringify(d))), JSON.stringify(json.decisions));
    assert.ok(json.decisions.every((d) => d.origin === "unresolved"));
    const md = readFileSync(p.markdown, "utf8");
    assert.match(md, /\(DaVinci Resolve\)/);
    assert.match(md, /Resolve keeps earlier states only as project backups/);
    assert.ok(readdirSync(join(p.folder, "otio")).length >= 1);
    assert.equal((await D.checkDeclaration(p.json)).ok, true);
  } finally { rmSync(base, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }); }
});

test("declare on a Resolve Project.db and its backup: one project, one head trim", { skip: !SQL && "this Node has no node:sqlite" }, async () => {
  const base = mkdtempSync(join(tmpdir(), "declare-rdb-"));
  try {
    const lib = join(base, "Projects", "Клиент Промо"); mkdirSync(lib, { recursive: true });
    const live = join(lib, "Project.db");
    projectDb(live, { trim: 6 }); at(live, "2026-11-15T11:00:00Z");
    const bdir = join(base, "Backups"); mkdirSync(bdir);
    const old = join(bdir, "Project.db.2026-11-15_1030");
    projectDb(old); at(old, "2026-11-15T10:30:00Z");
    const r = await D.declare([live, old], { out: join(base, "out"), root: join(base, "root") });
    assert.equal(r.projects.length, 1);
    const p = r.projects[0];
    assert.equal(p.project, "Клиент Промо"); assert.equal(p.saves, 2);
    const json = JSON.parse(readFileSync(p.json, "utf8"));
    assert.equal(json.nle, "resolve");
    assert.equal(json.decisions.length, 1, JSON.stringify(json.decisions));
    assert.equal(json.decisions[0].type, "trim_head");
    assert.equal((await D.checkDeclaration(p.json)).ok, true);
  } finally { rmSync(base, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }); }
});
