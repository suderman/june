package net.suderman.june

import android.content.Context
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import org.json.JSONObject
import java.util.UUID
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit

/**
 * One request to the daemon on a short connection of its own, for the widget, the reminders, the background refresh
 * and the outbox (Delivery.kt), which run while June's screen is closed: hello with the phone's pairing, the request,
 * its answer. It blocks, so it runs off the main thread. It does not attach a view, so the daemon still pushes replies to
 * ntfy.
 */
object DaemonCall {
    private val client = OkHttpClient.Builder().connectTimeout(10, TimeUnit.SECONDS).build()

    /** How a call ended: the answer, a refused pairing, or no answer, and the features the daemon's hello listed. */
    class Result(val outcome: Outcome, val answer: JSONObject?, val features: Set<String>)

    /** The answer to REQUEST (an op without a requestId), or null when unpaired, refused, unreachable or out of time. */
    fun request(context: Context, request: JSONObject, timeoutMs: Long = 20_000): JSONObject? =
        call(context, "bg-${UUID.randomUUID()}", timeoutMs) { JSONObject(request.toString()) }.answer

    /**
     * Says hello, then sends what BUILD makes from the hello's features, as REQUEST_ID, and waits up to TIMEOUT_MS for
     * its answer. Unpaired is out of reach; only the daemon's unauthorized frame is a refusal (Exchange).
     */
    fun call(context: Context, requestId: String, timeoutMs: Long = 20_000, build: (Set<String>) -> JSONObject?): Result {
        val ticket = ReadCache.stamp(context) ?: return Result(Outcome.Unreachable("not paired"), null, emptySet())
        val pairing = ticket.session.pairing
        val exchange = Exchange(requestId, "bg-hello", build = build)
        val done = CountDownLatch(1)
        val socket = client.newWebSocket(Request.Builder().url(pairing.url).build(), object : WebSocketListener() {
            override fun onOpen(webSocket: WebSocket, response: Response) {
                webSocket.send(JSONObject().put("op", "hello").put("requestId", "bg-hello").put("token", pairing.token).put("protocol", 1).toString())
            }

            override fun onMessage(webSocket: WebSocket, text: String) {
                val reply = runCatching { JSONObject(stateWords(text)) }.getOrNull() ?: return
                if (reply.optString("type") == "error" && reply.optString("code") == "unauthorized") {
                    ReadCache.refuse(context, ticket.session)
                }
                val out = synchronized(exchange) { runCatching { exchange.receive(reply) }.getOrElse { exchange.ended("not sent: $it"); null } }
                if (out != null && !webSocket.send(out)) synchronized(exchange) { exchange.ended("not sent") }
                if (synchronized(exchange) { exchange.outcome } != null) done.countDown()
            }

            override fun onFailure(webSocket: WebSocket, t: Throwable, response: Response?) {
                synchronized(exchange) { exchange.ended(t.message ?: t.toString()) }
                done.countDown()
            }

            override fun onClosed(webSocket: WebSocket, code: Int, reason: String) {
                synchronized(exchange) { exchange.ended("closed $code") }
                done.countDown()
            }
        })
        val answered = done.await(timeoutMs, TimeUnit.MILLISECONDS)
        socket.close(1000, "done")
        return synchronized(exchange) {
            if (!answered) exchange.ended("no answer in ${timeoutMs / 1000} s")
            Result(exchange.outcome!!, exchange.answer, exchange.features)
        }
    }
}
