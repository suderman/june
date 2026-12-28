package net.suderman.june

import android.content.Context
import android.os.Handler
import android.os.Looper
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import org.json.JSONObject
import java.util.UUID
import java.util.concurrent.TimeUnit

/**
 * A connection to June with no screen behind it: hello, then her view. It does not call itself the app, so the daemon
 * goes on notifying. Everything comes on the main thread. LOST is told once for each [open], REFUSED when June does not
 * know this phone or answers with an error.
 */
internal class Wire(private val context: Context, private val heard: (JSONObject) -> Unit, private val lost: () -> Unit, private val refused: () -> Unit) {
    private companion object {
        val client: OkHttpClient by lazy { OkHttpClient.Builder().connectTimeout(10, TimeUnit.SECONDS).pingInterval(15, TimeUnit.SECONDS).build() }
    }

    private val main = Handler(Looper.getMainLooper())
    private var socket: WebSocket? = null

    fun open() {
        close()
        val ticket = ReadCache.stamp(context) ?: run { main.post(refused); return }
        val pairing = ticket.session.pairing
        socket = client.newWebSocket(Request.Builder().url(pairing.url).build(), object : WebSocketListener() {
            override fun onOpen(webSocket: WebSocket, response: Response) {
                webSocket.send(JSONObject().put("op", "hello").put("requestId", id()).put("token", pairing.token).put("protocol", 1).toString())
            }

            override fun onMessage(webSocket: WebSocket, text: String) {
                val reply = runCatching { JSONObject(text) }.getOrNull() ?: return
                main.post { if (webSocket === socket) hear(webSocket, reply, ticket) }
            }

            override fun onFailure(webSocket: WebSocket, t: Throwable, response: Response?) = gone(webSocket)
            override fun onClosing(webSocket: WebSocket, code: Int, reason: String) { webSocket.close(1000, null); gone(webSocket) }
            override fun onClosed(webSocket: WebSocket, code: Int, reason: String) = gone(webSocket)
        })
    }

    private fun hear(webSocket: WebSocket, reply: JSONObject, ticket: ReadCache.Stamp) {
        when (reply.optString("type")) {
            "hello" -> {
                heard(reply)
                webSocket.send(JSONObject().put("op", "attach").put("requestId", id()).put("client", "speaker").toString())
            }
            "error" -> {
                if (reply.optString("code") == "unauthorized") ReadCache.refuse(context, ticket.session)
                refused()
            }
            else -> heard(reply)
        }
    }

    private fun gone(webSocket: WebSocket) { main.post { if (webSocket === socket) { socket = null; lost() } } }

    fun send(request: JSONObject, id: String) = socket?.send(request.put("requestId", id).toString()) == true

    fun close() {
        socket?.also { socket = null }?.close(1000, "done")
    }

    private fun id() = "say-${UUID.randomUUID()}"
}
