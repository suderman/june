package net.suderman.june

import android.app.ActivityManager
import android.app.Service
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.ServiceConnection
import android.os.Bundle
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.Message
import android.os.Messenger
import android.os.Process
import android.os.SystemClock
import android.util.Log
import java.io.File
import kotlin.concurrent.thread

private const val SPEAK = 1
private const val PIECE = 2
private const val END = 3
private const val FAILED = 4

/**
 * Holds the loaded voice in its own process (`:voice`), so its memory goes when nobody is bound and a native fault takes
 * only the voice. Only the newest request is spoken: another one, or one without words, ends it within a piece.
 * Nothing is written or logged.
 */
class PocketService : Service() {
    private class Request(val id: Int, val text: String?, val client: Messenger)

    @Suppress("PLATFORM_CLASS_MAPPED_TO_KOTLIN")
    private val changed = Object()
    @Volatile private var wanted: Request? = null
    private val inbox = Messenger(Handler(Looper.getMainLooper()) { message ->
        val request = Request(message.arg1, message.data.getString("text"), message.replyTo)
        synchronized(changed) {
            // One window letting go never silences what another has asked for since.
            if (request.text != null || wanted?.client == request.client) { wanted = request; changed.notifyAll() }
        }
        true
    })

    override fun onCreate() {
        super.onCreate()
        thread(name = "voice") { serve() }
    }

    override fun onBind(intent: Intent): IBinder = inbox.binder

    // The process holds half a gigabyte, and Android would keep it cached.
    override fun onDestroy() = Process.killProcess(Process.myPid())

    private fun tell(request: Request, what: Int, pcm: ByteArray? = null) {
        val message = Message.obtain(null, what, request.id, 0)
        if (pcm != null) message.data = Bundle().apply { putByteArray("pcm", pcm) }
        runCatching { request.client.send(message) }
    }

    private fun serve() {
        val began = SystemClock.elapsedRealtime()
        val voice = runCatching { PocketVoice(Pocket.files(this)) }.getOrNull()
        Log.i(TAG, "voice: ${if (voice == null) "failed to load" else "loaded"} in ${SystemClock.elapsedRealtime() - began} ms")
        var done: Request? = null
        while (true) {
            val request = synchronized(changed) {
                while (wanted === done) changed.wait()
                wanted!!.also { done = it }
            }
            val text = request.text ?: continue
            try {
                var began = 0L
                var made = 0L
                val whole = voice!!.speak(text) { pcm ->
                    if (began == 0L) began = SystemClock.elapsedRealtime()
                    made += pcm.size * 1000L / 2 / PocketVoice.RATE
                    if (wanted === request) tell(request, PIECE, pcm)
                    // Never more than two seconds ahead of playback.
                    synchronized(changed) {
                        while (wanted === request) {
                            val left = began + made - 2000 - SystemClock.elapsedRealtime()
                            if (left <= 0) break
                            changed.wait(left)
                        }
                    }
                    wanted === request
                }
                if (whole) tell(request, END)
            } catch (_: Throwable) {
                // Unnamed, since it could carry the words. Out of memory included: the listener then lets the process go.
                tell(request, FAILED)
            }
        }
    }
}

/** June's end of the phone's own voice, on the main thread. As src/pocket.ts: only the newest request is ever heard. */
internal class Pocket(context: Context) {
    companion object {
        /** Never backed up or moved to another phone, and in no store another app can read. */
        fun files(context: Context) = File(context.noBackupFilesDir, "voice")

        /** End the voice's process, if there is one. */
        fun end(context: Context) = context.getSystemService(ActivityManager::class.java).runningAppProcesses.orEmpty()
            .filter { it.processName == context.packageName + ":voice" }.forEach { Process.killProcess(it.pid) }

        private const val STALL = 10_000L
        private const val REST = 120_000L
    }

    private class Job(val hear: (ByteArray?) -> Unit, val failed: () -> Unit)

    private val context = context.applicationContext
    private val main = Handler(Looper.getMainLooper())
    private var id = 0
    private var job: Job? = null
    private var waiting: Message? = null
    private var worker: Messenger? = null
    private var bound: ServiceConnection? = null
    private val stalled = Runnable { fail() }
    private val rested = Runnable { close() }
    private val replies = Messenger(Handler(Looper.getMainLooper()) { message ->
        val now = job
        if (now != null && message.arg1 == id) {
            main.removeCallbacks(stalled)
            when (message.what) {
                PIECE -> { main.postDelayed(stalled, STALL); now.hear(message.data.getByteArray("pcm")!!) }
                END -> { job = null; now.hear(null) }
                else -> fail()
            }
        }
        true
    })

    val installed get() = files(context).isDirectory

    /** Load the voice before it is needed. */
    fun warm() {
        main.removeCallbacks(rested)
        if (bound != null || !installed) return
        val connection = object : ServiceConnection {
            override fun onServiceConnected(name: ComponentName, binder: IBinder) {
                if (bound !== this) return
                worker = Messenger(binder)
                waiting?.let { waiting = null; post(it) }
            }

            // Android would start it again by itself, loaded or not wanted.
            override fun onServiceDisconnected(name: ComponentName) {
                if (bound === this) fail()
            }
        }
        bound = connection
        if (!context.bindService(Intent(context, PocketService::class.java), connection, Context.BIND_AUTO_CREATE)) close()
    }

    /** Nobody is listening: let the memory go after a while. */
    fun rest() {
        main.removeCallbacks(rested)
        if (bound != null) main.postDelayed(rested, REST)
    }

    /** Hear TEXT piece by piece, then null once it is all made. */
    fun speak(text: String, hear: (ByteArray?) -> Unit, failed: () -> Unit) {
        cancel()
        job = Job(hear, failed)
        warm()
        if (bound == null) return fail()
        main.postDelayed(stalled, STALL)
        post(request(text))
    }

    fun cancel() {
        if (job == null) return
        main.removeCallbacks(stalled)
        job = null
        waiting = null
        if (worker != null) post(request(null))
    }

    fun close() {
        main.removeCallbacksAndMessages(null)
        job = null
        waiting = null
        worker = null
        bound?.let { bound = null; context.unbindService(it) }
    }

    private fun request(text: String?) = Message.obtain(null, SPEAK, ++id, 0).apply {
        replyTo = replies
        data = Bundle().apply { putString("text", text) }
    }

    private fun post(message: Message) {
        val to = worker
        if (to == null) waiting = message
        else runCatching { to.send(message) }.onFailure { fail() }
    }

    private fun fail() {
        val failed = job?.failed
        close()
        end(context) // A process too stuck to notice that nobody is bound would keep its memory.
        failed?.invoke()
    }
}
