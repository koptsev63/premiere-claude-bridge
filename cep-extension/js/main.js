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

  var shareLabel = document.getElementById("shareLabel");
  var shareHint = document.getElementById("shareHint");
  var shareError = document.getElementById("shareError");
  var excludeLabel = document.getElementById("excludeLabel");

  // Share texts in Premiere's language: Russian or English.
  var RU = true;
  try { RU = /^ru/i.test(cs.getHostEnvironment().appUILocale); } catch (e) {}
  function T(ru, en) { return RU ? ru : en; }

  // This text names the mark "which edits AI made": that is what originNamed below stands for.
  shareLabel.textContent = T("Помогать обучать ассистента", "Help train the assistant");
  shareHint.textContent = T(
    "Если поставить галочку, мост будет отправлять своему автору схему монтажа, где все имена заменены кодами: разрезы, длины планов, темп, какие правки сделал ИИ через мост. Без видео, звука, имён файлов и проектов. Без галочки ничего не уходит с компьютера. Уходит только работа после включения. Снимете галочку - отправка остановится, всё отправленное удалится.",
    "If you tick this, the bridge will send its author an outline of your edit with every name replaced by a code: cuts, shot lengths, pace, which edits AI made through the bridge. No video, no audio, no file or project names. Without the tick nothing leaves this computer. Only work done after you turn it on is sent. Clear the tick and sending stops, and everything sent is deleted.");
  shareMore.textContent = T("Подробнее", "Details");
  excludeHint.textContent = T(
    "Для проектов под NDA. Пока галочка стоит, из этого проекта ничего не уйдёт. Сохраните его под новым именем - это новый проект, поставьте галочку снова.",
    "For projects under NDA. While this is ticked, nothing from this project is sent. Save it under a new name and it is a new project: tick this again.");

  var last = null;   // the last state the bridge sent: what is really set
  var wanted = null; // a click the bridge has not confirmed yet: { kind, value, project, lost }
  var wantedTimer = null;
  var CONFIRM_MS = 25000; // an older bridge answers a "no" only after the deletion request (up to 15 s)

  function showError(text) {
    shareError.textContent = text || "";
    shareError.style.display = text ? "block" : "none";
  }

  // The boxes always show what is set, never a click that was not kept.
  function showBoxes() {
    if (!last) return;
    // 0.8.3+ sends "on"; an older bridge sends only "consent". Anything unclear = off (0.9: opt-in)
    shareBox.checked = last.on === undefined ? last.consent === true : last.on === true;
    excludeBox.checked = !!last.projectExcluded;
  }

  function settle(failure) {
    wanted = null;
    clearTimeout(wantedTimer);
    showError(failure);
    if (failure) log("share: " + failure);
  }

  function notConfirmed() {
    if (!wanted) return;
    wanted.lost = true;
    showError(T("Не подтверждено: мост не ответил. Когда панель снова подключится, проверьте галочку.", "Not confirmed: the bridge did not answer. When the panel is connected again, check the box."));
  }

  // send() on a closing socket does not throw, the click would just be gone.
  function sendClick(msg, want) {
    showError(null);
    try {
      if (!ws || ws.readyState !== 1) throw new Error("not connected");
      ws.send(JSON.stringify(msg));
    } catch (e) {
      settle(T("Не сохранено: панель не на связи с Claude. Дождитесь подключения и нажмите ещё раз.", "Not saved: the panel is not connected to Claude. Wait until it connects and click again."));
      showBoxes();
      return;
    }
    log(msg.type + ": " + want.value);
    wanted = want;
    clearTimeout(wantedTimer);
    wantedTimer = setTimeout(notConfirmed, CONFIRM_MS);
  }

  function sendShare(value) {
    var msg = { type: "share-set", consent: value };
    if (value) msg.originNamed = true;
    sendClick(msg, { kind: "share", value: value });
  }

  // Did the bridge keep the click? 1.1 says so (saved, error); for an older one compare its state.
  function checkClick(msg) {
    if (msg.saved === true) { settle(null); return; }
    if (msg.saved === false) { settle(msg.error ? T(msg.error.ru, msg.error.en) : T("Не сохранено. Попробуйте ещё раз.", "Not saved. Try again.")); return; }
    if (!wanted || (msg.v >= 2 && !wanted.lost)) return; // not an answer to the click
    var on = msg.on === undefined ? msg.consent === true : msg.on === true;
    if (wanted.kind === "share") { settle(on === wanted.value ? null : T("Не сохранено. Попробуйте ещё раз.", "Not saved. Try again.")); return; }
    if (msg.project === wanted.project && !!msg.projectExcluded === wanted.value) { settle(null); return; }
    var name = wanted.project;
    settle(msg.project && msg.project !== name
      ? T("Не сохранено для проекта «" + name + "»: мост ответил про другой проект, «" + msg.project + "». Проверьте галочку в обоих.", "Not saved for the project \"" + name + "\": the bridge answered about another one, \"" + msg.project + "\". Check the box in both.")
      : T("Не сохранено для проекта «" + name + "». Попробуйте ещё раз.", "Not saved for the project \"" + name + "\". Try again."));
  }

  // Never answered: the question with two equal buttons. It stays until the
  // editor answers; nothing goes meanwhile.
  function showAsk(ask) {
    askBox.style.display = ask ? "block" : "none";
    askYes.disabled = askNo.disabled = false;
    if (!ask) return;
    askText.textContent = T(ask.ru, ask.en);
    askYes.textContent = T("Да", "Yes");
    askNo.textContent = T("Нет", "No");
  }

  function showShare(msg) {
    checkClick(msg);
    if (msg.dataUrl) dataUrl = msg.dataUrl;
    shareBox.disabled = false;
    excludeBox.disabled = false;
    if (msg.on === undefined && msg.consent === undefined) { showBoxes(); return; } // the bridge could not read its state
    last = msg;
    showBoxes();
    showAsk(msg.on !== true && msg.consent !== true && msg.consent !== false && msg.ask ? msg.ask : null);
    var on = shareBox.checked, text;
    if (on && msg.byDefault) text = T("Включено по умолчанию (старая версия моста). Не хотите отправлять - снимите галочку.", "On by default (an old version of the bridge). If you do not want to send, clear the tick.");
    else if (on) text = T("Включено.", "On.");
    else if (msg.stoppedText) text = T(msg.stoppedText.ru, msg.stoppedText.en);
    else if (msg.consent === false) text = T("Выключено. Журнал ведётся только на этом компьютере.", "Off. The journal is kept on this computer only.");
    else text = T("Выключено: ничего не отправляется, журнал ведётся только на этом компьютере. Включить - поставьте галочку.", "Off: nothing is sent, the journal is kept on this computer only. To turn it on, tick the box.");
    if (on && msg.lastUpload) text += " " + T("Последняя отправка: ", "Last sent: ") + new Date(msg.lastUpload).toLocaleString() + ".";
    if (msg.deletionPending && msg.deletionText) text += " " + T(msg.deletionText.ru, msg.deletionText.en);
    var showEx = on && !!msg.project;
    excludeRow.style.display = showEx ? "flex" : "none";
    excludeHint.style.display = showEx ? "block" : "none";
    if (showEx) excludeLabel.textContent = T("Не отправлять проект «" + msg.project + "»", "Don't send the project \"" + msg.project + "\"");
    if (showEx && msg.projectExcluded) text += " " + T("Этот проект не отправляется.", "This project is not sent.");
    shareState.textContent = text;
  }

  // Another project was opened, or the bridge could not name it last time: ask for the state again.
  var seenProject = null;
  function projectSeen(name) {
    if (!name || !last || last.on !== true || wanted || !ws || ws.readyState !== 1) return;
    if (name === seenProject && last.project) return;
    seenProject = name;
    try { ws.send(JSON.stringify({ type: "share-get" })); } catch (e) {}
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
      notConfirmed();
      if (shareBox.checked) shareState.textContent = T("Панель не на связи с Claude. Галочка действует: сохранённая работа уйдёт, когда Claude будет открыт. Изменить галочку можно, когда панель снова подключится.", "The panel is not connected to Claude. The tick stays in force: saved work goes when Claude is open. You can change it once the panel is connected again.");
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

  shareBox.addEventListener("change", function () { sendShare(shareBox.checked); });
  askYes.addEventListener("click", function () { sendShare(true); });
  askNo.addEventListener("click", function () { sendShare(false); });

  // The key of the project the panel names goes back with the click: another one may be open by now.
  excludeBox.addEventListener("change", function () {
    var project = last && last.project, value = excludeBox.checked;
    sendClick({ type: "share-exclude", exclude: value, project: project }, { kind: "exclude", value: value, project: project });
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
      projectSeen(project);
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
