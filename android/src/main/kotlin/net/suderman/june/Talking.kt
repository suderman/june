package net.suderman.june

import org.json.JSONArray
import org.json.JSONObject

/** The short sounds of a hands-free exchange. What precedes June's own words is another (Attention in Speech.kt). */
internal enum class Tone { Listening, Sent, Closed }

/** The phone, to an exchange. */
internal interface Phone {
    /** Why now is no time for it, or null: no headphones, a call, a recording on June's screen. */
    fun refuses(): String?
    /** Stay awake and hold the notification until [end]. READY tells, in a moment, whether Android allows it. */
    fun begin(ready: (Boolean) -> Unit)
    fun shows(stage: Talking.Stage)
    /** Into the headphones and nowhere else. DONE comes even when it could not be played. */
    fun play(tone: Tone, done: () -> Unit)
    /** What he may see later, without his words: his message waits for June. */
    fun waits()
    fun end()
}

/** June's side, over a connection of the exchange's own. It tells what happens through [Talking]. */
internal interface Replies {
    fun open()
    /** His message is in the outbox under ID: tell when June has it, and what she answers. */
    fun expect(id: String)
    /** Say reply ITEM in the headphones. DONE when it was said, or could not be. */
    fun say(item: String, done: () -> Unit)
    fun hush()
    fun close()
}

/**
 * A conversation with June that needs neither hand nor screen, from a hold on an earbud until one of the two has nothing
 * more to say. He speaks, a pause ends it, June answers, and the microphone opens again for a moment. It only ever does
 * after an answer to him, in a conversation he began. MAKE gives a message to record, to be sent under an id, and tells
 * [spoke], [paused] and, once so many milliseconds of its sound held no word, [silent]. Everything is on the main thread.
 *
 * A pause may have been a thought. So the microphone goes on after it, into another message, until he has heard that the
 * first one is sent. If he goes on, that is his next message. No word falls between.
 */
internal class Talking(private val phone: Phone, private val replies: Replies, private val later: Later, private val make: (String, Long?) -> Dictating) {
    enum class Stage { Idle, Listening, Sending, Waiting, Speaking }

    companion object {
        /** How long the microphone waits for the first word: after a hold, and after an answer. */
        const val FIRST = 8_000L
        const val AGAIN = 6_000L
        /** A second hold sooner than this was meant as the first. */
        const val TWICE = 1_000L
        /** June takes a message in a second or two when she can be reached. */
        const val TAKEN = 12_000L
        /** An answer later than this comes as any other does, by notification. */
        const val ANSWER = 180_000L
        /** She has the message and does nothing: there will be no answer. */
        const val NOTHING = 8_000L
    }

    /** One message. HE HAS SPOKEN in it, or PAUSED after that. */
    private class Turn(val id: String, val message: Dictating) { var spoke = false; var paused = false; var was = Dictating.Stage.Idle }

    var stage = Stage.Idle
        private set(value) { field = value; phone.shows(value) }
    private var now: Turn? = null
    /** What he may be saying after the pause that ended [now]. */
    private var tail: Turn? = null
    /** The microphone has been open long enough for another hold to mean something. */
    private var settled = false
    private var timers = ArrayList<() -> Unit>()
    /** His message is in the outbox. */
    private var kept = false
    /** June has it. */
    private var taken = false
    private val answers = ArrayDeque<String>()
    private var answered = false
    private var resting = false
    /** The tone for Sent is sounding: her words wait for it. */
    private var sounding = false
    /** Over, with the microphone open until the last tone has sounded: the headphones lose sound as they turn from a call. */
    private var closing = emptyList<Turn>()
    /** Which exchange this is, so that nothing late from one reaches the next. */
    private var turn = 0

    private fun after(millis: Long, run: () -> Unit) { timers += later.after(millis, run) }
    private fun calm() { timers.forEach { it() }; timers = ArrayList() }

    /** A touch and hold on an earbud. */
    fun held() {
        when (stage) {
            Stage.Idle -> {
                close()
                if (phone.refuses() != null) return
                val mine = ++turn
                settled = false
                stage = Stage.Listening
                phone.begin { up -> if (turn == mine) if (up) { replies.open(); listen(FIRST) } else end(null) }
            }
            Stage.Listening -> if (settled) if (now?.spoke == true) finish() else end(Tone.Closed)
            // His words are on their way, and in a moment June has them.
            Stage.Sending -> {}
            Stage.Waiting, Stage.Speaking -> { replies.hush(); listen(FIRST) }
        }
    }

    /** A tap while June speaks: enough. */
    fun tapped() { if (stage == Stage.Speaking) { replies.hush(); end(null) } }

    /** Stop, on the notification. What he was saying is thrown away. */
    fun stop() {
        if (stage == Stage.Idle) return
        drop(now)
        replies.hush()
        end(null)
    }

    /** The headphones went, or a call came. What he has said so far is kept for June's screen, and a notification says so. */
    fun interrupted(why: String) {
        if (stage == Stage.Idle) return
        val saying = if (stage == Stage.Listening) now else tail?.takeIf { it.spoke }?.also { tail = null }
        if (saying === now) now = null
        replies.hush()
        end(null)
        saying?.message?.stop(why)
    }

    private fun close() { closing.forEach(::drop); closing = emptyList() }

    private fun drop(turn: Turn?) { turn?.message?.also { it.changed = null }?.cancel() }

    private fun begin(wait: Long?): Turn {
        val id = SendQueue.newId()
        val made = Turn(id, make(id, wait))
        made.message.changed = { next -> val was = made.was; made.was = next; moved(made, was, next) }
        return made
    }

    private fun listen(wait: Long) {
        calm()
        drop(tail)
        tail = null
        phone.refuses()?.let { return end(null) }
        settled = false
        fresh(begin(wait)).message.start()
    }

    /** NEXT is his message now, and nothing has come of it yet. */
    private fun fresh(next: Turn): Turn {
        now = next
        kept = false
        taken = false
        sounding = false
        answers.clear()
        answered = false
        resting = false
        stage = Stage.Listening
        return next
    }

    private fun moved(which: Turn, was: Dictating.Stage, next: Dictating.Stage) {
        val over = next == Dictating.Stage.Idle || next == Dictating.Stage.Kept
        if (which === tail && over) tail = null
        if (which !== now) return
        if (next == Dictating.Stage.Recording) {
            phone.play(Tone.Listening) {}
            after(TWICE) { settled = true }
        }
        if (!over) return
        if (next == Dictating.Stage.Idle && was == Dictating.Stage.Sending) {
            kept = true
            // Asked for before the network is, so an answer cannot come first.
            after(TAKEN) { phone.waits(); end(Tone.Closed) }
            replies.expect(which.id)
            goesOn()
        } else if (!goesOn(anyway = true)) end(Tone.Closed)
    }

    /** He spoke on after the pause, and what he said before it is out of the way: this is his message now. */
    private fun goesOn(anyway: Boolean = false): Boolean {
        val next = tail?.takeIf { it.spoke } ?: return false
        if (!kept && !anyway) return false
        calm()
        tail = null
        settled = true
        fresh(next)
        if (next.paused) finish(on = true)
        return true
    }

    /** His first word in message ID. */
    fun spoke(id: String) {
        tail?.takeIf { it.id == id }?.let { it.spoke = true; goesOn(); return }
        now?.takeIf { it.id == id }?.spoke = true
    }

    /** He stopped speaking in message ID for long enough. */
    fun paused(id: String) {
        tail?.takeIf { it.id == id }?.let { it.paused = true; return }
        if (stage == Stage.Listening && now?.id == id && now?.spoke == true) finish(on = true)
    }

    /** He said nothing in message ID. */
    fun silent(id: String) {
        if (stage != Stage.Listening || now?.id != id || now?.spoke == true) return
        end(Tone.Closed)
    }

    /** Send it. ON goes on listening. */
    private fun finish(on: Boolean = false) {
        val message = now?.message?.takeIf { it.stage == Dictating.Stage.Recording } ?: return
        calm()
        stage = Stage.Sending
        // First, so the two recordings meet.
        if (on) begin(null).also { tail = it }.message.start()
        message.finish()
    }

    /** June has message ID. */
    fun taken(id: String) {
        if (stage != Stage.Sending || !kept || now?.id != id) return
        calm()
        taken = true
        stage = Stage.Waiting
        sounding = true
        phone.play(Tone.Sent) {
            if (sounding && now?.id == id) {
                sounding = false
                drop(tail)
                tail = null
                next()
            }
        }
    }

    /** June answered with ITEM, one of perhaps several. */
    fun answered(item: String) {
        if (!taken || stage != Stage.Waiting && stage != Stage.Speaking) return
        answers += item
        next()
    }

    /** She has nothing more to do about it for now, or, with ON false, is at it. */
    fun rests(on: Boolean) {
        if (resting == on) return
        resting = on
        next()
    }

    private fun next() {
        if (stage != Stage.Waiting || sounding) return
        val item = answers.removeFirstOrNull()
        calm()
        when {
            item != null -> {
                answered = true
                stage = Stage.Speaking
                val mine = now
                replies.say(item) { if (stage == Stage.Speaking && now === mine) { stage = Stage.Waiting; next() } }
            }
            resting && answered -> listen(AGAIN)
            else -> after(if (resting) NOTHING else ANSWER) { end(Tone.Closed) }
        }
    }

    /** Over. What he sent goes on by itself. */
    private fun end(tone: Tone?) {
        calm()
        close()
        closing = listOfNotNull(now, tail).filter { it.message.open }
        closing.forEach { it.message.changed = null }
        now = null
        tail = null
        kept = false
        taken = false
        sounding = false
        stage = Stage.Idle
        replies.close()
        val mine = ++turn
        if (tone == null) {
            close()
            phone.end()
        } else phone.play(tone) { if (turn == mine) { close(); phone.end() } }
    }
}

/**
 * Reads June's view for what follows message REF: whether she has it, the numbers of what she answers, once each and in
 * order, and whether she rests. Only what answers the phone app counts, so nothing June begins of herself is among it.
 */
internal class Answer(private val ref: String) {
    private var from = 0L
    private val seen = HashSet<String>()
    private var running = false
    private var queued = 0
    val taken get() = from > 0
    val rests get() = taken && !running && queued == 0

    /** The new answers in FRAME, a view or its changes. */
    fun read(frame: JSONObject): List<String> {
        frame.optJSONObject("state")?.let {
            // Her own check of something is not about him.
            running = it.optBoolean("running") && !it.optBoolean("looking")
            queued = it.optInt("queued")
        }
        val items = frame.optJSONArray("items")?.let(::objects)
            ?: objects(frame.optJSONArray("changes") ?: JSONArray()).filter { it.optString("op") == "put" }.mapNotNull { it.optJSONObject("item") }
        val out = ArrayList<String>()
        for (item in items) {
            val number = item.optString("id").toLongOrNull() ?: continue
            if (from == 0L) { if (item.optString("ref") == ref) from = number; continue }
            if (number <= from || item.optBoolean("private") || item.has("error")) continue
            val his = when (item.optString("kind")) {
                "assistant" -> !item.optBoolean("streaming") && item.optString("answers") == "app" && !QUIET.matches(item.optString("text"))
                "patter" -> true
                else -> false
            }
            if (his && item.optString("text").isNotBlank() && seen.add(item.getString("id"))) out += item.getString("id")
        }
        return out
    }

    private fun objects(all: JSONArray) = (0 until all.length()).mapNotNull(all::optJSONObject)

    private companion object {
        /** June's word for having nothing to say (src/speech.ts). */
        val QUIET = Regex("\\s*QUIET\\.?\\s*", RegexOption.IGNORE_CASE)
    }
}
