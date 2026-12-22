package net.suderman.june

import android.content.Context
import android.net.ConnectivityManager
import android.net.Network
import android.os.Handler
import android.os.Looper
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import okio.ByteString
import okio.ByteString.Companion.toByteString
import org.json.JSONArray
import org.json.JSONObject
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit

/** Which agent terminal to show: a herdr: session link, or a host and terminal address. */
data class TerminalTarget(val host: String, val terminal: String = "", val link: String = "") {
    val key get() = link.ifEmpty { "$host/$terminal" }

    companion object {
        fun of(link: String): TerminalTarget? =
            Regex("""^herdr:([a-z0-9-]+)/[a-z]+:(?:[0-9a-f-]{36}|ses_[0-9A-Za-z]{20,40})(?:@[A-Za-z0-9:]+)?$""").find(link)?.let { TerminalTarget(it.groupValues[1], link = link) }
    }
}

/**
 * One agent terminal on show: a WebSocket to the daemon's /terminal (see "Terminal streams" in docs/architecture.org),
 * whose output feeds VIEW and whose keys go back. A new attach starts a fresh emulator, since herdr-core sends a full
 * first paint; a drop reconnects as resumed, so a phone coming back in the background never takes the terminal's size.
 * Closing it only detaches: the agent keeps running.
 */
class TerminalStream(
    private val context: Context,
    val target: TerminalTarget,
    private val view: TerminalView,
    private val onState: (State) -> Unit,
) {
    sealed interface State {
        /** REOPENING: the session had closed, and the daemon is starting it again. */
        data class Connecting(val reopening: Boolean = false) : State
        data class Attached(val host: String, val terminal: String, val agent: String) : State
        data class Closed(val reason: String) : State
        data class Dropped(val reason: String) : State
    }

    private val main = Handler(Looper.getMainLooper())
    private val feeder = Executors.newSingleThreadExecutor()
    private var socket: WebSocket? = null
    private var attached = false
    private var automatic = false
    private var running = false
    private var focused = false
    // A person asked for this session, so the daemon may start it again if it has closed; kept until that is settled.
    private var reopen = false
    private var cols = 0
    private var rows = 0
    private var backoffMs = 1_000L
    private var retryTask: Runnable? = null
    private var netCallback: ConnectivityManager.NetworkCallback? = null
    // Files sent with put, by request id, until the daemon says where each landed. Main thread only.
    private val puts = HashMap<String, (String?, String?) -> Unit>()
    private var nextPut = 0
    private var onKilled: ((String?) -> Unit)? = null

    init {
        view.onInput = { bytes, auto -> send(bytes, auto) }
    }

    private fun cancelRetry() {
        retryTask?.let { main.removeCallbacks(it) }
        retryTask = null
    }

    private fun watchNetwork() {
        if (netCallback != null) return
        val cm = context.getSystemService(ConnectivityManager::class.java) ?: return
        val cb = object : ConnectivityManager.NetworkCallback() {
            override fun onAvailable(network: Network) {
                main.post {
                    if (running && socket == null && retryTask != null) {
                        cancelRetry()
                        backoffMs = 1_000L
                        start(resumed = true)
                    }
                }
            }
        }
        if (runCatching { cm.registerDefaultNetworkCallback(cb) }.isSuccess) netCallback = cb
    }

    private fun unwatchNetwork() {
        val cb = netCallback ?: return
        netCallback = null
        runCatching { context.getSystemService(ConnectivityManager::class.java)?.unregisterNetworkCallback(cb) }
    }

    private fun scheduleReconnect(delayMs: Long) {
        cancelRetry()
        val task = Runnable {
            retryTask = null
            if (running && socket == null) start(resumed = true)
        }
        retryTask = task
        main.postDelayed(task, delayMs)
    }

    /** Attach at the view's size; RESUMED after a drop, so the size is taken only once the user types or resizes. */
    fun start(resumed: Boolean = false, asked: Boolean = false) {
        running = true
        if (asked) reopen = true
        cancelRetry()
        watchNetwork()
        if (socket != null || view.cols == 0) return
        val pairing = Pairing.load(context) ?: return onState(State.Closed("June is not paired"))
        feeder.execute { oscScanner.reset() }
        view.reset()
        cols = view.cols
        rows = view.rows
        val hello = JSONObject().put("op", "hello").put("token", pairing.token).put("protocol", 1)
            .put("cols", cols).put("rows", rows).put("history", 2000).put("resumed", resumed)
            .put("display", JSONObject().put("fg", hex(view.foreground)).put("bg", hex(view.background)).put("cursor", hex(view.cursorColor))
                .put("cell", JSONArray().put(view.cellWidth).put(view.cellHeight)))
        if (target.link.isNotEmpty()) hello.put("link", target.link).apply { if (reopen) put("reopen", true) } else hello.put("host", target.host).put("terminal", target.terminal)
        onState(State.Connecting())
        val url = pairing.url.trimEnd('/') + "/terminal"
        socket = client.newWebSocket(Request.Builder().url(url).build(), object : WebSocketListener() {
            override fun onOpen(webSocket: WebSocket, response: Response) {
                webSocket.send(hello.toString())
            }

            override fun onMessage(webSocket: WebSocket, text: String) {
                val m = runCatching { JSONObject(text) }.getOrNull() ?: return
                when (m.optString("type")) {
                    "attached" -> {
                        automatic = m.optBoolean("automaticInput")
                        attached = true
                        main.post {
                            if (socket !== webSocket) return@post
                            reopen = false
                            backoffMs = 1_000L
                            onState(State.Attached(m.optString("host"), m.optString("terminal"), m.optString("agent")))
                            if (focused) webSocket.send(JSONObject().put("op", "focus").put("on", true).toString())
                            // The view may have changed size while attaching.
                            if (view.cols != cols || view.rows != rows) resize(view.cols, view.rows)
                        }
                    }
                    "reopening" -> main.post { if (socket === webSocket) onState(State.Connecting(reopening = true)) }
                    "closed" -> main.post {
                        if (socket !== webSocket) return@post
                        running = false
                        cancelRetry()
                        unwatchNetwork()
                        onState(State.Closed(m.optString("reason")))
                    }
                    "put" -> main.post {
                        val path = m.optString("path").takeIf { it.isNotEmpty() }
                        puts.remove(m.optString("id"))?.invoke(path, if (path == null) m.optString("error", "not sent") else null)
                    }
                    "killed" -> main.post {
                        val cb = onKilled
                        onKilled = null
                        val err = m.optString("error").takeIf { it.isNotEmpty() }
                        if (err == null) {
                            running = false
                            cancelRetry()
                            unwatchNetwork()
                        }
                        cb?.invoke(err)
                    }
                }
            }

            override fun onMessage(webSocket: WebSocket, bytes: ByteString) {
                val data = bytes.toByteArray()
                if (data.isEmpty() || data[0].toInt() != 0) return
                feeder.execute {
                    if (socket !== webSocket) return@execute
                    val out = data.copyOfRange(1, data.size)
                    val events = oscScanner.feed(out)
                    for (ev in events) when (ev) {
                        is OscEvent.Leave -> main.post { if (socket === webSocket) onLeave?.invoke() }
                        is OscEvent.Preview -> main.post { if (socket === webSocket) onPreview?.invoke(ev.path, ev.host) }
                        is OscEvent.Evidence -> main.post { if (socket === webSocket) onEvidence?.invoke(ev.line, ev.path) }
                    }
                    val replies = view.feed(out)
                    if (replies.isNotEmpty()) send(replies, true)
                    webSocket.send(JSONObject().put("op", "credit").put("bytes", out.size).toString())
                }
            }

            override fun onClosing(webSocket: WebSocket, code: Int, reason: String) {
                webSocket.close(1000, null)
                main.post {
                    if (socket !== webSocket) return@post
                    socket = null
                    attached = false
                    failPuts()
                    // 4409: the terminal is between programs (a kept terminal restarting); try again shortly.
                    if (code == 4409 && running) {
                        onState(State.Dropped(reason))
                        scheduleReconnect(3_000L)
                    } else {
                        running = false
                        reopen = false
                        cancelRetry()
                        unwatchNetwork()
                        if (code != 1000 || reason != "closed by client") {
                            onState(State.Closed(when (code) {
                                4401 -> "June refused this phone's token"
                                4404 -> reason.ifEmpty { "not found" }
                                4429 -> "too many terminals open"
                                else -> reason.ifEmpty { "closed" }
                            }))
                        }
                    }
                }
            }

            override fun onFailure(webSocket: WebSocket, t: Throwable, response: Response?) {
                main.post {
                    if (socket !== webSocket) return@post
                    socket = null
                    attached = false
                    failPuts()
                    if (!running) return@post
                    onState(State.Dropped(t.message ?: "connection lost"))
                    val wait = backoffMs
                    backoffMs = (backoffMs * 2).coerceAtMost(15_000L)
                    scheduleReconnect(wait)
                }
            }
        })
    }

    /** Tell herdr-core whether this phone view currently holds focus. */
    fun focus(on: Boolean) {
        focused = on
        if (attached) socket?.send(JSONObject().put("op", "focus").put("on", on).toString())
    }

    /**
     * Send a file to lie beside the terminal on its machine (herdr-core's terminal.put); DONE hears, on the main thread,
     * the path it landed at or why it did not.
     */
    fun put(drop: Drop, done: (path: String?, error: String?) -> Unit) {
        val s = socket
        if (!attached || s == null) return done(null, "not attached")
        val id = "p${nextPut++}"
        puts[id] = done
        Thread {
            val data = android.util.Base64.encodeToString(drop.bytes, android.util.Base64.NO_WRAP)
            if (!s.send(JSONObject().put("op", "put").put("id", id).put("name", drop.name).put("data", data).toString()))
                main.post { puts.remove(id)?.invoke(null, "connection lost") }
        }.start()
    }

    /** End the terminal's program and remove the pane on its host (terminal.kill + terminal.rm). */
    fun kill(done: (error: String?) -> Unit) {
        val s = socket
        if (!attached || s == null) return done("not attached")
        onKilled = done
        if (!s.send(JSONObject().put("op", "kill").toString())) {
            onKilled = null
            done("connection lost")
        }
    }

    private fun failPuts() {
        val waiting = puts.values.toList()
        puts.clear()
        waiting.forEach { it(null, "connection lost") }
        val k = onKilled
        onKilled = null
        k?.invoke("connection lost")
    }

    /** Detach; the agent keeps running. */
    fun stop() {
        running = false
        focused = false
        attached = false
        reopen = false
        backoffMs = 1_000L
        cancelRetry()
        unwatchNetwork()
        failPuts()
        socket?.let { s ->
            socket = null
            runCatching { s.send(JSONObject().put("op", "close").toString()) }
            s.close(1000, "away")
        }
    }

    fun release() {
        stop()
        feeder.shutdown()
    }

    fun resize(cols: Int, rows: Int) {
        if (cols == this.cols && rows == this.rows) return
        this.cols = cols
        this.rows = rows
        if (attached) socket?.send(JSONObject().put("op", "resize").put("cols", cols).put("rows", rows).toString())
        else if (running && socket == null && retryTask == null) start()
    }

    private fun send(bytes: ByteArray, auto: Boolean) {
        if (!attached) return
        val frame = ByteArray(bytes.size + 1)
        frame[0] = if (auto && automatic) 6 else 0
        bytes.copyInto(frame, 1)
        socket?.send(frame.toByteString())
    }

    private fun hex(c: Int) = String.format("#%06x", c and 0xFFFFFF)

    /** q in June's terminal Emacs (june-leave in org/links/june-links.el): the Terminal page goes back to the board. */
    var onLeave: (() -> Unit)? = null
    /** Media opened in June's terminal Emacs (june-preview in org/links/june-links.el): open a media window in the taskbar. */
    var onPreview: ((path: String, host: String) -> Unit)? = null
    /** Recall evidence opened in June's terminal Emacs: open an evidence window in the taskbar. */
    var onEvidence: ((line: Int, path: String) -> Unit)? = null
    // Private OSC 6973 scanner; the feeder thread's alone.
    private val oscScanner = OscScanner()

    sealed interface OscEvent {
        data object Leave : OscEvent
        data class Preview(val path: String, val host: String) : OscEvent
        data class Evidence(val line: Int, val path: String) : OscEvent
    }

    /** Stateful scanner for ESC ] 6973 ; <cmd> (BEL | ESC \) across arbitrary frame splits. */
    class OscScanner {
        private val prefix = byteArrayOf(0x1b, 0x5d) + "6973;".toByteArray()
        private var matched = 0
        private var lastByte: Byte = 0
        private val body = java.io.ByteArrayOutputStream()

        fun reset() {
            matched = 0
            lastByte = 0
            body.reset()
        }

        fun feed(out: ByteArray): List<OscEvent> {
            val events = ArrayList<OscEvent>()
            for (b in out) {
                if (matched < prefix.size) {
                    matched = if (b == prefix[matched]) matched + 1 else if (b == 0x1b.toByte()) 1 else 0
                    lastByte = 0
                    continue
                }
                val isBel = b == 0x07.toByte()
                val isSt = b == 0x5c.toByte() && body.size() > 0 && lastByte == 0x1b.toByte()
                if (isBel || isSt) {
                    val arr = body.toByteArray()
                    val len = if (isSt) arr.size - 1 else arr.size
                    val text = String(arr, 0, len, Charsets.UTF_8)
                    reset()
                    parseCommand(text)?.let { events.add(it) }
                    continue
                }
                if (body.size() >= 4096) {
                    reset()
                    continue
                }
                body.write(b.toInt() and 0xff)
                lastByte = b
            }
            return events
        }

        private fun parseCommand(text: String): OscEvent? {
            if (text == "leave") return OscEvent.Leave
            if (text.startsWith("evidence;")) {
                val m = Regex("^evidence;(\\d{1,9});(.+)$").matchEntire(text) ?: return null
                val line = m.groupValues[1].toIntOrNull() ?: return null
                val path = decodePercent(m.groupValues[2])
                return if (line > 0 && path.isNotEmpty()) OscEvent.Evidence(line, path) else null
            }
            if (!text.startsWith("preview;")) return null
            val payload = text.removePrefix("preview;")
            val hostMatch = Regex("^@([\\w.-]{1,64}):(.+)$").matchEntire(payload)
            val host = hostMatch?.groupValues?.get(1).orEmpty()
            val raw = hostMatch?.groupValues?.get(2) ?: payload
            val path = decodePercent(raw)
            return if (path.isNotEmpty()) OscEvent.Preview(path, host) else null
        }

        private fun decodePercent(s: String): String = runCatching {
            val out = java.io.ByteArrayOutputStream(s.length)
            var i = 0
            while (i < s.length) {
                if (s[i] == '%' && i + 2 < s.length) {
                    val hi = Character.digit(s[i + 1], 16)
                    val lo = Character.digit(s[i + 2], 16)
                    if (hi >= 0 && lo >= 0) {
                        out.write((hi shl 4) or lo)
                        i += 3
                        continue
                    }
                }
                out.write(s[i].toString().toByteArray(Charsets.UTF_8))
                i++
            }
            out.toString(Charsets.UTF_8.name())
        }.getOrDefault(s)
    }

    companion object {
        private val client by lazy { OkHttpClient.Builder().pingInterval(20, TimeUnit.SECONDS).build() }

        /**
         * The private OSC june-leave writes, which herdr-core passes on live (an attach redraws the screen without it)
         * and Ghostty ignores: ESC ] 6973 ; leave BEL.
         */
        val LEAVE = byteArrayOf(0x1b, 0x5d) + "6973;leave".toByteArray() + byteArrayOf(0x07)

        /** Whether OUT, after TAIL (the end of the frame before), holds LEAVE; and the tail to keep for the next frame. */
        fun leaveIn(tail: ByteArray, out: ByteArray): Pair<Boolean, ByteArray> {
            val bytes = if (tail.isEmpty()) out else tail + out
            var i = 0
            while (i <= bytes.size - LEAVE.size) {
                if (bytes[i] == LEAVE[0] && (1 until LEAVE.size).all { bytes[i + it] == LEAVE[it] }) return true to ByteArray(0)
                i++
            }
            return false to bytes.copyOfRange(maxOf(0, bytes.size - (LEAVE.size - 1)), bytes.size)
        }
    }
}
