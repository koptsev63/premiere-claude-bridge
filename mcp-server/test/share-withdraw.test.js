// A no must hold: failed deletions are retried, a no during a send is followed
// by a deletion, and no other bridge on the machine can bring an old yes back.
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, mkdirSync, readFileSync, utimesSync, writeFileSync } from "node:fs";
import { spawn } from "node:child_process";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { gunzipSync } from "node:zlib";
import * as S from "../lib/share.js";

const EMPTY = mkdtempSync(join(tmpdir(), "share-none-"));
process.env.PREMIERE_PREFS_DIR = EMPTY;
process.env.RESOLVE_PREFS_DIR = EMPTY;

const T0 = Date.UTC(2026, 11, 20, 10);
const at = (min) => new Date(T0 + min * 60000).toISOString();
const row = (min, extra = {}) => ({ id: "e" + min, t: at(min), from: at(min - 1), sequence: "s", sequenceID: "sid", type: "slip", kind: "video", track: 0, name: "a.mov", frames: min, from_t: at(min - 1), ...extra });

function box(rows = [row(1), row(2), row(3)], project = "Film") {
  const home = mkdtempSync(join(tmpdir(), "share-home-")), root = mkdtempSync(join(tmpdir(), "share-journal-"));
  if (rows.length) { mkdirSync(join(root, project)); writeFileSync(join(root, project, "events.jsonl"), rows.map((r) => JSON.stringify(r)).join("\n") + "\n"); }
  return { home, root };
}
const yes = async (home) => { await S.setConsent(true, { home }); S.updateState((s) => { s.sharingSince = at(-60); }, home); return S.loadState(home).installId; };
const raw = (home) => readFileSync(S.statePath(home), "utf8");
const ok = { ok: true, status: 200, json: async () => ({ ok: true, deleted: true }) };
const status = (n) => ({ ok: false, status: n, json: async () => ({}) });
// A receiver: answers by method, remembers every request.
function receiver({ post = () => ok, del = () => ok } = {}) {
  const log = [];
  const f = async (url, opts) => {
    const e = { method: opts.method, url, id: url.split("/").pop() };
    if (opts.body) e.body = JSON.parse(gunzipSync(opts.body).toString());
    log.push(e);
    return opts.method === "POST" ? post(e, log) : del(e, log);
  };
  f.log = log; f.posts = () => log.filter((x) => x.method === "POST"); f.dels = () => log.filter((x) => x.method === "DELETE").map((x) => x.id);
  return f;
}

// ---- 1. a failed deletion ---------------------------------------------------

test("1: a failed deletion keeps the id, says so, and is retried every round until the receiver confirms", async () => {
  const { home, root } = box();
  const id = await yes(home);
  let up = false;
  const f = receiver({ del: () => { if (!up) throw new Error("offline"); return ok; } });
  const r = await S.setConsent(false, { home, fetchImpl: f });
  assert.equal(r.deleted.ok, false);
  assert.deepEqual(S.loadState(home).pendingDelete, [id]);
  assert.equal(S.loadState(home).installId, null);
  assert.equal(r.status.on, false);
  assert.equal(r.status.deletionPending, true);
  assert.match(r.status.deletionText.ru, /ещё не удалено/);
  assert.match(r.status.deletionText.en, /not deleted yet/);
  assert.ok(!JSON.stringify(r.status).includes(id), "the old id is not shown around");
  assert.ok(S.doctor({ home, root }).verdict.some((v) => /ещё не удалено/.test(v)));
  await S.tick({ home, root, fetchImpl: f });
  assert.equal(f.dels().length, 2, "retried with sharing off");
  assert.deepEqual(S.loadState(home).pendingDelete, [id]);
  up = true;
  await S.tick({ home, root, fetchImpl: f });
  assert.deepEqual(f.dels(), [id, id, id]);
  assert.ok(!S.loadState(home).pendingDelete);
  assert.equal(S.consentStatus(home).deletionPending, false);
  await S.tick({ home, root, fetchImpl: f });
  assert.equal(f.log.length, 3, "confirmed: nothing more is asked");
});

test("1: only 200 confirms a deletion; the id is on disk before the request goes; a new yes keeps the retry", async () => {
  const { home, root } = box([]);
  const id = await yes(home);
  let seen;
  const f = receiver({ del: () => { seen = JSON.parse(raw(home)); return status(503); } });
  await S.setConsent(false, { home, fetchImpl: f });
  assert.equal(seen.consent, false);
  assert.deepEqual(seen.pendingDelete, [id], "same write as the no");
  await S.setConsent(false, { home, fetchImpl: receiver({ del: () => ({ ...ok, status: 202 }) }) });
  assert.deepEqual(S.loadState(home).pendingDelete, [id], "202 is not a confirmation");
  await S.setConsent(true, { home });
  assert.notEqual(S.loadState(home).installId, id);
  const g = receiver();
  await S.tick({ home, root, fetchImpl: g });
  assert.deepEqual(g.dels(), [id]);
  assert.ok(!S.loadState(home).pendingDelete);
});

// ---- 2. a no during a send, 410 -----------------------------------------------

test("2: a no while a POST is in flight that then times out still ends in a deletion", async () => {
  const { home, root } = box();
  const id = await yes(home);
  const f = receiver({
    post: async () => { await S.setConsent(false, { home, fetchImpl: receiver() }); throw new Error("timeout"); }, // the first deletion was confirmed before the batch landed
    del: () => status(503),
  });
  const r = await S.upload({ home, root, fetchImpl: f });
  assert.equal(r.withdrawn, true);
  assert.deepEqual(f.dels(), [id]);
  assert.deepEqual(S.loadState(home).pendingDelete, [id], "not confirmed: kept for the next round");
  const g = receiver();
  await S.tick({ home, root, fetchImpl: g });
  assert.deepEqual(g.dels(), [id]);
  assert.equal(g.posts().length, 0);
});

test("2: 410 means the id is withdrawn: sharing stops, no retry, no new id", async () => {
  const { home, root } = box();
  await yes(home);
  const f = receiver({ post: () => status(410) });
  const r = await S.upload({ home, root, fetchImpl: f });
  assert.equal(r.withdrawn, true);
  assert.equal(r.error, undefined);
  const st = S.loadState(home);
  assert.equal(st.consent, false);
  assert.equal(st.installId, null);
  assert.ok(!st.lastError);
  assert.ok(S.consentStatus(home).stoppedByReceiver);
  S.ensureStarted(home);
  await S.tick({ home, root, fetchImpl: f });
  assert.equal(f.log.length, 1);
  assert.equal(S.loadState(home).installId, null);
  await S.setConsent(true, { home });
  assert.equal(S.consentStatus(home).on, true, "the editor's own new yes starts afresh");
  assert.equal(S.consentStatus(home).stoppedByReceiver, null);
});

// ---- 3. several bridges, some older ------------------------------------------

test("3: an older bridge writing back its stale copy cannot undo a no or lose the deletion", async () => {
  const { home, root } = box();
  const id = await yes(home);
  const stale = raw(home);
  await new Promise((r) => setTimeout(r, 5));
  await S.setConsent(false, { home, fetchImpl: receiver({ del: () => status(503) }) });
  writeFileSync(S.statePath(home), stale); // the older server renames its copy over ours
  const st = S.loadState(home);
  assert.equal(S.isOn(st), false);
  assert.equal(st.consent, false);
  assert.equal(st.installId, null);
  assert.deepEqual(st.pendingDelete, [id]);
  const f = receiver();
  assert.equal((await S.upload({ home, root, fetchImpl: f })).sent, 0);
  await S.tick({ home, root, fetchImpl: f });
  assert.equal(f.posts().length, 0);
  assert.deepEqual(f.dels(), [id]);
  assert.equal(JSON.parse(raw(home)).consent, false, "a round puts the no back into share.json for the older bridges");
  writeFileSync(S.statePath(home), stale); // and again, after the deletion was confirmed
  assert.equal(S.consentStatus(home).on, false);
  await S.setConsent(true, { home });
  assert.equal(S.consentStatus(home).on, true, "a later explicit yes clears the withdrawal");
  assert.notEqual(S.loadState(home).installId, id);
  writeFileSync(S.statePath(home), stale);
  assert.equal(S.consentStatus(home).on, false, "a withdrawn id is never used again");
});

test("3: a later yes given through an older bridge counts; an unreadable withdrawal file means no", async () => {
  const { home } = box([]);
  await yes(home);
  await S.setConsent(false, { home, fetchImpl: receiver() });
  const later = new Date(Date.now() + 1000).toISOString();
  writeFileSync(S.statePath(home), JSON.stringify({ consent: true, consentAt: later, consentVersion: 3, installId: "new", salt: "s", sharingSince: later, sent: {} }));
  assert.equal(S.consentStatus(home).on, true);
  writeFileSync(S.guardPath(home), "{ half");
  assert.equal(S.consentStatus(home).on, false);
  await S.setConsent(true, { home });
  assert.equal(S.consentStatus(home).on, true);
});

test("3: an exclusion survives a stale copy; a later inclusion through an older bridge counts", async () => {
  const { home } = box([]);
  await yes(home);
  const stale = raw(home);
  S.setExcluded("NDA Film.prproj", true, home);
  writeFileSync(S.statePath(home), stale);
  assert.ok(S.isExcluded("NDA Film", home));
  assert.deepEqual(S.consentStatus(home).excluded, ["NDA_Film"]);
  const s = JSON.parse(stale);
  s.excluded = []; s.resolveGap = { "NDA_Film.resolve": new Date(Date.now() + 1000).toISOString() }; // what 1.0 writes on include
  writeFileSync(S.statePath(home), JSON.stringify(s));
  assert.ok(!S.isExcluded("NDA Film", home));
});

test("3: bridges changing the state at once lose nothing", async () => {
  const { home } = box([]);
  S.saveState({ consent: null, n: 0 }, home);
  const code = `import * as S from ${JSON.stringify(new URL("../lib/share.js", import.meta.url).href)}; for (let i = 0; i < 40; i++) S.updateState((s) => { s.n = (s.n || 0) + 1; }, process.argv[1]);`;
  await Promise.all([1, 2, 3].map(() => new Promise((res, rej) => {
    spawn(process.execPath, ["--input-type=module", "-e", code, home], { stdio: "inherit", env: { ...process.env, PREMIERE_BRIDGE_HOME: home } }).on("exit", (c) => (c ? rej(new Error("exit " + c)) : res()));
  })));
  assert.equal(S.loadState(home).n, 120);
});

test("3: a no and an exclusion made while another bridge is writing without the lock are kept", async () => {
  const { home } = box([]);
  await yes(home);
  writeFileSync(join(home, S.STATE_LOCK), process.pid + ":held"); // nobody gets the lock in time: a busy machine
  let left = 1, no;
  S.updateState((s) => { s.lastTick = "x"; if (left-- > 0) S.setExcluded("NDA film", true, home); }, home);
  assert.ok(S.loadState(home).excluded?.length === 1, "the exclusion is kept");
  assert.equal(S.loadState(home).lastTick, "x", "and so is the other write");
  left = 1;
  S.updateState((s) => { s.lastTick = "y"; if (left-- > 0) no = S.setConsent(false, { home, fetchImpl: async () => { throw new Error("offline"); } }); }, home);
  await no;
  assert.equal(S.loadState(home).consent, false);
  assert.equal(S.isOn(S.loadState(home)), false);
  assert.equal(S.loadState(home).pendingDelete?.length, 1, "the deletion still waits for the receiver");
  assert.equal(S.loadState(home).lastTick, "y");
});

test("3: a held state lock delays a write only briefly; a lock of a dead bridge is taken over", () => {
  const { home } = box([]);
  S.saveState({ consent: null }, home);
  const lock = join(home, S.STATE_LOCK);
  writeFileSync(lock, process.pid + ":held");
  let t = Date.now();
  S.updateState((s) => { s.a = 1; }, home);
  assert.ok(Date.now() - t >= 200 && Date.now() - t < 2000);
  assert.equal(S.loadState(home).a, 1, "the write still happens");
  assert.ok(existsSync(lock), "somebody else's lock is left alone");
  utimesSync(lock, new Date(Date.now() - 60000), new Date(Date.now() - 60000));
  t = Date.now();
  S.updateState((s) => { s.a = 2; }, home);
  assert.ok(Date.now() - t < 200);
  assert.ok(!existsSync(lock));
});

// ---- 8. progress per batch ---------------------------------------------------

test("8: a failure in batch 2 resends only what had not gone", async () => {
  const { home, root } = box([1, 2, 3, 4, 5].map((m) => row(m)));
  await yes(home);
  let n = 0;
  const f = receiver({ post: () => (++n === 2 ? status(503) : ok) });
  const r = await S.upload({ home, root, fetchImpl: f, maxBatch: 2 });
  assert.equal(r.sent, 2);
  assert.match(r.error, /503/);
  assert.equal(S.loadState(home).sentItems, 2);
  const r2 = await S.upload({ home, root, fetchImpl: f, maxBatch: 2 });
  assert.equal(r2.sent, 3);
  assert.deepEqual(f.posts().map((p) => p.body.batch.map((b) => b.frames)), [[1, 2], [3, 4], [3, 4], [5]]);
  assert.equal(S.loadState(home).sentItems, 5);
  assert.equal(S.loadState(home).lastError, null);
  assert.equal((await S.upload({ home, root, fetchImpl: f })).nothingNew, true);
});

test("8: a project kept out while batches go: the rest does not leave", async () => {
  const { home, root } = box([1, 2, 3, 4].map((m) => row(m)));
  await yes(home);
  const f = receiver({ post: () => { S.setExcluded("Film", true, home); return ok; } });
  const r = await S.upload({ home, root, fetchImpl: f, maxBatch: 2 });
  assert.equal(r.sent, 2);
  assert.equal(f.posts().length, 1);
  assert.equal(S.consentStatus(home).on, true);
  assert.equal(f.dels().length, 0);
});
