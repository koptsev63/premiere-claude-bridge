// recorder.jsx -- the headless recorder's only ExtendScript (0.9).
// It binds Premiere events and forwards each as a CSXS event to recorder.html;
// it reads nothing itself.
//   file mode (default): only onActiveSequenceChanged (a project opened, a tab
//     switched). node then asks for app.project.path, one property read; the
//     edit itself is read from the saved project files, outside Premiere.
//   live mode (opt-in): also onProjectChanged and onActiveSequenceStructureChanged;
//     node answers them with the time-bounded timeline read (mcp-server/lib/recorder.js).
// app.bind replaces an earlier bind of the same event in this ExtendScript
// engine; host.jsx binds none of these three.

var __claudeRecorderXO = __claudeRecorderXO || null;

function __claudeRecorderFire(kind) {
  try {
    var e = new CSXSEvent();
    e.type = "com.koptsev.claude-bridge.recorder.changed";
    e.data = kind;
    e.dispatch();
  } catch (err) {}
}

function __claudeRecorderBind(mode) {
  try {
    if (!__claudeRecorderXO) __claudeRecorderXO = new ExternalObject("lib:PlugPlugExternalObject");
    app.bind("onActiveSequenceChanged", function () { __claudeRecorderFire("activeSequence"); });
    if (mode === "live") {
      app.bind("onProjectChanged", function () { __claudeRecorderFire("project"); });
      app.bind("onActiveSequenceStructureChanged", function () { __claudeRecorderFire("structure"); });
    }
    return "bound";
  } catch (err) {
    return "bind failed: " + err.toString();
  }
}

"recorder.jsx ready";
