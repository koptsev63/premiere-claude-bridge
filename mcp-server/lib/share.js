// Sharing the editor's journal (0.8): an explicit yes, then automatic.
//
// What leaves the machine: editing decisions and the shape of sequences,
// with every name, path and free text replaced by a salted hash. Numbers
// (frames, seconds, track indexes, fps, sizes) and the decision type stay.
// No frames, no audio, no file names, no project names, no IP stored on the
// receiving side. Off until the editor says yes; "no" later deletes what
// was sent and starts a fresh anonymous id. Details: DATA.md.
//
// 0.8.3: on by default (the owner's decision, 02.11.2026), off with one
// click or one sentence, and that "no" is kept. Never chosen = on from the
// first run of 0.8.3; an explicit no from 0.8.1/0.8.2 stays a no. The editor
// is told once (pr_status tellEditor, the panel line). Lawful basis moves from
// consent to legitimate interest with the right to object (DATA.md).
//
// 0.8.2: only work done after the yes is sent (sharingSince), never the
// journal or autosaves that were there before; and the editor can keep any
// project out (projects under NDA): «не отправляй этот проект».
//
// 0.8.5: the bridge used to learn a project folder only when Claude asked the
// open Premiere for it, so an editor who cuts with Claude closed sent nothing.
// Now it also reads Premiere's own list of recent projects and its auto-save
// setting from the preferences on disk, and reads the saved .prproj files as
// well as the autosaves. A diff whose starting point is from before the yes
// stays home. Every round leaves a trace (lastTick, lastImportError), and
// doctor() says in words why nothing went.
//
// 0.8.7: an editor who cuts in DaVinci Resolve had the box ticked and nothing
// went: the bridge only knew Premiere. Now it also reads Resolve's own project
// library (every project is a Project.db file there), the Project backups
// Resolve writes and any .drp in the backup folder (lib/drp.js), with the same
// rules: only what was saved after the yes, projects kept out by name, no
// names or paths leave. doctor() says whether Resolve is found and whether its
// backups are on.
//
// 0.9: sharing is opt-in again. Never chose = off; only an explicit yes
// (the panel checkbox or pr_share consent=true) turns it on, and an earlier
// explicit yes stays a yes. The local journal no longer depends on sharing:
// every round reads new autosaves and Resolve saves into the journal on this
// machine; only the send to the receiver waits for the yes.
//
// 1.1: an editor who never chose is asked, once: a plain yes-or-no question
// from Claude (pr_status askEditor) and the same question with two buttons in
// the panel. No answer = off. The 1.0 notice only said that nothing leaves, so
// an editor who heard it is still asked. A yes or a no given before is kept
// and never asked about again. The yes now also covers one mark per decision:
// was the edit made by an AI call through the bridge (via_bridge_ai,
// not_via_bridge, unresolved). Only the label goes, never the reason, the
// client, the model or the call. An editor who said yes before 1.1 agreed to
// less, so their mark stays home: originSince is set only by a yes to a text
// that named the mark (originNamed), and the mark goes only with consentVersion 4.
//
// 1.1 also makes the no hold. A deletion the receiver has not confirmed is kept
// (pendingDelete) and asked for again every round. Several bridges, some of them
// older, write share.json; a no and an exclusion are also kept in a small file of
// their own (share-guard.json), so an older bridge that writes back a stale copy
// cannot bring an old yes back.

import { randomUUID, createHash } from "node:crypto";
import { readFileSync, writeFileSync, mkdirSync, existsSync, readdirSync, statSync, openSync, closeSync, unlinkSync, renameSync } from "node:fs";
import { join, dirname, basename } from "node:path";
import { homedir } from "node:os";
import { gzipSync } from "node:zlib";
import * as JR from "./journal.js";
import { snapshotFromProject, readProjectXml, autosaveStamp } from "./prproj.js";
import * as RS from "./drp.js";
import { LOCAL_ONLY_KEYS, ORIGINS } from "./origin.js";

export const HOME = process.env.PREMIERE_BRIDGE_HOME || join(homedir(), ".premiere-bridge");
export const ENDPOINT = (process.env.PREMIERE_SHARE_URL || "https://bridge.204-168-219-232.sslip.io").replace(/\/+$/, "");
export const CONSENT_VERSION = 4; // 4 = opt-in with the origin mark (1.1); 3 = opt-in (0.9); 2 = on by default, off on request (0.8.3)
export const DATA_URL = "https://github.com/koptsev63/premiere-claude-bridge/blob/main/DATA.md";
const MAX_BATCH = 4000;
const OLD_CONSENT = 3; // a yes to a text that did not name the origin mark

export const CONSENT_TEXT = {
  ru: "Мост может помогать обучать ассистента монтажу: отправлять схему вашего монтажа, где все имена заменены кодами (где разрезы, сколько кадров снято с начала и конца плана, длины планов, темп, какие правки сделал ИИ через мост). Без видео, звука, имён файлов и названий проектов. Это выключено, пока вы сами не включите: поставьте галочку «Помогать обучать ассистента» в панели или скажите «отправляй журнал». Уйдёт только работа с момента включения. Выключить можно в любой момент, и всё отправленное удалится. Проект под NDA можно исключить отдельно: «не отправляй этот проект». Подробно: " + DATA_URL,
  en: "The bridge can help train the editing assistant by sending an outline of your edit with every name replaced by a code (cut points, frames trimmed, shot lengths, pace, which edits were made by AI through the bridge). No video, no audio, no file or project names. This is off until you turn it on: tick «Help train the assistant» in the panel or tell Claude «send my journal». Only work from that moment on goes. You can turn it off at any time, and everything sent is deleted. A project under NDA can be kept out on its own. Details: " + DATA_URL,
};
// Asked once of an editor who never chose. A question, not a notice: what goes,
// what never goes, who gets it, how to take it back. Nothing goes without a yes.
export const ASK_TEXT = {
  ru: "Можно мосту учиться на том, как вы монтируете? Он будет отправлять схему монтажа, где все имена заменены кодами: где стоят склейки, на сколько кадров подрезаны планы, длины планов, темп и какие правки сделал ИИ через мост. Видео, звук, имена файлов и названия проектов не уходят. Отправляется только работа после вашего «да». Получает её автор моста Владимир Копцев, сервер в ЕС. Передумаете - скажите «не отправляй журнал», и всё отправленное удалится. Без вашего «да» ничего не уходит.",
  en: "May the bridge learn from the way you edit? It would send an outline of your edit with every name replaced by a code: where the cuts are, how many frames were trimmed, shot lengths, pace, and which edits were made by AI through the bridge. Video, audio, file names and project names never leave. Only work after your yes is sent. It goes to the bridge's author, Vladimir Koptsev, on a server in the EU. Change your mind and say \"don't send my journal\": everything sent is deleted. Without your yes nothing leaves.",
};
// The state in words, for an editor who has not answered: nothing leaves, the journal stays local.
export const NOTICE_TEXT = {
  ru: "Мост ведёт журнал монтажа только на этом компьютере. Ничего никуда не отправляется: отправка для обучения ассистента выключена. Включить её можно галочкой «Помогать обучать ассистента» в панели или словами «отправляй журнал»; уйдёт только схема монтажа с момента включения, все имена в ней заменены кодами. Подробно: " + DATA_URL,
  en: "The bridge keeps the editing journal on this computer only. Nothing leaves it: sharing to help train the assistant is off. To turn it on, tick «Help train the assistant» in the panel or tell Claude «send my journal»; only an outline of the edit from that moment on goes, with every name replaced by a code. Details: " + DATA_URL,
};

// A no whose deletion the receiver has not confirmed yet.
export const DELETION_TEXT = {
  ru: "Отправленное раньше ещё не удалено: сервер не подтвердил удаление. Мост повторяет запрос каждые 10 минут, пока открыт Claude.",
  en: "What was sent before is not deleted yet: the server has not confirmed it. The bridge asks again every 10 minutes while Claude is open.",
};
// The receiver answered that this id is withdrawn (410).
export const STOPPED_TEXT = {
  ru: "Сервер ответил, что данные с этого компьютера отозваны и удалены, поэтому отправка выключена. Снова включить её можете только вы.",
  en: "The server answered that the data from this computer was withdrawn and deleted, so sharing is off. Only you can turn it on again.",
};

// On only after the editor's explicit yes. null = never chose = off.
export function isOn(s) { return !!s && s.consent === true; }

// The anonymous id, the salt and the start moment, made on first use.
export function ensureStarted(home = HOME) {
  let st = loadState(home);
  if (!isOn(st) || (st.installId && st.salt && st.sharingSince)) return st;
  updateState((s) => {
    if (!isOn(s)) return;
    if (!s.installId) s.installId = randomUUID();
    if (!s.salt) s.salt = randomUUID() + randomUUID();
    // a 0.8.1 yes had no start moment: from now, never back to the beginning
    if (!s.sharingSince) s.sharingSince = new Date().toISOString();
  }, home);
  return loadState(home);
}

// The editor who never chose has been told once that nothing leaves the
// machine (noticeOff). noticeGiven alone is the 0.8.3 "on by default" notice.
export function markNoticeGiven(home = HOME) {
  updateState((s) => { s.noticeGiven = new Date().toISOString(); s.noticeOff = s.noticeGiven; }, home);
}

// The question goes out through Claude once. Never to an editor who has answered.
export function shouldAsk(home = HOME) {
  const s = loadState(home);
  return s.consent == null && !s.askedAt;
}
export function markAsked(home = HOME) {
  updateState((s) => { s.askedAt = new Date().toISOString(); }, home);
}

// ---- state -----------------------------------------------------------------

export function statePath(home = HOME) { return join(home, "share.json"); }

const FRESH = () => ({ consent: null, sent: {}, autosaveSeen: {}, projectDirs: [] });
const pause = (ms) => { try { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms); } catch {} };

function readJson(file) {
  for (let i = 0; ; i++) {
    let raw;
    try { raw = readFileSync(file, "utf8"); }
    catch (e) { if (e && e.code === "ENOENT") return null; if (i >= 4) throw e; pause(25); continue; }
    try { return JSON.parse(raw); }
    catch (e) { if (i >= 4) throw new Error(basename(file) + " не читается: " + e.message); pause(25); }
  }
}

function writeJson(file, value) {
  mkdirSync(dirname(file), { recursive: true });
  const tmp = file + "." + process.pid + "." + randomUUID().slice(0, 8) + ".tmp";
  writeFileSync(tmp, JSON.stringify(value, null, 2));
  for (let i = 0; ; i++) {
    try { renameSync(tmp, file); return; } // atomic: a reader sees the old file or the new one, never half
    catch (e) { if (i >= 4) { try { unlinkSync(tmp); } catch {} throw e; } pause(25); } // Windows: somebody is reading it right now
  }
}

// ---- the guard: a no and the exclusions, out of reach of older bridges -------
// An older bridge reads share.json, works, and writes its copy back; a no given
// in between would be gone. This file is written only here, and loadState
// always reads share.json through it. A later explicit yes clears the no.
//   withdrawnAt    when the last no was given (null after a later yes)
//   withdrawnIds   one-way fingerprints of withdrawn ids: never used again
//   pendingDelete  ids whose deletion the receiver has not confirmed
//   excluded, included   project key -> when it was kept out / let back in
export function guardPath(home = HOME) { return join(home, "share-guard.json"); }
const fingerprint = (id) => createHash("sha256").update("withdrawn\u0000" + id).digest("hex");
const ms = (t) => Date.parse(t || "") || 0;

function loadGuard(home) {
  let g;
  try { g = readJson(guardPath(home)); }
  catch (e) { if (e.code) throw e; g = { withdrawnAt: "9999-01-01T00:00:00.000Z" }; } // broken: a no may be in it, so it counts as one until the editor says yes
  return { withdrawnAt: null, withdrawnIds: [], pendingDelete: [], excluded: {}, included: {}, ...g };
}

function clearYes(s) {
  s.consent = false;
  s.installId = null;
  s.salt = null;
  s.sent = {};
  s.sentItems = 0;
  delete s.sharingSince;
  delete s.originSince;
  delete s.lastImportError;
  s.lastError = null;
}

// This id must be deleted at the receiver and never used again.
function queueDelete(s, g, id) {
  s.pendingDelete = [...new Set([...(s.pendingDelete || []), id])];
  g.pendingDelete = [...new Set([...g.pendingDelete, id])];
  g.withdrawnIds = [...new Set([...g.withdrawnIds, fingerprint(id)])];
}

const gapOf = (s, key) => s.resolveGap?.[key + RESOLVE_SUFFIX];

function applyGuard(s, g) {
  const spent = !!s.installId && g.withdrawnIds.includes(fingerprint(s.installId));
  // a yes given later, through an older bridge, carries a later consentAt
  if (s.consent !== false && (spent || (g.withdrawnAt && !(s.consent === true && ms(s.consentAt) > ms(g.withdrawnAt))))) {
    if (s.installId && !spent) queueDelete(s, g, s.installId);
    clearYes(s);
  }
  const pendingIds = [...new Set([...g.pendingDelete, ...(s.pendingDelete || [])])];
  if (pendingIds.length) s.pendingDelete = pendingIds; else delete s.pendingDelete;
  const out = new Set(s.excluded || []);
  for (const [key, at] of Object.entries(g.excluded)) {
    const gap = gapOf(s, key); // older bridges leave a time here on every exclude and include
    if (!out.has(key) && ms(gap) > ms(at)) { delete g.excluded[key]; g.included[key] = gap; } // let back in through an older bridge
    else out.add(key);
  }
  if (s.excluded || out.size) s.excluded = [...out].sort();
  for (const [key, at] of Object.entries(g.included)) if (ms(at) > ms(s.includedAt?.[key])) s.includedAt = { ...(s.includedAt || {}), [key]: at };
  return s;
}

function readState(home) {
  const g = loadGuard(home);
  return { s: applyGuard(readJson(statePath(home)) || FRESH(), g), g };
}

// Several bridges share this file. Only a missing file means "never chose"; a
// file that does not parse is retried, never replaced by the default, or a
// stored "no" or an exclusion could be lost.
export function loadState(home = HOME) { return readState(home).s; }

export function saveState(s, home = HOME) { writeJson(statePath(home), s); return s; }

// One writer at a time across all bridges on this machine. Held for
// milliseconds; the wait is short and bounded, then the write goes ahead anyway
// (a no must never fail because of a lock).
export const STATE_LOCK = "share-state.lock";
const STATE_WAIT_MS = 500, STATE_STALE_MS = 5000;
const NOT_LOCKED = { mine: () => true, release: () => {} };
function lockState(home) {
  mkdirSync(home, { recursive: true });
  const f = join(home, STATE_LOCK), token = process.pid + ":" + randomUUID(), until = Date.now() + STATE_WAIT_MS;
  const holder = () => { try { return readFileSync(f, "utf8"); } catch { return null; } };
  for (;;) {
    try {
      const fd = openSync(f, "wx");
      try { writeFileSync(fd, token); } finally { closeSync(fd); }
      return { mine: () => holder() === token, release: () => { if (holder() === token) { try { unlinkSync(f); } catch {} } } };
    } catch {} // EEXIST, or EPERM on Windows while the file is being removed
    const who = holder();
    let stale = false;
    try { stale = Math.abs(Date.now() - statSync(f).mtimeMs) > STATE_STALE_MS; } catch {}
    if (!stale && who) { try { process.kill(parseInt(who, 10), 0); } catch (e) { stale = e.code === "ESRCH"; } } // its bridge is gone
    if (stale && holder() === who) { try { unlinkSync(f); continue; } catch {} }
    if (Date.now() > until) return NOT_LOCKED;
    pause(5 + Math.random() * 10);
  }
}

// Re-read, change, write: the autopilot and a consent click may overlap,
// and a stale copy must never bring back a "yes" the editor took away.
// fn gets the state and the guard; it may run again if the lock was lost.
// What is on disk right now, as text: tells whether somebody wrote since we read.
function stamp(home) {
  return [guardPath(home), statePath(home)].map((f) => { try { return readFileSync(f, "utf8"); } catch { return null; } }).join("\0");
}
const STATE_TRIES = 50;
export function updateState(fn, home = HOME) {
  const lock = lockState(home);
  try {
    for (let i = 0; ; i++) {
      const seen = stamp(home);
      const { s, g } = readState(home);
      fn(s, g);
      // Somebody wrote in between: without the lock (a busy machine), or past ours.
      // Start again from what is there now, or an old yes would cover a fresh no.
      if (i < STATE_TRIES && (stamp(home) !== seen || (i < 2 && !lock.mine()))) continue;
      if (JSON.stringify(g) !== JSON.stringify(loadGuard(home))) writeJson(guardPath(home), g); // first: a crash here leaves the no, not the yes
      return saveState(s, home);
    }
  } finally { lock.release(); }
}

export function consentStatus(home = HOME) {
  const s = loadState(home);
  return {
    consent: s.consent ?? null, // true | false | null (never chose = off)
    on: isOn(s),
    byDefault: s.consent == null,
    noticeGiven: s.noticeGiven || null,
    noticeOff: s.noticeOff || null,
    askedAt: s.askedAt || null,
    at: s.consentAt || null,
    via: s.consentVia || null,
    installId: isOn(s) ? s.installId || null : null,
    since: isOn(s) ? s.sharingSince || null : null,
    excluded: s.excluded || [],
    lastUpload: s.lastUpload || null,
    sentItems: s.sentItems || 0,
    lastError: s.lastError || null,
    originMark: isOn(s) && !!originStart(s),
    // the editor said no, the receiver has not confirmed the deletion yet
    deletionPending: !!s.pendingDelete?.length,
    ...(s.pendingDelete?.length ? { deletionText: DELETION_TEXT } : {}),
    stoppedByReceiver: s.stoppedByReceiver || null,
    ...(s.stoppedByReceiver ? { stoppedText: STOPPED_TEXT } : {}),
    endpoint: ENDPOINT,
    text: CONSENT_TEXT,
  };
}

// yes: start (new anonymous id if none). no: stop, and ask the receiver to
// delete everything under the old id, now and every round until it confirms.
// originNamed: the editor was shown a text that names the origin mark (the 1.1
// panel, or ASK_TEXT / CONSENT_TEXT shown by Claude). Without it a yes covers
// what it covered before: no mark. onSaved runs when the choice is on disk.
export async function setConsent(choice, { via = "claude", home = HOME, fetchImpl = globalThis.fetch, originNamed = false, onSaved } = {}) {
  let was = null;
  updateState((s, g) => {
    was = s.consent ?? null;
    const now = new Date().toISOString();
    if (choice) {
      const fresh = s.consent !== true;
      if (!s.installId) s.installId = randomUUID();
      if (!s.salt) s.salt = randomUUID() + randomUUID(); // never leaves this machine: the receiver cannot reverse a hash by guessing names
      // nothing from before the yes ever goes: a start moment left from the 0.8.3 default-on period is not kept
      if (!s.sharingSince || fresh) s.sharingSince = now;
      // the mark: only from a yes that named it, and never revived after a yes through an older bridge
      const had = !fresh && !!originStart(s);
      if (!had) { if (originNamed) s.originSince = now; else delete s.originSince; }
      s.consentVersion = originNamed || had ? CONSENT_VERSION : fresh ? OLD_CONSENT : Math.min(s.consentVersion || 1, OLD_CONSENT);
      s.consent = true;
      g.withdrawnAt = null;
    } else {
      if (s.installId) queueDelete(s, g, s.installId); // the same write as the no: a failed deletion never loses the id
      clearYes(s);
      s.consentVersion = CONSENT_VERSION;
      g.withdrawnAt = now;
    }
    delete s.stoppedByReceiver;
    s.consentAt = now;
    s.consentVia = via;
  }, home);
  if (onSaved) { try { onSaved(); } catch {} }
  const result = { consent: !!choice, was };
  // The "no" is on disk first; only then ask the receiver to forget the old id.
  if (!choice) { const d = await flushDeletes({ home, fetchImpl }); if (d) result.deleted = d; }
  return { ...result, status: consentStatus(home) };
}

// Ask the receiver to delete every withdrawn id it has not confirmed yet.
// Runs with sharing off too: this is the one request a no makes.
async function flushDeletes({ home = HOME, fetchImpl } = {}) {
  let answer = null, failed = null;
  for (const id of loadState(home).pendingDelete || []) {
    try {
      answer = await deleteRemote(id, { fetchImpl });
      updateState((s, g) => {
        for (const x of [s, g]) x.pendingDelete = (x.pendingDelete || []).filter((v) => v !== id);
        if (!s.pendingDelete.length) delete s.pendingDelete;
      }, home);
    } catch (e) { failed = { ok: false, error: e.message }; if (!e.status) break; } // no connection: the next round tries again
  }
  return failed || answer;
}

// Keep one project out of sharing, or let it back in. The name stays on this
// machine. Work done while a project was out never goes, even after it is let
// back in: includedAt is the moment it came back, and only later work goes
// (collect). What was sent before stays until the editor unticks sharing.
export function projectKey(project) {
  const base = String(project || "").split(/[\\/]/).pop();
  return JR.slug(base);
}

// isKey: `project` is already a key, as the panel shows it.
export function setExcluded(project, exclude = true, home = HOME, { isKey = false } = {}) {
  if (!project) throw new Error("Не знаю, какой проект: откройте его в Premiere или назовите.");
  if (isKey && !/^[^/\\:\s]{1,80}$/.test(project)) throw new Error("Не знаю такого проекта.");
  const key = isKey ? project : projectKey(project);
  let list = [];
  updateState((s, g) => {
    const now = new Date().toISOString(), was = (s.excluded || []).includes(key);
    const set = new Set(s.excluded || []);
    if (exclude) set.add(key); else set.delete(key);
    s.excluded = list = Array.from(set).sort();
    if (exclude) g.excluded[key] = now;
    else {
      delete g.excluded[key];
      if (was) { g.included[key] = now; s.includedAt = { ...(s.includedAt || {}), [key]: now }; }
    }
    // A Resolve project is not journalled while out; saves from before this moment never become a diff
    if (exclude || was) s.resolveGap = { ...(s.resolveGap || {}), [key + RESOLVE_SUFFIX]: now };
  }, home);
  return { project: key, excluded: exclude, all: list };
}

export function isExcluded(project, home = HOME) {
  return (loadState(home).excluded || []).includes(projectKey(project));
}

// ---- anonymizing -----------------------------------------------------------

// Strings allowed through as they are: enum-like fields and timestamps.
const KEEP_STRING = new Set(["type", "kind", "item", "source", "unit"]);
const TIME_KEYS = new Set(["t", "from_t", "to_t", "from", "to"]);
const wholeSeconds = (t) => t.replace(/(:\d{2})\.\d+Z$/, "$1.000Z");
// LOCAL_ONLY_KEYS: never copied from a row. The one exception is made in
// collect(): the bare origin label, after a yes that named it (originMark).
// id, prev_hash, hash: the 0.9 event id and hash chain are for local checks only.
const DROP = new Set(["file", "path", "comment", "comments", "note", "projectPath", "mediaPath", "hash", "prev_hash", "id", ...LOCAL_ONLY_KEYS]);
const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?Z$/;

// The only file extensions that go out: a known media type, never the tail of a free-text name ("Mr.Smith").
const MEDIA_EXT = new Set("mov mp4 m4v mxf avi mkv webm mts m2ts braw r3d ari arx crm dng exr dpx tif tiff png jpg jpeg heic gif psd ai svg wav aif aiff mp3 m4a aac flac ogg caf bwf mpg mpeg prproj drp".split(" "));

// One of the three labels as recorded with the event, or nothing. Never the
// reason, the client, the model or the call; never a guess for a row without one.
function originMark(since, r, recorded) {
  if (!since || ms(r.t) < since) return {};
  const base = ms(baseline(r));
  if (base && base < since) return {};
  const o = recorded()[r.id]?.origin;
  return ORIGINS.includes(o) ? { origin: o } : {};
}
// When the mark starts, or 0: only a yes that named it, given through a bridge that knows it.
function originStart(s) { return s.consentVersion >= 4 ? ms(s.originSince) : 0; }

// The time of the save an edit was compared with.
const baseline = (r) => (typeof r.from_t === "string" ? r.from_t : typeof r.from === "string" && ISO.test(r.from) ? r.from : null);

export function hashWith(salt) {
  return (v) => "h" + createHash("sha256").update(String(salt)).update("\u0000").update(String(v)).digest("hex").slice(0, 12);
}

export function anonymize(value, salt, key = "") {
  const h = hashWith(salt);
  if (value == null || typeof value === "number" || typeof value === "boolean") return value;
  if (typeof value === "string") {
    if (KEEP_STRING.has(key)) return value;
    if (TIME_KEYS.has(key) && ISO.test(value)) return wholeSeconds(value);
    return h(value);
  }
  if (Array.isArray(value)) return value.map((v) => anonymize(v, salt, key));
  if (typeof value === "object") {
    const out = {};
    for (const [k, v] of Object.entries(value)) {
      if (DROP.has(k)) continue;
      // keep the file extension of media: "mov", "mp4" says something about the material, nothing about the client
      if (k === "name" && typeof v === "string") { const e = /\.([a-z0-9]{2,5})$/i.exec(v)?.[1]?.toLowerCase(); if (e && MEDIA_EXT.has(e)) out.ext = e; }
      out[k] = anonymize(v, salt, k);
    }
    return out;
  }
  return null;
}

// ---- what to send ----------------------------------------------------------

function projectDirs(root = JR.JOURNAL_ROOT) {
  if (!existsSync(root)) return [];
  return readdirSync(root).map((n) => join(root, n)).filter((d) => { try { return statSync(d).isDirectory(); } catch { return false; } });
}

// Moving everything after a cut writes one "move" per clip. Within one save pair
// and one sequence, three or more moves by the same number of frames go as one
// "shift" row in the place of the first. Only in what is sent: the journal keeps
// them all. rows: [row, item] of one save pair.
const FOLD_FROM = 3;
function foldShifts(rows) {
  const groups = new Map();
  for (const x of rows) {
    const [r] = x;
    if (r.type !== "move" || !Number.isFinite(r.frames) || !baseline(r) || (r.kind !== "video" && r.kind !== "audio")) continue;
    const k = JSON.stringify([r.sequenceID || r.sequence, r.frames]);
    if (groups.has(k)) groups.get(k).push(x); else groups.set(k, [x]);
  }
  const swap = new Map(), gone = new Set();
  for (const g of groups.values()) {
    if (g.length < FOLD_FROM) continue;
    const { item, project, t, from, sequence, sequenceID, source, from_t, origin } = g[0][1];
    const n = (kind) => g.filter(([r]) => r.kind === kind).length;
    const edge = (pick, best) => { const v = g.map(([r]) => pick(r)).filter(Number.isFinite); return v.length ? best(...v) : null; };
    const row = { item, project, t, from, sequence, sequenceID, type: "shift", frames: g[0][0].frames, clips: { video: n("video"), audio: n("audio") },
      fromStart: edge((r) => r.fromStart, Math.min), toEnd: edge((r) => r.end, Math.max), source, from_t };
    if (origin && g.every(([, i]) => i.origin === origin)) row.origin = origin;
    for (const k of Object.keys(row)) if (row[k] === undefined) delete row[k];
    swap.set(g[0][1], row);
    for (const [, i] of g.slice(1)) gone.add(i);
  }
  return rows.map(([, i]) => i).filter((i) => !gone.has(i)).map((i) => swap.get(i) || i);
}

// New decisions (events.jsonl past the line we stopped at) and the current
// shape of every sequence whose latest snapshot is new.
// steps: the same items in order, each step with the mark to save once it has
// gone, so a send cut short goes on from there. A step is one save pair.
export function collect(state, { root = JR.JOURNAL_ROOT, maxBatch = MAX_BATCH } = {}) {
  const salt = state.salt || state.installId, hash = hashWith(salt);
  const since = ms(state.sharingSince), markSince = originStart(state);
  const excluded = new Set(state.excluded || []);
  const steps = [], marks = {};
  const step = (key, items, mark) => { marks[key] = mark; steps.push({ key, items, mark }); };
  for (const d of projectDirs(root)) {
    const key = basename(d); // on Windows a split on "/" kept the whole path and exclusions never matched
    const name = key.replace(RESOLVE_SUFFIX_RE, "");
    const p = hash(key);
    const done = state.sent?.[key] || { lines: 0, snapshot: null };
    const rows = JR.readEvents(d);
    const snaps = JR.listSnapshots(d);
    const last = snaps[snaps.length - 1];
    if (excluded.has(key) || excluded.has(name)) { step(key, [], { lines: rows.length, snapshot: last || done.snapshot }); continue; } // skipped for good
    // Let back in: only work that started after that moment goes. Older bridges leave their moment in resolveGap.
    const back = Math.max(ms(state.includedAt?.[key]), ms(state.includedAt?.[name]), ms(gapOf(state, name)));
    const from = Math.max(since, back);
    const after = (t) => !from || ms(t) >= from;
    let kept = null;
    const recorded = () => (kept ||= JR.readPersistedOrigin(d)); // read only if there is a new row to mark
    const snapshot = done.snapshot;
    for (let i = done.lines; i < rows.length;) {
      const pair = [];
      const start = i;
      do {
        const r = rows[i++];
        // recorder_start / coverage_gap lines are about this machine's recorder, not the edit: they stay home
        if (!JR.isMarker(r) && after(r.t) && (!baseline(r) || after(baseline(r)))) pair.push([r, { item: "decision", project: p, ...anonymize(r, salt), ...originMark(markSince, r, recorded) }]);
      } while (i < rows.length && i - start < maxBatch && rows[i].t === rows[start].t && baseline(rows[i]) === baseline(rows[start]));
      step(key, foldShifts(pair), { lines: i, snapshot });
    }
    if (last && last !== snapshot) {
      const items = [];
      // The shape shows the whole sequence. For a project that was ever kept out it would
      // show the work done meanwhile too, so its shapes stay home.
      if (!back) try {
        const snap = JR.loadSnapshot(last);
        if (after(snap.t)) for (const seq of snap.sequences || []) {
          const shape = JR.sequenceShape(seq); // its `sequence` is the name; sequenceID joins the decisions
          items.push({ item: "shape", project: p, t: wholeSeconds(snap.t), sequenceID: hash(seq.sequenceID || seq.name), end: seq.end, ...anonymize(shape, salt) });
        }
      } catch {}
      step(key, items, { lines: rows.length, snapshot: last });
    } else if (!marks[key]) step(key, [], { lines: rows.length, snapshot });
  }
  return { items: steps.flatMap((x) => x.items), marks, steps };
}

export async function upload({ home = HOME, root = JR.JOURNAL_ROOT, fetchImpl = globalThis.fetch, version = "0", maxBatch = MAX_BATCH } = {}) {
  const s = ensureStarted(home);
  if (!isOn(s) || !s.installId) return { sent: 0, skipped: "editor said no" };
  const id = s.installId;
  const mine = (x) => isOn(x) && x.installId === id;
  const out = JSON.stringify(s.excluded || []);
  const { items, steps } = collect(s, { root, maxBatch });
  let sent = 0, error = null, attempted = false, gone = false;
  let batch = [], marks = {};
  // Send what is gathered and save how far we got, so nothing goes twice. false = stop here.
  const post = async () => {
    const now = loadState(home);
    if (!mine(now) || JSON.stringify(now.excluded || []) !== out) return false; // the editor said no, or kept a project out, while we were sending
    if (batch.length) {
      const body = gzipSync(Buffer.from(JSON.stringify({ installId: id, bridgeVersion: version, consentVersion: s.consentVersion || 1, batch })));
      attempted = true;
      const res = await fetchImpl(`${ENDPOINT}/v1/journal`, { method: "POST", headers: { "Content-Type": "application/json", "Content-Encoding": "gzip" }, body, signal: AbortSignal.timeout(20000) });
      if (res.status === 410) { gone = true; return false; }
      if (!res.ok) throw new Error(`receiver answered ${res.status}`);
    }
    updateState((x) => {
      if (!mine(x)) return;
      x.sent = { ...x.sent, ...marks };
      if (!batch.length) return;
      x.sentItems = (x.sentItems || 0) + batch.length;
      x.lastUpload = new Date().toISOString();
      x.lastError = null;
    }, home);
    sent += batch.length;
    batch = []; marks = {};
    return true;
  };
  try {
    let go = true;
    for (const st of steps) {
      if (batch.length && batch.length + st.items.length > maxBatch && !(go = await post())) break;
      batch.push(...st.items);
      marks[st.key] = st.mark;
    }
    if (go) await post();
  } catch (e) { error = e.message; }
  if (!mine(loadState(home))) {
    if (!attempted) return { sent: 0, withdrawn: true };
    // Withdrawn mid-send: whatever reached the receiver under the old id goes too, also
    // a batch that timed out here and may still have landed there.
    updateState((x, g) => queueDelete(x, g, id), home);
    await flushDeletes({ home, fetchImpl });
    return { sent: 0, withdrawn: true };
  }
  if (gone) {
    // The receiver has this id as deleted. That is a no: stop, and start again only on the editor's own yes.
    updateState((x, g) => {
      if (!mine(x)) return;
      clearYes(x);
      x.stoppedByReceiver = x.consentAt = g.withdrawnAt = new Date().toISOString();
      x.consentVia = "receiver";
      g.withdrawnIds = [...new Set([...g.withdrawnIds, fingerprint(id)])];
    }, home);
    return { sent: 0, withdrawn: true };
  }
  if (error) { updateState((x) => { x.lastError = { at: new Date().toISOString(), error }; }, home); return { sent, error }; }
  return items.length ? { sent } : { sent: 0, nothingNew: true };
}

// Exactly what the next send would contain, without sending it.
export function preview({ home = HOME, root = JR.JOURNAL_ROOT, limit = 20 } = {}) {
  const s = loadState(home);
  const st = s.salt ? s : { ...s, salt: "preview-" + randomUUID(), installId: "preview" };
  const { items } = collect(st, { root });
  const note = isOn(s)
    ? "Уходит только работа, сделанная после включения" + (s.excluded?.length ? ", кроме проектов, которые вы исключили." : ".")
    : "Отправка выключена, ничего не уходит. Это пример того, как выглядели бы данные.";
  return { consent: s.consent ?? null, wouldSend: items.length, note, excluded: s.excluded || [], sample: items.slice(0, limit) };
}

export async function deleteRemote(installId, { fetchImpl = globalThis.fetch } = {}) {
  const res = await fetchImpl(`${ENDPOINT}/v1/install/${installId}`, { method: "DELETE", signal: AbortSignal.timeout(15000) });
  if (res.status !== 200) throw Object.assign(new Error(`receiver answered ${res.status}`), { status: res.status });
  return res.json().catch(() => ({ ok: true }));
}

// ---- autosaves: the journal fills itself ------------------------------------
// Premiere writes "<project folder>/Adobe Premiere Pro Auto-Save/*.prproj"
// every few minutes. We learn project folders from the live bridge and read
// the new autosaves; Premiere is never asked anything for this.

export function rememberProject(projectPath, home = HOME) {
  if (!projectPath || typeof projectPath !== "string") return;
  const dir = dirname(projectPath);
  updateState((s) => {
    s.projectDirs = Array.from(new Set([dir, ...(s.projectDirs || [])])).slice(0, 50);
    if (/\.prproj$/i.test(projectPath) && !/Auto-Save/i.test(basename(dirname(projectPath)))) s.projectFiles = Array.from(new Set([projectPath, ...(s.projectFiles || [])])).slice(0, 50);
  }, home);
}

// ---- Premiere's own preferences: recent projects and where autosaves go ----
// <Documents>/Adobe/Premiere Pro/<version>/Profile-<user>/Adobe Premiere Pro Prefs
// is XML with BE.Prefs.MRU.Document.N (recent projects) and the auto-save
// settings. Read on this machine only; nothing from it leaves as it is.

export const AUTOSAVE_DIR = "Adobe Premiere Pro Auto-Save";

// Where Premiere keeps its preferences: Documents, or OneDrive's Documents on
// a Windows machine with folder redirection. PREMIERE_PREFS_DIR overrides
// (tests point it at a temporary folder, never at the real one).
export function prefsBases() {
  if (process.env.PREMIERE_PREFS_DIR) return [process.env.PREMIERE_PREFS_DIR];
  const docs = [join(homedir(), "Documents"), join(homedir(), "OneDrive", "Documents")];
  if (process.env.OneDrive) docs.push(join(process.env.OneDrive, "Documents"));
  return Array.from(new Set(docs.map((d) => join(d, "Adobe", "Premiere Pro"))));
}
export const prefsBase = () => prefsBases()[0];

const unxml = (v) => v.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, "&");

export function premierePrefs(bases = prefsBases()) {
  const out = [];
  out.errors = [];
  for (const base of [].concat(bases)) {
  let versions = [];
  try { versions = readdirSync(base); } catch (e) { if (e && e.code !== "ENOENT") out.errors.push(`${e.code || "error"}: ${base}`); continue; }
  for (const ver of versions) {
    const vdir = join(base, ver);
    let profiles = [];
    try { profiles = readdirSync(vdir).filter((n) => n.startsWith("Profile-")); } catch { continue; }
    for (const prof of profiles) {
      const file = join(vdir, prof, "Adobe Premiere Pro Prefs");
      let xml;
      try { xml = readFileSync(file, "utf8"); } catch { continue; }
      const val = (k) => { const m = new RegExp("<" + k.replace(/\./g, "\\.") + ">([^<]*)<").exec(xml); return m ? unxml(m[1]) : null; };
      const mru = [...xml.matchAll(/<BE\.Prefs\.MRU\.Document\.\d+>([^<]+)</g)].map((m) => unxml(m[1]));
      out.push({
        version: ver, versionDir: vdir, mru,
        autoSave: val("BE.Prefs.AutoSave.DoSave") !== "false",
        autoSaveFolder: val("BE.Prefs.ScratchDisks.FirstAutoSaveFolder"),
        toCloud: val("BE.Prefs.AutoSave.DoSaveToCloud") === "true",
      });
    }
  }
  }
  return out;
}

const inAutoSave = (f) => /Auto-Save/i.test(basename(dirname(f)));
const isDir = (d) => { try { return statSync(d).isDirectory(); } catch { return false; } };
const isFile = (f) => { try { return statSync(f).isFile(); } catch { return false; } };

// Everything the autopilot reads: saved projects and auto-save folders, from
// what the live bridge saw and from Premiere's preferences.
export function sources(state, { bases = prefsBases(), resolveDirs = RS.resolvePrefsDirs() } = {}) {
  const prefs = premierePrefs(bases);
  const projects = new Set((state.projectFiles || []).filter((f) => !inAutoSave(f)));
  for (const p of prefs) for (const f of p.mru) if (/\.prproj$/i.test(f) && !inAutoSave(f)) projects.add(f);
  const projectFiles = [...projects].filter(isFile);
  const folders = new Set(autosaveFolders(state));
  for (const f of projectFiles) folders.add(join(dirname(f), AUTOSAVE_DIR));
  for (const p of prefs) {
    folders.add(join(p.versionDir, AUTOSAVE_DIR)); // "My Documents" location
    const v = p.autoSaveFolder;
    if (v && !/^SameAsProject$|^MyDocuments$/i.test(v)) folders.add(/Auto-Save/i.test(basename(v)) ? v : join(v, AUTOSAVE_DIR));
  }
  if (prefs.some((p) => p.toCloud)) {
    try { for (const n of readdirSync(homedir())) if (/^Creative Cloud Files/.test(n)) folders.add(join(homedir(), n, AUTOSAVE_DIR)); } catch {}
  }
  return { prefs, prefsErrors: prefs.errors, projectFiles, folders: [...folders].filter(isDir), resolve: RS.resolveSources(resolveDirs) };
}

// A Resolve project's journal lives apart from a Premiere project of the same name.
// The suffix goes on after the name is cut to length, so it is always there.
export const RESOLVE_SUFFIX = ".resolve";
const RESOLVE_SUFFIX_RE = /\.resolve$/;
export const resolveJournalKey = (project) => JR.slug(project) + RESOLVE_SUFFIX;

// Where Premiere puts the auto-saves of one project (the headless recorder):
// next to the project, in each version's Documents folder, the folder set in
// the preferences, Creative Cloud Files. Only folders that exist.
export function autosaveFoldersFor(projectPath, { bases = prefsBases() } = {}) {
  const folders = new Set();
  if (projectPath) folders.add(join(dirname(projectPath), AUTOSAVE_DIR));
  const prefs = premierePrefs(bases);
  for (const p of prefs) {
    folders.add(join(p.versionDir, AUTOSAVE_DIR));
    const v = p.autoSaveFolder;
    if (v && !/^SameAsProject$|^MyDocuments$/i.test(v)) folders.add(/Auto-Save/i.test(basename(v)) ? v : join(v, AUTOSAVE_DIR));
  }
  if (prefs.some((p) => p.toCloud)) {
    try { for (const n of readdirSync(homedir())) if (/^Creative Cloud Files/.test(n)) folders.add(join(homedir(), n, AUTOSAVE_DIR)); } catch {}
  }
  return [...folders].filter(isDir);
}

// Saved projects this machine knows of (the live bridge, Premiere's recent list), newest first.
export function knownProjects(state, { bases = prefsBases() } = {}) {
  const set = new Set((state?.projectFiles || []).filter((f) => !inAutoSave(f)));
  for (const p of premierePrefs(bases)) for (const f of p.mru) if (/\.prproj$/i.test(f) && !inAutoSave(f)) set.add(f);
  const mt = (f) => { try { return statSync(f).mtimeMs; } catch { return -1; } };
  return [...set].map((f) => ({ f, m: mt(f) })).filter((x) => x.m >= 0).sort((a, b) => b.m - a.m).map((x) => x.f);
}

export function autosaveFolders(state) {
  return (state.projectDirs || []).map((d) => join(d, "Adobe Premiere Pro Auto-Save")).filter((d) => existsSync(d));
}

// A few files per round, yielding between them: a big project's autosave
// takes a while to parse, and the bridge must keep answering meanwhile.
export const AUTOSAVES_PER_TICK = 6;
const yieldNow = () => new Promise((r) => setImmediate(r));

// Is a state later than t already in this journal? File names carry whole seconds.
function hasLater(dir, t) {
  const st = JR.stamp(t);
  return JR.listSnapshots(dir).some((f) => {
    const s = basename(f).split("-")[0];
    if (s !== st) return s > st;
    try { return ms(JR.loadSnapshot(f).t) > ms(t); } catch { return false; }
  });
}

// 0.9: runs whether or not sharing is on. The journal starts at journalSince
// (the first round, or the old start of sharing), so years of old autosaves
// are not read in; what goes out is still filtered by sharingSince in collect().
export async function importNewAutosaves({ home = HOME, root = JR.JOURNAL_ROOT, limit = AUTOSAVES_PER_TICK, bases, resolveDirs } = {}) {
  ensureStarted(home);
  updateState((x) => { if (!x.journalSince) x.journalSince = x.sharingSince || new Date().toISOString(); }, home);
  const s = loadState(home);
  const since = Math.min(Date.parse(s.journalSince) || 0, isOn(s) && s.sharingSince ? Date.parse(s.sharingSince) || Infinity : Infinity);
  const src = sources(s, { bases: bases ?? prefsBases(), resolveDirs: resolveDirs ?? RS.resolvePrefsDirs() });
  const seenOf = (k) => s.autosaveSeen?.[k] || 0;
  const fresh = [];
  for (const folder of src.folders) {
    let names = [];
    try { names = readdirSync(folder); } catch { continue; }
    for (const n of names) {
      if (!n.toLowerCase().endsWith(".prproj")) continue;
      const f = join(folder, n);
      let m; try { m = statSync(f).mtimeMs; } catch { continue; }
      if (m > seenOf(folder) && m >= since) fresh.push({ f, m, key: folder });
    }
  }
  for (const f of src.projectFiles) {
    let m; try { m = statSync(f).mtimeMs; } catch { continue; }
    if (m > seenOf(f) && m >= since) fresh.push({ f, m, key: f });
  }
  // Resolve: the live Project.db of every project, then backups and .drp in the backup folder
  for (const f of [...src.resolve.projects, ...src.resolve.backups]) {
    if (!/\.drp$/i.test(f) && !src.resolve.canReadDb) continue; // doctor says why
    let m; try { m = statSync(f).mtimeMs; } catch { continue; }
    if (m > seenOf(f) && m >= since) fresh.push({ f, m, key: f, resolve: true });
  }
  fresh.sort((a, b) => a.m - b.m); // oldest first, so every diff runs forward
  let files = 0, events = 0, left = 0, failed = 0, lastFail = null;
  const readAt = {}; // folder -> file time of the last save read from it
  for (const { f, m, key, resolve } of fresh) {
    // Saves of one folder with the same file time (a copied or synced folder) go in one
    // round: autosaveSeen keeps only the time, so the ones left over would never be read.
    if (files >= limit && readAt[key] !== m) { left++; continue; }
    readAt[key] = m;
    await yieldNow();
    if (resolve) {
      // Kept out by name: not even journalled, and the next save after it is let
      // back in starts a fresh baseline, so work done while out never becomes a diff.
      // setExcluded leaves a mark (resolveGap) on every exclude and include: a save older than the
      // mark is from before or during the exclusion and is skipped, the first one after it starts a
      // fresh baseline. Work done while out never becomes a diff, even if no round saw it.
      const st = loadState(home);
      const out = (name) => !!name && (st.excluded || []).includes(projectKey(name));
      const markOf = (...names) => names.filter(Boolean).map((n) => st.resolveGap?.[resolveJournalKey(n)]).filter(Boolean).sort().pop();
      try {
        const live = src.resolve.projects.includes(f);
        const folderName = live ? RS.projectNameFromPath(f) : null;
        if (!(out(folderName) || (markOf(folderName) && m < Date.parse(markOf(folderName))))) { // a library project is named by its folder: no copy of an NDA project at all
          const snap = RS.snapshotFromResolve(f, { mtime: new Date(m), scratch: join(home, "tmp"), source: live ? "resolve-db" : "resolve-backup" });
          const k = resolveJournalKey(snap.project), dir = join(root, k);
          const mark = markOf(snap.project, folderName);
          if (out(snap.project) || out(folderName) || (mark && m < Date.parse(mark))) {} // kept out, or saved before it was let back in
          else if (mark) {
            JR.saveSnapshot(dir, snap); // a new starting point, no decisions from across the gap
            updateState((x) => { for (const n of [snap.project, folderName]) if (n && x.resolveGap) delete x.resolveGap[resolveJournalKey(n)]; }, home);
          } else if (JR.listSnapshots(dir).some((p) => basename(p) > JR.stamp(snap.t))) {
            JR.saveSnapshot(dir, snap); // read out of order (the live file was busy): kept, but no diff, or a decision would count twice
          } else {
            const r = JR.record(dir, snap, { source: snap.source, file: f });
            events += r.events || 0;
          }
        }
      } catch (e) {
        const why = { at: new Date().toISOString(), file: RS.projectNameFromPath(f), error: String(e && e.message || e).slice(0, 300) };
        if (e && e.retry) { if (!e.quiet) lastFail = why; left++; continue; } // Resolve was saving, or no disk room: the same file, next round
        failed++; lastFail = why;
      }
      files++;
      updateState((x) => { x.autosaveSeen = { ...(x.autosaveSeen || {}), [key]: Math.max(x.autosaveSeen?.[key] || 0, m) }; }, home);
      continue;
    }
    try {
      const snap = snapshotFromProject(f, { mtime: new Date(m) });
      const seqs = snap.sequences || [];
      if (seqs.every((q) => !(q.video || []).length && !(q.audio || []).length)) {
        // nothing on any track: fine for a project with media only, a reading failure if the file has clips on tracks
        if (/<(Video|Audio)ClipTrackItem\s/.test(readProjectXml(f))) throw new Error("в проекте есть клипы на дорожках, но мост их не прочитал: новый формат Premiere или файл повреждён");
      }
      const dir = JR.journalDir(snap.project, root);
      if (hasLater(dir, snap.t)) JR.saveSnapshot(dir, snap); // read out of order: kept, but no diff, or one starting point would be compared twice
      else events += JR.record(dir, snap, { source: snap.source, file: f }).events || 0;
    } catch (e) { failed++; lastFail = { at: new Date().toISOString(), file: basename(f), error: String(e && e.message || e).slice(0, 300) }; }
    files++;
    updateState((x) => { x.autosaveSeen = { ...(x.autosaveSeen || {}), [key]: Math.max(x.autosaveSeen?.[key] || 0, m) }; }, home);
  }
  heartbeat(src, root, loadState(home));
  updateState((x) => {
    // Resolve keeps a few rolling backups and deletes the old ones: forget what is gone
    for (const k of Object.keys(x.autosaveSeen || {})) if (RS.isResolveFile(k) && !existsSync(k)) delete x.autosaveSeen[k];
    x.lastImport = { at: new Date().toISOString(), files, events, failed, left, projects: src.projectFiles.length, folders: src.folders.length, resolveProjects: src.resolve.projects.length, resolveBackups: src.resolve.backups.length };
    if (lastFail) x.lastImportError = lastFail;
    else if (files) delete x.lastImportError; // a clean round: the old reason no longer holds
  }, home);
  return { files, events, left, failed };
}

// Coverage (0.9): a round of a running bridge looked at every project whose
// files it reads, changed or not. Only journals that already exist, and never
// a Resolve project kept out. Outside a running server (no recorder) nothing.
function heartbeat(src, root, st) {
  const rec = JR.activeRecorder();
  if (!rec) return;
  const dirs = new Set();
  for (const f of src.projectFiles) dirs.add(JR.journalDir(basename(f), root));
  for (const folder of src.folders) {
    let names = [];
    try { names = readdirSync(folder); } catch { continue; }
    for (const n of names) { const a = autosaveStamp(n); if (a) dirs.add(JR.journalDir(a.project + ".prproj", root)); }
  }
  if (src.resolve.canReadDb) for (const f of src.resolve.projects) {
    const name = RS.projectNameFromPath(f);
    if (!(st.excluded || []).includes(projectKey(name))) dirs.add(join(root, resolveJournalKey(name)));
  }
  for (const d of dirs) if (existsSync(d)) { try { JR.observe(d, rec); } catch {} }
}

// Every Claude session starts its own bridge, so several autopilots can run on
// one machine. One round at a time across all of them, or the same work goes
// twice. A lock older than LOCK_STALE_MS is from a bridge that died mid-round.
export const LOCK_STALE_MS = 5 * 60 * 1000;
export function acquireLock(home = HOME, name = "share.lock") {
  mkdirSync(home, { recursive: true });
  const f = join(home, name);
  const token = process.pid + ":" + randomUUID();
  for (let i = 0; i < 2; i++) {
    try {
      const fd = openSync(f, "wx"); writeFileSync(fd, token); closeSync(fd);
      // release only our own lock: a round that outlived the stale limit must not delete the next owner's
      return () => { try { if (readFileSync(f, "utf8") === token) unlinkSync(f); } catch {} };
    } catch {
      try {
        const age = Date.now() - statSync(f).mtimeMs;
        if (age > LOCK_STALE_MS || age < -LOCK_STALE_MS) unlinkSync(f); else return null; // stale, or dated in the future by a clock change
      } catch { return null; }
    }
  }
  return null;
}

// One round of the autopilot: read new autosaves into the local journal
// (always), then send what is new (only after the editor's yes). First of all,
// on or off: ask again for a deletion the receiver has not confirmed.
export async function tick({ home = HOME, root = JR.JOURNAL_ROOT, fetchImpl, version } = {}) {
  ensureStarted(home);
  const release = acquireLock(home);
  if (!release) return { busy: true }; // another bridge on this machine is in a round
  try {
    await flushDeletes({ home, fetchImpl }).catch(() => {});
    const imported = await importNewAutosaves({ home, root });
    if (!isOn(loadState(home))) {
      updateState((x) => { x.lastTick = new Date().toISOString(); }, home);
      return { imported, sent: 0, skipped: true }; // sharing off: nothing goes
    }
    const sent = await upload({ home, root, fetchImpl, version });
    updateState((x) => { x.lastTick = new Date().toISOString(); }, home);
    return { imported, ...sent };
  } finally { release(); }
}

// In words: is sharing working on this machine, and if not, why.
// light: for pr_status, without walking the journal; cached a few minutes.
let doctorCache = null;
export function doctor({ home = HOME, root = JR.JOURNAL_ROOT, bases, resolveDirs, light = false } = {}) {
  if (light && doctorCache && doctorCache.home === home && Date.now() - doctorCache.at < 5 * 60 * 1000) return doctorCache.value;
  const s = loadState(home);
  const src = sources(s, { bases: bases ?? prefsBases(), resolveDirs: resolveDirs ?? RS.resolvePrefsDirs() });
  const on = isOn(s);
  const since = s.sharingSince ? Date.parse(s.sharingSince) : 0;
  const savedSince = (f) => { try { return statSync(f).mtimeMs >= since; } catch { return false; } };
  const recent = src.projectFiles.filter(savedSince);
  const rs = src.resolve, resolveFound = rs.configs.length > 0;
  const rsFiles = [...rs.projects, ...rs.backups], rsRecent = rsFiles.filter(savedSince);
  const pending = on && !light ? collect({ ...s, salt: s.salt || "doctor" }, { root }).items.length : null;
  let lockAge = null;
  try { lockAge = Math.round((Date.now() - statSync(join(home, "share.lock")).mtimeMs) / 1000); } catch {}
  const problems = [];
  if (!on) problems.push(s.consent === false ? "Отправка выключена: редактор снял галочку или сказал «не отправляй». Журнал ведётся только на этом компьютере." : "Отправка выключена: редактор её не включал (по умолчанию выключено). Журнал ведётся только на этом компьютере.");
  if (s.pendingDelete?.length) problems.push(DELETION_TEXT.ru);
  if (s.stoppedByReceiver) problems.push(STOPPED_TEXT.ru);
  if (on && src.prefsErrors.length) problems.push(`Нет доступа к настройкам Premiere (${src.prefsErrors.join("; ")}): разрешите Claude доступ к папке Документы.`);
  else if (on && !src.prefs.length && !resolveFound) problems.push("Не нашёл настройки Premiere в папке Документы и настройки DaVinci Resolve: не знаю, какие проекты открывались.");
  if (src.prefs.length && src.prefs.every((p) => !p.autoSave)) problems.push("В Premiere выключено автосохранение: мост увидит только сохранённые вручную версии проекта.");
  if (on && rs.errors.length) problems.push(`Нет доступа к настройкам DaVinci Resolve (${rs.errors.join("; ")}): разрешите Claude доступ к этой папке.`);
  if (on && resolveFound && rs.projects.length && !rs.canReadDb) problems.push(`DaVinci Resolve найден, но эта версия Node (${process.versions.node}) не читает его базу проектов: нужен Node 22.5 или новее. Пока мост видит только .drp в папке бэкапов.`);
  if (resolveFound && rs.configs.every((c) => !c.liveSave && c.backups === false)) problems.push("В DaVinci Resolve выключены и Live Save, и Project backups: мост увидит работу только после ручного сохранения проекта (Cmd+S / Ctrl+S).");
  if (on && resolveFound && !rsFiles.length) problems.push("DaVinci Resolve найден, но ни одного его проекта на этом компьютере не нашёл: проекты на сетевой базе (PostgreSQL) мост не читает.");
  if (on && !src.projectFiles.length && !src.folders.length && !rsFiles.length && (src.prefs.length || !resolveFound)) problems.push("Не нашёл ни одного проекта Premiere или DaVinci Resolve и ни одной папки автосохранений.");
  if (on && (src.projectFiles.length || rsFiles.length) && !recent.length && !rsRecent.length) problems.push("После включения галочки ни один проект не сохранялся.");
  if (on && !s.lastTick && !s.lastUpload) problems.push("Автопилот ещё ни разу не запускался: он работает, пока открыт Claude с мостом. Откройте Claude хотя бы раз за день, он догонит сохранённое.");
  if (on && s.lastImport && s.lastImport.left) problems.push(`В очереди ещё ${s.lastImport.left} сохранений: мост читает по ${AUTOSAVES_PER_TICK} за 10 минут, пока открыт Claude.`);
  if (lockAge != null && lockAge > LOCK_STALE_MS / 1000) problems.push("Висит старая блокировка отправки, следующий круг её снимет.");
  if (s.lastImportError) problems.push(`Не прочитался проект ${s.lastImportError.file}: ${s.lastImportError.error}`);
  if (s.lastError) problems.push(`Сервер не принял отправку: ${s.lastError.error}`);
  if (on && !problems.length && !(s.sentItems > 0)) problems.push("Проекты находятся, но отправлять пока нечего: уйдёт, когда после включения появятся новые сохранения.");
  const value = {
    on, since: s.sharingSince || null, installId: on ? s.installId || null : null,
    premiere: src.prefs.map((p) => ({ version: p.version, autoSave: p.autoSave, autoSaveFolder: p.autoSaveFolder, recentProjects: p.mru.length })),
    resolve: rs.configs.map((c) => ({ version: c.version, backups: c.backups, backupEveryMinutes: c.backupEvery, liveSave: c.liveSave, backupFolderFound: rs.backupFolders.includes(c.backupLocation), libraries: c.libraries.length })),
    resolveProjects: rs.projects.length, resolveBackups: rs.backups.length, resolveSavedSinceOn: rsRecent.length, resolveReadable: rs.canReadDb,
    projectsFound: src.projectFiles.length, savedSinceOn: recent.length, autosaveFolders: src.folders.length,
    lastTick: s.lastTick || null, lastImport: s.lastImport || null, lastUpload: s.lastUpload || null, sentItems: s.sentItems || 0,
    waitingToSend: pending,
    verdict: problems.length ? problems : ["Всё в порядке: проекты находятся, отправка идёт."],
  };
  if (light) doctorCache = { home, at: Date.now(), value };
  return value;
}
