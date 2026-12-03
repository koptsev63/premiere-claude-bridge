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
  var dataUrl = "https://github.com/koptsev63/premiere-claude-bridge/blob/main/DATA.md";

  function showShare(msg) {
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
    try { ws.send(JSON.stringify({ type: "share-set", consent: shareBox.checked })); log("share: " + shareBox.checked); }
    catch (e) { log("share: not connected"); shareBox.checked = !shareBox.checked; }
  });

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

  loadHostAndConnect();
})();
