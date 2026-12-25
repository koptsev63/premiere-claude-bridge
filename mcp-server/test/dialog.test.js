import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { baselineFiles, blockedMessage, describeDialog, diagnose, listPremiereWindows, pickDialogs, premiereRunning, readBaseline, rememberBaseline } from "../lib/dialog.js";

const main = { id: 1, name: "/Users/x/подкаст.prproj *", layer: 0, w: 1470, h: 839 };
const panel = { id: 2, name: "", layer: 0, w: 344, h: 286 };
const dlg = { id: 9, name: "Создать эпизод", layer: 0, w: 600, h: 500 };

test("pickDialogs: new titled window is a dialog; baseline windows and the project window are not", () => {
  assert.deepEqual(pickDialogs([main, panel, dlg], [main, panel]).map((w) => w.id), [9]);
  assert.deepEqual(pickDialogs([main, panel, dlg], null).map((w) => w.id), [9], "no baseline: untitled windows ignored");
  assert.deepEqual(pickDialogs([main, panel, { ...panel, id: 3 }], [main, panel]).map((w) => w.id), [3], "with a baseline a new untitled window counts");
  assert.deepEqual(pickDialogs([main, panel], [main, panel]), []);
});

test("known dialogs tell which button to press", () => {
  assert.match(describeDialog("Создать эпизод").action, /Отмена/);
  assert.match(describeDialog("Несоответствие медиаданных").action, /Отмена/);
  assert.equal(describeDialog("Something else"), null);
});

test("setup problems: not running, panel missing, panel closed and unknown are four different answers", () => {
  assert.match(blockedMessage({ running: false, panelInstalled: true }), /^Premiere is not running/);
  assert.match(blockedMessage({ running: true, panelInstalled: false }), /not installed.*pr_install_panel/);
  assert.match(blockedMessage({ running: false, panelInstalled: false }), /not installed.*not running either/);
  assert.match(blockedMessage({ running: true, portAlive: false }), /^Premiere is running, but .*Window > Extensions/);
  assert.doesNotMatch(blockedMessage({ running: null, portAlive: false }), /Premiere is (not )?running,|^Premiere is/);
});

test("a system that cannot list processes gives unknown, not \"not running\"", async () => {
  const exec = (error, out = "") => (cmd, args, o, cb) => cb(error, out);
  const win = (e, o) => premiereRunning({ platform: "win32", exec: exec(e, o) }), mac = (e, o) => premiereRunning({ platform: "darwin", exec: exec(e, o) });
  assert.equal(await win(null, '"System","4","Services","0","1,000 K"\r\n"Adobe Premiere Pro.exe","812","Console","1","2,000 K"\r\n'), true);
  assert.equal(await win(null, '"explorer.exe","8","Console","1","1 K"\r\n'), false);
  assert.equal(await win(new Error("blocked")), null);
  assert.equal(await mac(null, "812\n"), true);
  assert.equal(await mac(Object.assign(new Error("exit 1"), { code: 1 })), false);
  assert.equal(await mac(Object.assign(new Error("no pgrep"), { code: "ENOENT" })), null);
  assert.deepEqual((await listPremiereWindows({ platform: "win32" })).windows, []);
  const d = await diagnose({ running: async () => null, installed: () => true, pingPort: async () => true, pingScript: async () => true, timeoutMs: 500 });
  assert.equal(d.scriptAnswers, true, "unknown does not stop the check");
});

test("the windows baseline: the bridge's own folder, created when missing; the old place is still read", async () => {
  const home = mkdtempSync(join(tmpdir(), "dlg-"));
  try {
    const [own, old] = baselineFiles({}, home);
    assert.equal(own, join(home, ".premiere-bridge", "premiere-windows-baseline.json"));
    mkdirSync(dirname(old), { recursive: true });
    writeFileSync(old, JSON.stringify({ t: 1, windows: [main] }));
    assert.equal(readBaseline([own, old]).t, 1);
    const custom = join(home, "a", "b");
    assert.equal(baselineFiles({ PREMIERE_BRIDGE_HOME: custom }, home).length, 1);
    const before = process.env.PREMIERE_BRIDGE_HOME;
    process.env.PREMIERE_BRIDGE_HOME = custom;
    try { await rememberBaseline([panel]); } finally { if (before === undefined) delete process.env.PREMIERE_BRIDGE_HOME; else process.env.PREMIERE_BRIDGE_HOME = before; }
    assert.equal(JSON.parse(readFileSync(join(custom, "premiere-windows-baseline.json"), "utf8")).windows[0].id, 2);
  } finally { rmSync(home, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }); }
});

test("messages about a dialog are Russian and name the window", () => {
  assert.equal(blockedMessage({ running: true, portAlive: true, blocked: false }), "Premiere отвечает.");
  const m = blockedMessage({ running: true, portAlive: true, blocked: true, dialogs: [dlg] });
  assert.match(m, /ждёт клика/); assert.match(m, /«Создать эпизод»/); assert.match(m, /Отмена/);
  assert.match(blockedMessage({ running: true, portAlive: true, blocked: true, dialogs: [] }), /не опознано/);
});
