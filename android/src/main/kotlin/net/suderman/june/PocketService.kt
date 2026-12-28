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
import java.util.concurrent.atomic.AtomicInteger
import kotlin.concurrent.thread

private const val SPEAK = 1
private const val PIECE = 2
private const val END = 3
private const val FAILED = 4
private const val LOADED = 5

/**
 * Holds the loaded voice in its own process (`:voice`), so its memory goes when nobody is bound and a native fault takes
 * only the voice. Only the newest request is spoken: another one, or one without words, ends it within a piece.
 * Nothing is written or logged.
 */
class PocketService : Service() {
    companion object {
        /** Read and written on the main thread. */
        var alive = false
            private set
    }

    /** VOICE is the recording to say it with, null for June's own. */
    private class Request(val id: Int, val text: String?, val voice: String?, val client: Messenger)

    @Suppress("PLATFORM_CLASS_MAPPED_TO_KOTLIN")
    private val changed = Object()
    @Volatile private var wanted: Request? = null
    private var over = false
    private val inbox = Messenger(Handler(Looper.getMainLooper()) { message ->
        val request = Request(message.arg1, message.data.getString("text"), message.data.getString("voice"), message.replyTo)
        synchronized(changed) {
            // One window letting go never silences what another has asked for since.
            if (request.text != null || wanted?.client == request.client) { wanted = request; changed.notifyAll() }
        }
        true
    })

    override fun onCreate() {
        super.onCreate()
        alive = true
        thread(name = "voice") { serve() }
    }

    override fun onBind(intent: Intent): IBinder = inbox.binder

    // The process holds half a gigabyte, and Android would keep it cached. While June is the phone's text-to-speech engine
    // it is shared, and only the voice in it goes, once that rests too (JuneTts.kt). So it is while it hears (HearingService.kt).
    override fun onDestroy() {
        alive = false
        synchronized(changed) { over = true; wanted = null; changed.notifyAll() }
        val shared = JuneTts.alive
        when {
            shared != null -> shared.rest()
            HearingService.alive -> thread { VoiceRoom.close() }
            else -> Process.killProcess(Process.myPid())
        }
    }

    private fun tell(request: Request, what: Int, pcm: ByteArray? = null) {
        val message = Message.obtain(null, what, request.id, 0)
        if (pcm != null) message.data = Bundle().apply { putByteArray("pcm", pcm) }
        runCatching { request.client.send(message) }
    }

    private fun serve() {
        runCatching { VoiceRoom.use(this) {} }
        var done: Request? = null
        while (true) {
            val request = synchronized(changed) {
                while (wanted === done && !over) changed.wait()
                if (over) return
                wanted!!.also { done = it }
            }
            val text = request.text ?: continue
            try {
                var began = 0L
                var made = 0L
                val whole = VoiceRoom.use(this, first = true) { voice -> tell(request, LOADED); voice.speak(text, `as` = request.voice) { pcm ->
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
                } }
                if (whole) tell(request, END)
            } catch (_: Throwable) {
                // Unnamed, since it could carry the words. Out of memory included: the listener then lets the process go.
                tell(request, FAILED)
            }
        }
    }
}

/**
 * The voice loaded in this process, for June's replies and for other apps' words (JuneTts.kt). It is loaded when first
 * needed, and again once another recording is in place. June is never kept waiting for another app's words.
 */
internal object VoiceRoom {
    private class Held(val voice: PocketVoice, val stamp: String) { var users = 0; var over = false }

    private var held: Held? = null
    private val replies = AtomicInteger()

    /** June is making a reply, or hears Jon: another app's words wait. */
    val taken get() = replies.get() > 0 || HearingService.busy

    /** Let SPEAK have the voice. June's own replies are FIRST. */
    fun <T> use(context: Context, first: Boolean = false, speak: (PocketVoice) -> T): T {
        val mine = synchronized(this) { take(context).also { it.users++ } }
        if (first) replies.incrementAndGet()
        try {
            return speak(mine.voice)
        } finally {
            if (first) replies.decrementAndGet()
            synchronized(this) { if (--mine.users == 0 && mine.over) mine.voice.close() }
        }
    }

    /** Called before and between pieces of another app's words: wait until they may be made. */
    fun giveWay() {
        while (taken) Thread.sleep(20)
    }

    /** Let the voice go, once whoever is speaking with it is done. */
    @Synchronized fun close() {
        held?.let { it.over = true; if (it.users == 0) it.voice.close() }
        held = null
    }

    private fun take(context: Context): Held {
        val files = Pocket.files(context)
        val stamp = File(files, "reference.wav").let { "${it.lastModified()} ${it.length()}" }
        held?.let { if (it.stamp == stamp) return it }
        close()
        val began = SystemClock.elapsedRealtime()
        val loaded = runCatching { PocketVoice(files) }
        Log.i(TAG, "voice: ${if (loaded.isSuccess) "loaded" else "failed to load"} in ${SystemClock.elapsedRealtime() - began} ms")
        return Held(loaded.getOrThrow(), stamp).also { held = it }
    }
}

/**
 * The `:voice` process as June's own process sees it, on the main thread. The voice and the hearing share it: one that
 * got stuck there has it ended, since too stuck to notice that nobody is bound it would keep its memory, but only once
 * the other has nothing to do in it.
 */
internal class VoiceProcess(private val end: () -> Unit) {
    companion object {
        private var made: VoiceProcess? = null
        fun of(context: Context) = made ?: context.applicationContext.let { app -> VoiceProcess { Pocket.end(app) } }.also { made = it }
    }

    private val busy = HashSet<Any>()
    private var due = false

    /** WHO has work in it, or no more. */
    fun working(who: Any, on: Boolean) {
        if (on) busy += who else busy -= who
        if (due && busy.isEmpty()) stuck()
    }

    /** Whoever asks has given its own work up. */
    fun stuck() {
        due = busy.isNotEmpty()
        if (!due) end()
    }
}

/** June's end of the phone's own voice, on the main thread. As src/pocket.ts: only the newest request is ever heard. */
internal class Pocket(context: Context) {
    companion object {
        /** Never backed up or moved to another phone, and in no store another app can read. */
        fun files(context: Context) = File(context.noBackupFilesDir, "voice")

        /** End the voice's process, or the one NAME, if there is one. */
        fun end(context: Context, name: String = ":voice") = context.getSystemService(ActivityManager::class.java).runningAppProcesses.orEmpty()
            .filter { it.processName == context.packageName + name }.forEach { Process.killProcess(it.pid) }

        /** The first of VOICES this phone can speak with. */
        fun holds(context: Context, voices: List<String>) = voices.firstOrNull { PocketVoice.latents(files(context), it).isFile }

        private const val STALL = 10_000L
        /** A slow or busy phone may take this long to load it. */
        private const val LOAD = 60_000L
        /** For anyone but June to begin: the daemon drops all it has queued, her reply too, once a part takes 36 seconds. */
        private const val OTHERS = 15_000L
        private const val REST = 120_000L
    }

    private class Job(val june: Boolean, val hear: (ByteArray?) -> Unit, val failed: () -> Unit)

    private val context = context.applicationContext
    private val main = Handler(Looper.getMainLooper())
    private var id = 0
    private val room = VoiceProcess.of(context)
    private var job: Job? = null
        set(value) { field = value; room.working(this, value != null) }
    private var waiting: Message? = null
    private var worker: Messenger? = null
    private var bound: ServiceConnection? = null
    /** The process has said that it has the voice. */
    private var loaded = false
    private val stalled = Runnable { fail() }
    private val rested = Runnable { close() }
    private val replies = Messenger(Handler(Looper.getMainLooper()) { message ->
        val now = job
        if (now != null && message.arg1 == id) {
            // Loading is part of the one limit that anyone else's first piece has.
            if (message.what != LOADED || now.june) main.removeCallbacks(stalled)
            when (message.what) {
                LOADED -> { loaded = true; if (now.june) main.postDelayed(stalled, STALL) }
                PIECE -> { main.postDelayed(stalled, STALL); now.hear(message.data.getByteArray("pcm")!!) }
                END -> { job = null; now.hear(null) }
                // Someone else's voice failed. June's own is still loaded, and may be needed at once.
                FAILED -> if (now.june) fail() else { job = null; now.failed() }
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
                if (bound === this) fail(gone = true)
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

    /** Hear TEXT piece by piece, then null once it is all made: in June's voice, or with the recording VOICE. */
    fun speak(text: String, voice: String?, hear: (ByteArray?) -> Unit, failed: () -> Unit) {
        cancel()
        job = Job(voice == null, hear, failed)
        warm()
        if (bound == null) return fail()
        main.postDelayed(stalled, if (voice != null) OTHERS else if (loaded) STALL else LOAD)
        post(request(text, voice))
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
        loaded = false
        bound?.let { bound = null; context.unbindService(it) }
    }

    private fun request(text: String?, voice: String? = null) = Message.obtain(null, SPEAK, ++id, 0).apply {
        replyTo = replies
        data = Bundle().apply { putString("text", text); putString("voice", voice) }
    }

    private fun post(message: Message) {
        val to = worker
        if (to == null) waiting = message
        else runCatching { to.send(message) }.onFailure { fail() }
    }

    /** GONE: the process ended by itself, and there may be a new one by now that hears Jon. */
    private fun fail(gone: Boolean = false) {
        val failed = job?.failed
        close()
        if (!gone) room.stuck()
        failed?.invoke()
    }
}
