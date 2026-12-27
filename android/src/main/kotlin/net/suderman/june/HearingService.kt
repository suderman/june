package net.suderman.june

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
import android.os.ParcelFileDescriptor
import android.os.Process
import android.os.SystemClock
import android.util.Log
import java.io.File
import java.io.IOException
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.util.concurrent.LinkedBlockingQueue
import kotlin.concurrent.thread

private const val HEAR = 1
private const val WORDS = 2
private const val FAILED = 3

/** One byte after the last sample. A recording without it was thrown away, or its sender is gone. */
private const val ENDED = 0

/**
 * Turns speech into words (Parakeet.kt) in the voice's own process, beside June's voice (PocketService.kt) and let go in
 * the same way. A request is a pipe the sound comes through as it is recorded, so most of a long message is recognised
 * before it ends. Neither the sound nor the words are written or logged, and neither leaves the phone from here.
 */
class HearingService : Service() {
    companion object {
        @Volatile private var now: HearingService? = null
        val alive get() = now != null
        /** A recording is being made or recognised: other apps' words wait (JuneTts.kt). */
        val busy get() = now?.working == true
    }

    private class Request(val id: Int, val sound: ParcelFileDescriptor, val client: Messenger)

    private val asked = LinkedBlockingQueue<Request>()
    @Volatile private var working = false
    private val inbox = Messenger(Handler(Looper.getMainLooper()) { message ->
        val sound = message.data.apply { classLoader = ParcelFileDescriptor::class.java.classLoader }.getParcelable("sound", ParcelFileDescriptor::class.java)
        if (message.what == HEAR && sound != null) synchronized(asked) { asked += Request(message.arg1, sound, message.replyTo); working = true }
        true
    })
    private lateinit var worker: Thread

    override fun onCreate() {
        super.onCreate()
        now = this
        worker = thread(name = "hearing") { serve() }
    }

    override fun onBind(intent: Intent): IBinder = inbox.binder

    override fun onDestroy() {
        if (now === this) now = null
        worker.interrupt()
        // As PocketService.kt: the memory goes with the process, unless the voice is still wanted in it.
        if (!PocketService.alive && JuneTts.alive == null) Process.killProcess(Process.myPid())
    }

    private fun serve() {
        val began = SystemClock.elapsedRealtime()
        val loaded = runCatching { Parakeet(Ear.files(this)) }
        Log.i(TAG, "hearing: ${if (loaded.isSuccess) "loaded" else "failed to load"} in ${SystemClock.elapsedRealtime() - began} ms")
        try {
            while (true) {
                val request = asked.take()
                val got = runCatching { ParcelFileDescriptor.AutoCloseInputStream(request.sound).use { hear(loaded.getOrThrow(), it) } }
                // Only its kind, since it could carry the words. Out of memory included.
                got.exceptionOrNull()?.let { Log.w(TAG, if (loaded.isSuccess && it is IOException) "hearing: recording cut off" else "hearing: failed with ${it.javaClass.name}") }
                val reply = Message.obtain(null, if (got.isSuccess) WORDS else FAILED, request.id, 0)
                reply.data = Bundle().apply { putString("words", got.getOrNull()?.words); putBoolean("missed", got.getOrNull()?.missed == true) }
                synchronized(asked) { working = asked.isNotEmpty() }
                runCatching { request.client.send(reply) }
            }
        } catch (_: InterruptedException) {
        } finally {
            loaded.getOrNull()?.close()
        }
    }

    private fun hear(model: Parakeet, sound: ParcelFileDescriptor.AutoCloseInputStream): Heard {
        val sections = Sections()
        val transcript = Transcript()
        val piece = ByteArray(16384)
        var held = 0
        var total = 0L
        while (true) {
            val got = sound.read(piece, held, piece.size - held)
            if (got < 0) break
            held += got
            val samples = ShortArray(held / 2)
            ByteBuffer.wrap(piece).order(ByteOrder.LITTLE_ENDIAN).asShortBuffer().get(samples)
            total += samples.size
            // A pipe may cut a sample in two.
            if (held % 2 == 1) piece[0] = piece[held - 1]
            held %= 2
            sections.add(samples) { transcript.add(it, model.hear(it)) }
        }
        if (held == 0) throw IOException("cut off")
        val ended = SystemClock.elapsedRealtime()
        sections.end().let { transcript.add(it, model.hear(it)) }
        Log.i(TAG, "hearing: ${total * 1000 / Sections.RATE} ms of sound, words ${SystemClock.elapsedRealtime() - ended} ms after its end")
        return transcript.heard()
    }
}

/** June's end of the phone's own hearing, on the main thread. Only the newest recording is heard. */
internal class Ear(context: Context) : Hearing {
    companion object {
        /** Never backed up or moved to another phone. */
        fun files(context: Context) = File(context.noBackupFilesDir, "hearing")

        fun installed(context: Context) = files(context).isDirectory

        /** Beyond the recording's own length, which a slow phone may need once more after it. */
        private const val STALL = 30_000L
        private const val REST = 120_000L
    }

    private class Job(val recording: Recording, val done: (Heard?) -> Unit) { var tries = 0; var began = System.nanoTime() }

    private val context = context.applicationContext
    private val main = Handler(Looper.getMainLooper())
    private var id = 0
    private val room = VoiceProcess.of(context)
    private var job: Job? = null
        set(value) { field = value; room.working(this, value != null) }
    private var worker: Messenger? = null
    private var bound: ServiceConnection? = null
    private val rested = Runnable { close() }
    /** While a recording is being made nothing is late. After it, or after another try began, there is a limit. */
    private val watch = object : Runnable {
        override fun run() {
            val now = job ?: return
            val waited = now.recording.endedAt?.let { (System.nanoTime() - maxOf(it, now.began)) / 1_000_000 } ?: 0
            if (waited < STALL + now.recording.millis) { main.postDelayed(this, 1000); return }
            lost(again = false)
            room.stuck()
        }
    }
    private val replies = Messenger(Handler(Looper.getMainLooper()) { message ->
        val now = job
        if (now != null && message.arg1 == id) {
            job = null
            main.removeCallbacks(watch)
            // What failed to load is loaded afresh for the next try.
            if (message.what == WORDS) rest() else close()
            now.done(if (message.what == WORDS) Heard(message.data.getString("words").orEmpty(), message.data.getBoolean("missed")) else null)
        }
        true
    })

    override fun hear(recording: Recording, done: (Heard?) -> Unit) {
        cancel()
        job = Job(recording, done)
        main.removeCallbacks(rested)
        main.post(watch)
        if (worker != null) return ask()
        if (bound == null) bind()
        // Told later, as every other answer is: the caller may still be starting.
        if (bound == null) main.post { lost(again = false) }
    }

    private fun bind() {
        val connection = object : ServiceConnection {
            override fun onServiceConnected(name: ComponentName, binder: IBinder) {
                if (bound !== this) return
                worker = Messenger(binder)
                if (job != null) ask()
            }

            // The process went, for memory or with the voice: the recording is still here, so once more.
            override fun onServiceDisconnected(name: ComponentName) {
                if (bound === this) lost(again = true)
            }
        }
        bound = connection
        if (!context.bindService(Intent(context, HearingService::class.java), connection, Context.BIND_AUTO_CREATE)) close()
    }

    private fun ask() {
        val now = job ?: return
        val (sound, into) = ParcelFileDescriptor.createPipe()
        val request = Message.obtain(null, HEAR, ++id, 0).apply { replyTo = replies; data = Bundle().apply { putParcelable("sound", sound) } }
        val sent = runCatching { worker!!.send(request) }.isSuccess
        sound.close()
        thread(name = "recording") {
            try {
                ParcelFileDescriptor.AutoCloseOutputStream(into).use { out ->
                    var from = 0
                    while (true) { val piece = now.recording.read(from) ?: break; out.write(piece); from += piece.size }
                    out.write(ENDED)
                }
            } catch (_: IOException) {
                // Thrown away, or the other end is gone, which onServiceDisconnected tells.
            }
        }
        if (!sent) lost(again = true)
    }

    private fun lost(again: Boolean) {
        val now = job
        close()
        if (now == null) return
        if (again && now.tries++ == 0) {
            now.began = System.nanoTime()
            bind()
            if (bound != null) { main.post(watch); return }
        }
        job = null
        now.done(null)
    }

    override fun cancel() {
        if (job == null) return
        job = null
        id++
        main.removeCallbacks(watch)
        rest()
    }

    /** Nobody is speaking: let the memory go after a while. */
    private fun rest() {
        main.removeCallbacks(rested)
        if (bound != null) main.postDelayed(rested, REST)
    }

    private fun close() {
        main.removeCallbacks(rested)
        main.removeCallbacks(watch)
        worker = null
        bound?.let { bound = null; runCatching { context.unbindService(it) } }
    }
}
