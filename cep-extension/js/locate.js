// Shared by the panel (index.html) and the headless recorder (recorder.html),
// both running with CEP's Node enabled. Plain ES5 + require, no ES modules:
// CEP pages cannot import the bridge's ES modules, so they find a real node
// and the bridge folder and run mcp-server/recorder.js with it.
// Also loaded by the mcp-server tests (module.exports at the end).
(function (root) {
  "use strict";
  var fs = require("fs"), path = require("path"), os = require("os");

  var EVENT_TYPE = "com.koptsev.claude-bridge.recorder.changed";
  var ALIVE_MS = 150000; // status written within this = recorder alive (poll is 60 s)
  var FRESH_MS = 180000; // last look within this = green light

  function home() { return process.env.PREMIERE_BRIDGE_HOME || path.join(os.homedir(), ".premiere-bridge"); }

  function readJson(file) {
    try { return JSON.parse(fs.readFileSync(file, "utf8")); } catch (e) { return null; }
  }

  function readConfig(h) { return readJson(path.join(h || home(), "config.json")) || {}; }
  function readStatus(h) { return readJson(path.join(h || home(), "recorder-status.json")); }

  function isFile(p) { try { return fs.statSync(p).isFile(); } catch (e) { return false; } }

  // The mcp-server folder: config.json (written by server.js / `recorder.js config`),
  // else next to this extension when it is the symlinked cep-extension/ of a clone.
  function findBridge(extPath, cfg) {
    var tries = [];
    if (cfg && cfg.bridgePath) tries.push(cfg.bridgePath);
    if (extPath) {
      try { tries.push(path.join(path.dirname(fs.realpathSync(extPath)), "mcp-server")); } catch (e) {}
      tries.push(path.join(path.dirname(extPath), "mcp-server"));
    }
    for (var i = 0; i < tries.length; i++) if (isFile(path.join(tries[i], "recorder.js")) && isFile(path.join(tries[i], "lib", "recorder.js"))) return tries[i];
    return null;
  }

  // Where node.exe can be on Windows: the nodejs.org / winget installer, the
  // per-user installer, nvm-windows, Volta, Scoop, then every folder in PATH.
  function windowsNodes(env, h) {
    var w = path.win32, out = [], i, k, dirs;
    var add = function (base) { if (base) out.push(w.join.apply(w, arguments)); };
    add(env.ProgramW6432, "nodejs", "node.exe");
    add(env.ProgramFiles, "nodejs", "node.exe");
    add("C:\\Program Files", "nodejs", "node.exe");
    add(env["ProgramFiles(x86)"], "nodejs", "node.exe");
    add(env.LOCALAPPDATA, "Programs", "nodejs", "node.exe");
    add(env.NVM_SYMLINK, "node.exe");
    add(env.LOCALAPPDATA, "Volta", "bin", "node.exe");
    add(env.ProgramFiles, "Volta", "node.exe");
    add(env.SCOOP || w.join(h, "scoop"), "apps", "nodejs", "current", "node.exe");
    add(env.SCOOP || w.join(h, "scoop"), "apps", "nodejs-lts", "current", "node.exe");
    for (k in env) if (k.toUpperCase() === "PATH") {
      dirs = String(env[k]).split(";");
      for (i = 0; i < dirs.length; i++) add(dirs[i].replace(/^"|"$/g, ""), "node.exe");
    }
    return out;
  }

  // A node binary: from config.json, else the usual install places.
  function findNode(cfg) {
    var h = os.homedir(), tries = [];
    if (cfg && cfg.node) tries.push(cfg.node);
    if (process.platform === "win32") {
      tries = tries.concat(windowsNodes(process.env, h));
    } else {
      tries.push("/opt/homebrew/bin/node", "/usr/local/bin/node", path.join(h, ".local/bin/node"), path.join(h, ".volta/bin/node"), "/usr/bin/node");
    }
    for (var i = 0; i < tries.length; i++) if (isFile(tries[i])) return tries[i];
    return null;
  }

  function logLine(msg, h) {
    try {
      h = h || home();
      fs.mkdirSync(h, { recursive: true });
      var f = path.join(h, "recorder.log");
      try { if (fs.statSync(f).size > 512 * 1024) fs.renameSync(f, f + ".1"); } catch (e) {}
      fs.appendFileSync(f, new Date().toISOString() + " [cep] " + msg + "\n");
    } catch (e) {}
  }

  function isOff(h) { return fs.existsSync(path.join(h || home(), "recorder-off")); }

  function setOff(off, h) {
    h = h || home();
    var f = path.join(h, "recorder-off");
    try {
      fs.mkdirSync(h, { recursive: true });
      if (off) fs.writeFileSync(f, "recorder off since " + new Date().toISOString() + " (panel)\n");
      else if (fs.existsSync(f)) fs.unlinkSync(f);
    } catch (e) { logLine("toggle: " + e.message, h); }
    return isOff(h);
  }

  function hhmm(iso) {
    var d = new Date(iso);
    if (isNaN(d.getTime())) return "-";
    var p = function (n) { return (n < 10 ? "0" : "") + n; };
    return p(d.getHours()) + ":" + p(d.getMinutes());
  }

  // The recording light: green = recorder alive and it looked at the timeline in the last 3 min.
  function lightState(st, nowMs, off) {
    if (off) return { color: "grey", text: "Recorder off" + (st && st.lastLookAt ? " - last recorded " + hhmm(st.lastLookAt) : "") };
    if (!st) return { color: "grey", text: "Recorder not running" };
    var alive = !!st.aliveAt && nowMs - Date.parse(st.aliveAt) < Math.max(ALIVE_MS, 2.5 * (st.pollMs || 60000));
    var fresh = !!st.lastLookAt && nowMs - Date.parse(st.lastLookAt) < FRESH_MS;
    var last = st.lastLookAt ? "last recorded " + hhmm(st.lastLookAt) : "nothing recorded yet";
    if (alive && fresh) return { color: "green", text: "Recording - " + last };
    if (!alive) return { color: "grey", text: "Recorder not running - " + last };
    if (!st.project) return { color: "grey", text: "No saved project open - " + last };
    return { color: "grey", text: "Recorder waiting" + (st.lastError ? " (" + st.lastError.slice(0, 80) + ")" : "") + " - " + last };
  }

  var api = {
    EVENT_TYPE: EVENT_TYPE, home: home, readConfig: readConfig, readStatus: readStatus, findBridge: findBridge, findNode: findNode, windowsNodes: windowsNodes,
    logLine: logLine, isOff: isOff, setOff: setOff, hhmm: hhmm, lightState: lightState,
  };
  if (typeof module !== "undefined" && module && module.exports) module.exports = api;
  if (root) root.BridgeLocate = api;
})(typeof window !== "undefined" ? window : null);
