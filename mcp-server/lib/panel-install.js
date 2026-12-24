// Putting the Claude Bridge panel into Premiere, and saying whether it is there.
// Used by install.mjs (repo root), by the MCP tool pr_install_panel, by
// `server.js --check` and by the "panel not connected" message.
//
// Built-in modules only: install.mjs runs this before `npm install`.
//
// Rules: say what will change before changing it; a panel folder that is
// already there is moved to a backup OUTSIDE the CEP extensions folder
// (Premiere loads every copy it finds inside); a link to another copy of the
// bridge is reported and left alone unless the editor asks to replace it.
//
// PREMIERE_CEP_DIR points at another extensions folder (tests, CI). With it
// set, the panel debug setting is neither read nor written.

import { spawnSync, execSync } from "node:child_process";
import { createHash } from "node:crypto";
import * as fs from "node:fs";
import { homedir } from "node:os";
import path from "node:path";

export const ID = "com.koptsev.claude-bridge";
export const CSXS = "12"; // what cep-extension/CSXS/manifest.xml requires (Premiere 25.0 and newer)
export const MARKER = ".bridge-panel.json"; // left in a copied panel: which version it is, and its fingerprint
export const REPO_URL = "https://github.com/koptsev63/premiere-claude-bridge";

// ---- where things are --------------------------------------------------------

// Every folder the panel can live in. Pure: a test can ask for win32 on a Mac.
export function panelPaths({ platform = process.platform, home = homedir(), appdata, env = process.env, source = null, bridgeHome } = {}) {
  const p = platform === "win32" ? path.win32 : path.posix;
  const adobe = platform === "win32"
    ? p.join(appdata || env.APPDATA || p.join(home, "AppData", "Roaming"), "Adobe")
    : p.join(home, "Library", "Application Support", "Adobe");
  const extensions = env.PREMIERE_CEP_DIR || p.join(adobe, "CEP", "extensions");
  const own = bridgeHome || env.PREMIERE_BRIDGE_HOME || p.join(home, ".premiere-bridge");
  const system = env.PREMIERE_CEP_DIR ? []
    : platform === "win32"
      ? [env["ProgramFiles(x86)"] || "C:\\Program Files (x86)", env.ProgramFiles || "C:\\Program Files"].map((d) => p.join(d, "Common Files", "Adobe", "CEP", "extensions"))
      : ["/Library/Application Support/Adobe/CEP/extensions"];
  return { platform, source, extensions, system, panel: p.join(extensions, ID), bridgeHome: own, backups: p.join(own, "panel-backups"), sandbox: !!env.PREMIERE_CEP_DIR };
}

// The panel that comes with this server: next to mcp-server/ in a clone or an
// unpacked ZIP (kind "clone"), inside the folder in a Claude Desktop bundle.
export function sourcePanel(serverDir) {
  for (const [kind, dir] of [["bundle", path.join(serverDir, "cep-extension")], ["clone", path.join(serverDir, "..", "cep-extension")]]) {
    if (fs.existsSync(path.join(dir, "CSXS", "manifest.xml"))) return { kind, dir: path.resolve(dir) };
  }
  return null;
}

// native first: it returns the real letter case, and Windows paths differ in it
const real = (f) => { try { return fs.realpathSync.native(f); } catch { try { return fs.realpathSync(f); } catch { return null; } } };
const lstat = (f) => { try { return fs.lstatSync(f); } catch { return null; } };

// The id and the name in Premiere's Window > Extensions menu.
export function readManifest(dir) {
  try {
    const xml = fs.readFileSync(path.join(dir, "CSXS", "manifest.xml"), "utf8");
    return { id: /ExtensionBundleId="([^"]+)"/.exec(xml)?.[1] || null, menu: /<Menu>([^<]+)<\/Menu>/.exec(xml)?.[1].trim() || "Claude Bridge" };
  } catch { return null; }
}

const IGNORED = new Set([MARKER, ".DS_Store", "Thumbs.db", "desktop.ini"]);
function filesOf(dir, rel = "") {
  return fs.readdirSync(path.join(dir, rel), { withFileTypes: true }).flatMap((e) => {
    if (IGNORED.has(e.name)) return [];
    const r = rel ? `${rel}/${e.name}` : e.name;
    return e.isDirectory() ? filesOf(dir, r) : [r];
  }).sort();
}

// One fingerprint for all files of a panel folder.
export function fingerprint(dir) {
  const h = createHash("sha256");
  for (const f of filesOf(dir)) h.update(f).update("\0").update(fs.readFileSync(path.join(dir, f))).update("\0");
  return h.digest("hex");
}

function newer(a, b) { // a > b, as version numbers
  const [x, y] = [a, b].map((v) => String(v).split(".").map((n) => parseInt(n, 10) || 0));
  for (let i = 0; i < 3; i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0);
  return false;
}

// Another folder with our panel in it (a copy made by hand under another
// name, or installed for all users). A second copy would clash with it.
function findElsewhere(L) {
  for (const dir of [L.extensions, ...L.system]) {
    let names = [];
    try { names = fs.readdirSync(dir); } catch { continue; }
    for (const n of names) {
      const d = path.join(dir, n);
      if (d !== L.panel && readManifest(d)?.id === ID) return d;
    }
  }
  return null;
}

// state: none      nothing there
//        ours      a link to the panel of this copy of the bridge
//        link      a link to another copy
//        broken    a link to a folder that no longer exists
//        folder    a real folder (version: same | older | newer | different from ours)
//        elsewhere the panel is installed in another place (at)
export function inspectPanel(L, { version = null } = {}) {
  const menu = readManifest(L.source || L.panel)?.menu || "Claude Bridge";
  const s = lstat(L.panel);
  if (!s) {
    const at = findElsewhere(L);
    return at ? { state: "elsewhere", installed: true, at, menu } : { state: "none", installed: false, at: L.panel, menu };
  }
  if (s.isSymbolicLink()) { // Node reports a Windows junction as a symbolic link too
    const target = real(L.panel);
    if (!target) return { state: "broken", installed: false, at: L.panel, target: fs.readlinkSync(L.panel), menu };
    return { state: L.source && target === real(L.source) ? "ours" : "link", installed: !!readManifest(target), at: L.panel, target, menu };
  }
  const out = { state: "folder", installed: !!readManifest(L.panel), at: L.panel, menu, version: null, compared: null };
  try {
    const m = JSON.parse(fs.readFileSync(path.join(L.panel, MARKER), "utf8"));
    out.version = typeof m.version === "string" ? m.version : null;
  } catch {}
  if (L.source) {
    try {
      if (fingerprint(L.panel) === fingerprint(L.source)) out.compared = "same";
      else if (out.version && version && newer(out.version, version)) out.compared = "newer";
      else if (out.version && version && newer(version, out.version)) out.compared = "older";
      else out.compared = "different";
    } catch { out.compared = "different"; }
  }
  return out;
}

// ---- the setting that lets Premiere load an unsigned panel -------------------

export function debugCommand(platform, verb) {
  const domain = `com.adobe.CSXS.${CSXS}`, key = `HKCU\\Software\\Adobe\\CSXS.${CSXS}`;
  if (platform === "win32") return ["reg", ...{
    write: ["add", key, "/v", "PlayerDebugMode", "/t", "REG_SZ", "/d", "1", "/f"],
    read: ["query", key, "/v", "PlayerDebugMode"],
    undo: ["delete", key, "/v", "PlayerDebugMode", "/f"],
  }[verb]];
  return ["defaults", ...{ write: ["write", domain, "PlayerDebugMode", "1"], read: ["read", domain, "PlayerDebugMode"], undo: ["delete", domain, "PlayerDebugMode"] }[verb]];
}

function runSmall(cmd) {
  const r = spawnSync(cmd[0], cmd.slice(1), { encoding: "utf8", timeout: 10_000, windowsHide: true });
  if (r.error) throw r.error;
  return { status: r.status, out: r.stdout || "", err: r.stderr || "" };
}

export function parseDebug(platform, out) {
  return platform === "win32" ? /PlayerDebugMode\s+REG_\w+\s+(0x)?1\s*$/m.test(out) : /^\s*(1|true)\s*$/i.test(out);
}

// true | false | null (cannot tell: a sandbox, or not macOS/Windows)
export function readDebug(L, run = runSmall) {
  if (L.sandbox || !["darwin", "win32"].includes(L.platform)) return null;
  try { const r = run(debugCommand(L.platform, "read")); return r.status === 0 && parseDebug(L.platform, r.out); } catch { return null; }
}

export function writeDebug(L, run = runSmall) {
  if (L.sandbox) throw new Error("PREMIERE_CEP_DIR is set (a sandbox): the panel setting is not changed");
  const cmd = debugCommand(L.platform, "write"), r = run(cmd);
  if (r.status !== 0) throw new Error(`${cmd.join(" ")} failed: ${(r.err || r.out).trim().slice(-300)}`);
  if (readDebug(L, run) !== true) throw new Error("PlayerDebugMode was written but does not read back as 1");
}

// ---- moving folders ----------------------------------------------------------

// Not fs.cpSync: on Windows some Node versions crash in it on non-English paths.
export function copyTree(from, to) {
  fs.mkdirSync(to, { recursive: true });
  for (const e of fs.readdirSync(from, { withFileTypes: true })) {
    const a = path.join(from, e.name), b = path.join(to, e.name);
    if (e.isSymbolicLink()) fs.symlinkSync(fs.readlinkSync(a), b);
    else if (e.isDirectory()) copyTree(a, b);
    else fs.copyFileSync(a, b);
  }
}

export function move(from, to) {
  fs.mkdirSync(path.dirname(to), { recursive: true });
  try { fs.renameSync(from, to); }
  catch (e) {
    if (e.code !== "EXDEV") throw e; // another disk: copy, then remove
    copyTree(from, to);
    fs.rmSync(from, { recursive: true });
  }
}

export function removeLink(file) {
  if (!lstat(file)?.isSymbolicLink()) throw new Error(`${file} is not a link`);
  try { fs.unlinkSync(file); } catch (e) { if (process.platform !== "win32") throw e; fs.rmdirSync(file); }
}

export const newStamp = () => new Date().toISOString().replace(/\D/g, "").slice(0, 17);
export const backupPath = (L, stamp) => (L.platform === "win32" ? path.win32 : path.posix).join(L.backups, `${ID}-${stamp}`);
const LINK_TYPE = process.platform === "win32" ? "junction" : "dir"; // a junction needs no administrator rights

// Put the panel in place. What was there is moved to the backup (a folder) or
// forgotten (a link: its files stay where they are); if anything fails, it is
// put back. Returns { how: "link" | "copy", backup }.
export function placePanel(L, { copy, version = null, stamp = newStamp() }) {
  const old = lstat(L.panel);
  const oldLink = old?.isSymbolicLink() ? fs.readlinkSync(L.panel) : null;
  const staged = path.join(L.bridgeHome, `panel-new-${stamp}`);
  const stage = () => {
    copyTree(L.source, staged);
    fs.writeFileSync(path.join(staged, MARKER), JSON.stringify({ version, installed_at: new Date().toISOString() }));
  };
  let backup = null, how = copy ? "copy" : "link", cleared = false;
  try {
    if (copy) stage(); // the slow part first, while the old panel is still in place
    fs.mkdirSync(L.extensions, { recursive: true });
    if (oldLink !== null) removeLink(L.panel);
    else if (old) { backup = backupPath(L, stamp); move(L.panel, backup); }
    cleared = true;
    if (!copy) {
      try { fs.symlinkSync(L.source, L.panel, LINK_TYPE); }
      catch { how = "copy"; stage(); }
    }
    if (how === "copy") move(staged, L.panel);
    if (!readManifest(L.panel)) throw new Error(`the panel is not readable at ${L.panel}`);
    return { how, backup };
  } catch (e) {
    if (cleared) {
      try {
        const now = lstat(L.panel);
        if (now?.isSymbolicLink()) removeLink(L.panel); else if (now) fs.rmSync(L.panel, { recursive: true });
        if (!old) throw e;
        if (oldLink !== null) fs.symlinkSync(oldLink, L.panel, LINK_TYPE); else move(backup, L.panel);
      } catch (x) { if (x !== e) e.message += `. The previous panel could not be put back (${x.message})${backup ? `, it is in ${backup}` : ""}`; }
    }
    throw e;
  } finally { fs.rmSync(staged, { recursive: true, force: true }); }
}

// ---- what to do, in words (install.mjs and pr_install_panel) -----------------

// { action: "place" | "keep" | "respect", say }. "respect": somebody else's
// choice, changed only with replace.
export function panelDecision(info, L, { copy, replace = false, stamp, version }) {
  const put = `${copy ? "Copy" : "Link"} the panel: ${L.panel} ${copy ? "<-" : "->"} ${L.source}`;
  const save = `${info.at} already exists. Move it to the backup ${backupPath(L, stamp)}, then: ${put}`;
  switch (info.state) {
    case "none": return { action: "place", say: put };
    case "broken": return { action: "place", say: `${info.at} is a link to ${info.target}, which no longer exists. Remove the link, then: ${put}` };
    case "ours": return copy
      ? { action: "place", say: `Remove the link ${info.at} (its files stay), then: ${put}` }
      : { action: "keep", say: `The panel is already in place: ${info.at} is a link to this copy of the bridge` };
    case "link": return replace
      ? { action: "place", say: `Remove the link ${info.at} to ${info.target} (only the link, its files stay), then: ${put}` }
      : { action: "respect", say: `A panel is already installed: ${info.at} is a link to another copy of the bridge, ${info.target}. It is left as it is` };
    case "elsewhere": return { action: "respect", say: `The panel is already installed in another place: ${info.at}. It is left as it is, and a second copy would clash with it. To switch, move that folder out of the extensions folder yourself first` };
    default:
      if (info.compared === "same" && copy) return { action: "keep", say: `The panel is already in place and up to date: ${info.at}` };
      if (info.compared === "newer" && !replace) return { action: "respect", say: `The installed panel (${info.version}) is newer than this bridge (${version}). It is left as it is` };
      return { action: "place", say: save };
  }
}

export const nextSteps = (menu) => ["Quit Premiere Pro completely and open it again", `In Premiere open Window > Extensions > ${menu}`, 'Wait for the green "Connected to Claude"'];

// The MCP tool. Without confirm it only describes.
export function installPanelTool({ confirm = false, replace = false } = {}, { L, kind, version, stamp = newStamp(), run = runSmall }) {
  if (!L.sandbox && !["darwin", "win32"].includes(L.platform)) return { ok: false, changed: false, error: "Premiere Pro runs only on macOS and Windows." };
  if (!L.source) return { ok: false, changed: false, error: `This copy of the bridge comes without the panel. Download the project from ${REPO_URL}, keep the folder, and run: node install.mjs` };
  const info = inspectPanel(L, { version });
  const copy = kind === "bundle"; // Claude Desktop replaces the bundle's folder on every update: a link would break
  const decision = panelDecision(info, L, { copy, replace, stamp, version });
  const debug = readDebug(L, run);
  const change = [], notes = [];
  if (decision.action === "place") change.push(decision.say); else notes.push(decision.say);
  if (debug === true) notes.push("Premiere is already allowed to load unsigned panels (PlayerDebugMode)");
  else if (L.sandbox) notes.push("Sandbox (PREMIERE_CEP_DIR): the PlayerDebugMode setting is not touched");
  else change.push(`Allow Premiere to load unsigned panels: ${debugCommand(L.platform, "write").join(" ")} (applies to every CEP ${CSXS} panel of this user; to undo: ${debugCommand(L.platform, "undo").join(" ")})`);
  const base = { panel: info, notes };
  const canReplace = decision.action === "respect" && info.state !== "elsewhere";
  if (canReplace) base.toReplace = "Only if the editor asks for it: call again with replace: true";
  if (!change.length) return { ok: true, changed: false, ...base, say: canReplace ? "Nothing was changed." : "Nothing to install.", next: nextSteps(info.menu) };
  if (!confirm) return { ok: true, changed: false, willChange: change, ...base, askEditor: "Tell the editor exactly what will change (willChange) and ask. Only after a clear yes call again with confirm: true." };
  const done = [];
  let backup = null;
  try {
    if (decision.action === "place") {
      const r = placePanel(L, { copy, version, stamp });
      backup = r.backup;
      done.push(`Panel ${r.how === "copy" ? "copied" : "linked"} to ${L.panel}`);
      if (backup) done.push(`The previous panel is in ${backup}`);
    }
    if (debug !== true && !L.sandbox) { writeDebug(L, run); done.push("PlayerDebugMode is on"); }
  } catch (e) {
    const busy = ["EPERM", "EBUSY", "EACCES"].includes(e.code) ? " Quit Premiere and try again." : "";
    return { ok: false, changed: done.length > 0, done, error: e.message + busy };
  }
  return { ok: true, changed: true, done, backup, notes, next: nextSteps(info.menu), say: "Tell the editor the steps in `next`." };
}

// A copied panel that no longer matches the one this bridge brings.
export function panelUpdateNote(info, version) {
  if (info.state !== "folder" || !["older", "different"].includes(info.compared)) return null;
  return `The panel in Premiere (${info.version || "version unknown"}) is not the one that comes with this bridge (${version}): offer the editor to update it with pr_install_panel.`;
}

// Why no panel is connected, in words. installer: path of install.mjs, if this copy has one.
export function whyNoPanel(info, { debug = null, version = null, installer = null } = {}) {
  if (!info.installed) {
    const what = info.state === "broken" ? `the panel is NOT INSTALLED: ${info.at} is a link to ${info.target}, which no longer exists`
      : info.state === "none" ? `the panel is NOT INSTALLED (nothing at ${info.at})` : `the panel is NOT INSTALLED: ${info.at} exists, but there is no panel in it`;
    return `${what}. Offer the editor to install it: call pr_install_panel (the first call only says what it will change)` + (installer ? `, or run in a terminal: node "${installer}"` : "") +
      `. Then restart Premiere and open Window > Extensions > ${info.menu}.`;
  }
  const lines = [`the panel is installed (${info.at}) but not open. In Premiere Pro 2025 or newer: Window > Extensions > ${info.menu}.`];
  if (debug === false) lines.push(`Premiere will not show it yet: loading unsigned panels is off (PlayerDebugMode). pr_install_panel turns it on; then restart Premiere.`);
  else lines.push("If it is not in that menu, quit Premiere completely and open it again.");
  const upd = panelUpdateNote(info, version);
  if (upd) lines.push(upd);
  return lines.join(" ");
}

// ---- the server's npm libraries (install.mjs, lib/update.js) -----------------

// Is every library the lock file asks for in node_modules, at that version?
export function depsOk(serverDir, lockText = null) {
  let lock;
  try { lock = JSON.parse(lockText ?? fs.readFileSync(path.join(serverDir, "package-lock.json"), "utf8")); } catch { return true; } // nothing to compare with
  return Object.entries(lock.packages || {}).every(([where, p]) => {
    if (!where || p.dev || p.optional || p.devOptional || p.link) return true;
    try { return JSON.parse(fs.readFileSync(path.join(serverDir, where, "package.json"), "utf8")).version === p.version; } catch { return false; }
  });
}

// One fixed string through the shell: works for npm and for npm.cmd, which
// Node refuses to start without a shell. The folder is the cwd, so a path with
// spaces is never part of the line. --no-save: package-lock.json stays as
// released, or the next update would take it for the editor's own edit.
export const NPM_INSTALL = "npm install --omit=dev --no-save --no-audit --no-fund";

// The node that runs us first in PATH: an app started from the Dock or the
// Start menu often has a PATH without npm.
export function npmEnv(env = process.env, node = process.execPath) {
  const key = Object.keys(env).find((k) => k.toUpperCase() === "PATH") || "PATH";
  return { ...env, [key]: path.dirname(node) + path.delimiter + (env[key] || "") };
}

export function npmInstall(dir, { stdio = ["ignore", "pipe", "pipe"], timeout = 180_000, exec = execSync } = {}) {
  return String(exec(NPM_INSTALL, { cwd: dir, encoding: "utf8", stdio, timeout, windowsHide: true, env: npmEnv() }) || "").trim();
}
