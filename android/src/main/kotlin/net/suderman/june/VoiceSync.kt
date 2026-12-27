package net.suderman.june

import android.content.Context
import android.os.Handler
import android.os.Looper
import android.util.Base64
import org.json.JSONObject
import java.io.File
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.util.UUID
import kotlin.concurrent.thread

/**
 * The voice chosen on June's desktop (src/voice.ts), on a phone that speaks for itself: June's app asks which it is
 * whenever it connects, and fetches a new one into its own storage. The model stays as `nix run .#android-voice` left it.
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
    }

    private val context = context.applicationContext
    private val main = Handler(Looper.getMainLooper())
    var supported = false
    private var fetching = ""

    /** A connection is up: say which voice is here, and hear of any other. */
    fun linked() {
        fetching = ""
        if (supported && Pocket.files(context).isDirectory) ask("get") { put("have", held(context)?.optString("id").orEmpty()) }
    }

    fun receive(reply: JSONObject) {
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

    private fun put(name: String, bytes: ByteArray) {
        val next = File(Pocket.files(context), "$name.new")
        next.writeBytes(bytes)
        check(next.renameTo(File(Pocket.files(context), name)))
    }

    private fun ask(action: String, more: JSONObject.() -> Unit = {}) =
        send(JSONObject().put("op", "voice").put("action", action).apply(more), UUID.randomUUID().toString())
}
