// The branches for Windows, checked with made-up answers of PowerShell so that
// they run on a Mac too. One test asks the real system.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { spawn, spawnSync } from "node:child_process";
import { join } from "node:path";
import { listBridgeProcesses, bridgeKind, psEnv } from "../lib/presence.js";
import { listBridgeServers } from "../lib/aiactions.js";

const L = createRequire(import.meta.url)("../../cep-extension/js/locate.js");
const NODE = '"C:\\Program Files\\nodejs\\node.exe"';
const T = Date.parse("2026-12-24T10:00:00Z");
const answer = (rows, seen = []) => async (cmd, args) => { seen.push([cmd, ...args]); return { stdout: "\uFEFF" + JSON.stringify(rows) + "\r\n" }; };

test("Windows: bridge processes from PowerShell, one look shared by calls that come together", async () => {
  const seen = [], exec = answer([
    { pid: 10, started: T, command: `${NODE} "C:\\Users\\Анна\\bridge\\mcp-server\\server.js"` },
    { pid: 11, started: T, command: `${NODE} C:\\b\\mcp-server\\pk.js info` },
    { pid: 12, started: T, command: `${NODE} C:\\b\\mcp-server\\recorder.js run` },
    { pid: 13, started: T, command: `${NODE} D:\\site\\server.js` },
  ], seen);
  const [all, servers] = await Promise.all([listBridgeProcesses({ exec, platform: "win32" }), listBridgeServers({ exec, platform: "win32" })]);
  assert.deepEqual(all, [{ pid: 10, started: T, kind: "server" }, { pid: 11, started: T, kind: "pk" }]);
  assert.deepEqual(servers, [{ pid: 10, started: T }]);
  assert.equal(seen.length, 1);
  assert.match(seen[0][0], /powershell\.exe$/);
  assert.ok(!seen[0].at(-1).includes('"'), "nothing to escape on the command line");
});

test("Windows: a hidden command line or a failed PowerShell is unknown, never \"no bridge\"", async () => {
  await assert.rejects(listBridgeProcesses({ exec: answer([{ pid: 1, started: T, command: null }]), platform: "win32" }), /hides its command line/);
  await assert.rejects(listBridgeProcesses({ exec: async () => { throw new Error("blocked by policy"); }, platform: "win32" }), /blocked/);
  await assert.rejects(listBridgeProcesses({ exec: async () => ({ stdout: "" }), platform: "win32" }), /no process list/);
  assert.deepEqual(await listBridgeProcesses({ exec: answer([]), platform: "win32" }), []);
});

test("a running bridge process is found on this system, for real", async () => {
  const child = spawn(process.execPath, ["-e", "setTimeout(() => {}, 60000)", join("x", "mcp-server", "server.js")], { stdio: "ignore" });
  try {
    await new Promise((ok) => child.once("spawn", ok));
    const me = (await listBridgeProcesses()).find((p) => p.pid === child.pid);
    assert.equal(me?.kind, "server");
    assert.ok(Math.abs(Date.now() - me.started) < 60_000);
  } finally { child.kill(); }
});

test("quoted paths count as a bridge process", () => {
  assert.equal(bridgeKind('node "C:\\x\\mcp-server\\server.js"'), "server");
  assert.equal(bridgeKind('node "C:\\x\\mcp-server\\myserver.js"'), null);
});

test("ps prints dates we can read on a Russian system too", { skip: process.platform === "win32" && "no ps on Windows" }, () => {
  const env = psEnv({ ...process.env, LC_ALL: "ru_RU.UTF-8" });
  assert.equal(env.LC_ALL, undefined);
  const r = spawnSync("ps", ["-o", "lstart=", "-p", String(process.pid)], { encoding: "utf8", env });
  assert.match(r.stdout.trim(), /^\w{3}\s+\w{3}\s+\d+\s+[\d:]+\s+\d{4}$/);
});

test("Windows: node is looked for in every usual place, then in PATH", () => {
  const found = L.windowsNodes({ ProgramFiles: "D:\\Programs", LOCALAPPDATA: "C:\\U\\Local", NVM_SYMLINK: "C:\\nvm\\nodejs", Path: 'C:\\x;"E:\\my node";' }, "C:\\U");
  for (const f of ["D:\\Programs\\nodejs\\node.exe", "C:\\Program Files\\nodejs\\node.exe", "C:\\U\\Local\\Programs\\nodejs\\node.exe", "C:\\nvm\\nodejs\\node.exe", "C:\\U\\Local\\Volta\\bin\\node.exe",
    "C:\\U\\scoop\\apps\\nodejs\\current\\node.exe", "C:\\x\\node.exe", "E:\\my node\\node.exe"]) assert.ok(found.includes(f), f);
  assert.ok(!found.includes("node.exe"), "an empty PATH entry is not the current folder");
});

test("the home folder is left out of an AI use record on Windows too", async () => {
  const { stripHome } = await import("../lib/declare.js");
  assert.equal(stripHome("C:\\Users\\Anna\\Films\\a.prproj", "C:\\Users\\Anna"), "~\\Films\\a.prproj");
  assert.equal(stripHome("/Users/anna/Films/a.prproj", "/Users/anna"), "~/Films/a.prproj");
});
