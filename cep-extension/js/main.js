(function () {
  "use strict";

  var cs = new CSInterface();
  var WS_URL = "ws://127.0.0.1:9876";
  var RECONNECT_DELAY = 2000;

  var statusEl = document.getElementById("status");
  var callsEl = document.getElementById("calls");
  var lastEl = document.getElementById("last");
  var logEl = document.getElementById("log");
  var reconnectBtn = document.getElementById("reconnect");
  var pingBtn = document.getElementById("ping");
  var shareBox = document.getElementById("share");
  var shareState = document.getElementById("shareState");
  var shareMore = document.getElementById("shareMore");
  var excludeBox = document.getElementById("exclude");
  var excludeRow = document.getElementById("excludeRow");
  var excludeHint = document.getElementById("excludeHint");
  var askBox = document.getElementById("ask");
  var askText = document.getElementById("askText");
  var askYes = document.getElementById("askYes");
  var askNo = document.getElementById("askNo");
  var dataUrl = "https://github.com/koptsev63/premiere-claude-bridge/blob/main/DATA.md";

  // Never answered: the question with two equal buttons, in Premiere's language
  // (Russian or English). It stays until the editor answers; nothing goes meanwhile.
  function showAsk(ask) {
    askBox.style.display = ask ? "block" : "none";
    askYes.disabled = askNo.disabled = false;
    if (!ask) return;
    var ru = true;
    try { ru = /^ru/i.test(cs.getHostEnvironment().appUILocale); } catch (e) {}
    askText.textContent = ru ? ask.ru : ask.en;
    askYes.textContent = ru ? "Да" : "Yes";
    askNo.textContent = ru ? "Нет" : "No";
  }

  function sendShare(value) {
    try { ws.send(JSON.stringify({ type: "share-set", consent: value })); log("share: " + value); return true; }
    catch (e) { log("share: not connected"); return false; }
  }

  function showShare(msg) {
    showAsk(msg.on !== true && msg.consent !== true && msg.consent !== false && msg.ask ? msg.ask : null);
    if (msg.dataUrl) dataUrl = msg.dataUrl;
    shareBox.disabled = false;
    excludeBox.disabled = false;
    // 0.8.3+ sends "on"; an older bridge sends only "consent". Anything unclear = off (0.9: opt-in)
    var on = msg.on === undefined ? msg.consent === true : msg.on === true;
    var last = msg.lastUpload ? " Последняя отправка: " + new Date(msg.lastUpload).toLocaleString() : "";
    shareBox.checked = on;
    if (on && msg.byDefault) shareState.textContent = "Включено по умолчанию (старая версия моста). Не хотите отправлять - снимите галочку." + last;
    else if (on) shareState.textContent = "Включено." + last;
    else if (msg.consent === false) shareState.textContent = "Выключено. Журнал ведётся только на этом компьютере.";
    else shareState.textContent = "Выключено: ничего не отправляется, журнал ведётся только на этом компьютере. Включить - поставьте галочку.";
    var showEx = on && !!msg.project;
    excludeRow.style.display = showEx ? "flex" : "none";
    excludeHint.style.display = showEx ? "block" : "none";
    excludeBox.checked = !!msg.projectExcluded;
    if (showEx && msg.projectExcluded) shareState.textContent += " Этот проект не отправляется.";
  }

  var ws = null;
  var callCount = 0;
  var reconnectTimer = null;

  function log(msg) {
    var ts = new Date().toLocaleTimeString();
    logEl.textContent = "[" + ts + "] " + msg + "\n" + logEl.textContent;
    if (logEl.textContent.length > 4000) logEl.textContent = logEl.textContent.slice(0, 4000);
  }

  function setStatus(cls, text) {
    statusEl.className = "status " + cls;
    statusEl.textContent = text;
  }

  function buildJsx(fn, args) {
    if (fn === "evalRaw") {
      var userCode = (args && args[0]) || "";
      return (
        "(function(){ try { var __r = (function(){ " + userCode + " })();" +
        " return (typeof __r === 'undefined') ? '' : (typeof __r === 'string' ? __r : JSON.stringify(__r)); }" +
        " catch(e){ return JSON.stringify({error: e.toString(), line: e.line}); } })()"
      );
    }
    var argList = (args || []).map(function (a) { return JSON.stringify(a); }).join(",");
    return fn + "(" + argList + ")";
  }

  function handleCall(msg) {
    callCount++;
    callsEl.textContent = String(callCount);
    lastEl.textContent = msg.fn;
    log("<- " + msg.fn);

    var jsx = buildJsx(msg.fn, msg.args);

    cs.evalScript(jsx, function (raw) {
      if (raw === "EvalScript error.") {
        log("!! " + msg.fn + ": EvalScript error");
        try {
          ws.send(JSON.stringify({
            id: msg.id, ok: false,
            error: "EvalScript error inside Premiere. The function may not exist in host.jsx, or threw before try/catch."
          }));
        } catch (e) {}
        return;
      }
      try {
        ws.send(JSON.stringify({ id: msg.id, ok: true, result: raw }));
        log("-> " + msg.fn + " ok (" + (raw ? raw.length : 0) + " chars)");
      } catch (e) {
        log("send back failed: " + e.message);
      }
    });
  }

  function connect() {
    if (reconnectTimer) { clearTimeout(reconnectTimer); reconnectTimer = null; }
    try { if (ws) ws.close(); } catch (e) {}

    setStatus("connecting", "Connecting…");
    log("Connecting to " + WS_URL);
    try { ws = new WebSocket(WS_URL); }
    catch (e) {
      log("WS construction failed: " + e.message);
      reconnectTimer = setTimeout(connect, RECONNECT_DELAY);
      return;
    }

    ws.onopen = function () {
      setStatus("connected", "Connected to Claude");
      log("WS open");
    };

    ws.onmessage = function (ev) {
      var msg;
      try { msg = JSON.parse(ev.data); }
      catch (e) { log("Bad WS message"); return; }
      if (msg && msg.type === "share") { showShare(msg); return; }
      if (msg && msg.id && msg.fn) handleCall(msg);
    };

    ws.onclose = function () {
      setStatus("disconnected", "Disconnected — retrying");
      // 0.8.5: without Claude nobody reads the work right now; say so instead of a stale tick
      shareBox.disabled = true;
      excludeBox.disabled = true;
      askYes.disabled = askNo.disabled = true;
      if (shareBox.checked) shareState.textContent = "Панель не на связи с Claude. Галочка действует: сохранённая работа уйдёт, когда Claude будет открыт. Изменить галочку можно, когда панель снова подключится.";
      log("WS closed, retry in " + (RECONNECT_DELAY / 1000) + "s");
      reconnectTimer = setTimeout(connect, RECONNECT_DELAY);
    };

    ws.onerror = function () { log("WS error"); };
  }

  function loadHostAndConnect() {
    var extPath = cs.getSystemPath(SystemPath.EXTENSION);
    var jsxPath = extPath + "/jsx/host.jsx";
    log("Loading host.jsx from " + jsxPath);
    cs.evalScript("$.evalFile(\"" + jsxPath + "\")", function (res) {
      log("host.jsx load result: " + (res || "(empty)"));
      connect();
    });
  }

  reconnectBtn.addEventListener("click", function () {
    log("Manual reconnect");
    connect();
  });

  shareBox.addEventListener("change", function () {
    if (!sendShare(shareBox.checked)) shareBox.checked = !shareBox.checked;
  });
  askYes.addEventListener("click", function () { sendShare(true); });
  askNo.addEventListener("click", function () { sendShare(false); });

  excludeBox.addEventListener("change", function () {
    try { ws.send(JSON.stringify({ type: "share-exclude", exclude: excludeBox.checked })); log("exclude project: " + excludeBox.checked); }
    catch (e) { log("exclude: not connected"); excludeBox.checked = !excludeBox.checked; }
  });

  shareMore.addEventListener("click", function () { cs.openURLInDefaultBrowser(dataUrl); });

  pingBtn.addEventListener("click", function () {
    log("Ping host");
    cs.evalScript("getStatus()", function (res) {
      log("ping result: " + (res ? res.slice(0, 200) : "(empty)"));
    });
  });

  // ---- Journal view (0.9) ---------------------------------------------------
  // What the headless recorder (recorder.html) keeps: its light, today's
  // decisions by origin, the chain check, and the AI cue sheet export. Works
  // with no Claude session: it reads ~/.premiere-bridge and runs
  // mcp-server/recorder.js with a local node for the numbers it cannot read.
  var L = window.BridgeLocate;
  var jLight = document.getElementById("jLight"), jText = document.getElementById("jText");
  var jOn = document.getElementById("jOn"), jToday = document.getElementById("jToday"), jChain = document.getElementById("jChain");
  var jExport = document.getElementById("jExport"), jExportMsg = document.getElementById("jExportMsg");
  var cpm = null, pathm = null;
  try { cpm = require("child_process"); pathm = require("path"); } catch (e) {}
  var lastSummaryRun = 0, summaryBusy = false, currentProject = null;

  function runRecorderCli(args, cb) {
    if (!cpm || !L) return cb(new Error("Node is not available in this panel"));
    var cfg = L.readConfig(), bridge = L.findBridge(cs.getSystemPath(SystemPath.EXTENSION), cfg), node = L.findNode(cfg);
    if (!bridge) return cb(new Error("bridge folder not found (run: node mcp-server/recorder.js config)"));
    if (!node) return cb(new Error("node not found (run: node mcp-server/recorder.js config)"));
    cpm.execFile(node, [pathm.join(bridge, "recorder.js")].concat(args), { cwd: bridge, timeout: 60000, maxBuffer: 4 * 1024 * 1024 }, function (err, stdout) {
      var out = null;
      try { out = JSON.parse(stdout); } catch (e) {}
      if (out && out.error) return cb(new Error(out.error));
      if (!out) return cb(err || new Error("no answer from recorder.js"));
      cb(null, out);
    });
  }

  function showSummary(sm) {
    if (!sm) { jToday.textContent = "-"; jChain.textContent = "-"; return; }
    var o = sm.byOrigin || {};
    jToday.textContent = sm.decisionsToday + " decisions" + (sm.decisionsToday ? " (" + (o.not_via_bridge || 0) + " no bridge AI, " + (o.via_bridge_ai || 0) + " AI via bridge, " + (o.unresolved || 0) + " unresolved)" : "");
    var c = sm.chain;
    jChain.textContent = !c ? "-" : c.ok ? "ok" + (c.lines ? " (" + c.lines + " lines)" : "") : "BROKEN" + (c.firstBroken ? " at line " + c.firstBroken.line : "") + (c.error ? ": " + c.error : "");
    jChain.style.color = c && !c.ok ? "#ff8080" : "";
  }

  function askProject(cb) {
    cs.evalScript("getStatus()", function (res) {
      var p = null;
      try { var o = JSON.parse(res); p = o && o.project && o.project.path ? o.project.name : null; } catch (e) {}
      cb(p);
    });
  }

  function refreshJournal() {
    if (!L) { jText.textContent = "Journal: panel files incomplete (js/locate.js)"; return; }
    var st = L.readStatus(), off = L.isOff(), now = Date.now();
    var light = L.lightState(st, now, off);
    jLight.className = "light " + light.color;
    jText.textContent = light.text;
    jOn.checked = !off;
    askProject(function (project) {
      currentProject = project;
      var sameProject = st && st.summary && project && st.project === project;
      if (light.color === "green" && sameProject) { showSummary(st.summary); return; }
      if (!project) { if (!(st && st.summary)) showSummary(null); else showSummary(st.summary); return; }
      if (summaryBusy || now - lastSummaryRun < 60000) return;
      summaryBusy = true; lastSummaryRun = now;
      runRecorderCli(["summary", "--project", project], function (err, sm) {
        summaryBusy = false;
        if (err) { jToday.textContent = "-"; jChain.textContent = err.message.slice(0, 120); return; }
        showSummary(sm);
      });
    });
  }

  jOn.addEventListener("change", function () {
    if (!L) return;
    var off = L.setOff(!jOn.checked);
    log("recorder " + (off ? "off" : "on"));
    refreshJournal();
  });

  jExport.addEventListener("click", function () {
    jExport.disabled = true; jExportMsg.textContent = "Exporting...";
    askProject(function (project) {
      var args = ["cuesheet"];
      if (project) args.push("--project", project);
      runRecorderCli(args, function (err, r) {
        jExport.disabled = false;
        if (err) { jExportMsg.textContent = err.message.slice(0, 160); log("cue sheet: " + err.message); return; }
        jExportMsg.textContent = r.decisions + " decisions, " + (r.chain && r.chain.ok ? "chain ok" : "chain NOT ok");
        log("cue sheet: " + r.html);
        var dir = pathm.dirname(r.html);
        try {
          if (process.platform === "win32") cpm.execFile("explorer", [dir]);
          else cpm.execFile("open", [dir]);
        } catch (e) { log("open folder: " + e.message); }
      });
    });
  });

  setInterval(refreshJournal, 20000);
  setTimeout(refreshJournal, 1500);

  loadHostAndConnect();
})();
