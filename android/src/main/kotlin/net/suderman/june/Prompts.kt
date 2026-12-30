package net.suderman.june

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import org.json.JSONArray
import org.json.JSONObject

/**
 * What to say next, when the user asks (Jon, 2026-12-30; desktop/Prompts.qml): the pencil beside the microphone has the
 * daemon write up to three whole messages. To June (src/answers.ts) they answer the messages marked to be answered, if any
 * are; TO an agent's session, by src/suggest.ts. They are for what is said now: ABOUT, what was said last and what is
 * marked, changing puts them away. Asked again, they come out different. SEND asks (Link.suggest), and says whether it
 * went; FAILED tells the user that nothing came.
 */
internal class Prompts(private val send: (JSONObject, (JSONObject) -> Unit) -> Boolean, private val failed: () -> Unit) {
    var texts by mutableStateOf(emptyList<String>())
        private set
    var asking by mutableStateOf(false)
        private set
    private var about = ""
    private var seen = emptyList<String>()
    private var asks = 0

    fun about(now: String) {
        if (now == about) return
        about = now
        seen = emptyList()
        drop()
    }

    /** OFFERED: answers already prepared, which are not to be written again. */
    fun ask(offered: List<String>, flags: List<Flag> = emptyList(), to: JSONObject? = null) {
        if (asking) return
        val mine = ++asks
        val request = to?.let { JSONObject(it.toString()) } ?: JSONObject()
        if (flags.isNotEmpty()) request.put("flags", JSONArray(flags.map { JSONObject().put("name", it.name).put("at", it.at).put("text", it.text) }))
        val not = (offered + seen).takeLast(12)
        if (not.isNotEmpty()) request.put("not", JSONArray(not))
        asking = send(request) { reply -> answered(mine, reply) }
    }

    fun drop() { texts = emptyList(); asking = false; asks++ }

    /** An answer about what has passed is dropped. */
    private fun answered(ask: Int, reply: JSONObject) {
        if (ask != asks || !asking) return
        asking = false
        val made = reply.optJSONArray("answers")?.let { all -> List(all.length()) { all.getJSONObject(it).optString("text") } }.orEmpty().filter { it.isNotBlank() }
        if (made.isEmpty()) failed() else { texts = made; seen = seen + made }
    }
}

/** A session as the daemon's `suggest` names it: a live one by its terminal, an ended one by its agent and session. */
internal fun sessionAsk(host: String, terminal: String, agent: String = "", session: String = ""): JSONObject =
    JSONObject().put("host", host).apply { if (terminal.isNotEmpty()) put("terminal", terminal) else put("agent", agent).put("session", session) }
