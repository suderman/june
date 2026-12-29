package net.suderman.june

import android.app.job.JobInfo
import android.app.job.JobParameters
import android.app.job.JobScheduler
import android.app.job.JobService
import android.content.ComponentName
import android.content.Context
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.provider.Settings
import android.util.Log
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import java.io.File
import java.util.concurrent.Executors
import java.util.concurrent.locks.ReentrantLock

/**
 * Sends the outbox (SendQueue, filesDir/outbox/) to June: Send in the chat and + on the widget keep a message there
 * first, then it goes, one at a time in the order sent, each on a short connection of its own (DaemonCall), whether or
 * not June's screen is open. A pass runs at once on Send, on each hello of the chat's link, after a boot or an update,
 * and from [DeliveryJob], a persisted job that waits for a network and backs off while June is out of reach. A refused
 * pairing pauses delivery, keeping every entry, until the pairing changes or the link is let in again.
 */
object Delivery {
    /** What the chat shows: every entry not yet a tombstone, oldest first, and whether the pairing was refused. */
    var entries by mutableStateOf(emptyList<QueuedEntry>())
        private set
    var paused by mutableStateOf(false)
        private set

    /** How many messages this process has put in the outbox: a new one is heard going (LivingComic.kt), one that was already waiting is not. */
    var kept by mutableStateOf(0)
        private set

    /** Told on the main thread the id of each message June has just taken (HandsFree.kt). */
    var taken: ((String) -> Unit)? = null

    private val io = Executors.newSingleThreadExecutor()
    private val main = Handler(Looper.getMainLooper())
    private val flight = ReentrantLock()
    @Volatile private var again = false

    private fun queue(context: Context) = SendQueue(File(context.applicationContext.filesDir, "outbox"))

    /** The phone's boot count, so a later attempt knows whether its monotonic clock still counts from Send. */
    private fun boot(context: Context) = Settings.Global.getInt(context.contentResolver, Settings.Global.BOOT_COUNT, -1)

    fun written(context: Context) = WrittenClock(System.currentTimeMillis(), java.time.ZoneId.systemDefault().id, boot(context), SystemClock.elapsedRealtime())

    private fun sending(context: Context) = SendingClock(System.currentTimeMillis(), boot(context), SystemClock.elapsedRealtime())

    /**
     * Keeps a message in the outbox, then calls DONE on the main thread with null, or with why it could not be kept (the
     * caller then keeps the draft), and sends it. Attachments are their descriptions and bytes. REPLACE, an edited
     * capture's entry, leaves the outbox once the new one is kept, before any pass could send it; if it was already on
     * its way or delivered, both go. VOICE is a message he spoke.
     */
    fun send(context: Context, kind: String, text: String, attachments: List<Pair<QueuedFile, ByteArray>>, replace: String? = null, where: String = "", voice: Boolean = false, id: String = SendQueue.newId(), done: (Throwable?) -> Unit) {
        val app = context.applicationContext
        val written = written(app)
        io.execute {
            val q = queue(app)
            // The job and the widget's line are told before the box closes on DONE: once it has, Android may stop this
            // process at any moment. Neither failing keeps DONE from running or the pass from starting (OutboxSteps).
            OutboxSteps.run(
                change = {
                    q.add(id, kind, text, attachments, written, where = where, voice = voice)
                    if (replace != null) runCatching { q.take(replace) }
                    true
                },
                arrange = arrangements(app),
                done = { r -> r.exceptionOrNull()?.let { Log.w(TAG, "outbox: not kept: $it") }; main.post { if (r.isSuccess) kept++; done(r.exceptionOrNull()) } },
                after = { refresh(app); flush(app) },
                log = { Log.w(TAG, it) },
            )
        }
    }

    /** What lets the outbox go without June open: the job, unless the pairing was refused, and the widget's line. */
    private fun arrangements(app: Context): List<() -> Unit> = listOf(
        {
            val q = queue(app)
            if (q.entries().any { it.waiting } && q.refused().isEmpty()) check(DeliveryJob.schedule(app)) { "the background job could not be set" }
        },
        { AgendaWidget.updateAll(app) },
    )

    /**
     * A change to the outbox from a screen that may close at once (Retry, a new pairing): the change, the job and the
     * widget run on [io], and the caller waits for them up to 2 s, never for the network; the pass follows on its own.
     */
    private fun handOff(app: Context, change: () -> Boolean) {
        val step = io.submit {
            OutboxSteps.run(change, arrangements(app), done = { r -> r.exceptionOrNull()?.let { Log.w(TAG, "outbox: unchanged: $it") } }, after = { refresh(app); flush(app) }, log = { Log.w(TAG, it) })
        }
        runCatching { step.get(2, java.util.concurrent.TimeUnit.SECONDS) }.onFailure { Log.w(TAG, "outbox: still arranging: $it") }
    }

    /**
     * Jon saved a pairing, in settings or over ADB: a refused outbox may go again, whether the token, the address or
     * neither changed, and the job is set before the screen closes. A pairing still refused pauses it again. June's
     * hands dial again too, since a refusal stopped them.
     */
    fun paired(context: Context) {
        val app = context.applicationContext
        handOff(app) { queue(app).resume(); true }
        Pairing.load(app)?.let { Hands.paired(app, it) }
    }

    /** Reads the outbox into [entries] and redraws the widget's line. */
    fun refresh(context: Context) {
        val app = context.applicationContext
        io.execute {
            val q = queue(app)
            val list = runCatching { q.entries() }.getOrDefault(emptyList()).filter { it.state != QueuedEntry.DONE }
            val refused = runCatching { q.refused().isNotEmpty() }.getOrDefault(false)
            main.post {
                entries = list
                paused = refused
            }
            runCatching { AgendaWidget.updateAll(app) }.onFailure { Log.w(TAG, "outbox: widget not redrawn: $it") }
        }
    }

    /** The chat's link said hello: this pairing is let in, so delivery goes on, and goes now. */
    fun linked(context: Context) {
        val app = context.applicationContext
        // Resumed first, then the pass, so the pass never finds the old refusal still standing.
        io.execute {
            runCatching { queue(app).resume() }
            flush(app)
        }
    }

    /** The request ids the live conversation showed last, so the same view does not read the outbox again. */
    @Volatile private var shown = emptySet<String>()

    /**
     * The conversation shows these request ids: their entries drop their words, whether the daemon's answer came
     * first or the conversation did (SendQueue.folded), and whatever this process has read of the outbox so far.
     */
    fun seen(context: Context, refs: Set<String>) {
        if (refs.isEmpty() || refs == shown) return
        shown = refs
        val app = context.applicationContext
        io.execute {
            if (runCatching { queue(app).folded(refs, System.currentTimeMillis()) }.getOrDefault(false)) refresh(app)
        }
    }

    /** Retry keeps the id and goes after what already waits, with the job set in case June closes now. */
    fun retry(context: Context, id: String) {
        val app = context.applicationContext
        handOff(app) { queue(app).retry(id) }
    }

    /** Takes a waiting or failed entry back, for Edit or Delete; TAKEN gets it on the main thread, or null when it went. */
    fun take(context: Context, id: String, taken: (QueuedEntry?, List<Pair<QueuedFile, ByteArray>>) -> Unit) {
        val app = context.applicationContext
        io.execute {
            val got = runCatching { queue(app).take(id) }.getOrNull()
            main.post { taken(got?.first, got?.second.orEmpty()) }
            refresh(app)
        }
    }

    /** After a boot or an update: the outbox's job again if anything waits, and a pass now. */
    fun afterBoot(context: Context) {
        val app = context.applicationContext
        val q = queue(app)
        if (runCatching { q.entries().any { it.waiting } && q.refused().isEmpty() }.getOrDefault(false)) DeliveryJob.schedule(app)
        flush(app)
    }

    /** A pass in the background; one already going takes this one's place and runs again. */
    fun flush(context: Context) {
        val app = context.applicationContext
        Thread { pass(app, wait = false) }.start()
    }

    /**
     * Sends what waits, single-flight: with WAIT false a pass already going is asked to go round once more instead.
     * True when entries still wait for a daemon in reach (the job then backs off and runs again).
     */
    fun pass(context: Context, wait: Boolean): Boolean {
        again = true
        do {
            if (wait) flight.lock() else if (!flight.tryLock()) return false
            try {
                while (again) {
                    again = false
                    drain(context)
                }
            } finally {
                flight.unlock()
            }
        } while (again)
        val q = queue(context)
        val waiting = runCatching { q.entries().any { it.waiting } && q.refused().isEmpty() }.getOrDefault(false)
        if (waiting && !wait) DeliveryJob.schedule(context)
        refresh(context)
        return waiting
    }

    private fun drain(context: Context) {
        // Unpaired, nothing can go; pairing brings the chat's link, whose hello sends.
        if (Pairing.load(context.applicationContext) == null) return
        val q = queue(context)
        runCatching {
            q.tidy(System.currentTimeMillis())
            // A new pairing is a new chance: the refusal was for another token.
            val refused = q.refused()
            if (refused.isNotEmpty() && refused != tokenHash(context)) q.resume()
        }.onFailure { Log.w(TAG, "outbox: unreadable: $it") }
        val token = tokenHash(context)
        runCatching {
            q.deliver({ System.currentTimeMillis() }, token) { entry ->
                refresh(context)
                val size = entry.files.sumOf { f -> runCatching { File(File(File(context.filesDir, "outbox"), entry.id), f.key).length() }.getOrDefault(0L) }
                // Room for a big attachment on a slow network: a lost answer costs only one resend, under the same id.
                val timeout = minOf(600_000L, 20_000L + size / 75)
                val result = DaemonCall.call(context, entry.id, timeout) { features ->
                    SendQueue.frame(entry, features, sending(context)) { f -> q.bytes(entry, f) }
                }
                if (result.outcome is Outcome.Accepted) main.post { taken?.invoke(entry.id) }
                Log.i(TAG, "outbox: ${entry.kind} attempt ${entry.attempts}: ${result.outcome::class.simpleName}")
                result.outcome
            }
        }.onFailure { Log.w(TAG, "outbox: not sent: $it") }
    }

    private fun tokenHash(context: Context): String {
        val pairing = Pairing.load(context.applicationContext) ?: return ""
        return OutboxSteps.pairingHash(pairing.url, pairing.token)
    }

    /**
     * The widget's line about the outbox, read from disk so it needs no screen open: what waits or failed, a refused
     * pairing, or when the last capture was delivered, within the last 12 hours. Null when there is nothing to say.
     */
    fun widgetLine(context: Context, now: Long = System.currentTimeMillis()): Pair<String, Boolean>? {
        val q = queue(context)
        val list = runCatching { q.entries() }.getOrNull() ?: return null
        val waiting = list.count { it.waiting }
        val failed = list.count { it.state == QueuedEntry.FAILED }
        val refused = runCatching { q.refused().isNotEmpty() }.getOrDefault(false)
        val delivered = list.filter { it.kind == "capture" && it.deliveredAt > 0 }.maxOfOrNull { it.deliveredAt }
        return when {
            refused && waiting > 0 -> "pairing needed · $waiting waiting to send" to true
            failed > 0 -> "$failed not sent · open June" to true
            waiting > 0 -> "$waiting waiting to send" to false
            delivered != null && now - delivered < 12 * 3_600_000L ->
                "delivered · ${java.time.Instant.ofEpochMilli(delivered).atZone(java.time.ZoneId.systemDefault()).format(java.time.format.DateTimeFormatter.ofPattern("H:mm"))}" to false
            else -> null
        }
    }
}

/**
 * The outbox's background pass: persisted, so it outlasts a reboot; waiting for any network; backing off while June is
 * out of reach. Not expedited: Android refuses a persisted expedited job, and Send and the link's hello already send at
 * once while June is open.
 */
class DeliveryJob : JobService() {
    override fun onStartJob(params: JobParameters): Boolean {
        Thread {
            val retry = runCatching { Delivery.pass(this, wait = true) }.getOrDefault(true)
            jobFinished(params, retry)
        }.start()
        return true
    }

    // Stopped by Android (the network went): the pass keeps its entries, and runs again.
    override fun onStopJob(params: JobParameters) = true

    companion object {
        private const val ID = 4103

        /**
         * Sets the job unless it is already set (replacing it would stop it while it runs). False, logged, when Android
         * refused it or failed: the outbox then goes on the next Send, hello, boot or opening of June. Never throws.
         */
        fun schedule(context: Context): Boolean {
            val set = runCatching {
                val jobs = context.getSystemService(JobScheduler::class.java)
                when {
                    jobs == null -> false
                    jobs.getPendingJob(ID) != null -> true
                    else -> jobs.schedule(
                        JobInfo.Builder(ID, ComponentName(context, DeliveryJob::class.java))
                            .setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY)
                            .setPersisted(true)
                            .setBackoffCriteria(30_000L, JobInfo.BACKOFF_POLICY_EXPONENTIAL)
                            .build(),
                    ) == JobScheduler.RESULT_SUCCESS
                }
            }.onFailure { Log.w(TAG, "outbox: job not set: $it") }.getOrDefault(false)
            if (!set) Log.w(TAG, "outbox: no background job; the outbox goes when June next runs")
            return set
        }
    }
}
