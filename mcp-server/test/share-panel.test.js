// The panel's share controls: the real main.js in a fake page, and a real server with a fake panel.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import net from "node:net";
import vm from "node:vm";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import WebSocket from "ws";
import * as S from "../lib/share.js";

const read = (p) => readFileSync(new URL("../../" + p, import.meta.url), "utf8");
const cleanups = [];
after(async () => { for (const c of cleanups.reverse()) await c(); });

// ---- main.js in a fake page --------------------------------------------------

function page({ locale = "ru_RU" } = {}) {
  const els = {};
  for (const [, id] of read("cep-extension/index.html").matchAll(/id="([^"]+)"/g)) {
    els[id] = { id, style: {}, textContent: "", className: "", checked: false, disabled: false, on: {}, addEventListener(t, f) { this.on[t] = f; } };
  }
  const sockets = [], timers = [];
  class FakeWS {
    constructor() { this.readyState = 0; this.sent = []; sockets.push(this); }
    send(d) { if (this.readyState === 0) throw new Error("connecting"); if (this.readyState === 1) this.sent.push(JSON.parse(d)); } // closing: dropped without a word, like the browser
    close() { this.readyState = 2; }
  }
  const ctx = {
    document: { getElementById: (id) => { if (!els[id]) throw new Error("no element " + id); return els[id]; } },
    CSInterface: class { evalScript(c, cb) { if (cb) cb(""); } getSystemPath() { return "/x"; } getHostEnvironment() { return { appUILocale: locale }; } openURLInDefaultBrowser() {} },
    SystemPath: { EXTENSION: "extension" }, WebSocket: FakeWS, console,
    setTimeout: (f, ms) => { timers.push({ f, ms }); return timers.length; }, clearTimeout: (n) => { if (timers[n - 1]) timers[n - 1].f = () => {}; }, setInterval: () => 0,
  };
  ctx.window = ctx;
  vm.runInNewContext(read("cep-extension/js/main.js"), ctx);
  const ws = sockets[0];
  ws.readyState = 1; ws.onopen();
  return {
    els, ws, sockets, timers,
    say: (m) => ws.onmessage({ data: JSON.stringify({ type: "share", v: 2, consent: true, on: true, ...m }) }),
    tick: (id, v) => { els[id].checked = v; els[id].on.change(); },
    sent: (type) => ws.sent.filter((m) => m.type === type),
  };
}

test("6: the panel names the project and sends its key back", () => {
  const p = page();
  p.say({ project: "Client_Film", projectExcluded: false });
  assert.match(p.els.excludeLabel.textContent, /Client_Film/);
  assert.match(p.els.excludeHint.textContent, /под новым именем/);
  p.tick("exclude", true);
  assert.deepEqual(p.sent("share-exclude"), [{ type: "share-exclude", exclude: true, project: "Client_Film" }]);
  p.say({ project: "Client_Film", projectExcluded: true, saved: true });
  assert.equal(p.els.shareError.style.display, "none");
  assert.equal(p.els.exclude.checked, true);
});

test("6: a refusal is visible; an old server that kept out another project is noticed", () => {
  const p = page();
  p.say({ project: "A" });
  p.tick("exclude", true);
  p.say({ project: "A", projectExcluded: false, saved: false, error: { ru: "Не сохранено: причина", en: "Not saved: reason" } });
  assert.equal(p.els.shareError.style.display, "block");
  assert.match(p.els.shareError.textContent, /Не сохранено: причина/);
  assert.equal(p.els.exclude.checked, false);
  p.tick("exclude", true);
  p.say({ v: undefined, project: "B", projectExcluded: true }); // 1.0 uses the project open now
  assert.equal(p.els.shareError.style.display, "block");
  assert.match(p.els.shareError.textContent, /«A»/);
});

for (const [name, id, back] of [["the share box", "share", true], ["the exclude box", "exclude", false]]) {
  test(`7: a click on a closing socket is shown as not saved: ${name}`, () => {
    const p = page();
    p.say({ project: "A", projectExcluded: false });
    p.ws.readyState = 2;
    p.tick(id, !back);
    assert.equal(p.els[id].checked, back, "the box shows what is really set");
    assert.equal(p.els.shareError.style.display, "block");
    assert.match(p.els.shareError.textContent, /Не сохранено/);
  });
}

test("7: the yes and no buttons too, in English; an answer that never comes is shown", () => {
  const p = page({ locale: "en_US" });
  p.say({ consent: null, on: false, ask: S.ASK_TEXT });
  assert.equal(p.els.askText.textContent, S.ASK_TEXT.en);
  p.ws.readyState = 3;
  p.els.askNo.on.click();
  assert.match(p.els.shareError.textContent, /Not saved/);
  p.ws.readyState = 1;
  p.els.askNo.on.click();
  assert.equal(p.sent("share-set").length, 1);
  p.timers.filter((t) => t.ms >= 20000).forEach((t) => t.f());
  assert.match(p.els.shareError.textContent, /Not confirmed/);
});

test("5: the new panel says its text named the mark; a no carries no such flag", () => {
  const p = page();
  p.say({ consent: null, on: false, ask: S.ASK_TEXT });
  p.els.askYes.on.click();
  p.tick("share", true);
  p.tick("share", false);
  assert.deepEqual(p.sent("share-set").map((m) => [m.consent, m.originNamed]), [[true, true], [true, true], [false, undefined]]);
});

test("5: the panel's own text names the mark, in both languages, and has no long dash", () => {
  for (const [locale, re] of [["ru_RU", /какие правки сделал ИИ через мост/], ["en_US", /which edits AI made through the bridge/]]) {
    const p = page({ locale });
    assert.match(p.els.shareHint.textContent, re);
    p.say({ project: "A", projectExcluded: true, deletionPending: true, deletionText: S.DELETION_TEXT });
    assert.ok(p.els.shareState.textContent.includes(S.DELETION_TEXT[locale.slice(0, 2)]), "deletion still pending is shown");
    for (const id of ["shareHint", "shareLabel", "shareState", "excludeLabel", "excludeHint"]) assert.doesNotMatch(p.els[id].textContent, /[—–]/, id);
  }
});

// ---- the server ------------------------------------------------------------------

const freePort = () => new Promise((resolve) => { const s = net.createServer().listen(0, "127.0.0.1", () => { const { port } = s.address(); s.close(() => resolve(port)); }); });

async function bridge(state) {
  const box = mkdtempSync(join(tmpdir(), "share-panel-"));
  cleanups.push(() => rmSync(box, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }));
  const home = join(box, "home");
  mkdirSync(home);
  writeFileSync(join(home, "update-check.json"), JSON.stringify({ at: Date.now(), release: { version: "0.0.0" } })); // no question to GitHub from a test
  writeFileSync(join(home, "share.json"), JSON.stringify(state));
  const port = await freePort();
  const transport = new StdioClientTransport({
    command: process.execPath, args: [fileURLToPath(new URL("../server.js", import.meta.url))], stderr: "pipe",
    env: { ...process.env, PREMIERE_BRIDGE_PORT: String(port), PREMIERE_BRIDGE_PANEL_WAIT_MS: "300", PREMIERE_JOURNAL_DIR: join(box, "journal"), PREMIERE_BRIDGE_HOME: home, PREMIERE_BRIDGE_AUTO_UPDATE: "0", PREMIERE_SHARE_URL: "http://127.0.0.1:9", PREMIERE_PREFS_DIR: join(box, "empty"), RESOLVE_PREFS_DIR: join(box, "empty") },
  });
  const client = new Client({ name: "share-panel", version: "0" });
  await client.connect(transport);
  cleanups.push(() => client.close().catch(() => {}));
  const call = async (name, args = {}) => JSON.parse((await client.callTool({ name, arguments: args })).content[0].text);
  return { home, port, call, state: () => S.loadState(home) };
}

// premiere: what app.project.path answers; null = Premiere never answers (a tool is running).
function panel(port, premiere) {
  const got = [], waiting = [];
  const ws = new WebSocket(`ws://127.0.0.1:${port}`, { origin: "file://" });
  const p = { premiere, send: (m) => ws.send(JSON.stringify(m)) };
  ws.on("error", () => {});
  ws.on("message", (d) => {
    const m = JSON.parse(d.toString());
    if (m.type === "share") { const w = waiting.shift(); if (w) w(m); else got.push(m); }
    else if (m.id && p.premiere !== null) ws.send(JSON.stringify({ id: m.id, ok: true, result: p.premiere }));
  });
  cleanups.push(() => ws.terminate());
  p.next = () => got.length ? Promise.resolve(got.shift()) : new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error("no share message")), 12000);
    waiting.push((m) => { clearTimeout(t); resolve(m); });
  });
  p.until = async (f) => { for (;;) { const m = await p.next(); if (f(m)) return m; } };
  return p;
}
const ON = { consent: true, consentVersion: 3, installId: "id-1", salt: "salt", sharingSince: "2026-12-22T00:00:00.000Z", sent: {} };

test("6: the server keeps out the project the panel showed, not the one open now, even while a tool runs", async () => {
  const b = await bridge(ON);
  const p = panel(b.port, "/x/Film A.prproj");
  assert.equal((await p.next()).project, "Film_A");
  p.premiere = "/x/Film B.prproj";
  p.send({ type: "share-exclude", exclude: true, project: "Film_A" });
  const r = await p.next();
  assert.deepEqual([r.saved, r.project, r.projectExcluded], [true, "Film_A", true]);
  assert.deepEqual(b.state().excluded, ["Film_A"]);
  p.premiere = null;
  p.send({ type: "share-exclude", exclude: false, project: "Film_A" });
  assert.equal((await p.next()).saved, true);
  assert.deepEqual(b.state().excluded, []);
  p.send({ type: "share-exclude", exclude: true, project: "../x" });
  const bad = await p.next();
  assert.equal(bad.saved, false);
  assert.ok(bad.error.ru && bad.error.en);
});

test("6: an old panel sends no project: the open one is used, and not knowing it is a visible failure", async () => {
  const b = await bridge(ON);
  const p = panel(b.port, "/x/Film A.prproj");
  await p.next();
  p.send({ type: "share-exclude", exclude: true });
  assert.equal((await p.next()).projectExcluded, true);
  p.premiere = "";
  p.send({ type: "share-exclude", exclude: false });
  const r = await p.next();
  assert.equal(r.saved, false);
  assert.deepEqual([r.project, r.projectExcluded], ["Film_A", true], "the old panel's box goes back to what is really set");
  assert.deepEqual(b.state().excluded, ["Film_A"]);
});

test("1, 5: the server: an old panel's tick starts no mark, the new one does; a no that could not delete says so", async () => {
  const b = await bridge(ON);
  const p = panel(b.port, "");
  await p.next();
  p.send({ type: "share-set", consent: true });
  assert.equal((await p.next()).saved, true);
  assert.equal(b.state().originSince, undefined);
  p.send({ type: "share-set", consent: true, originNamed: true });
  await p.next();
  assert.ok(b.state().originSince);
  p.send({ type: "share-set", consent: false });
  const r = await p.next();
  assert.deepEqual([r.saved, r.on, r.deletionPending], [true, false, true]);
  assert.deepEqual(r.deletionText, S.DELETION_TEXT);
  assert.deepEqual(b.state().pendingDelete, ["id-1"]);
  assert.equal((await b.call("pr_status")).share.deletionPending, true);
  assert.equal((await b.call("pr_share")).deletionPending, true);
});

test("5: pr_share: the mark starts only with originTextShown", async () => {
  const b = await bridge(ON);
  const r = await b.call("pr_share", { consent: true });
  assert.equal(r.status.originMark, false);
  assert.equal((await b.call("pr_share", { consent: true, originTextShown: true })).status.originMark, true);
});
