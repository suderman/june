package net.suderman.june

import android.app.AlarmManager
import android.content.Context
import android.media.AudioFocusRequest
import android.media.AudioManager
import android.os.Handler
import android.os.Looper
import android.os.PowerManager
import android.os.SystemClock
import android.util.Log
import android.widget.Toast
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import kotlinx.coroutines.MainScope
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.launch
import org.json.JSONArray
import org.json.JSONObject
import java.util.UUID

/** Workshop Radio as the shared rules last had it (android/js/radio.mjs). */
internal class OnAir(raw: JSONObject) {
    val on = raw.optBoolean("on")
    val mine = raw.optBoolean("mine")
    val wanted = raw.optBoolean("wanted")
    val paused = raw.optBoolean("paused")
    val held = raw.optBoolean("held")
    val phase: String = raw.optString("phase")
    val line: String = raw.optString("line")
    val letters = raw.optInt("letters")
    val stands: String = raw.optString("stands")
    /** Why it is not heard, "" when it is or the user paused it. */
    val reason: String = raw.optString("reason")
    /** An older story is being said again. */
    val again = raw.optBoolean("again")
    val any = raw.optBoolean("any")
    /** Nobody here can say the line: it is read. */
    val mute = raw.optBoolean("mute")
    /** What is announced now, and what runs along the top of the picture (StageRadio.kt). */
    val bumper = raw.optJSONObject("bumper")
    val headlines: String = raw.optJSONArray("headlines")?.toString() ?: "[]"
    val pop = raw.optJSONObject("pop")
    val tone = Livery(raw.optJSONObject("tone"))
    private val about = raw.optJSONObject("about") ?: JSONObject()
    val state: String = about.optString("state")
    val title: String = about.optString("title")
    val who: String = about.optString("who")
    val device: String = about.optString("device")
    /** To be told more, which has not come yet. */
    val asked = about.optBoolean("asked")
    /**
     * Whether the headphones' media button KEY asks for more. Three taps on an earbud are their "previous"; while the programme
     * is heard they mean "tell me more", and at any other time what they always did. Two are "next" and skip, as everywhere.
     */
    fun asks(key: Int) = key == android.view.KeyEvent.KEYCODE_MEDIA_PREVIOUS && on && mine && !paused && !held
}

/**
 * Workshop Radio on this phone, as desktop/Radio.qml on the desktop: one programme, whoever draws it. The shared rules say what
 * comes when, src/radio.ts makes it, and this carries it out with a connection and a voice of its own, so it goes on in a
 * pocket with every screen of June's closed (Airing.kt keeps it alive there). The living comic only follows it ([seen]).
 * It never opens the microphone, and gives way to June's own words, to the user speaking or writing to her, to another app's
 * sound, and to headphones coming off. All of it is on the main thread.
 */
internal object Workshop : Lines {
    /** The daemon makes the programme. */
    var able by mutableStateOf(false)
        private set
    var now by mutableStateOf(OnAir(JSONObject()))
        private set
    /** What was heard of it, oldest first: a list of its own, apart from the chat. */
    var heard by mutableStateOf(JSONArray())
        private set
    /** The living comic shows it, in place of June's own chat. */
    var watching by mutableStateOf(false)
        private set
    /** It can tell more of a story when asked, which an older daemon cannot. */
    private var deepens by mutableStateOf(false)
    val tells get() = deepens && now.on && now.mine && now.line.isNotEmpty()
    /** Counts the times a line begins: the same one may be said twice. */
    var turn by mutableIntStateOf(0)
        private set

    /** Paused so long it is given up: nobody is coming back to it, and the notification goes. */
    private const val FORGOTTEN = 15 * 60_000L
    private val main = Handler(Looper.getMainLooper())
    private val scope = MainScope()
    private val steps = Channel<Pair<String, Any?>>(Channel.UNLIMITED)
    private var context: Context? = null
    private var going = false
    /** Started, and the rules have not taken that up yet. */
    private var starting = false
    private var speech: Speech? = null
    private var wire: Wire? = null
    private var linked = false
    private var tries = 0
    private var link: Link? = null
    private var focus: AudioFocusRequest? = null
    private var awake: PowerManager.WakeLock? = null
    private var stings: android.media.MediaPlayer? = null
    /** Where it was last heard, which a lost connection does not forget. */
    private var route: Route? = null
    private val waking = Runnable { step("tick") }
    private val reading = Runnable { step("ended") }
    /** By the system's clock, which goes on while the phone sleeps. */
    private val forgotten = AlarmManager.OnAlarmListener { waits = false; off() }
    private var waits = false
    /** The lock lets go by itself if this ever stops renewing it. */
    private val stay = object : Runnable { override fun run() { awake?.acquire(10 * 60_000L); main.postDelayed(this, 5 * 60_000L) } }
    private val again = Runnable { wire?.open() }

    // ---- What the user does ----

    /** Hear it here, and WATCH it with June up. A screen of hers asks, which Android wants for what then plays without one. */
    fun start(context: Context, watch: Boolean) {
        if (watch) watching = true
        if (now.mine) { if (now.paused) press(); return }
        if (!Pocket(context).installed) { say(context, "This phone has no voice of its own for the radio"); watching = watching && now.on; return }
        begin(context)
        if (speech == null) open()
        if (!Airing.start(this.context!!)) { say(context, "Android would not let the radio start"); return shut() }
        starting = true
        step("tune")
    }
    /** The radio is one programme and plays on one device: picked here, it moves here from wherever it was. */
    fun watch(context: Context) { if (now.mine || starting) watching = true else start(context, true) }
    /** It has the stage here. */
    val airs get() = watching && now.on && (now.mine || now.wanted)
    /** June, live, in its place: it goes on, with its keys in the small bar over the compose bar. */
    fun chat() { watching = false }
    /** From June, live, to the radio, and back. */
    fun swap(context: Context) { if (airs || starting && watching) chat() else watch(context) }
    fun press() { if (now.mine) step("press") }
    fun play() { if (now.mine && now.paused) step("press") }
    fun pause() { if (now.mine && !now.paused) step("press") }
    fun skip() = step("skip")
    /** "Tell me more": of the story just heard, and then on. SEEN: asked on a screen that names the story. */
    fun more(seen: Boolean = false) { if (tells) step("more", seen) }
    /** The headphones pressed KEY. True if it asked for more, with the sound of a key going down for a hand that sees none. */
    fun tapped(key: Int): Boolean {
        if (!tells || !now.asks(key)) return false
        Log.i(TAG, "radio: more, by the headphones")
        if (StyleChoice.sounds != "off") runCatching { context!!.assets.open("sounds/tape-key.wav").use { it.readBytes() } }.onSuccess { speech?.ring(it) }
        more()
        return true
    }
    fun back() = step("back")
    /** The words were read: on to the next. */
    fun pass() { if (now.mine) step("pass") }
    fun replay(id: String) = step("replay", id)
    /** The first story of today again. */
    fun first() = step("first", java.time.LocalDate.now().atStartOfDay(java.time.ZoneId.systemDefault()).toInstant().toEpochMilli())
    fun off() { watching = false; step("off") }
    /** The user speaks to June or sends her a message: it waits until it is asked for again, and her chat is up. Writing one does not stop it (Jon, 2026-12-30). */
    fun give() {
        watching = false
        if (now.wanted || starting) step("give")
    }

    // ---- What happens around it ----

    /** A screen of June's came to her daemon, which has the radio or does not. */
    fun linked(context: Context, link: Link, able: Boolean) {
        this.able = able
        this.link = link
        this.context = context.applicationContext
    }
    /** LINK may be asked now. Without a connection of its own the phone hears by it how things stand. */
    fun ready(link: Link) { if (able && wire == null && link === this.link) link.radio("get") }
    fun unlinked(link: Link) { if (this.link === link) this.link = null }
    /** What LINK heard of it: how it goes on another device. */
    fun told(link: Link, reply: JSONObject) {
        if (wire != null || link !== this.link) return
        if (!reply.optBoolean("on") && !going) return
        begin(context ?: return)
        step("take", reply)
        if (!reply.optBoolean("on")) watching = false
    }
    /** June may have begun to speak elsewhere in the app, or be done. */
    fun floor() { if (speech != null) main.post { if (speech != null) step("hold", JSONArray(listOf("june", Speech.taken))) } }

    private fun say(context: Context, words: String) = Toast.makeText(context, words, Toast.LENGTH_LONG).show()
    private fun step(what: String, more: Any? = null) { steps.trySend(what to more) }

    private fun begin(context: Context) {
        if (going) return
        going = true
        this.context = context.applicationContext
        scope.launch {
            val rules = runCatching { Decisions.load(this@Workshop.context!!) }.onFailure { Log.w(TAG, "radio: no rules: $it") }.getOrNull() ?: run { going = false; return@launch }
            for ((what, more) in steps) {
                val text = rules.callOrNull("radio.step", what, System.currentTimeMillis(), more)
                if (what == "tune") starting = false
                if (text != null) carry(JSONObject(text))
            }
        }
    }

    private fun open() {
        val context = context!!
        speech = Speech(context, send = { request, id -> wire?.send(request, id) == true }, programme = true).also {
            it.onRoute = { _, next ->
                // Headphones came off, now or while June could not be reached: never on into the room.
                val was = route
                if (was != null && !was.speaker && (next == null || next.speaker)) step("pause", "output")
                route = next
            }
        }
        wire = Wire(context, ::hear, ::lost, { say(context, "June does not answer this phone"); off(); shut() }).also { it.open() }
    }

    private fun hear(reply: JSONObject) {
        val speech = speech ?: return
        when (reply.optString("type")) {
            "hello" -> {
                val all = reply.optJSONArray("features") ?: JSONArray()
                val features = (0 until all.length()).map(all::optString)
                speech.supported = "speech" in features
                speech.castSupported = "cast" in features
                speech.linesSupported = "lines" in features
                deepens = "radio-more" in features
                if ("radio" !in features) { say(context!!, "June has no radio yet"); off(); shut() }
            }
            "view" -> if (!linked) {
                linked = true
                tries = 0
                speech.listen(true)
                speech.stage(this, false)
                step("hold", JSONArray(listOf("june", Speech.taken)))
                step("linked")
            }
            "radio" -> step("take", reply)
            "speech" -> speech.receive(reply)
        }
    }

    /** The network went, as it does on the way: what is made is said, and it goes on once June is back. */
    private fun lost() {
        if (wire == null) return
        if (linked) step("hold", JSONArray(listOf("link", true)))
        linked = false
        speech?.listen(false)
        main.removeCallbacks(again)
        main.postDelayed(again, minOf(30_000L, 1000L shl minOf(tries++, 5)))
    }

    /** Nobody hears it here any more. */
    private fun shut() {
        starting = false
        sting("")
        main.removeCallbacks(again); main.removeCallbacks(waking); main.removeCallbacks(reading)
        forget(false)
        route = null
        quiet()
        speech?.apply { onRoute = null; stage(null, false); reset() }
        speech = null
        wire?.close()
        wire = null
        linked = false
        claim(false)
        Airing.stop()
        link?.takeIf { able }?.radio("get")
    }

    // ---- What the rules ask ----

    private fun carry(view: JSONObject) {
        now = OnAir(view)
        view.optJSONArray("heard")?.let { heard = it }
        if (now.phase != "saying") main.removeCallbacks(reading)
        claim(now.mine && !now.paused)
        val todo = view.getJSONArray("todo")
        for (i in 0 until todo.length()) {
            val t = todo.getJSONObject(i)
            when {
                t.has("stop") -> quiet()
                t.has("pause") -> if (speech?.state == "audio") speech?.hold() else speech?.go("")
                t.has("resume") -> if (beat.isEmpty()) tell(now.line, listOf(now.line)) else if (speech?.state == "paused") speech?.hold() else speech?.go(beat)
                // Before June has greeted this phone nothing may be sent; `linked` asks for what is wanted then.
                t.has("send") -> if (linked) wire?.send(t.getJSONObject("send").put("op", "radio"), "radio-${UUID.randomUUID()}")
                t.has("sting") -> sting(t.getString("sting"))
                t.has("say") -> tell(t.getString("say"), t.getJSONArray("lines").let { l -> List(l.length()) { l.getString(it) } })
                t.has("read") -> main.postDelayed(reading, t.getLong("read"))
                t.has("wake") -> { main.removeCallbacks(waking); main.postDelayed(waking, maxOf(1L, t.getLong("wake"))) }
            }
        }
        // Nothing asked for waits longer than June lets it.
        if (now.phase != "saying" && now.phase != "paused" && (now.paused || now.held)) quiet()
        if (speech == null) return
        if (!now.wanted) { if (!starting) shut(); return }
        forget(now.paused || !now.mine)
        Airing.show()
    }

    /** Paused, or never got, it is given up after a while from when that began. */
    private fun forget(on: Boolean) {
        if (on == waits) return
        val alarms = (context ?: return).getSystemService(AlarmManager::class.java)
        waits = on
        if (on) alarms.set(AlarmManager.ELAPSED_REALTIME_WAKEUP, SystemClock.elapsedRealtime() + FORGOTTEN, "june:radio", forgotten, main)
        else alarms.cancel(forgotten)
    }

    /** The sound is the programme's as a whole, between two lines as well, and so is the phone awake. */
    private fun claim(wanted: Boolean) {
        val context = context ?: return
        val manager = context.getSystemService(AudioManager::class.java)
        if (awake == null) awake = context.getSystemService(PowerManager::class.java).newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "june:radio").apply { setReferenceCounted(false) }
        if (!wanted) {
            focus?.let { focus = null; manager.abandonAudioFocusRequest(it) }
            main.removeCallbacks(stay)
            if (awake?.isHeld == true) awake?.release()
            return
        }
        if (awake?.isHeld != true) { main.removeCallbacks(stay); stay.run() }
        // While June speaks here the sound is hers: asking for it would cut her off. `floor` tells when she is done.
        if (focus != null || Speech.taken) return
        lateinit var mine: AudioFocusRequest
        mine = AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN).setAudioAttributes(Route.SOUND).setWillPauseWhenDucked(true)
            .setOnAudioFocusChangeListener({ change ->
                if (focus === mine) when (change) {
                    AudioManager.AUDIOFOCUS_LOSS_TRANSIENT_CAN_DUCK -> speech?.lower(true)
                    AudioManager.AUDIOFOCUS_GAIN -> { speech?.lower(false); step("hold", JSONArray(listOf("focus", false))) }
                    // A call, a direction to turn, or June's own words: it is back after. Android says so once, whoever takes the
                    // sound after that, so a call that comes while June speaks is known by this alone.
                    AudioManager.AUDIOFOCUS_LOSS_TRANSIENT -> step("hold", JSONArray(listOf("focus", true)))
                    // Another app plays now. Paused first, or it would be asked for again and that app stopped in its turn.
                    else -> { step("pause", "focus"); step("hold", JSONArray(listOf("focus", false))) }
                }
            }, main).build()
        if (manager.requestAudioFocus(mine) == AudioManager.AUDIOFOCUS_REQUEST_GRANTED) {
            focus = mine
            // Being given it is not told as getting it back, which it may have waited for when it was let go.
            step("hold", JSONArray(listOf("focus", false)))
        } else step("pause", "focus")
    }

    /** One of the programme's stings (desktop/sounds/radio), over any before it; "" for quiet. */
    private fun sting(name: String) {
        stings?.let { stings = null; runCatching { it.release() } }
        if (name.isEmpty() || !now.mine || focus == null || StyleChoice.sounds == "off" || StyleChoice.sounds == "clicks") return
        val player = android.media.MediaPlayer()
        runCatching {
            context!!.assets.openFd("sounds/radio/$name.ogg").use { player.setDataSource(it.fileDescriptor, it.startOffset, it.length) }
            player.setAudioAttributes(Route.SOUND)
            player.setOnCompletionListener { if (stings === it) stings = null; it.release() }
            player.setOnErrorListener { it, _, _ -> if (stings === it) stings = null; it.release(); true }
            player.prepare()
            player.start()
            stings = player
        }.onFailure { Log.w(TAG, "radio: no sting $name: $it"); player.release() }
    }

    // ---- Its voice ----

    /** The line being said, the lines asked for and not yet over, and what the voice told of each, for whoever comes to watch. */
    private var beat = ""
    private var coming = listOf<String>()
    private val made = LinkedHashMap<String, MutableList<(Lines) -> Unit>>()
    private var viewer: Lines? = null
    private var follows = false

    private fun tell(id: String, lines: List<String>) {
        turn++
        beat = ""
        if (coming.firstOrNull() != id) {
            coming = emptyList()
            for (line in lines) made.remove(line)
            if (speech?.say(lines, arrived = false) == true) coming = lines
        }
        if (id !in coming) return unsaid()
        beat = id
        speech?.go(id)
    }
    private fun unsaid() = step("unsaid", 1200 + now.letters * 62)
    private fun quiet() {
        val was = coming.isNotEmpty() || beat.isNotEmpty()
        beat = ""; coming = emptyList()
        if (was) speech?.hush()
    }
    private fun note(item: String, what: (Lines) -> Unit) {
        made.getOrPut(item) { ArrayList() } += what
        while (made.size > 40) made.remove(made.keys.first())
        if (follows) viewer?.let(what)
    }

    override fun said(items: List<String>) {
        val none = coming - items.toSet()
        coming = coming - none.toSet()
        if (beat in none) { beat = ""; unsaid() }
    }
    override fun words(item: String, text: String) {
        note(item) { it.words(item, text) }
        if (item == beat) speech?.go(item)
    }
    override fun made(item: String, mouth: String, starts: List<Float>, seconds: Float?, last: Boolean) = note(item) { it.made(item, mouth, starts, seconds, last) }
    override fun over(item: String, unsaid: Boolean) {
        coming = coming - item
        if (item != beat) return
        beat = ""
        if (follows) viewer?.over(item, unsaid)
        if (unsaid) unsaid() else step("ended")
    }
    override fun dropped(failed: Boolean) {
        val was = beat
        beat = ""; coming = emptyList()
        if (was.isNotEmpty()) if (failed) unsaid() else step("dropped", "")
    }

    /** The voice for the living comic's stage, to be followed and not told what to say: it comes and goes, and no line begins again for it. */
    val seen = object : Teller {
        override val state get() = if (beat.isEmpty()) "idle" else speech?.state ?: "idle"
        override fun stage(lines: Lines?, news: Boolean) { viewer = lines; follows = false }
        override fun say(items: List<String>, arrived: Boolean): Boolean {
            val to = viewer
            follows = false
            // Once it has taken down what it asked for: all that was told of these lines before it came.
            main.post { if (viewer === to && to != null) { for (item in items) made[item]?.toList()?.forEach { it(to) }; follows = true } }
            return true
        }
        override fun go(item: String) {}
        override fun skip(item: String, at: Float?) { if (item == beat) speech?.skip(item, at) }
        override fun hold() {}
        override fun hush() {}
        override fun along() = if (beat.isEmpty()) null else speech?.along()
        override fun ring(wav: ByteArray) {}
    }
}
