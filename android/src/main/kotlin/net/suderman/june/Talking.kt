package net.suderman.june

import org.json.JSONArray
import org.json.JSONObject

/** The short sounds of a hands-free exchange. What precedes June's own words is another (Attention in Speech.kt). */
internal enum class Tone { Listening, Sent, Closed }

/** The phone, to an exchange. */
internal interface Phone {
    /** Why now is no time for it, or null: no headphones, a call, a recording on June's screen, or no longer allowed. */
    fun refuses(): String?
    /** Stay awake and hold the notification until [end]. READY tells, in a moment and unless it has ended, whether Android allows it. */
    fun begin(ready: (Boolean) -> Unit)
    /** OPEN while the microphone is. */
    fun shows(stage: Talking.Stage, open: Boolean)
    /** Turn the headphones to their microphone. False when they will not. */
    fun call(): Boolean
    /** And back to music, in which June speaks. */
    fun music()
    /** Into the headphones and nowhere else. DONE comes even when it could not be played. */
    fun play(tone: Tone, done: () -> Unit)
    /** What he may see later, without his words: his message waits for June. */
    fun waits()
    /** And that the microphone had been open for as long as it may. */
    fun full()
    /** Give everything back. */
    fun end()
}

/** June's side, over a connection of the exchange's own. It tells what happens through [Talking]. */
internal interface Replies {
    fun open()
    /** His message is in the outbox under ID: tell when June has it, and what she answers. */
    fun expect(id: String)
    /** Say reply ITEM in the headphones. DONE tells how that ended. */
    fun say(item: String, done: (Ending) -> Unit)
    fun hush()
    fun close()
}

/** Where June is with his last message. */
internal enum class Her {
    /** At it, or at something before it. */
    Working,
    /** She has it, and has not begun. */
    Still,
    /** She was at it, and rests. */
    Done,
    /** Somebody wrote to her since, so what she says from there on answers that. */
    Elsewhere,
}

/** Something to read out. Only an ANSWER ends her turn; the rest she says on the way. */
internal class Reply(val item: String, val answer: Boolean)

/**
 * A conversation with June that needs neither hand nor screen, from a hold on an earbud until one of the two has nothing
 * more to say. He speaks, a pause ends it, June answers, and the microphone opens again for a moment. It only ever does
 * once she has said an answer to his last message to its end, in a conversation he began. OPEN opens the microphone,
 * giving him so many milliseconds for his first word, and MAKE makes a message to be sent under an id. Everything is on
 * the main thread.
 *
 * A pause may have been a thought. So the microphone stays open after it until he has heard that the message is sent. If
 * he goes on, that is his next message (Turn.kt). What he said is only ever thrown away when it is no louder than the
 * room, or when he stops it himself: what the voice detector missed goes to the recogniser as well.
 */
internal class Talking(private val phone: Phone, private val replies: Replies, private val later: Later,
    private val open: (Long, Told) -> Turn, private val make: (String) -> Dictating) {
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
        /** She was at it and rests without an answer: it failed, or she has nothing to say. */
        const val DONE = 2_000L
    }

    private class Message(val id: String, val text: Dictating)

    /** The microphone, from when it is asked for until everything it heard is dealt with, whatever the exchange does meanwhile. */
    private inner class Ear(wait: Long) : Told {
        lateinit var message: Message
        /** It closed for a reason that is not his. */
        var why: String? = null
        var full = false
        /** He stopped it. */
        var dropped = false
        private val turn = open(wait, this)
        init { message = message(turn.first) }

        fun close() = turn.close()

        override fun opened() {
            if (ear !== this || stage != Stage.Listening) return
            phone.play(Tone.Listening) {}
            after(TWICE) { settled = true }
        }

        override fun spoke() { if (ear === this) goesOn() }

        override fun paused(next: Recording) {
            val ended = message
            message = message(next)
            if (ear === this) send(ended) else settle(ended)
        }

        override fun silent() { if (ear === this) close() }
        override fun full() { full = true }
        override fun stopped(why: String) { if (this.why == null) this.why = why }

        override fun over() { if (ear === this) heard(this) else settle(message) }

        /** What becomes of it without the exchange. True if there is something in it. */
        fun settle(message: Message): Boolean {
            val holds = message.holds
            when {
                dropped || !holds -> message.text.cancel()
                why != null -> message.text.stop(why!!)
                else -> finish(message)
            }
            return holds
        }
    }

    /** There is more in it than the room. */
    private val Message.holds get() = text.recording?.let { it.voiced || !it.silent } == true

    var stage = Stage.Idle
        private set(value) { field = value; phone.shows(value, ear != null) }
    private var ear: Ear? = null
        set(value) { if ((field == null) != (value == null)) phone.shows(stage, value != null); field = value }
    /** The microphone has been open long enough for another hold to mean something. */
    private var settled = false
    private var timers = ArrayList<() -> Unit>()
    /** Spoken, and not in the outbox yet. */
    private val working = ArrayList<Message>()
    /** His last message, until June has it. */
    private var sending: Message? = null
    /** It is in the outbox. */
    private var kept = false
    /** The message June has, whose answer he waits for. */
    private var awaited: Message? = null
    private val answers = ArrayDeque<Reply>()
    /** She has said an answer to it, to the end. */
    private var answered = false
    private var her = Her.Working
    private var speaking: Reply? = null
    /** The tone for Sent is sounding: her words wait for it. */
    private var sounding = false
    /** Which exchange this is, so that nothing late from one reaches the next. */
    private var round = 0

    private fun after(millis: Long, run: () -> Unit) { timers += later.after(millis, run) }
    private fun calm() { timers.forEach { it() }; timers = ArrayList() }

    /** A touch and hold on an earbud. */
    fun held() {
        when (stage) {
            Stage.Idle -> {
                if (phone.refuses() != null) return
                round++
                settled = false
                stage = Stage.Listening
                phone.begin { up -> if (up) { replies.open(); listen(FIRST) } else end(null) }
            }
            // It goes, or closes, once all of it is in.
            Stage.Listening -> if (settled) { calm(); settled = false; ear?.close() }
            else -> { replies.hush(); listen(FIRST) }
        }
    }

    /** A tap while June speaks: enough. */
    fun tapped() { if (stage == Stage.Speaking) end(null) }

    /** Stop, on the notification. What he was saying is thrown away. What he had finished is kept, unless it is in the outbox. */
    fun stop() {
        if (stage == Stage.Idle) return
        ear?.let { it.dropped = true; it.message.text.cancel() }
        val finished = working.toList()
        end(null)
        finished.forEach { it.text.hold("Stopped before it was sent.") }
    }

    /** The headphones or the sound went, or a call came. What he has said so far is kept for June's screen, and a notification says so. */
    fun interrupted(why: String) {
        if (stage == Stage.Idle) return
        ear?.let { if (it.why == null) it.why = why }
        end(null)
    }

    private fun message(sound: Recording): Message {
        val id = SendQueue.newId()
        val made = Message(id, make(id))
        var was = Dictating.Stage.Idle
        made.text.changed = { next -> val before = was; was = next; moved(made, before, next) }
        made.text.start(sound)
        return made
    }

    /** What he said before goes its own way. */
    private fun listen(wait: Long) {
        calm()
        leave()
        forget()
        if (phone.refuses() != null) return end(null)
        stage = Stage.Listening
        settled = false
        if (!phone.call()) return end(Tone.Closed)
        ear = Ear(wait)
    }

    private fun leave() { ear?.also { ear = null }?.close() }

    private fun forget() {
        sending = null
        kept = false
        awaited = null
        sounding = false
        answers.clear()
        answered = false
        her = Her.Working
    }

    /** He speaks. After a pause, that is his message now, and the one before goes its own way. */
    private fun goesOn() {
        if (stage == Stage.Listening) return
        calm()
        forget()
        settled = true
        stage = Stage.Listening
    }

    private fun finish(message: Message) {
        // Kept already, for a reason of its own.
        if (message.text.stage != Dictating.Stage.Recording) return
        working += message
        message.text.finish()
    }

    private fun send(message: Message) {
        calm()
        sending = message
        kept = false
        stage = Stage.Sending
        finish(message)
    }

    /** The microphone is closed, and LAST has all it heard. */
    private fun heard(last: Ear) {
        ear = null
        val message = last.message
        when {
            last.why == null && !last.full && message.holds -> send(message)
            last.settle(message) -> { if (last.full) phone.full(); end(Tone.Closed) }
            stage == Stage.Listening -> end(Tone.Closed)
            stage == Stage.Waiting -> rested()
        }
    }

    private fun moved(message: Message, was: Dictating.Stage, next: Dictating.Stage) {
        if (next != Dictating.Stage.Idle && next != Dictating.Stage.Kept) return
        working -= message
        if (message !== sending) return
        if (next == Dictating.Stage.Idle && was == Dictating.Stage.Sending) {
            calm()
            val id = message.id
            forget()
            sending = message
            kept = true
            // Asked for before the network is, so an answer cannot come first.
            after(TAKEN) { phone.waits(); end(Tone.Closed) }
            replies.expect(id)
        } else {
            sending = null
            // Nothing came of what he added, so it is still the one before that June answers.
            if (awaited == null) end(Tone.Closed) else { stage = Stage.Waiting; rested() }
        }
    }

    /** June has message ID. */
    fun taken(id: String) {
        val message = sending
        if (stage != Stage.Sending || !kept || message?.id != id) return
        calm()
        sending = null
        kept = false
        awaited = message
        sounding = true
        stage = Stage.Waiting
        phone.play(Tone.Sent) {
            if (!sounding || awaited !== message) return@play
            sounding = false
            // Until all it heard is in, and shows whether he went on.
            ear?.close() ?: rested()
        }
    }

    /** She may speak now. */
    private fun rested() {
        phone.music()
        next()
    }

    /** June said REPLY. */
    fun answered(reply: Reply) {
        if (awaited == null && !kept) return
        answers += reply
        next()
    }

    fun she(now: Her) {
        if (her == now) return
        her = now
        next()
    }

    private fun next() {
        if (stage != Stage.Waiting || sounding || ear != null) return
        calm()
        val reply = answers.removeFirstOrNull()
        when {
            reply != null -> {
                stage = Stage.Speaking
                speaking = reply
                replies.say(reply.item) { how -> said(reply, how) }
            }
            her == Her.Elsewhere -> end(Tone.Closed)
            her == Her.Done && answered -> listen(AGAIN)
            else -> after(when (her) { Her.Done -> DONE; Her.Still -> NOTHING; else -> ANSWER }) { end(Tone.Closed) }
        }
    }

    private fun said(reply: Reply, how: Ending) {
        if (stage != Stage.Speaking || speaking !== reply) return
        when (how) {
            Ending.Said -> { answered = answered || reply.answer; stage = Stage.Waiting; next() }
            Ending.Failed -> end(Tone.Closed)
            Ending.Taken -> end(null)
        }
    }

    /** Over. What he sent goes on by itself. */
    private fun end(tone: Tone?) {
        calm()
        leave()
        forget()
        stage = Stage.Idle
        replies.close()
        val mine = ++round
        // Until it has sounded the headphones stay as they are: they lose sound as they turn from a call.
        if (tone == null) phone.end() else phone.play(tone) { if (round == mine) phone.end() }
    }
}

/**
 * Reads June's view for what follows a message of his: whether she has it, what she says about it, once each and in
 * order, and where she is with it. It reads along from the moment the connection opens, since the daemon tells her state
 * only when that changes. Only what answers the phone app counts, so nothing June begins of herself is among it.
 */
internal class Answer {
    private var ref = ""
    /** The number of his message, and of the next one from anybody. */
    private var from = 0L
    private var until = Long.MAX_VALUE
    private val seen = HashSet<String>()
    private var busy = false
    private var worked = false
    val taken get() = from > 0
    val her get() = when {
        !taken -> Her.Working
        until < Long.MAX_VALUE -> Her.Elsewhere
        busy -> Her.Working
        worked -> Her.Done
        else -> Her.Still
    }

    /** It is about message REF now. */
    fun about(ref: String) {
        this.ref = ref
        from = 0
        until = Long.MAX_VALUE
        worked = false
    }

    /** What is new in FRAME, a view or its changes. */
    fun read(frame: JSONObject): List<Reply> {
        frame.optJSONObject("state")?.let {
            // Her own check of something is not about him.
            busy = it.optBoolean("running") && !it.optBoolean("looking") || it.optInt("queued") > 0
        }
        val items = frame.optJSONArray("items")?.let(::objects)
            ?: objects(frame.optJSONArray("changes") ?: JSONArray()).filter { it.optString("op") == "put" }.mapNotNull { it.optJSONObject("item") }
        if (ref.isEmpty()) return emptyList()
        for (item in items) if (item.optString("kind") == "user" && !item.optBoolean("private")) {
            val number = item.optString("id").toLongOrNull() ?: continue
            if (item.optString("ref") == ref) from = number else if (taken && number in from + 1 until until) until = number
        }
        if (taken && busy) worked = true
        val out = ArrayList<Reply>()
        for (item in items) {
            val number = item.optString("id").toLongOrNull() ?: continue
            if (!taken || number !in from + 1 until until || item.optBoolean("private") || item.has("error") || item.optString("text").isBlank()) continue
            val reply = when (item.optString("kind")) {
                "assistant" -> if (item.optBoolean("streaming") || item.optString("answers") != "app" || QUIET.matches(item.optString("text"))) null
                    // The daemon marks the one that ends her turn.
                    else Reply(item.getString("id"), answer = item.optString("alert") == "app")
                "patter" -> Reply(item.getString("id"), answer = false)
                else -> null
            }
            if (reply != null && seen.add(reply.item)) out += reply
        }
        return out
    }

    private fun objects(all: JSONArray) = (0 until all.length()).mapNotNull(all::optJSONObject)

    private companion object {
        /** June's word for having nothing to say (src/speech.ts). */
        val QUIET = Regex("\\s*QUIET\\.?\\s*", RegexOption.IGNORE_CASE)
    }
}
