package net.suderman.june

import android.os.SystemClock
import android.util.Log
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import org.json.JSONArray
import org.json.JSONObject
import kotlin.math.ceil
import kotlin.math.max

/**
 * A subtitle: its words, the seconds it is up from and to, and, where it is heard, when each word begins. Unheard, MURMUR
 * is June's mouth while it passes.
 */
internal class Cue(val words: String, val at: Float, val until: Float, val starts: List<Float>?, val murmur: List<Int>)

/** What living.act should do when speech is dropped without failing: pause a replay, defer unheard live lines on recording, or cut. */
internal fun dropAction(band: Boolean, recording: Boolean, said: Float): String = when {
    band -> "pause"
    recording -> if (said <= 0f) "defer" else "defer-next"
    else -> "cut"
}

/**
 * What is being said on the phone's living comic and how far along it is. The rules say which line comes when
 * (android/js/living.mjs); this carries them out with June's one voice here (Speech.kt), or at reading speed without it, as
 * desktop/StageScroll.qml and desktop/StageSpeech.qml do. On the main thread. ACT tells the rules what happened, and WORDS
 * makes subtitles of what is known of a line's sound.
 */
internal class Telling(
    private val scope: CoroutineScope,
    private val speech: Teller,
    /** From a line's start until whoever says it has turned to it, ms. */
    private val lead: Long,
    private val act: (String) -> Unit,
    private val recording: () -> Boolean = { Dictation.recording },
    private val words: suspend (JSONArray, String) -> JSONObject?,
) : Lines {
    /** The stage as the rules last had it. */
    var scene by mutableStateOf<JSONObject?>(null)
        private set
    /** The line's subtitles so far, which is up, and how many of its words have begun: -1 while nothing is heard. */
    var cues by mutableStateOf(emptyList<Cue>())
        private set
    var up by mutableIntStateOf(-1)
        private set
    var lit by mutableIntStateOf(-1)
        private set
    /** The voice is taking its time to begin. */
    var late by mutableStateOf(false)
        private set
    /** How much of the line has been said, up to 1. */
    var share by mutableFloatStateOf(0f)
        private set
    /** The scroll is in sight, with a voice to say its lines. */
    var near by mutableStateOf(false)
        private set
    /** Counts the times it came into sight: what is new at one of them is no news. */
    var arrivals = 0
        private set
    var chime: ByteArray? = null

    /** One part of a line as the voice makes it: where in the line it starts, its mouth levels, its sentences and its length. */
    private class Part(val text: String, val from: Float) { var mouth = ""; var starts = listOf<Float>(); var seconds: Float? = null }
    private class Track { val parts = ArrayList<Part>(); var mouth = ""; var seconds = 0f; var whole = false }

    private val tracks = HashMap<String, Track>()
    /** The lines asked for and not yet over, and those nobody here can say. */
    private var coming = listOf<String>()
    private val unsaid = HashSet<String>()
    /** The line being said, or about to be. */
    private var beat = ""
    private var turn = 0
    private var on = ""
    private var said = 0f
    private var telling = false
    private var run: Job? = null
    private var lips = emptyList<Int>()

    private val line get() = scene?.optString("line").orEmpty()
    private val aloud get() = near && scene?.optBoolean("aloud") == true && line !in unsaid

    /** The mouth of whoever is heard, from 0 to 4; null while nobody is. */
    val level: Int? get() = if (beat.isEmpty() || !aloud) null else if (speech.state == "audio" && said > 0) lips.getOrElse((said * 12).toInt()) { 0 } else 0
    /** Someone is heard, not only about to be. */
    val speaking get() = level != null && said > 0
    private var uttered = 0L
    /** She utters something of SECONDS ahead of her words: they wait for it. */
    fun utter(seconds: Float) { uttered = SystemClock.elapsedRealtime() + (seconds * 1000).toLong() }

    /** The scroll came into sight; what arrives is its own to ask for if it shows the present (NEWS). */
    fun attach(news: Boolean) {
        if (!near) { near = true; arrivals++ }
        speech.stage(this, news)
    }

    /** It is no longer in sight. Whatever had begun is said to its end, as it is anywhere else. */
    fun detach() {
        if (!near) return
        // One that is held stays held: "pause" would let it go.
        val was = aloud && scene?.optBoolean("play") == true && on == "playing"
        near = false
        run?.cancel()
        beat = ""; coming = emptyList(); telling = false; late = false
        speech.stage(null, false)
        if (was) act(if (scene?.optBoolean("band") == true) "pause" else "close")
    }

    /** Take up the stage as the rules have it now. */
    fun take(next: JSONObject?) {
        scene = next
        if (next == null) return hush()
        if (next.optBoolean("ring")) chime?.let(speech::ring)
        val now = next.optString("on")
        val before = on
        on = now
        if (!next.optBoolean("play")) hush()
        else if (next.optInt("turn") != turn) begin(next)
        else {
            if (before == "playing" && now == "paused") hold() else if (before == "paused" && now == "playing") resume()
            if (!aloud) cues = silent(next)
        }
        turn = next.optInt("turn")
    }

    private fun strings(all: JSONArray?) = List(all?.length() ?: 0) { all!!.getString(it) }
    private fun cues(all: JSONArray?) = List(all?.length() ?: 0) { i ->
        val c = all!!.getJSONObject(i)
        Cue(c.getString("words"), c.getDouble("at").toFloat(), c.getDouble("until").toFloat(),
            c.optJSONArray("starts")?.let { s -> List(s.length()) { s.getDouble(it).toFloat() } }, c.optJSONArray("murmur")?.let { m -> List(m.length()) { m.getInt(it) } } ?: emptyList())
    }
    private fun silent(scene: JSONObject) = cues(scene.optJSONArray("cues"))

    /** The subtitle the reader has skipped to, until the sound goes on from it; -1 for none. */
    private var wanted = -1
    private var silenced = false
    private var passed = 0

    /**
     * A press on the subtitle is on to the next: that one is up at once, and the sound goes on from it as soon as that much is
     * made. Past the last it is on to the next line. A line that is held stays held.
     */
    fun skip() {
        val scene = scene ?: return
        if (on != "playing" && on != "paused" || up < 0 && !late) return
        val to = maxOf(up, wanted, 0) + 1
        val held = on == "paused"
        if (scene.optBoolean("writing") && to >= cues.size) return
        if (to >= cues.size && (!telling || !aloud || held && all())) return act("skip")
        // Held before it began: Play begins it there.
        if (!telling) { wanted = to; up = to; return }
        if (to < cues.size) { up = to; lit = if (aloud) 0 else -1 }
        if (!aloud) { said = cues[to].at; return }
        wanted = to
        if (!held) goOn()
    }

    /** No more words of the line are to come, as far as its letters tell before it is whole. */
    private fun all() = tracks[line]?.let { track -> track.whole || track.parts.sumOf { it.text.length } >= (scene?.optInt("letters") ?: 0) * 0.8 } == true

    private fun goOn() {
        val track = tracks[line]
        val part = track?.parts?.lastOrNull()
        if (wanted < 0 || !telling || !aloud || on != "playing" || beat.isEmpty() || part == null || cues.isEmpty()) return
        val cue = cues.getOrNull(wanted)
        if (cue != null) {
            up = wanted; lit = 0
            // With enough made behind it, where it begins will not move.
            if (part.seconds != null || track.seconds > cue.at + 0.5f) {
                wanted = -1; silenced = false; said = cue.at
                speech.skip(line, max(0f, cue.at - part.from))
            } else if (!silenced) { silenced = true; speech.skip(line, null) }
        } else if (passed != track.parts.size) {
            // The rest of the line is not here yet: this part of it is passed over, and what follows is looked at when it comes.
            passed = track.parts.size; silenced = false
            speech.skip(line, -1f)
        }
    }

    private fun begin(scene: JSONObject) {
        run?.cancel()
        wanted = -1; silenced = false; passed = 0
        up = -1; lit = -1; said = 0f; share = 0f; late = false; telling = false; lips = emptyList()
        val id = line
        val rest = strings(scene.optJSONArray("rest"))
        val news = scene.optBoolean("news")
        // Over again while it is being said: the sound in hand is well into it.
        val over = beat == id
        beat = ""
        Log.i(TAG, "telling: begin line=$id aloud=${scene.optBoolean("aloud")} near=$near rest=${rest.size} news=$news")
        // Held before it began, a line shows how it starts, and Play asks for its voice.
        if (on == "paused") { quiet(); cues = silent(scene).map { Cue(it.words, it.at, it.until, null, emptyList()) }; up = if (cues.isEmpty()) -1 else 0 }
        else if (scene.optBoolean("aloud") && near) { cues = emptyList(); if (over || id !in coming) ask(rest, news) } else { quiet(); cues = silent(scene) }
        run = scope.launch {
            delay(lead)
            while (SystemClock.elapsedRealtime() < uttered) delay(20)
            if (on == "paused") { while (on == "paused") delay(40); up = -1; cues = if (aloud) emptyList() else silent(scene) }
            telling = true
            if (!aloud && wanted >= 0) { said = cues.getOrNull(wanted)?.at ?: 0f; wanted = -1 }
            // Cut off while it waited for its turn: once more, and if it fails now the line is read instead.
            if (aloud && id !in coming) ask(rest, news)
            if (aloud) { beat = id; speech.go(id); goOn() }
            tell(id)
        }
    }

    private suspend fun tell(id: String) {
        val asked = SystemClock.elapsedRealtime()
        var was = asked
        var heard = false
        while (true) {
            delay(40)
            val now = SystemClock.elapsedRealtime()
            val dt = (now - was) / 1000f
            was = now
            if (on != "playing") continue
            if (aloud) {
                val part = tracks[id]?.parts?.lastOrNull()
                val at = speech.along()
                if (beat != id || part == null || at == null) { late = !heard && up < 1 && now - asked >= 300; continue }
                heard = true
                late = false
                val track = tracks.getValue(id)
                said = max(said, part.from + at.coerceIn(0f, max(0f, track.seconds - part.from)))
                val length = if (track.whole) track.seconds else max(track.seconds, (scene?.optInt("letters") ?: 0) / 15f)
                share = (said / max(length, 0.1f)).coerceIn(0f, 1f)
                show()
            } else {
                if (late || heard || cues.isEmpty()) { late = false; heard = false; scene?.let { cues = silent(it) } }
                said += dt
                show()
                val end = cues.lastOrNull()?.until ?: 0f
                share = (said / max(end, 0.9f)).coerceIn(0f, 1f)
                if (scene?.optBoolean("writing") != true && said >= max(end, 0.9f)) { up = -1; act("ended"); return }
            }
        }
    }

    /** The subtitle up now. It never goes back, though what is known of a voice in the making may move. */
    private fun show() {
        var at = if (cues.isEmpty()) -1 else 0
        cues.forEachIndexed { i, cue -> if (cue.at <= said + 0.05f) at = i }
        val words = cues.getOrNull(at)?.starts?.count { it <= said + 0.05f } ?: -1
        if (up < cues.size && (up > at || up == at && lit >= words)) return
        up = at
        lit = words
    }

    private fun ask(rest: List<String>, news: Boolean) {
        coming = emptyList()
        for (id in rest) { tracks.remove(id); unsaid.remove(id) }
        if (speech.say(rest, news)) coming = rest else unsaid += rest
    }

    private fun hold() { if (beat.isNotEmpty()) if (speech.state == "audio") speech.hold() else speech.go("") }

    private fun resume() {
        if (beat.isNotEmpty() && wanted >= 0) goOn()
        else if (beat.isNotEmpty()) { if (speech.state == "paused") speech.hold() else speech.go(beat) }
        // Cut off meanwhile: from the line's beginning. One that had not begun goes on by itself.
        else if (telling && aloud) scene?.let(::begin)
    }

    /** Whatever the voice still had to say is dropped. */
    private fun quiet() {
        beat = ""
        if (coming.isEmpty()) return
        coming = emptyList()
        speech.hush()
    }

    private fun hush() {
        run?.cancel()
        telling = false; late = false; up = -1; lit = -1; cues = emptyList(); share = 0f
        quiet()
    }

    override fun said(items: List<String>) {
        val none = coming - items.toSet()
        if (none.isNotEmpty()) Log.i(TAG, "telling: daemon skipped=${none.joinToString(",")}")
        coming = coming - none.toSet()
        unsaid += none
        if (beat in none) beat = ""
    }

    override fun words(item: String, text: String) {
        // Something else read out, as over a day of the past: nobody here has to turn to it.
        if (item !in coming) return speech.go(item)
        val track = tracks.getOrPut(item) { Track() }
        val from = ceil(track.seconds * 12) / 12
        track.parts += Part(text, from)
        track.mouth = track.mouth.padEnd(Math.round(from * 12), '0')
        track.seconds = from
        if (item == beat) speech.go(item)
        redraw()
    }

    override fun made(item: String, mouth: String, starts: List<Float>, seconds: Float?, last: Boolean) {
        val track = tracks[item] ?: return
        val part = track.parts.lastOrNull() ?: return
        part.mouth += mouth
        part.starts += starts
        if (seconds != null) part.seconds = seconds
        track.mouth += mouth
        track.seconds = part.from + (seconds ?: (part.mouth.length / 12f))
        track.whole = last
        redraw()
    }

    override fun over(item: String, unsaid: Boolean) {
        if (item !in coming) return
        coming = coming - item
        val was = beat == item
        if (was) beat = ""
        if (unsaid) { Log.i(TAG, "telling: unsaid line=$item"); this.unsaid += item }
        else if (was) { run?.cancel(); share = 1f; act("ended") }
    }

    override fun dropped(failed: Boolean) {
        val was = beat
        val left = coming
        if (was.isNotEmpty() || left.isNotEmpty()) Log.i(TAG, "telling: dropped failed=$failed beat=$was left=${left.size}")
        beat = ""; coming = emptyList()
        // A voice that failed leaves the line to be read; recording keeps unheard lines queued, and anything else ends it.
        if (failed) { if (was.isNotEmpty()) unsaid += was }
        else if ((was.isNotEmpty() || left.isNotEmpty()) && scene?.optBoolean("aloud") == true && on == "playing") {
            val action = dropAction(scene?.optBoolean("band") == true, recording(), said)
            if (action != "pause") { run?.cancel(); telling = false; late = false }
            act(action)
        }
    }

    private var stale = false
    private var drawing = false

    /** The heard line's subtitles again, as more of its sound is known. */
    private fun redraw() {
        stale = true
        if (drawing) return
        drawing = true
        scope.launch {
            try {
                while (stale) {
                    stale = false
                    val id = line
                    val track = tracks[id]?.takeIf { aloud } ?: continue
                    val parts = JSONArray(track.parts.map { p -> JSONObject().put("text", p.text).put("from", p.from.toDouble()).put("mouth", p.mouth).put("starts", JSONArray(p.starts.map(Float::toDouble))).put("seconds", p.seconds?.toDouble()) })
                    val made = words(parts, track.mouth) ?: continue
                    if (id != line || !aloud) continue
                    cues = cues(made.optJSONArray("cues"))
                    lips = made.optJSONArray("lips").let { l -> List(l?.length() ?: 0) { l!!.getInt(it) } }
                    goOn()
                }
            } finally { drawing = false }
        }
    }
}
