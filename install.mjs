#!/usr/bin/env node
// One-step installer for premiere-claude-bridge (macOS, Windows).
// Needs only Node.js 20 or newer. Keep it in the bridge folder.
//   node install.mjs               install; run it again any time to repair or update
//   node install.mjs --dry-run     say every action, change nothing
//   node install.mjs --copy        copy the panel instead of linking it
//   node install.mjs --replace     also replace another copy of the bridge
//   node install.mjs --uninstall   remove the panel and the Claude Code entry
//   --home DIR [--appdata DIR]     sandbox (tests): DIR is the home folder, the
//                                  panel setting is left alone, any system goes
import { spawn, spawnSync } from "node:child_process";
import * as fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import * as P from "./mcp-server/lib/panel-install.js";

const MIN_NODE = 20;
const RELEASES = `${P.REPO_URL}/releases/latest`;

// Every path the installer uses. Pure: a test can ask for win32 on a Mac.
export function layout({ platform, home, appdata, root, sandbox = false, env = {} }) {
  if (!sandbox && platform !== "darwin" && platform !== "win32") throw new Error("Premiere runs only on macOS and Windows.");
  const p = platform === "win32" ? path.win32 : path.posix;
  const serverDir = p.join(root, "mcp-server");
  const panel = P.panelPaths({ platform, home, appdata, source: p.join(root, "cep-extension"), env: sandbox ? {} : env });
  return { ...panel, sandbox: sandbox || panel.sandbox, serverDir, server: p.join(serverDir, "server.js"), recorder: p.join(serverDir, "recorder.js") };
}

// What will be done, as a list. Pure.
// info:   what P.inspectPanel found; libraries: true if node_modules is complete
// claude: the claude command or null; entry: null | "ours" | "other" | "broken"
export function buildPlan({ L, node, home, copy = false, replace = false, uninstall = false, stamp, version, info, debug = null, libraries = false, claude, entry }) {
  const p = L.platform === "win32" ? path.win32 : path.posix;
  const steps = [];
  const add = (kind, say, more = {}) => steps.push({ do: kind, say, ...more });
  const undo = P.debugCommand(L.platform, "undo").join(" ");
  const removeEntry = { cmd: [claude, "mcp", "remove", "--scope", "user", "premiere"] };

  if (uninstall) {
    if (info.state === "ours" || info.state === "broken") add("unlink", `Remove the panel link ${L.panel}`, { path: L.panel });
    else if (info.state === "folder") add("move", `Move the panel folder to ${P.backupPath(L, stamp)}`, { from: L.panel, to: P.backupPath(L, stamp) });
    else if (info.state === "link") add("note", `Leave ${L.panel}: it is a link to another copy of the bridge, ${info.target}`);
    else if (info.state === "elsewhere") add("note", `Leave ${info.at}: this installer did not put it there. Move it out of the extensions folder by hand`);
    else add("note", "The panel is not installed");
    if (entry === "ours" && claude) add("run", "Remove the bridge from Claude Code", removeEntry);
    else if (entry === "ours") add("note", 'Delete the "premiere" entry under "mcpServers" in .claude.json by hand (no claude command found)');
    else if (entry) add("note", 'Leave the "premiere" entry in Claude Code: it points to another copy');
    add("note", `Your journal in ${L.bridgeHome} is kept. So is the setting that lets Premiere load unsigned panels, other panels may need it. To undo it: ${undo}`);
    return steps;
  }

  if (libraries) add("note", "The server's libraries are already in place");
  else add("npm", `Download the server's libraries (npm install in ${L.serverDir})`, { cwd: L.serverDir });

  const panel = P.panelDecision(info, L, { copy, replace, stamp, version });
  if (panel.action === "place") add("panel", panel.say, { copy });
  else if (panel.action === "keep") add("note", panel.say);
  else add("note", `ATTENTION: ${panel.say}.${info.state === "elsewhere" ? "" : " To switch, run this again with --replace"}`);

  const write = P.debugCommand(L.platform, "write");
  if (L.sandbox) add("note", `Sandbox: the panel setting is left alone (would run: ${write.join(" ")})`);
  else if (debug === true) add("note", "Premiere is already allowed to load unsigned panels");
  else add("debug", `Allow Premiere to load unsigned panels (applies to every CEP ${P.CSXS} panel; to undo: ${undo})`, { show: write });

  if (panel.action === "respect") add("note", "The settings that tell the panel where its bridge is are left as they are too");
  else add("run", "Tell the panel where the bridge and Node.js are", { cmd: [node, L.recorder, "config"] });

  const register = { cmd: [claude, "mcp", "add", "--scope", "user", "premiere", "--", node, L.server] };
  if (entry === "ours") add("note", "Claude Code already has this bridge");
  else if (entry === "other" && !(replace && claude)) add("note", 'ATTENTION: Claude Code already has a "premiere" entry for something else. It is left as it is, so Claude is NOT connected to this copy. To switch, run this again with --replace');
  else if (claude) {
    if (entry) add("run", entry === "broken" ? "Remove the old entry from Claude Code: its folder no longer exists" : 'Remove the other "premiere" entry from Claude Code', removeEntry);
    add("run", "Add the bridge to Claude Code, for all projects", register);
  } else add("note", "ATTENTION: no claude command found, so Claude is NOT connected yet. Do one of these:\n" +
    `     Claude Desktop app: download the .mcpb file from ${RELEASES} and double-click it.\n` +
    `     Claude Code: install it from https://claude.com/claude-code and run this again, or add this under "mcpServers" in ${p.join(home, ".claude.json")}:\n` +
    `       "premiere": ${JSON.stringify({ command: node, args: [L.server] })}`);
  add("check", "Self check: start the server on a spare port and list its tools");
  return steps;
}

// claude.cmd needs cmd.exe; quote each part for it.
export const winLine = (cmd) => cmd.map((a) => (/^[\w.:\\/-]+$/.test(a) ? a : `"${a}"`)).join(" ");

// ---- everything below touches the machine -----------------------------------
// native first: it returns the real letter case, and Windows paths differ in it
const real = (f) => { try { return fs.realpathSync.native(f); } catch { try { return fs.realpathSync(f); } catch { return null; } } };

function run(cmd, opts = {}) {
  const o = { encoding: "utf8", windowsHide: true, ...opts };
  const r = process.platform === "win32" && /\.cmd$/i.test(cmd[0]) ? spawnSync(winLine(cmd), { ...o, shell: true }) : spawnSync(cmd[0], cmd.slice(1), o);
  if (r.error) throw r.error;
  if (r.status !== 0) throw new Error((r.stderr || r.stdout || `exit code ${r.status}`).trim().slice(-800));
  return r.stdout || "";
}

function claudeEntry(L, home, env) {
  for (const f of [env.CLAUDE_CONFIG_DIR && path.join(env.CLAUDE_CONFIG_DIR, ".claude.json"), path.join(home, ".claude.json")]) {
    if (!f || !fs.existsSync(f)) continue;
    let e;
    try { e = JSON.parse(fs.readFileSync(f, "utf8")).mcpServers?.premiere; } catch (x) { throw new Error(`${f} is not readable: ${x.message}`); }
    if (!e) return null;
    const file = (e.args || []).find((a) => /server\.js$/.test(a));
    if (file && real(file) && real(file) === real(L.server)) return "ours";
    return file && path.isAbsolute(file) && !fs.existsSync(file) ? "broken" : "other";
  }
  return null;
}

function findClaude(home) {
  const win = process.platform === "win32";
  const names = win ? ["claude.exe", "claude.cmd"] : ["claude"];
  const dirs = [...(process.env.PATH || "").split(path.delimiter), path.join(home, ".local", "bin"), ...(win ? [path.join(process.env.APPDATA || home, "npm")] : ["/opt/homebrew/bin", "/usr/local/bin"])];
  for (const d of dirs) for (const n of names) if (d && fs.existsSync(path.join(d, n))) return path.join(d, n);
  return null;
}

function premiereWarning() {
  const dir = process.platform === "win32" ? path.join(process.env.ProgramFiles || "C:\\Program Files", "Adobe") : "/Applications";
  let years = [];
  try { years = fs.readdirSync(dir).map((n) => /^Adobe Premiere Pro.*?(20\d\d)/.exec(n)?.[1]).filter(Boolean).map(Number); } catch {}
  if (!years.length) return `Premiere Pro was not found in ${dir}. The panel needs Premiere Pro 2025 or newer.`;
  return Math.max(...years) < 2025 ? `Found Premiere Pro ${Math.max(...years)}. The panel needs 2025 or newer and will not appear in it.` : null;
}

const freePort = () => new Promise((ok, no) => {
  const s = net.createServer().once("error", no).listen(0, "127.0.0.1", () => { const { port } = s.address(); s.close(() => ok(port)); });
});

// A real MCP handshake, with every folder the server uses pointed at a temporary one.
async function selfCheck(L, info) {
  const at = info.state === "elsewhere" ? info.at : L.panel;
  if (!P.readManifest(at)) throw new Error(`the panel is not readable at ${at}`);
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "bridge-check-"));
  const env = { ...process.env, PREMIERE_BRIDGE_PORT: String(await freePort()), PREMIERE_BRIDGE_HOME: tmp, PREMIERE_JOURNAL_DIR: tmp, PREMIERE_PREFS_DIR: tmp, RESOLVE_PREFS_DIR: tmp, PREMIERE_CEP_DIR: L.extensions, PREMIERE_SHARE_URL: "http://127.0.0.1:9", PREMIERE_BRIDGE_AUTO_UPDATE: "0" };
  const child = spawn(process.execPath, [L.server], { env, stdio: ["pipe", "pipe", "pipe"], windowsHide: true });
  const closed = new Promise((ok) => child.once("close", ok));
  const send = (o) => child.stdin.write(JSON.stringify({ jsonrpc: "2.0", ...o }) + "\n");
  let timer;
  try {
    return await new Promise((ok, no) => {
      let out = "", err = "";
      timer = setTimeout(() => no(new Error("the server did not answer in 30 s")), 30_000);
      child.on("error", no);
      child.stdin.on("error", () => {});
      child.on("exit", (code) => no(new Error(`the server stopped (code ${code}): ${err.slice(-500)}`)));
      child.stderr.on("data", (d) => { err += d; });
      child.stdout.setEncoding("utf8").on("data", (d) => {
        out += d;
        for (let i; (i = out.indexOf("\n")) >= 0; out = out.slice(i + 1)) {
          let m;
          try { m = JSON.parse(out.slice(0, i)); } catch { return no(new Error(`unexpected answer from the server: ${out.slice(0, 200)}`)); }
          if (m.id === 1) { send({ method: "notifications/initialized" }); send({ id: 2, method: "tools/list" }); }
          if (m.id === 2) m.result?.tools?.length ? ok(m.result.tools.length) : no(new Error("the server listed no tools"));
        }
      });
      send({ id: 1, method: "initialize", params: { protocolVersion: "2024-11-05", capabilities: {}, clientInfo: { name: "install", version: "1" } } });
    });
  } finally { clearTimeout(timer); child.kill(); await closed; fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5 }); }
}

function options(argv) {
  const known = ["--dry-run", "--copy", "--replace", "--uninstall", "--home", "--appdata"];
  const opt = {};
  for (let i = 0; i < argv.length; i++) {
    if (!known.includes(argv[i])) throw new Error(`Unknown option ${argv[i]}. Known: ${known.join(", ")}`);
    if (argv[i] === "--home" || argv[i] === "--appdata") {
      if (!argv[i + 1] || argv[i + 1].startsWith("--")) throw new Error(`${argv[i]} needs a folder`);
      opt[argv[i].slice(2)] = path.resolve(argv[++i]);
    } else opt[argv[i].slice(2)] = true;
  }
  if (opt.appdata && !opt.home) throw new Error("--appdata needs --home");
  return opt;
}

async function main(argv) {
  const opt = options(argv);
  if (Number(process.versions.node.split(".")[0]) < MIN_NODE) throw new Error(`Node.js ${process.versions.node} is too old. Install the LTS version from https://nodejs.org, open a new terminal window and run this again.`);

  const sandbox = !!opt.home, home = opt.home || os.homedir(), root = path.dirname(fileURLToPath(import.meta.url));
  const L = layout({ platform: process.platform, home, root, sandbox, appdata: opt.appdata, env: process.env });
  for (const f of [L.source, L.server]) if (!fs.existsSync(f)) throw new Error(`${f} is missing. Keep install.mjs in the bridge folder and run it from there.`);
  const env = { ...process.env, DISABLE_AUTOUPDATER: "1", ...(sandbox ? { HOME: home, USERPROFILE: home, CLAUDE_CONFIG_DIR: path.join(home, ".claude"), PREMIERE_BRIDGE_HOME: L.bridgeHome } : {}) };
  const version = JSON.parse(fs.readFileSync(path.join(L.serverDir, "package.json"), "utf8")).version;
  // Homebrew's own path changes with each upgrade; keep its stable link.
  const node = ["/opt/homebrew/bin/node", "/usr/local/bin/node"].find((n) => real(n) === real(process.execPath)) || process.execPath;
  const info = P.inspectPanel(L, { version }), stamp = P.newStamp();
  const steps = buildPlan({ L, node, home, copy: opt.copy, replace: opt.replace, uninstall: opt.uninstall, stamp, version, info, debug: P.readDebug(L),
    libraries: fs.existsSync(path.join(L.serverDir, "node_modules")) && P.depsOk(L.serverDir), claude: findClaude(home), entry: claudeEntry(L, home, env) });

  if (opt["dry-run"]) console.log("DRY RUN: nothing will be changed.\n");
  const warn = opt.uninstall || sandbox ? null : premiereWarning();
  if (warn) console.log(`ATTENTION: ${warn}\n`);
  for (const [i, s] of steps.entries()) {
    console.log(`${i + 1}. ${s.say}`);
    if (s.cmd || s.show) console.log(`   ${winLine(s.cmd || s.show)}`);
    if (opt["dry-run"]) continue;
    if (s.do === "npm") {
      try { P.npmInstall(s.cwd, { stdio: "inherit", timeout: 15 * 60_000 }); }
      catch { throw new Error("npm install failed. Check the internet connection and run this again."); }
    }
    if (s.do === "run") run(s.cmd, { env });
    if (s.do === "debug") P.writeDebug(L);
    if (s.do === "move") P.move(s.from, s.to);
    if (s.do === "unlink") P.removeLink(s.path);
    if (s.do === "panel") {
      const r = P.placePanel(L, { copy: s.copy, version, stamp });
      if (r.how === "copy" && !s.copy) console.log("   A link was not possible here, so the panel was copied. After each update of the bridge run this installer again.");
    }
    if (s.do === "check") console.log(`   OK: the server answers with ${await selfCheck(L, info)} tools and the panel is in place.`);
  }
  if (opt["dry-run"]) return console.log("\nNothing was changed.");
  console.log(opt.uninstall ? "\nDone. Restart Premiere and Claude." : `
Done here. Now, by hand:
1. Quit Premiere completely and open it again.
2. Quit Claude, open it and start a NEW chat. Keep it open while you edit.
3. In Premiere open Window > Extensions > ${info.menu} and wait for the green "Connected to Claude".
Keep this folder where it is: ${root}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(real(process.argv[1]) || process.argv[1]).href) {
  main(process.argv.slice(2)).catch((e) => {
    const busy = ["EPERM", "EBUSY", "EACCES"].includes(e.code) ? "\nQuit Premiere and run this again." : "";
    console.error(`\nSTOPPED: ${e.message}${busy}`);
    process.exitCode = 1;
  });
}
