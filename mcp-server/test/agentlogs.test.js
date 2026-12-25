import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, utimesSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as A from "../lib/agentlogs.js";
import * as O from "../lib/otio.js";

test("classifyCall: editing MCP tools of Premiere and Resolve servers count, read-only tools and other servers do not", () => {
  assert.equal(A.classifyCall({ name: "mcp__premiere__pr_eval_jsx" }).nle, "premiere");
  assert.equal(A.classifyCall({ name: "mcp__premiere__pr_eval_jsx" }).bridge, true);
  assert.equal(A.classifyCall({ name: "mcp__premiere__pr_status" }), null);
  assert.equal(A.classifyCall({ name: "mcp__premiere__pr_get_timeline" }), null);
  assert.equal(A.classifyCall({ name: "mcp__premiere__pr_list_markers" }), null);
  const r = A.classifyCall({ name: "mcp__davinci-resolve__set_clip_property" });
  assert.deepEqual([r.nle, r.bridge, r.kind], ["resolve", false, "mcp"]);
  assert.equal(A.classifyCall({ name: "mcp__adobe-premiere-pro__trim_clip" }).nle, "premiere");
  assert.equal(A.classifyCall({ name: "mcp__telegram__resolve_username" }), null); // "resolve" in the tool, not the server
  assert.equal(A.classifyCall({ name: "mcp__davinci-resolve__get_timeline_items" }), null);
  // The bridge's own tools that cannot change the timeline, by the bridge's own list.
  for (const t of ["pr_save_project", "pr_set_playhead", "pr_import_media", "pr_export_ame", "pr_activate_sequence", "pr_open_sequences", "pr_move_to_bin", "pr_update_bridge", "pr_journal_declare"]) assert.equal(A.classifyCall({ name: "mcp__premiere__" + t }), null, t);
  for (const t of ["pr_make_sequence", "pr_build_sequences", "pr_add_markers", "pr_set_motion"]) assert.ok(A.classifyCall({ name: "mcp__premiere__" + t }), t);
  // Other Adobe apps and look-alike names are not this editor.
  assert.equal(A.classifyCall({ name: "mcp__adobe-photoshop__apply_filter" }), null);
  assert.equal(A.classifyCall({ name: "mcp__dns-resolver__lookup_host" }), null);
  assert.equal(A.classifyCall({ name: "mcp__davinci_resolve__update_timeline_item" }).nle, "resolve");
  assert.equal(A.classifyCall({ name: "mcp__davinci_resolve__append_list_items" }).nle, "resolve");
});

test("classifyCall: shell commands that drive an editor; other shell commands do not count", () => {
  assert.equal(A.classifyCall({ name: "Bash", text: "python3 -c 'import DaVinciResolveScript as dvr'" }).nle, "resolve");
  assert.equal(A.classifyCall({ name: "Bash", text: "node mcp-server/pk.js build --spec s.json" }).label, "pk.js (premiere-claude-bridge CLI)");
  assert.equal(A.classifyCall({ name: "Bash", text: "node pk.js journal report" }), null);
  assert.equal(A.classifyCall({ name: "Bash", text: "osascript -e 'tell application \"Adobe Premiere Pro 2026\" to activate'" }).nle, "premiere");
  assert.equal(A.classifyCall({ name: "Bash", text: "ls ~/Movies" }), null);
  const inner = A.classifyCall({ name: "exec", text: "await tools.mcp__premiere__pr_make_sequence({})" });
  assert.match(inner.label, /from a script/);
});

test("scanAgentLogs: Claude Code and Codex lines in the period, without prompt or command text; old files not opened", () => {
  const base = mkdtempSync(join(tmpdir(), "agentlogs-"));
  try {
    const claude = join(base, "claude"), codex = join(base, "codex");
    mkdirSync(join(claude, "p", "subagents"), { recursive: true });
    mkdirSync(join(codex, "2026", "11", "02"), { recursive: true });
    const cl = (t, name, input = {}) => JSON.stringify({ type: "assistant", timestamp: t, sessionId: "s1", message: { content: [{ type: "tool_use", name, input }] } });
    writeFileSync(join(claude, "p", "s1.jsonl"), [
      cl("2026-11-02T10:00:00.000Z", "mcp__premiere__pr_make_sequence"),
      cl("2026-11-05T10:00:00.000Z", "mcp__premiere__pr_eval_jsx"), // after the period (and its hour of slack)
      "{broken",
      JSON.stringify({ type: "user", timestamp: "2026-11-02T10:00:01.000Z", message: { content: [{ type: "tool_result", content: "mcp__premiere__pr_eval_jsx" }] } }),
    ].join("\n"));
    writeFileSync(join(claude, "p", "subagents", "agent-1.jsonl"), cl("2026-11-02T10:05:00.000Z", "Bash", { command: "node pk.js markers --seq X --markers '[]'  # TOP SECRET" }) + "\n");
    writeFileSync(join(codex, "2026", "11", "02", "rollout-2026-11-02T09-00-00-abc.jsonl"), [
      JSON.stringify({ timestamp: "2026-11-02T09:00:00.000Z", type: "session_meta", payload: { id: "codex-1" } }),
      JSON.stringify({ timestamp: "2026-11-02T10:10:00.000Z", type: "response_item", payload: { type: "custom_tool_call", name: "exec", input: "tools.mcp__resolve__append_to_timeline({})" } }),
      JSON.stringify({ timestamp: "2026-11-02T10:11:00.000Z", type: "response_item", payload: { type: "function_call", name: "mcp__premiere__pr_ping", arguments: "{}" } }),
    ].join("\n"));
    const old = join(claude, "p", "old.jsonl");
    writeFileSync(old, cl("2026-11-02T10:00:00.000Z", "mcp__premiere__pr_build_sequences"));
    utimesSync(old, new Date("2026-01-01"), new Date("2026-01-01"));

    const r = A.scanAgentLogs({ from: "2026-11-02T09:30:00.000Z", to: "2026-11-02T11:00:00.000Z", claudeDir: claude, codexDir: codex });
    assert.deepEqual(r.calls.map((c) => [c.agent, c.session, c.nle, c.label]), [
      ["claude_code", "s1", "premiere", "MCP premiere.pr_make_sequence"],
      ["claude_code", "s1", "premiere", "pk.js (premiere-claude-bridge CLI)"],
      ["codex", "codex-1", "resolve", "MCP resolve.append_to_timeline (from a script)"],
    ]);
    assert.equal(r.read.claude_code.files, 2); // old.jsonl not opened
    assert.equal(r.read.claude_code.badLines, 0); // "{broken" has no tool_use and is never parsed
    assert.ok(!JSON.stringify(r).includes("TOP SECRET"));
    assert.equal(A.callsInWindow(r.calls, "2026-11-02T10:01:00.000Z", "2026-11-02T10:06:00.000Z", "premiere").length, 1);
    assert.equal(A.callsInWindow(r.calls, "2026-11-02T10:01:00.000Z", "2026-11-02T10:20:00.000Z", "resolve").length, 1);
    assert.deepEqual(A.describeCalls(r.calls.slice(0, 1)), ["Claude Code session s1: MCP premiere.pr_make_sequence"]);
    const none = A.scanAgentLogs({ from: null, to: null, claudeDir: join(base, "nope"), codexDir: join(base, "nope2") });
    assert.deepEqual([none.calls.length, none.read.claude_code.exists], [0, false]);
  } finally { rmSync(base, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }); }
});

test("otio: clips, gaps, source ranges, file urls and provenance in the bridge's namespace", () => {
  const seq = { name: "Main", sequenceID: "s1", fps: 25, width: 1920, height: 1080,
    video: [{ index: 0, clips: [{ name: "a b.mov", path: "/Vol/My Film/a b.mov", start: 0, end: 2, inPoint: 10, outPoint: 12 }, { name: "c.mov", path: "C:\\Media\\c.mov", start: 3, end: 4, inPoint: 0, outPoint: 1 }] }],
    audio: [{ index: 0, clips: [] }] };
  const decisions = [
    { id: "e1", sequenceID: "s1", sequence: "Main", kind: "video", track: 0, type: "trim_head", path: "/Vol/My Film/a b.mov", name: "a b.mov", start: 0, end: 2, inPoint: 10, outPoint: 12, origin: "via_bridge_ai", fate: "kept", hash: "h1", t: "2026-11-02T10:00:00.000Z" },
    { id: "e2", sequenceID: "other", sequence: "Other", kind: "video", track: 0, type: "added", path: "/Vol/My Film/a b.mov", start: 0, end: 2, inPoint: 10, outPoint: 12, origin: "not_via_bridge" },
  ];
  const tl = O.timelineFromSequence(seq, { project: "Film", decisions, record: { record_head_hash: "abc" } });
  assert.equal(tl.OTIO_SCHEMA, "Timeline.1");
  const v1 = tl.tracks.children[0];
  assert.deepEqual([v1.kind, v1.name], ["Video", "V1"]);
  assert.deepEqual(v1.children.map((c) => c.OTIO_SCHEMA), ["Clip.2", "Gap.1", "Clip.2"]);
  const a = v1.children[0];
  assert.deepEqual([a.source_range.start_time.value, a.source_range.duration.value, a.source_range.duration.rate], [250, 50, 25]);
  assert.equal(a.media_references.DEFAULT_MEDIA.target_url, "file:///Vol/My%20Film/a%20b.mov");
  assert.equal(v1.children[2].media_references.DEFAULT_MEDIA.target_url, "file:///C:/Media/c.mov");
  assert.deepEqual(a.metadata[O.NAMESPACE].decisions.map((d) => [d.id, d.origin, d.fate, d.event_hash]), [["e1", "via_bridge_ai", "kept", "h1"]]);
  assert.equal(a.metadata[O.NAMESPACE].last_origin, "via_bridge_ai");
  assert.equal(v1.children[1].source_range.duration.value, 25);
  assert.deepEqual(tl.metadata[O.NAMESPACE].by_origin, { via_bridge_ai: 1 });
  assert.equal(tl.metadata[O.NAMESPACE].record_head_hash, "abc");
  assert.match(tl.metadata[O.NAMESPACE].statement, /not a proof of authorship/);
  assert.doesNotThrow(() => JSON.parse(O.toOtio(tl)));
});

test("eachLine streams a file in chunks, line by line, and passes over a line too long to hold", () => {
  const dir = mkdtempSync(join(tmpdir(), "eachline-"));
  try {
    const f = join(dir, "a.jsonl");
    const long = "x".repeat(5000);
    writeFileSync(f, ["one", "two", long, "three", "", "four"].join("\n")); // no newline at the end
    const seen = [];
    const n = A.eachLine(f, (l) => seen.push(l), { chunk: 64, maxLine: 1000 });
    assert.equal(n, 1);
    assert.deepEqual(seen, ["one", "two", "three", "", "four"]);
    // Chunks that cut a multibyte character in two still give whole lines.
    writeFileSync(f, "монтаж\nмонтаж\n".repeat(50));
    const ru = [];
    assert.equal(A.eachLine(f, (l) => ru.push(l), { chunk: 7 }), 0);
    assert.equal(ru.length, 100); assert.ok(ru.every((l) => l === "монтаж"));
    assert.equal(A.eachLine(join(dir, "none.jsonl"), () => {}), null);
  } finally { rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }); }
});

test("otio: a source start before the media's first frame goes to zero, the frame as read stays in the metadata", () => {
  const clip = (inPoint, start) => ({ name: "a.mov", path: "/m/a.mov", start, end: start + 2, inPoint, outPoint: inPoint + 2 });
  const seq = { name: "Main", fps: 25, video: [{ index: 0, clips: [clip(-0.2, 0), clip(1, 2)] }], audio: [] };
  const [early, normal] = O.timelineFromSequence(seq).tracks.children[0].children;
  assert.equal(early.source_range.start_time.value, 0);
  assert.equal(early.source_range.duration.value, 50);
  assert.equal(early.metadata[O.NAMESPACE].source_start_frame, -5);
  assert.equal(normal.source_range.start_time.value, 25);
  assert.equal("source_start_frame" in normal.metadata[O.NAMESPACE], false);
});
