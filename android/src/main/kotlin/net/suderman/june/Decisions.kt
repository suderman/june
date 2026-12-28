package net.suderman.june

import android.content.Context
import android.util.Log
import com.dokar.quickjs.QuickJs
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject

/**
 * The decisions the phone shares with the desktop client: its .mjs modules bundled as assets/june.js (a global `June`)
 * and run in QuickJS. Calls pass JSON in and take JSON back, so the JavaScript sees the same plain objects it does in
 * QML. One engine per screen; close it with the screen.
 */
class Decisions private constructor(private val js: QuickJs) {
    private val slotLock = Mutex()
    private var cachedAgenda: JSONObject? = null
    private var cachedAgents: JSONObject? = null

    /** Call `June.<path>` (such as "strip.panels") with `args`, and return its result as JSON text. */
    suspend fun call(path: String, vararg args: Any?): String = withContext(Dispatchers.Default) {
        val list = JSONArray()
        for (arg in args) list.put(arg ?: JSONObject.NULL)
        js.evaluate<String>("JSON.stringify(June.$path(...JSON.parse(${JSONObject.quote(list.toString())})))")
    }

    /**
     * `call` for what a screen draws straight from an effect, where an error would stop the app: tried once more, then
     * null. The engine itself has failed here ("not a function", with no JavaScript stack, on 2026-12-22 and 12-23) on
     * a call that was fine moments later.
     */
    suspend fun callOrNull(path: String, vararg args: Any?): String? {
        repeat(2) { n ->
            try {
                return call(path, *args)
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                Log.w(TAG, "decision $path failed, try ${n + 1}: ${e.message}")
            }
        }
        return null
    }

    /** Call `June.<path>` off the UI thread and parse the JSON object result off the UI thread too. */
    suspend fun callObject(path: String, vararg args: Any?): JSONObject = withContext(Dispatchers.Default) {
        JSONObject(call(path, *args))
    }

    /** Call `June.<path>` off the UI thread and parse the JSON array result off the UI thread too. */
    suspend fun callArray(path: String, vararg args: Any?): JSONArray = withContext(Dispatchers.Default) {
        JSONArray(call(path, *args))
    }

    private suspend fun syncSlot(name: String, current: JSONObject?, value: JSONObject?): JSONObject? {
        if (value === current) return current
        val expr = if (value == null) "globalThis.__slot_$name = null;"
        else "globalThis.__slot_$name = JSON.parse(${JSONObject.quote(value.toString())});"
        // An assignment returns the whole board. End with undefined so QuickJS skips converting it back through JNI.
        js.evaluate<Any?>("$expr void 0")
        return value
    }

    /** Evaluate `board.deskView` reusing the cached QuickJS agenda object when unchanged. */
    suspend fun deskView(agenda: JSONObject, opts: JSONObject): JSONObject = withContext(Dispatchers.Default) {
        slotLock.withLock {
            cachedAgenda = syncSlot("agenda", cachedAgenda, agenda)
            JSONObject(js.evaluate<String>("JSON.stringify(June.board.deskView(globalThis.__slot_agenda, JSON.parse(${JSONObject.quote(opts.toString())})))"))
        }
    }

    /** Evaluate `board.agentsView` reusing the cached QuickJS agents object when unchanged. */
    suspend fun agentsView(agents: JSONObject, now: Long, today: String, user: String, pending: JSONObject, linked: Boolean = true, clock: Long = now): JSONObject = withContext(Dispatchers.Default) {
        slotLock.withLock {
            cachedAgents = syncSlot("agents", cachedAgents, agents)
            val tail = JSONArray().put(now).put(today).put(user).put(pending).put(linked).put(clock)
            JSONObject(js.evaluate<String>("JSON.stringify(June.board.agentsView(globalThis.__slot_agents, ...JSON.parse(${JSONObject.quote(tail.toString())})))"))
        }
    }

    /** Evaluate `board.createDefaults` reusing the cached QuickJS agenda object when unchanged. */
    suspend fun createDefaults(view: JSONObject?, agenda: JSONObject?, lastFile: String): JSONObject = withContext(Dispatchers.Default) {
        slotLock.withLock {
            cachedAgenda = syncSlot("agenda", cachedAgenda, agenda)
            val args = JSONArray().put(view ?: JSONObject.NULL).put(lastFile)
            JSONObject(js.evaluate<String>("JSON.stringify((a => June.board.createDefaults(a[0], globalThis.__slot_agenda, a[1]))(JSON.parse(${JSONObject.quote(args.toString())})))"))
        }
    }

    /** Evaluate `board.captureWhere` reusing the cached QuickJS agenda object when unchanged. */
    suspend fun captureWhere(view: JSONObject?, agenda: JSONObject?): String = withContext(Dispatchers.Default) {
        slotLock.withLock {
            cachedAgenda = syncSlot("agenda", cachedAgenda, agenda)
            val raw = js.evaluate<String>("JSON.stringify(June.board.captureWhere(JSON.parse(${JSONObject.quote((view ?: JSONObject.NULL).toString())}), globalThis.__slot_agenda))")
            (org.json.JSONTokener(raw).nextValue() as? String).orEmpty()
        }
    }

    /** Evaluate `terminal.terminalAgents` reusing the cached QuickJS agents object when unchanged. */
    suspend fun terminalAgents(agents: JSONObject): JSONArray = withContext(Dispatchers.Default) {
        slotLock.withLock {
            cachedAgents = syncSlot("agents", cachedAgents, agents)
            JSONArray(js.evaluate<String>("JSON.stringify(June.terminal.terminalAgents(globalThis.__slot_agents))"))
        }
    }

    /** The strip's panels for the view's items (strip.mjs `panels`). */
    suspend fun panels(items: List<Item>): JSONArray = withContext(Dispatchers.Default) {
        JSONArray(call("strip.panels", JSONArray(items.map { it.raw })))
    }

    fun close() = js.close()

    companion object {
        suspend fun load(context: Context): Decisions {
            val js = QuickJs.create(Dispatchers.Default)
            val script = context.assets.open("june.js").bufferedReader().use { it.readText() }
            js.evaluate<Any?>("$script;\nglobalThis.June = June; void 0")
            return Decisions(js)
        }
    }
}
