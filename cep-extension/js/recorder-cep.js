// The headless recorder's CEP side (0.9): no UI, no dialogs. It forwards
// Premiere's events to `node mcp-server/recorder.js run` and runs the
// ExtendScript that process asks for. All logic lives in node
// (mcp-server/lib/recorder.js); errors go to ~/.premiere-bridge/recorder.log.
// File mode (default): one event (active sequence changed) and, from node,
// only the app.project.path question. Live mode (config.json opt-in): the
// change events and the timeline read.
(function () {
  "use strict";
  var cs = new CSInterface();
  var L = window.BridgeLocate;
  var cp = require("child_process"), path = require("path");

  var child = null, buf = "", restarts = 0, lastMissing = "";
  var RETRY_MS = [5000, 30000, 120000, 600000];

  function send(o) {
    if (!child || !child.stdin || child.stdin.destroyed) return;
    try { child.stdin.write(JSON.stringify(o) + "\n"); } catch (e) {}
  }

  function onLine(line) {
    var m;
    try { m = JSON.parse(line); } catch (e) { return; }
    if (!m || m.type !== "eval" || typeof m.code !== "string") return;
    cs.evalScript(m.code, function (raw) { send({ type: "result", id: m.id, raw: raw }); });
  }

  function retryLater() {
    var wait = RETRY_MS[Math.min(restarts, RETRY_MS.length - 1)];
    restarts++;
    setTimeout(startChild, wait);
  }

  function startChild() {
    var cfg = L.readConfig();
    var ext = cs.getSystemPath(SystemPath.EXTENSION);
    var bridge = L.findBridge(ext, cfg), node = L.findNode(cfg);
    if (!bridge || !node) {
      var what = (!bridge ? "bridge folder (mcp-server) not found" : "") + (!bridge && !node ? "; " : "") + (!node ? "node not found" : "") +
        ". Run `node mcp-server/recorder.js config` once, or start a Claude session with the bridge.";
      if (what !== lastMissing) L.logLine("recorder not started: " + what);
      lastMissing = what;
      retryLater();
      return;
    }
    lastMissing = "";
    try {
      child = cp.spawn(node, [path.join(bridge, "recorder.js"), "run"], { cwd: bridge, stdio: ["pipe", "pipe", "pipe"], windowsHide: true });
    } catch (e) {
      L.logLine("spawn failed: " + e.message);
      child = null;
      retryLater();
      return;
    }
    var started = Date.now();
    child.stdout.on("data", function (d) {
      buf += d.toString("utf8");
      var i;
      while ((i = buf.indexOf("\n")) >= 0) { var line = buf.slice(0, i); buf = buf.slice(i + 1); if (line) onLine(line); }
    });
    child.stderr.on("data", function (d) { L.logLine("node: " + d.toString("utf8").slice(0, 500).replace(/\s+$/, "")); });
    child.on("error", function (e) { L.logLine("node process error: " + e.message); });
    child.on("exit", function (code, sig) {
      L.logLine("node process ended (code " + code + (sig ? ", signal " + sig : "") + ")");
      child = null; buf = "";
      if (Date.now() - started > 600000) restarts = 0; // it ran a while: start again soon
      retryLater();
    });
  }

  // Premiere's events -> node (which debounces them).
  cs.addEventListener(L.EVENT_TYPE, function (ev) { send({ type: "changed", kind: (ev && ev.data) || "change" }); });

  var cfg0 = L.readConfig();
  var mode = cfg0 && cfg0.recorder && cfg0.recorder.mode === "live" ? "live" : "file";
  var jsx = cs.getSystemPath(SystemPath.EXTENSION) + "/jsx/recorder.jsx";
  cs.evalScript("$.evalFile(" + JSON.stringify(jsx) + ")", function () {
    cs.evalScript("__claudeRecorderBind(" + JSON.stringify(mode) + ")", function (res) {
      if (res !== "bound") L.logLine("event bind: " + res + (mode === "live" ? " (the 60 s poll still records)" : " (saves are still recorded; the project is found from them)"));
    });
  });

  window.addEventListener("unload", function () { try { if (child) child.stdin.end(); } catch (e) {} });
  startChild();
})();
