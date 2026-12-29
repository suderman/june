package net.suderman.june

import android.content.Context
import android.os.Handler
import android.os.Looper
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import org.json.JSONObject

/** Words for a clanker's live session, on a connection of their own, whatever screen is up (src/daemon.ts say). */
internal object ClankerWords {
    /** Types WORDS into the session; blocks. Why it could not, or null once it has them. */
    fun tell(context: Context, host: String, terminal: String, agent: String, words: String): String? {
        val reply = DaemonCall.request(context, JSONObject().put("op", "say").put("host", host).put("terminal", terminal).put("agent", agent).put("text", words))
        return when (reply?.optString("type")) {
            "say" -> null
            null -> "June could not be reached"
            else -> reply.optString("message").ifEmpty { "the session did not take it" }
        }
    }

    /** [tell] off the main thread; DONE hears the outcome on it. */
    fun say(context: Context, host: String, terminal: String, agent: String, words: String, done: (String?) -> Unit) {
        val app = context.applicationContext
        Thread {
            val why = runCatching { tell(app, host, terminal, agent, words) }.getOrElse { it.message ?: it.toString() }
            Handler(Looper.getMainLooper()).post { done(why) }
        }.start()
    }
}

/** The recorder of the compose bar for KEY, once this phone can recognise speech; what it kept is shown again with its bar. */
@Composable
internal fun rememberAside(context: Context, key: String): Dictating? {
    var hears by remember { mutableStateOf(Ear.installed(context)) }
    val made = remember(key) { Dictation.aside(context, key) }
    androidx.lifecycle.compose.LifecycleResumeEffect(key) {
        hears = Ear.installed(context)
        made.back()
        onPauseOrDispose { made.left() }
    }
    return made.takeIf { hears }
}
