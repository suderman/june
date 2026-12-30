package net.suderman.june

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import org.json.JSONArray
import org.json.JSONObject

/**
 * What to say to June next, when the user asks (Jon, 2026-12-30; desktop/Prompts.qml): the pencil beside the microphone has
 * June's daemon write up to three whole messages (src/answers.ts), which answer the messages marked to be answered, if any
 * are. They are for what is said now: ABOUT, the newest message and those marked, changing puts them away. Asked again,
 * they come out different. SEND says whether it went, and has the request's id.
 */
internal class Prompts(private val send: (JSONObject, String) -> Boolean) {
    var able by mutableStateOf(false)
    var texts by mutableStateOf(emptyList<String>())
        private set
    var asking by mutableStateOf(false)
        private set
    /** Why nothing came, until the next try. */
    var notice by mutableStateOf("")
        private set
    private var about = ""
    private var seen = emptyList<String>()
    private var waiting = ""

    fun about(now: String) {
        if (now == about) return
        about = now
        seen = emptyList()
        notice = ""
        drop()
    }

    /** OFFERED: answers June prepared herself, which are not to be written again. */
    fun ask(flags: List<Flag>, offered: List<String>) {
        if (!able || asking) return
        val id = java.util.UUID.randomUUID().toString()
        val request = JSONObject().put("op", "suggest")
        if (flags.isNotEmpty()) request.put("flags", JSONArray(flags.map { JSONObject().put("name", it.name).put("at", it.at).put("text", it.text) }))
        val not = (offered + seen).takeLast(12)
        if (not.isNotEmpty()) request.put("not", JSONArray(not))
        notice = ""
        if (send(request, id)) { waiting = id; asking = true }
    }

    fun hush() { notice = "" }
    fun drop() { texts = emptyList(); waiting = ""; asking = false }

    /** Whether REPLY was to a request of this. One about what has passed is dropped. */
    fun answered(reply: JSONObject): Boolean {
        val mine = asking && reply.optString("requestId") == waiting
        if (reply.optString("type") != "suggest" && !mine) return false
        if (!mine) return true
        waiting = ""
        asking = false
        val made = reply.optJSONArray("answers")?.let { all -> List(all.length()) { all.getJSONObject(it).optString("text") } }.orEmpty().filter { it.isNotBlank() }
        if (made.isEmpty()) notice = "no suggestions just now" else { texts = made; seen = seen + made }
        return true
    }
}
