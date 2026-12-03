// A hash chain over a JSON-lines file (0.9): every line written from 0.9 on
// carries prev_hash and hash = sha256(prev_hash + canonical JSON of the line
// without those two fields). Editing a line breaks its own hash; removing or
// inserting one breaks the next line's prev_hash; a short file no longer
// ends at the hash kept in <file>.head.
//
// Lines without a hash (written before 0.9, or by an older bridge still
// running next to this one) are not rejected: the next chained line takes
// their exact text into its prev_hash, so they cannot be changed or removed
// unnoticed either. Lines before the first chained one are the "pre-chain".
//
// This is tamper-evident, not tamper-proof: whoever can write the file can
// also rewrite the whole chain and the head. It shows changes made by hand or
// by another program that does not recompute hashes.

import { createHash, randomUUID } from "node:crypto";
import { appendFileSync, closeSync, existsSync, mkdirSync, openSync, readFileSync, renameSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

export const GENESIS = "0".repeat(64);
const LOCK_WAIT_MS = 3000;
const LOCK_STALE_MS = 30_000;

const sha256 = (s) => createHash("sha256").update(s, "utf8").digest("hex");

// JSON with keys sorted at every level; the same value always gives the same text.
export function canonical(v) {
  if (v === null || typeof v !== "object") return JSON.stringify(v) ?? "null";
  if (Array.isArray(v)) return "[" + v.map((x) => (x === undefined ? "null" : canonical(x))).join(",") + "]";
  return "{" + Object.keys(v).filter((k) => v[k] !== undefined).sort().map((k) => JSON.stringify(k) + ":" + canonical(v[k])).join(",") + "}";
}

export function lineHash(prevHash, body) {
  return sha256(prevHash + canonical(body));
}

// What a chained line's prev_hash must be: the last chained hash, or, when
// unchained lines sit in between, a hash over that hash and their exact text.
export function anchor(lastHash, unchained) {
  if (!unchained.length) return lastHash ?? GENESIS;
  return sha256("unchained\n" + (lastHash ?? "") + "\n" + unchained.map((l) => l + "\n").join(""));
}

const isChained = (o) => !!o && typeof o === "object" && !Array.isArray(o) && typeof o.hash === "string" && typeof o.prev_hash === "string";

function parse(line) { try { return JSON.parse(line); } catch { return undefined; } }

function tailState(text) {
  let lastHash = null, pending = [], lines = 0;
  for (const raw of text.split("\n")) {
    if (!raw) continue;
    lines++;
    const o = parse(raw);
    if (isChained(o)) { lastHash = o.hash; pending = []; } else pending.push(raw);
  }
  return { lastHash, pending, lines };
}

// One writer at a time per file: two bridges appending at once would both
// chain to the same line. A lock left by a process that died is taken over.
function lock(file) {
  const f = file + ".lock", token = process.pid + ":" + randomUUID(), until = Date.now() + LOCK_WAIT_MS;
  const sleeper = new Int32Array(new SharedArrayBuffer(4));
  while (true) {
    try {
      const fd = openSync(f, "wx"); writeFileSync(fd, token); closeSync(fd);
      return () => { try { if (readFileSync(f, "utf8") === token) unlinkSync(f); } catch {} };
    } catch (e) {
      if (e.code !== "EEXIST") return () => {};
      try { const age = Date.now() - statSync(f).mtimeMs; if (age > LOCK_STALE_MS || age < -LOCK_STALE_MS) { unlinkSync(f); continue; } } catch { continue; }
      if (Date.now() > until) return () => {}; // write anyway: a lost line is worse than a fork the verifier will show
      Atomics.wait(sleeper, 0, 0, 20);
    }
  }
}

export const headFile = (file) => file + ".head";

// Append rows as chained lines. Returns the rows as written.
export function appendChained(file, rows) {
  if (!rows.length) return [];
  mkdirSync(dirname(file), { recursive: true });
  const release = lock(file);
  try {
    const text = existsSync(file) ? readFileSync(file, "utf8") : "";
    const st = tailState(text);
    let prev = anchor(st.lastHash, st.pending);
    const out = [];
    for (const row of rows) {
      const body = JSON.parse(JSON.stringify(row));
      delete body.prev_hash; delete body.hash;
      const hash = lineHash(prev, body);
      out.push({ ...body, prev_hash: prev, hash });
      prev = hash;
    }
    const sep = text && !text.endsWith("\n") ? "\n" : ""; // a line cut short by a crash stays a line of its own
    appendFileSync(file, sep + out.map((r) => JSON.stringify(r)).join("\n") + "\n");
    const head = headFile(file), tmp = `${head}.${process.pid}.tmp`;
    writeFileSync(tmp, JSON.stringify({ hash: prev, lines: st.lines + out.length, at: new Date().toISOString() }));
    renameSync(tmp, head);
    return out;
  } finally { release(); }
}

// Check a chained file. Line numbers are the file's own, from 1.
export function verifyFile(file) {
  const res = { file, exists: existsSync(file), lines: 0, preChain: 0, chained: 0, unchainedAfterStart: 0, ok: true, firstBroken: null, head: "missing" };
  if (!res.exists) return res;
  const rawLines = readFileSync(file, "utf8").split("\n");
  let lastHash = null, pending = [], started = false;
  const broken = (line, reason) => { if (!res.firstBroken) res.firstBroken = { line, reason }; res.ok = false; };
  rawLines.forEach((raw, i) => {
    if (!raw) return;
    res.lines++;
    const o = parse(raw);
    if (!isChained(o)) {
      if (started) res.unchainedAfterStart++; else res.preChain++;
      pending.push(raw);
      return;
    }
    const expected = anchor(lastHash, pending);
    if (o.prev_hash !== expected) {
      broken(i + 1, started ? "does not follow the line before it: a line was removed, inserted or changed before this one" : "the lines before the chain started were changed or removed");
    }
    const { hash, prev_hash, ...body } = o;
    if (lineHash(prev_hash, body) !== hash) broken(i + 1, "this line was changed after it was written");
    lastHash = hash; pending = []; started = true; res.chained++;
  });
  let head = null;
  try { head = JSON.parse(readFileSync(headFile(file), "utf8")); } catch {}
  if (head && typeof head.hash === "string") {
    if (head.hash === lastHash) res.head = "ok";
    else { res.head = "mismatch"; broken(res.lines + 1, "the file ends before the last line written: lines were removed at the end"); }
  }
  return res;
}
