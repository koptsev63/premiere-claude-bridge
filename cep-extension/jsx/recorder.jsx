// recorder.jsx -- the headless recorder's only ExtendScript (0.9).
// It binds three Premiere events and forwards each as a CSXS event to
// recorder.html; it reads nothing itself. The timeline read is the bridge's
// time-bounded snapshot, sent from node (mcp-server/lib/recorder.js).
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

function __claudeRecorderBind() {
  try {
    if (!__claudeRecorderXO) __claudeRecorderXO = new ExternalObject("lib:PlugPlugExternalObject");
    app.bind("onProjectChanged", function () { __claudeRecorderFire("project"); });
    app.bind("onActiveSequenceChanged", function () { __claudeRecorderFire("activeSequence"); });
    app.bind("onActiveSequenceStructureChanged", function () { __claudeRecorderFire("structure"); });
    return "bound";
  } catch (err) {
    return "bind failed: " + err.toString();
  }
}

"recorder.jsx ready";
