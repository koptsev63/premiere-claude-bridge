// "Is Premiere waiting for a click?" Any modal window stops the ExtendScript
// thread: evalScript never answers, the bridge sees a timeout, and on the
// 8088 debug port the page still answers Runtime.evaluate (checked live
// 24.10.2026: `1+1` came back while a script sat in a modal).
//
// Premiere's own UI is not exposed to Accessibility (System Events lists no
// windows for the process, only AXLayoutArea elements), so the window title
// comes from the Quartz window list (CGWindowListCopyWindowInfo via python3):
// a modal dialog is an extra on-screen window with a title, next to the
// project window. Texts about a dialog are Russian (they name the buttons of
// the Russian UI); texts about the setup (Premiere not running, panel missing)
// are English: anybody installing the bridge gets them.
//
// The window list exists only on macOS. On Windows the check still says
// whether Premiere runs and whether scripts answer, but not which window waits.

import { execFile } from "node:child_process";
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { homedir } from "node:os";
import { inspectPanel, panelPaths } from "./panel-install.js";

export const PROCESS_NAMES = ["Adobe Premiere Pro 2026", "Adobe Premiere Pro 2025", "Adobe Premiere Pro"];
const BASELINE_NAME = "premiere-windows-baseline.json";
// Until 1.0 the file was in ~/.claude/state. It is still read there, unless
// PREMIERE_BRIDGE_HOME points somewhere else; it is written only to the bridge's own folder.
export function baselineFiles(env = process.env, home = homedir()) {
  const own = join(env.PREMIERE_BRIDGE_HOME || join(home, ".premiere-bridge"), BASELINE_NAME);
  return env.PREMIERE_BRIDGE_HOME ? [own] : [own, join(home, ".claude", "state", BASELINE_NAME)];
}

// What each known dialog wants. Button names are those of the Russian UI.
export const KNOWN_DIALOGS = [
  { match: /Создать эпизод|New Sequence/i, action: "«Отмена»: секвенцию создаст мост без диалога (createNewSequenceFromClips)", key: "escape" },
  { match: /Несоответствие медиаданных|Media Mismatch/i, action: "«Отмена»: иначе Premiere удалит видео-ссылки из секвенции", key: "escape" },
  { match: /Импорт файлов|Import Files|Импорт/i, action: "подождать: идёт импорт; если окно с кнопками - «Отмена»", key: "wait" },
  { match: /Сохранить|Save/i, action: "«Да» сохранить или «Нет»", key: null },
  { match: /Script Alert|Предупреждение сценария|Alert/i, action: "«OK»", key: "return" },
  { match: /Общие сведения|Link Media|Связать медиаданные/i, action: "«Отмена»", key: "escape" },
];

const PY_WINDOWS = `
import json, Quartz
wl = Quartz.CGWindowListCopyWindowInfo(Quartz.kCGWindowListOptionOnScreenOnly | Quartz.kCGWindowListExcludeDesktopElements, Quartz.kCGNullWindowID)
out = []
for w in wl:
    if 'Premiere' not in str(w.get('kCGWindowOwnerName', '')): continue
    b = w.get('kCGWindowBounds', {})
    out.append({"id": w.get('kCGWindowNumber'), "name": w.get('kCGWindowName') or "", "layer": w.get('kCGWindowLayer'),
                "w": int(b.get('Width', 0)), "h": int(b.get('Height', 0)), "x": int(b.get('X', 0)), "y": int(b.get('Y', 0))})
print(json.dumps(out, ensure_ascii=False))
`;

export function listPremiereWindows({ platform = process.platform } = {}) {
  if (platform !== "darwin") return Promise.resolve({ error: "the window list is available only on macOS", windows: [] });
  return new Promise((resolve) => {
    execFile("python3", ["-c", PY_WINDOWS], { timeout: 8000, encoding: "utf8" }, (e, stdout) => {
      if (e) return resolve({ error: e.message, windows: [] });
      try { resolve({ windows: JSON.parse(stdout) }); } catch (x) { resolve({ error: x.message, windows: [] }); }
    });
  });
}

// true | false | null (could not find out: that is not "not running").
export function premiereRunning({ platform = process.platform, exec = execFile } = {}) {
  return new Promise((resolve) => {
    if (platform === "win32") {
      exec("tasklist", ["/FO", "CSV", "/NH"], { encoding: "utf8", timeout: 8000, windowsHide: true, maxBuffer: 8 * 1024 * 1024 },
        (e, stdout) => resolve(e ? null : /^"Adobe Premiere Pro[^"]*\.exe"/im.test(stdout)));
    } else {
      // pgrep exits with 1 when it finds nothing; anything else is a failure of pgrep itself
      exec("pgrep", ["-f", "Adobe Premiere Pro"], { encoding: "utf8", timeout: 8000 }, (e, stdout) => resolve(e ? (e.code === 1 ? false : null) : stdout.trim().length > 0));
    }
  });
}

export function readBaseline(files = baselineFiles()) {
  const found = files.flatMap((f) => { try { return [JSON.parse(readFileSync(f, "utf8"))]; } catch { return []; } });
  return found.sort((a, b) => (b.t || 0) - (a.t || 0))[0] || null;
}

// Is the panel in the extensions folder at all? null: could not look.
function panelInstalled() {
  try { return inspectPanel(panelPaths()).installed; } catch { return null; }
}

// Remember the windows of a responsive Premiere, so a later check can tell
// which window is new. Cheap: called after a successful command.
export async function rememberBaseline(windows) {
  const list = windows || (await listPremiereWindows()).windows;
  const file = baselineFiles()[0];
  try {
    mkdirSync(join(file, ".."), { recursive: true });
    writeFileSync(file, JSON.stringify({ t: Date.now(), windows: list }));
  } catch {}
  return list;
}

// Pure: which windows look like a modal dialog, given a baseline.
// Without a baseline only titled windows count: Premiere's floating panels
// have no title, its dialogs do.
export function pickDialogs(windows, baseline) {
  const base = new Set((baseline || []).map((w) => w.id));
  const biggest = Math.max(0, ...windows.map((w) => w.w * w.h));
  return windows.filter((w) => {
    if (w.layer !== 0) return false;
    if (w.w * w.h === biggest && windows.length > 1) return false; // the project window
    if (base.has(w.id)) return false;
    if (!baseline && !w.name) return false;
    return true;
  });
}

export function describeDialog(title) {
  for (const d of KNOWN_DIALOGS) if (d.match.test(title || "")) return d;
  return null;
}

// The human message: setup problems first, in English, then the dialog, in Russian.
export function blockedMessage(diag) {
  if (diag.panelInstalled === false && !diag.portAlive) {
    return "The Claude Bridge panel is not installed in Premiere. Offer the editor to install it with pr_install_panel." + (diag.running === false ? " Premiere is not running either." : "");
  }
  if (diag.running === false) return "Premiere is not running. Open it, then Window > Extensions > Claude Bridge.";
  if (!diag.portAlive) {
    return (diag.running ? "Premiere is running, but the Claude Bridge panel does not answer on port 8088." : "The Claude Bridge panel does not answer on port 8088, and this computer did not say whether Premiere is running.") +
      " Open the panel in Premiere: Window > Extensions > Claude Bridge.";
  }
  if (!diag.blocked) return "Premiere отвечает.";
  const d = diag.dialogs || [];
  if (!d.length) {
    return "Premiere не отвечает на скрипты, а порт жив: скорее всего, открыто модальное окно (или идёт долгая операция). Окно не опознано: посмотрите на экран Premiere и закройте диалог.";
  }
  const lines = d.map((w) => {
    const known = describeDialog(w.name);
    const title = w.name ? `«${w.name}»` : `окно без заголовка ${w.w}x${w.h}`;
    return known ? `${title}: нажмите ${known.action}` : `${title}: закройте его («Отмена» или «OK»)`;
  });
  return "Premiere ждёт клика: " + lines.join("; ") + ".";
}

// Full check. `pingScript` runs a trivial ExtendScript with a short timeout
// and resolves true on answer; `pingPort` resolves true if the CEF page answers.
export async function diagnose({ pingPort, pingScript, timeoutMs = 4000, running = premiereRunning, installed = panelInstalled } = {}) {
  const diag = { running: await running(), panelInstalled: installed(), portAlive: false, scriptAnswers: false, blocked: false, dialogs: [], windows: [] };
  if (diag.running === false) return { ...diag, message: blockedMessage(diag) };
  diag.portAlive = pingPort ? await pingPort().catch(() => false) : false;
  if (diag.portAlive && pingScript) {
    diag.scriptAnswers = await Promise.race([
      pingScript().then(() => true).catch(() => false),
      new Promise((r) => setTimeout(() => r(false), timeoutMs)),
    ]);
  }
  diag.blocked = diag.portAlive && !diag.scriptAnswers;
  const wins = await listPremiereWindows();
  diag.windows = wins.windows;
  const baseline = readBaseline();
  if (diag.blocked) diag.dialogs = pickDialogs(wins.windows, baseline ? baseline.windows : null);
  else if (wins.windows.length && diag.scriptAnswers) await rememberBaseline(wins.windows);
  diag.message = blockedMessage(diag);
  return diag;
}
