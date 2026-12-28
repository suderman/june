// One agent terminal on show: a WebSocket to the daemon's /terminal (see "Terminal streams" in docs/architecture.org).
// Its output feeds `screen` (a JuneTerminal TerminalScreen) and the screen's input goes back. Each attach starts a fresh
// emulator, since herdr-core sends a full first paint; a drop reconnects as resumed, so coming back in the background
// never takes the terminal's size. Stopping only detaches: the agent keeps running. The phone's TerminalStream.kt does
// the same.
import QtQuick
import QtWebSockets
import "terminal.mjs" as Terms

QtObject {
  id: stream

  // The daemon, as the desktop's connection has it (wss://june.kit/), and its token, read when needed.
  required property string url
  required property var token
  required property var screen
  // Which terminal: a herdr: session link, or a host and terminal.
  property string link: ""
  property string host: ""
  property string terminal: ""

  // "idle", "connecting", "attached", "dropped" (trying again) or "closed" (with `reason`).
  property string state: "idle"
  property string reason: ""
  property string agent: ""
  property string sessionLink: ""
  property string attachedHost: ""
  property string attachedTerminal: ""
  property bool focused: false

  property bool running: false
  property bool attached: false
  property bool automatic: false
  property int cols: 0
  property int rows: 0
  property int backoff: 1000
  property bool resumed: false
  // A person asked for this session, so the daemon may start it again if it has closed; kept until that is settled.
  property bool reopen: false
  // The daemon is starting it again.
  property bool reopening: false
  // What the daemon said as it ended the stream: {code, reason}, or {closed: reason} when the program ended.
  property var ending: null

  readonly property string address: url === "" ? "" : url.replace(/\/+$/, "") + "/terminal"

  function hex(c) { return "#" + [c.r, c.g, c.b].map(v => Math.round(v * 255).toString(16).padStart(2, "0")).join(""); }
  function text(value) { if (socket.status === WebSocket.Open) socket.sendTextMessage(JSON.stringify(value)); }

  // Attach at the screen's size; RESUMED after a drop, so the size is taken only once the user types or resizes.
  function start(resumed, asked) {
    running = true;
    if (asked) reopen = true;
    retry.stop();
    if (socket.active || !screen || screen.cols === 0 || address === "") return;
    screen.reset();
    cols = screen.cols;
    rows = screen.rows;
    stream.resumed = resumed === true;
    ending = null;
    reopening = false;
    state = "connecting";
    socket.url = address;
    socket.active = true;
  }

  // Detach; the agent keeps running.
  function stop() {
    cancelCopy();
    running = false;
    retry.stop();
    backoff = 1000;
    if (socket.active) {
      text({ op: "close" });
      socket.active = false;
    }
    attached = false;
    reopen = false;
    state = "idle";
  }

  function resize(c, r) {
    if (c === cols && r === rows) return;
    cols = c;
    rows = r;
    if (attached) text({ op: "resize", cols: c, rows: r });
    else if (running && !socket.active && !retry.running) start(false);
  }

  // Tell herdr-core whether this view holds focus; focusing takes the terminal's size back.
  function focus(on) {
    focused = on;
    if (attached) text({ op: "focus", on: on });
  }

  function send(bytes, auto) {
    if (!attached) return;
    const body = new Uint8Array(bytes);
    const frame = new Uint8Array(body.length + 1);
    frame[0] = auto && automatic ? 6 : 0;
    frame.set(body, 1);
    socket.sendBinaryMessage(frame.buffer);
  }

  function hello() {
    const message = {
      op: "hello", token: typeof token === "function" ? token() : token, protocol: 1,
      cols: cols, rows: rows, history: 2000, resumed: stream.resumed,
      display: { fg: hex(screen.foreground), bg: hex(screen.background), cursor: hex(screen.cursorColor), cell: [screen.cellWidth, screen.cellHeight] },
    };
    if (link !== "") { message.link = link; if (reopen) message.reopen = true; }
    else { message.host = host; message.terminal = terminal; }
    socket.sendTextMessage(JSON.stringify(message));
  }

  // Files sent with put, by id, each waiting on DONE(path, error).
  property var puts: ({})
  property int nextPut: 1
  // A file to lie beside the terminal on its machine (herdr-core's terminal.put); DONE hears where it landed or why not.
  function put(name, data, done) {
    if (!attached || socket.status !== WebSocket.Open) { done("", "not attached"); return; }
    const id = "p" + nextPut++;
    puts[id] = done;
    text({ op: "put", id: id, name: name, data: data });
  }

  // Ending the terminal's program and removing its pane (herdr-core's terminal.kill and terminal.rm); DONE hears ""
  // or why not. The daemon then closes the stream, which stays closed rather than trying again.
  property var killing: null
  function kill(done) {
    if (!attached || socket.status !== WebSocket.Open) { done("not attached"); return; }
    killing = done;
    text({ op: "kill" });
  }

  function received(m) {
    if (m.type === "killed") {
      const done = killing;
      killing = null;
      if (!m.error) ending = { closed: "pane closed" };
      if (done) done(m.error ?? "");
    } else if (m.type === "put") {
      const done = puts[m.id];
      delete puts[m.id];
      if (done) done(m.path ?? "", m.path ? "" : (m.error || "not sent"));
    } else if (m.type === "attached") {
      automatic = m.automaticInput === true;
      attached = true;
      reopen = false;
      backoff = 1000;
      agent = m.agent ?? "";
      attachedHost = m.host ?? "";
      attachedTerminal = m.terminal ?? "";
      sessionLink = m.session ? "herdr:" + attachedHost + "/" + agent + ":" + m.session : "";
      state = "attached";
      reason = "";
      if (focused) text({ op: "focus", on: true });
      // The screen may have changed size while attaching.
      if (screen.cols !== cols || screen.rows !== rows) { const c = screen.cols, r = screen.rows; cols = -1; resize(c, r); }
    } else if (m.type === "reopening") {
      reopening = true;
    } else if (m.type === "closed") {
      ending = { closed: m.reason ?? "" };
    } else if (m.type === "ended") {
      ending = { code: m.code, reason: m.reason ?? "" };
    }
  }

  // The socket went away: say why, and try again when it is worth it.
  function lost(error) {
    cancelCopy();
    attached = false;
    const waiting = puts;
    puts = ({});
    for (const id in waiting) waiting[id]("", "connection lost");
    if (killing) { const done = killing; killing = null; done("connection lost"); }
    const e = ending;
    ending = null;
    if (!running) return;
    if (e && e.code !== 4409) reopen = false;
    if (e && e.closed !== undefined) {
      running = false;
      state = "closed";
      reason = e.closed || "the program ended";
    } else if (e && e.code === 4409) {
      // The terminal is between programs (a kept terminal restarting); try again shortly.
      state = "dropped";
      reason = e.reason;
      retry.interval = 3000;
      retry.start();
    } else if (e && e.code) {
      running = false;
      state = "closed";
      reason = e.code === 4401 ? "June refused this desktop's token" : e.code === 4429 ? "too many terminals open" : e.reason || "closed";
    } else {
      state = "dropped";
      reason = error || "connection lost";
      retry.interval = backoff;
      backoff = Math.min(backoff * 2, 15000);
      retry.start();
    }
  }

  property WebSocket socket: WebSocket {
    active: false
    onStatusChanged: {
      if (status === WebSocket.Open) stream.hello();
      else if (status === WebSocket.Closed || status === WebSocket.Error) {
        const error = status === WebSocket.Error ? errorString : "";
        active = false;
        stream.lost(error);
      }
    }
    onTextMessageReceived: message => {
      let m = null;
      try { m = JSON.parse(message); } catch (e) { return; }
      stream.received(m);
    }
    onBinaryMessageReceived: message => {
      const view = new Uint8Array(message);
      if (view.length === 0 || view[0] !== 0) return;
      const out = message.slice(1);
      const events = stream.oscReader(view.subarray(1));
      stream.screen.feed(out);
      if (stream.copyReader) {
        const payload = stream.copyReader(view.subarray(1));
        if (payload !== null) {
          stream.cancelCopy();
          if (payload.length) stream.copyText(Qt.atob(payload.buffer).toString());
        }
      }
      stream.text({ op: "credit", bytes: out.byteLength });
      // After this frame is done with: leaving may close the page that holds this stream.
      for (const ev of events) {
        if (ev.kind === "leave") Qt.callLater(stream.leave);
        else if (ev.kind === "preview") Qt.callLater(() => stream.preview(ev.path, ev.host));
        else if (ev.kind === "evidence") Qt.callLater(() => stream.evidence(ev.line, ev.path));
      }
    }
  }

  // Mouse-tracking TUIs select their own text and send OSC 52 on release. Accept one
  // write after a drag or double-click. Never answer clipboard queries or replay old selections.
  signal copyText(string text)
  property var copyReader: null
  property Timer copyTimeout: Timer { interval: 1500; onTriggered: stream.cancelCopy() }
  function expectCopy() { copyReader = Terms.clipboardReader(); copyTimeout.restart(); }
  function cancelCopy() { copyReader = null; copyTimeout.stop(); }

  // Private OSC 6973 from June's terminal Emacs (org/links/june-links.el), which herdr-core passes on live and Ghostty
  // ignores: `leave` goes back to the task sheet; `preview;<path>` opens a media window in the upper taskbar.
  signal leave()
  signal preview(string path, string host)
  signal evidence(int line, string path)
  property var oscReader: Terms.juneOscReader()
  onRunningChanged: if (!running) oscReader = Terms.juneOscReader()

  property Timer retry: Timer {
    onTriggered: if (stream.running && !stream.socket.active) stream.start(true)
  }

  property Connections screenInput: Connections {
    target: stream.screen
    function onInput(bytes, automatic) { stream.send(bytes, automatic); }
    function onGridChanged() { if (stream.running) stream.resize(stream.screen.cols, stream.screen.rows); }
  }
}
