// The one-time question about sharing: a real server.js, a fake panel.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import net from "node:net";
import { fileURLToPath } from "node:url";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import WebSocket from "ws";
import * as S from "../lib/share.js";

const SERVER = fileURLToPath(new URL("../server.js", import.meta.url));
const cleanups = [];
after(async () => { for (const c of cleanups.reverse()) await c(); });

function freePort() {
  return new Promise((resolve) => {
    const s = net.createServer().listen(0, "127.0.0.1", () => { const { port } = s.address(); s.close(() => resolve(port)); });
  });
}

// Real server process in its own sandbox: never the real journal, state or receiver.
async function bridge(state) {
  const box = mkdtempSync(join(tmpdir(), "ask-test-"));
  cleanups.push(() => rmSync(box, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }));
  const home = join(box, "home");
  mkdirSync(home);
  writeFileSync(join(home, "update-check.json"), JSON.stringify({ at: Date.now(), release: { version: "0.0.0" } })); // no question to GitHub from a test
  if (state) writeFileSync(join(home, "share.json"), JSON.stringify(state));
  const port = await freePort();
  const transport = new StdioClientTransport({
    command: process.execPath, args: [SERVER], stderr: "pipe",
    env: { ...process.env, PREMIERE_BRIDGE_PORT: String(port), PREMIERE_BRIDGE_PANEL_WAIT_MS: "300", PREMIERE_JOURNAL_DIR: join(box, "journal"), PREMIERE_BRIDGE_HOME: home, PREMIERE_BRIDGE_AUTO_UPDATE: "0", PREMIERE_SHARE_URL: "http://127.0.0.1:9", PREMIERE_PREFS_DIR: join(box, "empty"), RESOLVE_PREFS_DIR: join(box, "empty") },
  });
  const client = new Client({ name: "ask-test", version: "0" });
  await client.connect(transport);
  cleanups.push(() => client.close().catch(() => {}));
  const call = async (name, args = {}) => JSON.parse((await client.callTool({ name, arguments: args })).content[0].text);
  return { home, port, call, state: () => JSON.parse(readFileSync(join(home, "share.json"), "utf8")) };
}

// A panel that keeps every "share" message and can wait for the next one.
function panel(port) {
  const got = [], waiting = [];
  const ws = new WebSocket(`ws://127.0.0.1:${port}`, { origin: "file://" });
  ws.on("error", () => {});
  ws.on("message", (d) => {
    const m = JSON.parse(d.toString());
    if (m.type === "share") { const w = waiting.shift(); if (w) w(m); else got.push(m); }
    else if (m.id) ws.send(JSON.stringify({ id: m.id, ok: true, result: '""' }));
  });
  cleanups.push(() => ws.terminate());
  const next = () => got.length ? Promise.resolve(got.shift()) : new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error("no share message")), 8000);
    waiting.push((m) => { clearTimeout(t); resolve(m); });
  });
  return { next, answer: (consent) => ws.send(JSON.stringify({ type: "share-set", consent })) };
}

test("never chose: pr_status carries the question once, and asking alone turns nothing on", async () => {
  const b = await bridge();
  const first = await b.call("pr_status");
  assert.deepEqual(first.share.askEditor, S.ASK_TEXT);
  assert.equal(first.share.on, false);
  assert.equal(first.share.tellEditor, undefined);
  const second = await b.call("pr_status");
  assert.equal(second.share.askEditor, undefined, "asked once");
  assert.equal(second.share.on, false);
  const st = b.state();
  assert.equal(st.consent, null);
  assert.ok(st.askedAt && !st.installId && !st.salt && !st.sharingSince);
});

test("an editor who only heard the 1.0 notice, or shared by default in 0.8, is asked", async () => {
  const [a, c] = await Promise.all([
    bridge({ consent: null, noticeGiven: "2026-12-22T13:00:00.000Z", noticeOff: "2026-12-22T13:00:00.000Z", sent: {} }),
    bridge({ consent: null, consentVia: "default", consentVersion: 2, installId: "old", salt: "old", sharingSince: "2026-11-02T00:00:00.000Z", sent: {} }),
  ]);
  for (const b of [a, c]) {
    const r = await b.call("pr_status");
    assert.ok(r.share.askEditor);
    assert.equal(r.share.on, false);
  }
});

test("an earlier yes or no is never asked about again", async () => {
  const [yes, no] = await Promise.all([
    bridge({ consent: true, installId: "id", salt: "salt", sharingSince: "2026-12-22T00:00:00.000Z", sent: {} }),
    bridge({ consent: false, installId: null, salt: null, sent: {} }),
  ]);
  const y = await yes.call("pr_status"), n = await no.call("pr_status");
  assert.equal(y.share.askEditor, undefined);
  assert.equal(y.share.on, true);
  assert.equal(n.share.askEditor, undefined);
  assert.equal(n.share.on, false);
});

test("the panel shows the question until it is answered there; a no is kept", async () => {
  const b = await bridge();
  await b.call("pr_status"); // Claude has asked; the panel still may
  const p = panel(b.port);
  const m = await p.next();
  assert.deepEqual(m.ask, S.ASK_TEXT);
  assert.equal(m.on, false);
  p.answer(false);
  const after = await p.next();
  assert.equal(after.ask, null);
  assert.equal(after.consent, false);
  assert.equal(b.state().consent, false);
});

test("a yes in the panel turns sharing on from now", async () => {
  const b = await bridge();
  const p = panel(b.port);
  assert.ok((await p.next()).ask);
  const before = Date.now();
  p.answer(true);
  const after = await p.next();
  assert.equal(after.on, true);
  assert.equal(after.ask, null);
  assert.ok(Date.parse(b.state().sharingSince) >= before - 1000);
});

test("the question says what goes, what never goes, who gets it and how to stop", () => {
  assert.match(S.ASK_TEXT.ru, /^Можно .*\?/);
  for (const re of [/склейки/, /Видео, звук, имена файлов/, /Владимир Копцев/ , /ЕС/, /удалится/, /Без вашего «да» ничего не уходит/]) assert.match(S.ASK_TEXT.ru, re);
  for (const re of [/cuts are/, /never leave/, /Vladimir Koptsev/, /EU/, /deleted/, /Without your yes nothing leaves/]) assert.match(S.ASK_TEXT.en, re);
});

// ---- the origin mark -------------------------------------------------------

import * as JR from "../lib/journal.js";
const at = (m) => new Date(Date.UTC(2026, 11, 24, 12, m)).toISOString();
function journalWithOrigin() {
  const root = mkdtempSync(join(tmpdir(), "ask-origin-"));
  cleanups.push(() => rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }));
  const dir = join(root, "Film");
  mkdirSync(dir);
  const ids = ["e1", "e2", "e3", "e4"];
  writeFileSync(join(dir, JR.EVENTS_FILE), ids.map((id, i) => JSON.stringify({ id, t: at(10 * (i + 1)), from_t: at(10 * i + 5), type: "split", kind: "video" })).join("\n") + "\n");
  writeFileSync(join(dir, JR.ORIGIN_FILE), [["e1", "via_bridge_ai"], ["e2", "not_via_bridge"], ["e3", "human"]].map(([event_id, origin]) => JSON.stringify({ event_id, origin, origin_reason: "secret-reason", action_ids: ["secret-act"] })).join("\n") + "\n");
  return root;
}
const base = { consent: true, installId: "i", salt: "s", sharingSince: at(0), sent: {} };

test("after a yes that named it, only the bare label goes; an unknown or missing one is left out", () => {
  const { items } = S.collect({ ...base, consentVersion: 4, originSince: at(0) }, { root: journalWithOrigin() });
  assert.deepEqual(items.map((i) => i.origin), ["via_bridge_ai", "not_via_bridge", undefined, undefined]);
  assert.ok(!/secret|event_id|origin_reason|action_ids/.test(JSON.stringify(items)));
});

test("a yes from before 1.1 goes on without the mark; the mark never covers work before the new yes", () => {
  const root = journalWithOrigin();
  const old = S.collect(base, { root }).items;
  assert.equal(old.length, 4);
  assert.ok(old.every((i) => !("origin" in i)));
  assert.deepEqual(S.collect({ ...base, consentVersion: 4, originSince: at(12) }, { root }).items.map((i) => i.origin), [undefined, "not_via_bridge", undefined, undefined]);
});

test("a yes to the text that names the mark starts it, a repeated yes keeps it, a no drops it", async () => {
  const home = mkdtempSync(join(tmpdir(), "ask-home-"));
  cleanups.push(() => rmSync(home, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }));
  const fetchImpl = async () => ({ ok: true, status: 200, json: async () => ({}) });
  S.saveState({ ...base, consentVersion: 3 }, home);
  await S.setConsent(true, { home, fetchImpl });
  assert.equal(S.loadState(home).originSince, undefined, "a plain repeated yes does not");
  await S.setConsent(true, { home, fetchImpl, originNamed: true });
  const first = S.loadState(home);
  assert.ok(first.originSince && first.consentVersion === 4);
  assert.equal(first.sharingSince, base.sharingSince);
  await S.setConsent(true, { home, fetchImpl });
  assert.equal(S.loadState(home).originSince, first.originSince);
  await S.setConsent(false, { home, fetchImpl });
  assert.equal(S.loadState(home).originSince, undefined);
});

test("Premiere quits in the middle of a call: the call ends at once, and the next Premiere is not refused as busy", async () => {
  const b = await bridge({ consent: false });
  await b.call("pr_status"); // takes the port
  const old = new WebSocket(`ws://127.0.0.1:${b.port}`, { origin: "file://" });
  cleanups.push(() => old.terminate());
  old.on("message", (d) => { if (JSON.parse(d.toString()).id) old.terminate(); }); // gone without an answer
  await new Promise((r) => old.on("open", r));
  const t0 = Date.now();
  await b.call("pr_status").catch(() => {});
  assert.ok(Date.now() - t0 < 10000, "did not wait for the whole timeout");
  const next = new WebSocket(`ws://127.0.0.1:${b.port}`, { origin: "file://" });
  cleanups.push(() => next.terminate());
  next.on("message", (d) => { const m = JSON.parse(d.toString()); if (m.id) next.send(JSON.stringify({ id: m.id, ok: true, result: JSON.stringify({ project: { name: "Film.prproj" } }) })); });
  await new Promise((r) => next.on("open", r));
  const st = await b.call("pr_status");
  assert.equal(st.connected, true);
  assert.equal(st.project.name, "Film.prproj");
});
