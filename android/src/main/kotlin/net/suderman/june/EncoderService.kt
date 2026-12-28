package net.suderman.june

import android.app.Service
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.ServiceConnection
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.Message
import android.os.Messenger
import android.os.Process
import android.util.Log
import java.io.File
import kotlin.concurrent.thread

/**
 * Makes the recordings VoiceSync.kt fetched ready to speak with, each once, in a process of its own (`:encoder`) that ends
 * when it is done: the encoder needs as much memory as the loaded voice, and June's replies never wait for it.
 */
class EncoderService : Service() {
    private val inbox = Messenger(Handler(Looper.getMainLooper()) { message ->
        val client = message.replyTo
        thread(name = "encoder") {
            Process.setThreadPriority(Process.THREAD_PRIORITY_BACKGROUND)
            encode()
            runCatching { client.send(Message.obtain()) }
        }
        true
    })

    override fun onBind(intent: Intent): IBinder = inbox.binder

    override fun onDestroy() = Process.killProcess(Process.myPid())

    /** One that fails stays silent, costs the others nothing, and is tried again at June's next connection. */
    private fun encode() {
        val dir = Pocket.files(this)
        for (id in Encoder.missing(dir)) runCatching {
            val audio = PocketVoice.reference(File(PocketVoice.held(dir), "$id.wav").readBytes())
            PocketVoice.keep(PocketVoice.latents(dir, id), PocketVoice.encode(dir, PocketVoice.beginning(audio)))
        }.onFailure { Log.w(TAG, "voice: a recording could not be made ready") }
    }
}

/** June's end of it, on the main thread. */
internal object Encoder {
    private var bound: ServiceConnection? = null
    /** More came while it was at work. */
    private var again = false

    /** The shortest first: one too long for this phone's memory ends the process, and must not keep the others waiting. */
    fun missing(dir: File) = PocketVoice.held(dir).listFiles().orEmpty().filter { it.extension == "wav" }.sortedBy(File::length)
        .map(File::nameWithoutExtension).filter { !PocketVoice.latents(dir, it).isFile }

    fun run(context: Context) {
        if (bound != null) { again = true; return }
        if (missing(Pocket.files(context)).isEmpty()) return
        val connection = object : ServiceConnection {
            private fun done(more: Boolean) {
                if (bound !== this) return
                bound = null
                context.unbindService(this)
                val next = again && more
                again = false
                // Its process ends first.
                if (next) Handler(Looper.getMainLooper()).postDelayed({ run(context) }, 1000)
            }

            override fun onServiceConnected(name: ComponentName, binder: IBinder) {
                val message = Message.obtain().apply { replyTo = Messenger(Handler(Looper.getMainLooper()) { done(true); true }) }
                runCatching { Messenger(binder).send(message) }.onFailure { done(false) }
            }

            override fun onServiceDisconnected(name: ComponentName) = done(false)
        }
        bound = connection
        // Not at the front's speed: June may be speaking.
        if (!context.bindService(Intent(context, EncoderService::class.java), connection, Context.BIND_AUTO_CREATE or Context.BIND_NOT_FOREGROUND)) {
            bound = null
            context.unbindService(connection)
        }
    }
}
