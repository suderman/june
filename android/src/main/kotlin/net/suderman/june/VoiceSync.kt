package net.suderman.june

import android.content.Context
import android.os.Handler
import android.os.Looper
import android.util.Base64
import androidx.compose.runtime.*
import org.json.JSONObject
import java.io.File
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.security.MessageDigest
import java.util.UUID
import kotlin.concurrent.thread

/**
 * The voice chosen on June's desktop (src/voice.ts), on a phone that speaks for itself: June's app asks which it is
 * whenever it connects, and fetches a new one into its own storage. The model stays as `nix run .#android-voice` left it.
 * So do the voices of everyone else (src/cast.ts), each once, and Encoder makes them ready.
 */
internal class VoiceSync(context: Context, private val send: (JSONObject, String) -> Boolean) {
    companion object {
        private fun note(context: Context) = File(Pocket.files(context), "given.json")
        private fun held(context: Context) = runCatching { JSONObject(note(context).readText()) }.getOrNull()

        /** The chosen recording's name, or null while this phone has the one it was set up with. */
        fun name(context: Context) = held(context)?.optString("name")?.ifEmpty { null }

        /** SAMPLES, 24 kHz mono s16, as a WAV. */
        fun wav(samples: ByteArray): ByteArray = ByteBuffer.allocate(44 + samples.size).order(ByteOrder.LITTLE_ENDIAN)
            .put("RIFF".toByteArray()).putInt(36 + samples.size).put("WAVEfmt ".toByteArray()).putInt(16).putShort(1).putShort(1)
            .putInt(PocketVoice.RATE).putInt(PocketVoice.RATE * 2).putShort(2).putShort(16).put("data".toByteArray()).putInt(samples.size)
            .put(samples).array()

        /** What the daemon calls a recording that has no words with it (src/voice.ts `identify`). */
        fun id(samples: ByteArray): String = MessageDigest.getInstance("SHA-256").run { update(0); digest(samples) }.joinToString("") { "%02x".format(it) }

        /** The recordings CAST names, once each. */
        fun wanted(cast: JSONObject) = cast.keys().asSequence().map { cast.getJSONObject(it).optString("id") }.filter { it.matches(Regex("[0-9a-f]{64}")) }.distinct().toList()

        /**
         * Whose recording a clanker speaks with, and what to call where that is from: its own, its harness's, then the
         * default's, as clankerVoices in desktop/clankers.mjs. Null when there is none.
         */
        fun of(cast: JSONObject, slug: String, harness: String): Pair<JSONObject, String>? =
            listOf("clanker:$slug" to "", "harness:$harness" to "From $harness.", "clanker" to "From the default clanker.")
                .firstNotNullOfOrNull { (who, from) -> cast.optJSONObject(who)?.let { it to from } }
    }

    private val context = context.applicationContext
    private val main = Handler(Looper.getMainLooper())
    var supported = false
    var castSupported by mutableStateOf(false)
    /** Everyone but June who has a voice, by who they are, as src/protocol.ts gives them. Null until June has said. */
    var cast by mutableStateOf<JSONObject?>(null)
        private set
    /** Asked for on this connection. One that did not come is not asked for again until the next. */
    private val asked = HashSet<String>()
    private var fetching = ""

    /** A connection is up: say which voice is here, and hear of any other. */
    fun linked() {
        fetching = ""
        asked.clear()
        val speaks = Pocket.files(context).isDirectory
        if (supported && (speaks || castSupported)) ask("get") { if (speaks) put("have", held(context)?.optString("id").orEmpty()) }
    }

    fun receive(reply: JSONObject) {
        reply.optJSONObject("cast")?.let { cast = it; others(it, reply.optString("id"), reply.optString("pcm")) }
        // That was someone else's recording, not June's.
        if (reply.has("id")) return
        val voice = reply.optJSONObject("current") ?: return
        val id = voice.optString("id")
        if (id.isEmpty() || !Pocket.files(context).isDirectory || id == held(context)?.optString("id")) return
        val pcm = reply.optString("pcm")
        if (pcm.isEmpty()) {
            if (fetching != id) { fetching = id; ask("recording") }
            return
        }
        thread(name = "voice-file") {
            val saved = runCatching {
                val wav = wav(Base64.decode(pcm, Base64.DEFAULT))
                PocketVoice.reference(wav)
                // The recording first, whole, then the note that says which it is: cut off between, it is fetched again.
                // One at a time: June's sheet and her full screen each have a link.
                synchronized(VoiceSync) {
                    put("reference.wav", wav)
                    put("given.json", JSONObject().put("id", id).put("name", voice.optString("name")).toString().toByteArray())
                }
            }.isSuccess
            main.post { if (saved) linked() }
        }
    }

    /** Keep the recordings CAST names and no others: PCM is that of ID, if one came, and the next one missing is asked for. */
    private fun others(cast: JSONObject, id: String, pcm: String) {
        thread(name = "voice-file") {
            val next = runCatching {
                val wanted = wanted(cast)
                synchronized(VoiceSync) {
                    // Not made where there is no voice to go with them.
                    val dir = PocketVoice.held(Pocket.files(context)).also { it.mkdir() }
                    if (!dir.isDirectory) return@thread
                    if (pcm.isNotEmpty() && id in wanted) {
                        val samples = Base64.decode(pcm, Base64.DEFAULT)
                        if (id(samples) == id) put("held/$id.wav", wav(samples))
                    }
                    dir.listFiles().orEmpty().filter { it.name.substringBefore('.') !in wanted }.forEach(File::delete)
                    wanted.filter { !File(dir, "$it.wav").isFile }
                }
            }.getOrDefault(emptyList())
            main.post {
                val more = next.firstOrNull { it !in asked }
                if (more == null) Encoder.run(context) else { asked += more; ask("recording") { put("id", more) } }
            }
        }
    }

    private fun put(name: String, bytes: ByteArray) {
        val next = File(Pocket.files(context), "$name.new")
        next.writeBytes(bytes)
        check(next.renameTo(File(Pocket.files(context), name)))
    }

    private fun ask(action: String, more: JSONObject.() -> Unit = {}) =
        send(JSONObject().put("op", "voice").put("action", action).apply(more), UUID.randomUUID().toString())
}
