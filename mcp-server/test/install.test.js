// install.mjs, lib/panel-install.js, pr_install_panel, server.js --check.
// Nothing here touches the real Adobe folder, registry, defaults or Claude config.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { spawnSync, spawn } from "node:child_process";
import http from "node:http";
import * as fs from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { buildPlan, layout, winLine } from "../../install.mjs";
import * as P from "../lib/panel-install.js";

const REPO = fileURLToPath(new URL("../../", import.meta.url));
const SERVER = join(REPO, "mcp-server", "server.js");
const base = fs.realpathSync(fs.mkdtempSync(join(tmpdir(), "install тест ")));
after(() => fs.rmSync(base, { recursive: true, force: true, maxRetries: 5 }));
let n = 0;
const fresh = () => { const d = join(base, String(++n)); fs.mkdirSync(d); return d; };
const LINK = process.platform === "win32" ? "junction" : "dir";

// ---- the plan (pure, both systems) -------------------------------------------

const HOME = "C:\\Users\\Анна Ivanova";
const W = (over = {}) => {
  const { state = "none", platform = "win32", sandbox, uninstall, ...rest } = over;
  const L = layout({ platform, home: HOME, appdata: "D:\\Roam", root: `${HOME}\\premiere-claude-bridge`, sandbox });
  return { L, home: HOME, node: "C:\\Program Files\\nodejs\\node.exe", stamp: "S", version: "1.1.0", claude: "C:\\npm\\claude.cmd", entry: null, uninstall,
    info: { state, installed: state !== "none", at: L.panel, target: "X:\\other", menu: "Claude Bridge" }, ...rest };
};
const kinds = (s) => s.map((x) => x.do).join(",");

test("win32 paths honour APPDATA and fall back to AppData\\Roaming", () => {
  assert.equal(W().L.panel, "D:\\Roam\\Adobe\\CEP\\extensions\\com.koptsev.claude-bridge");
  assert.equal(layout({ platform: "win32", home: HOME, root: "C:\\b" }).extensions, `${HOME}\\AppData\\Roaming\\Adobe\\CEP\\extensions`);
});

test("win32 fresh install: registry on CSXS.12, absolute node, no mixed slashes", () => {
  const a = W(), s = buildPlan(a);
  assert.equal(kinds(s), "npm,panel,debug,run,run,check");
  assert.deepEqual(s[2].show, ["reg", "add", "HKCU\\Software\\Adobe\\CSXS.12", "/v", "PlayerDebugMode", "/t", "REG_SZ", "/d", "1", "/f"]);
  assert.deepEqual(s[4].cmd, ["C:\\npm\\claude.cmd", "mcp", "add", "--scope", "user", "premiere", "--", a.node, `${HOME}\\premiere-claude-bridge\\mcp-server\\server.js`]);
  assert.ok(!JSON.stringify(s).includes("/mcp-server"));
  assert.equal(winLine(["C:\\npm\\claude.cmd", "--", a.node]), 'C:\\npm\\claude.cmd -- "C:\\Program Files\\nodejs\\node.exe"');
});

test("nothing left to do is said, not repeated", () => {
  assert.equal(kinds(buildPlan(W({ state: "ours", libraries: true, debug: true, entry: "ours" }))), "note,note,note,run,note,check");
});

test("a panel folder is backed up outside CEP and announced", () => {
  const s = buildPlan(W({ state: "folder" }));
  assert.match(s[1].say, /already exists. Move it to the backup/);
  assert.ok(!P.backupPath(W().L, "S").includes("\\CEP\\"));
});

test("another copy's link and Claude entry are left alone, unless --replace", () => {
  const s = buildPlan(W({ state: "link", entry: "other" }));
  assert.equal(kinds(s), "npm,note,debug,note,note,check");
  assert.match(s[1].say, /ATTENTION.*X:\\other.*--replace/);
  assert.match(s[4].say, /left as it is/);
  assert.equal(kinds(buildPlan(W({ state: "link", entry: "other", replace: true }))), "npm,panel,debug,run,run,run,check");
  assert.equal(kinds(buildPlan(W({ state: "elsewhere", replace: true }))).split(",")[1], "note", "a copy in another place is never touched");
  assert.equal(kinds(buildPlan(W({ entry: "broken" }))), "npm,panel,debug,run,run,run,check", "an entry for a deleted folder is replaced");
});

test("no claude command: said aloud, with both ways out", () => {
  assert.match(buildPlan(W({ claude: null })).at(-2).say, /NOT connected yet[\s\S]*mcpb/);
});

test("a sandbox never writes the panel setting; Linux only in a sandbox", () => {
  for (const platform of ["win32", "darwin", "linux"]) assert.ok(!buildPlan(W({ platform, sandbox: true })).some((s) => s.do === "debug"));
  assert.throws(() => layout({ platform: "linux", home: "/h", root: "/r" }), /only on macOS and Windows/);
});

test("uninstall: ours removed, a folder moved, another copy left", () => {
  assert.equal(kinds(buildPlan(W({ uninstall: true, state: "ours", entry: "ours" }))), "unlink,run,note");
  assert.equal(kinds(buildPlan(W({ uninstall: true, state: "folder" }))), "move,note");
  assert.equal(kinds(buildPlan(W({ uninstall: true, state: "link", entry: "other" }))), "note,note,note");
});

// ---- the real installer in a sandbox -----------------------------------------

function installer(home, ...args) {
  const env = { ...process.env, PATH: dirname(process.execPath) };
  for (const k of Object.keys(env)) if (k !== "PATH" && k.toUpperCase() === "PATH") delete env[k];
  // A fake claude is found first, so a real one next to node is never started.
  if (process.platform !== "win32") {
    const bin = join(home, "bin");
    fs.mkdirSync(bin, { recursive: true });
    fs.writeFileSync(join(bin, "claude"), `#!/bin/sh\necho "$CLAUDE_CONFIG_DIR|$*" >> "${join(home, "claude-calls")}"\n`, { mode: 0o755 });
    env.PATH = bin + ":" + env.PATH + ":/usr/bin:/bin";
  }
  const r = spawnSync(process.execPath, [join(REPO, "install.mjs"), "--home", home, "--appdata", join(home, "AppData", "Roaming"), ...args], { encoding: "utf8", env, timeout: 120_000 });
  return { code: r.status, out: r.stdout + r.stderr };
}
const panelIn = (home) => process.platform === "win32" ? join(home, "AppData", "Roaming", "Adobe", "CEP", "extensions", P.ID) : join(home, "Library", "Application Support", "Adobe", "CEP", "extensions", P.ID);

test("install.mjs: dry run changes nothing; install links the panel and shakes hands; a second run is calm; uninstall removes", { skip: process.platform === "win32" && "on Windows a real claude.cmd cannot be shadowed safely; the workflow runs install.mjs there" }, () => {
  const home = fresh();
  let r = installer(home, "--dry-run");
  assert.equal(r.code, 0, r.out);
  assert.ok(!fs.existsSync(join(home, "Library")));
  r = installer(home);
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /answers with \d\d tools/);
  assert.match(r.out, /Window > Extensions > Claude Bridge/);
  assert.equal(fs.realpathSync(panelIn(home)), fs.realpathSync(join(REPO, "cep-extension")));
  assert.equal(JSON.parse(fs.readFileSync(join(home, ".premiere-bridge", "config.json"), "utf8")).bridgePath, join(REPO, "mcp-server"));
  const calls = fs.readFileSync(join(home, "claude-calls"), "utf8");
  assert.match(calls, /mcp add --scope user premiere -- .*server\.js/);
  assert.ok(calls.startsWith(join(home, ".claude") + "|"), "claude is pointed at the sandbox");
  r = installer(home);
  assert.match(r.out, /already in place/);
  r = installer(home, "--uninstall");
  assert.equal(r.code, 0, r.out);
  assert.ok(!fs.existsSync(panelIn(home)));
  assert.ok(fs.existsSync(join(REPO, "cep-extension", "index.html")), "only the link goes");
});

test("install.mjs: another copy's link stays until --replace; --copy backs a folder up", { skip: process.platform === "win32" && "see above" }, () => {
  const home = fresh(), other = join(home, "other"), panel = panelIn(home);
  P.copyTree(join(REPO, "cep-extension"), other);
  fs.mkdirSync(dirname(panel), { recursive: true });
  fs.symlinkSync(other, panel, LINK);
  assert.match(installer(home).out, /ATTENTION: A panel is already installed/);
  assert.equal(fs.realpathSync(panel), other);
  installer(home, "--replace");
  assert.equal(fs.realpathSync(panel), fs.realpathSync(join(REPO, "cep-extension")));
  assert.ok(fs.existsSync(join(other, "index.html")));
  installer(home, "--copy");
  assert.ok(!fs.lstatSync(panel).isSymbolicLink());
  fs.writeFileSync(join(panel, "mine.txt"), "x");
  installer(home);
  const [b] = fs.readdirSync(join(home, ".premiere-bridge", "panel-backups"));
  assert.ok(fs.existsSync(join(home, ".premiere-bridge", "panel-backups", b, "mine.txt")));
});

test("install.mjs: a mistyped option stops before anything", () => {
  const r = spawnSync(process.execPath, [join(REPO, "install.mjs"), "--unistall"], { encoding: "utf8" });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /Unknown option --unistall/);
});

// ---- pr_install_panel --------------------------------------------------------

// A Claude Desktop bundle: the panel inside the server folder.
function bundle() {
  const home = fresh(), dir = join(home, "bundle"), cep = join(home, "cep");
  P.copyTree(join(REPO, "cep-extension"), join(dir, "cep-extension"));
  const src = P.sourcePanel(dir);
  assert.equal(src.kind, "bundle");
  // PREMIERE_CEP_DIR marks a sandbox; here the setting is tested too, with a fake runner.
  const L = { ...P.panelPaths({ platform: "darwin", home, env: { PREMIERE_CEP_DIR: cep }, source: src.dir }), sandbox: false };
  const cmds = [];
  let value = null;
  const run = (cmd) => { cmds.push(cmd.join(" ")); if (cmd[1] === "write") value = cmd.at(-1); return { status: value ? 0 : 1, out: value || "", err: "" }; };
  let stamp = 0;
  const call = (args = {}, version = "1.1.0") => P.installPanelTool(args, { L, kind: "bundle", version, run, stamp: String(++stamp) });
  return { home, dir, L, cmds, call };
}

test("pr_install_panel: the first call only describes; confirm copies and sets PlayerDebugMode", () => {
  const { L, cmds, call } = bundle();
  let r = call();
  assert.equal(r.changed, false);
  assert.equal(r.willChange.length, 2);
  assert.ok(r.willChange[0].includes(L.panel));
  assert.match(r.willChange[1], /defaults write com\.adobe\.CSXS\.12 PlayerDebugMode 1/);
  assert.ok(!fs.existsSync(L.panel) && !cmds.some((c) => c.includes("write")));
  r = call({ confirm: true });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.ok(!fs.lstatSync(L.panel).isSymbolicLink(), "a copy: Claude Desktop replaces the bundle folder");
  assert.match(r.next.join(" "), /Window > Extensions > Claude Bridge/);
  r = call({ confirm: true });
  assert.equal(r.changed, false);
  assert.deepEqual(fs.readdirSync(L.bridgeHome), [], "no leftovers");
});

test("pr_install_panel: a newer bundled panel is noticed and offered, the old one is backed up", () => {
  const { dir, L, call } = bundle();
  call({ confirm: true });
  assert.equal(P.panelUpdateNote(P.inspectPanel(L, { version: "1.1.0" }), "1.1.0"), null);
  fs.appendFileSync(join(dir, "cep-extension", "index.html"), "<!-- new -->");
  const info = P.inspectPanel(L, { version: "1.2.0" });
  assert.equal(info.compared, "older");
  assert.match(P.panelUpdateNote(info, "1.2.0"), /1\.1\.0.*1\.2\.0.*pr_install_panel/);
  assert.match(call({}, "1.2.0").willChange[0], /backup/);
  const r = call({ confirm: true }, "1.2.0");
  assert.ok(fs.existsSync(join(r.backup, "index.html")));
  assert.ok(!r.backup.startsWith(L.extensions));
  assert.match(fs.readFileSync(join(L.panel, "index.html"), "utf8"), /<!-- new -->/);
  // and back: an older bridge does not push its older panel over a newer one
  fs.appendFileSync(join(dir, "cep-extension", "index.html"), "<!-- old -->");
  assert.equal(call({ confirm: true }, "1.1.0").changed, false);
});

test("pr_install_panel: a foreign folder is backed up, a link and a copy in another place are left alone", () => {
  const { home, L, call } = bundle();
  fs.mkdirSync(L.panel, { recursive: true });
  fs.writeFileSync(join(L.panel, "mine.txt"), "x");
  const r = call({ confirm: true });
  assert.equal(fs.readFileSync(join(r.backup, "mine.txt"), "utf8"), "x");
  fs.rmSync(L.panel, { recursive: true });
  const checkout = join(home, "checkout");
  P.copyTree(L.source, checkout);
  fs.symlinkSync(checkout, L.panel, LINK);
  const kept = call({ confirm: true });
  assert.equal(kept.changed, false);
  assert.match(kept.notes[0], /link to another copy/);
  assert.equal(fs.realpathSync(L.panel), checkout);
  assert.equal(call({ confirm: true, replace: true }).changed, true);
  assert.ok(fs.existsSync(join(checkout, "index.html")));
  fs.renameSync(L.panel, join(L.extensions, "cep-extension"));
  const other = call({ confirm: true, replace: true });
  assert.equal(other.changed, false);
  assert.match(other.notes[0], /another place/);
});

test("a failed install puts the previous panel back", () => {
  const { home, L } = bundle();
  fs.mkdirSync(L.panel, { recursive: true });
  fs.writeFileSync(join(L.panel, "mine.txt"), "x");
  const empty = join(home, "empty");
  fs.mkdirSync(empty);
  assert.throws(() => P.placePanel({ ...L, source: empty }, { copy: true, version: "1" }), /not readable/);
  assert.equal(fs.readFileSync(join(L.panel, "mine.txt"), "utf8"), "x");
});

test("PlayerDebugMode is read the way each system prints it", () => {
  assert.equal(P.parseDebug("darwin", "1\n"), true);
  assert.equal(P.parseDebug("darwin", "0\n"), false);
  assert.equal(P.parseDebug("win32", "\r\nHKEY_CURRENT_USER\\Software\\Adobe\\CSXS.12\r\n    PlayerDebugMode    REG_SZ    1\r\n\r\n"), true);
  assert.equal(P.parseDebug("win32", "    PlayerDebugMode    REG_DWORD    0x1\r\n"), true);
  assert.equal(P.parseDebug("win32", "    PlayerDebugMode    REG_SZ    0\r\n"), false);
});

test("npm runs as one fixed line, with node's own folder first in PATH", () => {
  let seen;
  P.npmInstall("C:\\a b", { exec: (line, o) => { seen = { line, o }; return ""; } });
  assert.match(seen.line, /^npm install [-a-z= ]+$/);
  assert.equal(seen.o.cwd, "C:\\a b");
  assert.ok(P.npmEnv({ Path: "x" }, join("n", "node")).Path.startsWith("n"));
});

// ---- the server ---------------------------------------------------------------

const serverEnv = (home, port, cep) => ({ ...process.env, PREMIERE_BRIDGE_PORT: String(port), PREMIERE_BRIDGE_PANEL_WAIT_MS: "200", PREMIERE_BRIDGE_HOME: join(home, "bridge"), PREMIERE_JOURNAL_DIR: join(home, "journal"),
  PREMIERE_PREFS_DIR: join(home, "empty"), RESOLVE_PREFS_DIR: join(home, "empty"), PREMIERE_SHARE_URL: "http://127.0.0.1:9", PREMIERE_BRIDGE_AUTO_UPDATE: "0", PREMIERE_CEP_DIR: cep });
const spare = () => new Promise((ok) => { const s = http.createServer().listen(0, "127.0.0.1", () => { const { port } = s.address(); s.close(() => ok(port)); }); });
const checkRun = (env) => new Promise((ok) => {
  const c = spawn(process.execPath, [SERVER, "--check"], { env, stdio: ["pipe", "pipe", "pipe"] }); // stdin stays open: it must still exit
  let out = "";
  c.stdout.on("data", (d) => { out += d; }); c.stderr.on("data", (d) => { out += d; });
  const t = setTimeout(() => c.kill(), 20_000);
  c.on("close", (code) => { clearTimeout(t); ok({ code, out }); });
});

test("server.js --check: says what is ready, writes nothing, exits", async () => {
  const home = fresh(), cep = join(home, "cep"), port = await spare();
  let r = await checkRun(serverEnv(home, port, cep));
  assert.equal(r.code, 1, r.out);
  assert.match(r.out, /Node: +\d+\./); assert.match(r.out, /Panel: +NOT installed/); assert.match(r.out, new RegExp(`Port: +${port} free`)); assert.match(r.out, /Sharing the journal: off/); assert.match(r.out, /install\.mjs/);
  assert.deepEqual(fs.readdirSync(home), [], "nothing written");
  fs.mkdirSync(cep);
  fs.symlinkSync(join(REPO, "cep-extension"), join(cep, P.ID), LINK);
  const busy = http.createServer((q, s) => s.end("hello")).listen(port, "127.0.0.1");
  await new Promise((ok) => busy.once("listening", ok));
  r = await checkRun(serverEnv(home, port, cep));
  assert.match(r.out, /used by ANOTHER program/);
  await new Promise((ok) => { busy.close(ok); busy.closeAllConnections(); });
  r = await checkRun(serverEnv(home, port, cep));
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /Panel: +installed/);
});

test("no panel connected: not installed and not open are different errors; the tool installs in a clone by link", async () => {
  const home = fresh(), cep = join(home, "cep");
  const client = new Client({ name: "install-test", version: "0" });
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [SERVER], env: serverEnv(home, await spare(), cep), stderr: "ignore" }));
  try {
    const call = async (name, args = {}) => (await client.callTool({ name, arguments: args })).content[0].text;
    assert.match(await call("pr_get_playhead"), /NOT INSTALLED.*pr_install_panel.*install\.mjs/s);
    assert.match(await call("pr_install_panel"), /willChange/);
    assert.ok(!fs.existsSync(cep));
    assert.equal(JSON.parse(await call("pr_install_panel", { confirm: true })).changed, true);
    assert.ok(fs.lstatSync(join(cep, P.ID)).isSymbolicLink());
    const text = await call("pr_get_playhead");
    assert.match(text, /installed .* but not open/); assert.doesNotMatch(text, /NOT INSTALLED/);
  } finally { await client.close(); }
});

test("the bundle's tool list matches the server", () => {
  const names = [...fs.readFileSync(SERVER, "utf8").matchAll(/^tool\(\s*"(pr_[a-z_]+)"/gm)].map((m) => m[1]).sort();
  assert.deepEqual(JSON.parse(fs.readFileSync(join(REPO, "mcpb", "manifest.json"), "utf8")).tools.map((t) => t.name).sort(), names);
});
