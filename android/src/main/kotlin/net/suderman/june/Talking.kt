package net.suderman.june

import org.json.JSONArray
import org.json.JSONObject
import java.util.TreeMap

/** The short sounds of a hands-free exchange. Finished answers his swipe, long before the rest is known. What precedes June's own words is another (Attention in Speech.kt). */
internal enum class Tone { Listening, Finished, Sent, Closed }

/** The phone, to an exchange. */
internal interface Phone {
    /** Why now is no time for it, or null: no headphones, a call, a recording on June's screen, or no longer allowed. */
    fun refuses(): String?
    /** Stay awake and hold the notification until [end]. READY tells, in a moment and unless it has ended, whether Android allows it and shows it. Again, it shows it anew. */
    fun begin(ready: (Boolean) -> Unit)
    /** OPEN while the microphone is. */
    fun shows(stage: Talking.Stage, open: Boolean)
    /** Turn the headphones to their microphone. False when they will not. */
    fun call(): Boolean
    /** And back to music, in which June speaks. */
    fun music()
    /** Into the headphones and nowhere else. DONE comes even when it could not be played. */
    fun play(tone: Tone, done: () -> Unit)
    /** Say in June's voice that she has his message, there too and only as music, in other words than last time. BEGUN when it is heard, and DONE as with a tone. */
    fun acknowledge(begun: () -> Unit, done: () -> Unit)
    /** No more of that, and neither is told. */
    fun hush()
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
    /** Say reply ITEM in the headphones, in place of one that is being said. DONE tells how that ended. */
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

/** Something June says about his message TO. Only an ANSWER ends her turn; the rest she says on the way. PATTER only keeps him company. SPARE he has not asked to hear every time, only in a long wait. */
internal class Reply(val item: String, val answer: Boolean, val to: String, val patter: Boolean = false, val spare: Boolean = false)

/**
 * A conversation with June that needs neither hand nor screen, from a hold on an earbud until one of the two has nothing
 * more to say. He speaks, a pause ends it, June answers, and the microphone opens again for a moment. It only ever does
 * once she has said an answer to his last message to its end, in a conversation he began. OPEN opens the microphone,
 * giving him so many milliseconds for his first word, and MAKE makes a message to be sent under an id. Everything is on
 * the main thread.
 *
 * A pause may have been a thought. So the microphone stays open after it until he has heard that the message is sent. If
 * he goes on, that is his next message (Turn.kt), and June's words about the one before wait until it is sent.
 *
 * In his pocket a wait is only silence. So after a while she says in a word or two that she has his message, once until
 * she has said something herself and only if all he said went, and later, now and then, a line of patter. Nothing of that
 * keeps him from her own words: they take the place of either, and cut patter short.
 * In the window after an answer even a short word can be his. Let the recogniser try it when the pause detector
 * missed it. Do not extend that exception to the trailing sound after a message, which can include the sent tone.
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
        /** Her first words mostly come sooner than this after the sent tone (half in 7 seconds, 2026-12). What does is no wait. */
        const val ACKNOWLEDGE = 6_000L
        /** Nothing was heard for so long before a spare line of patter, and so long after one before the next. */
        const val COMPANY = 15_000L
        const val APART = 40_000L
        /** A line of patter is about the moment it was written in. */
        const val STALE = 10_000L
        /** The microphone opens by itself no more than so often, nor later than this, after he last held an earbud. */
        const val OFTEN = 20
        const val LONG = 10 * 60_000L
    }

    /** Heard by FROM. In the outbox once OUT, June has it once TAKEN, and he knows once TOLD. */
    private class Message(val id: String, val text: Dictating, val round: Int, val from: Ear) { var out = false; var taken = false; var told = false }

    /** The microphone, from when it is asked for until everything it heard is dealt with, whatever the exchange does meanwhile. */
    private inner class Ear(private val wait: Long) : Told {
        lateinit var message: Message
        /** It closed for a reason that is not his. */
        var why: String? = null
        var full = false
        /** He stopped it. */
        var dropped = false
        /** He ended it with a hold or swipe. */
        var ended = false
        /** With a swipe. */
        var swiped = false
        /** June closed it. What he says while it closes is cut off. */
        var shut = false
        private val turn = open(wait, this)
        private val first = message(turn.first, this)
        init { message = first }

        fun close() = turn.close()
        fun leave() = turn.leave()

        override fun opened() {
            if (ear !== this || ended || stage != Stage.Listening) return
            phone.play(Tone.Listening) {}
            after(TWICE) { settled = true }
        }

        override fun spoke() { if (ear === this) goesOn() }

        override fun paused(next: Recording) {
            val done = message
            message = message(next, this)
            when {
                ear !== this -> settle(done)
                goes(done) -> send(done)
                else -> { withhold(this, done); if (sounding == null) resume() }
            }
        }

        override fun silent() { if (ear === this) { shut = true; close() } }
        override fun full() { full = true }
        override fun stopped(why: String) { if (this.why == null) this.why = why; close() }

        override fun over() { if (ear === this) heard(this) else settle(message) }

        /** An explicit finish also sends the first message without a voice detection. */
        fun goes(message: Message): Boolean {
            if (!message.holds) return false
            if (message.text.recording!!.voiced) return !(shut && !ended && message === this.message)
            return message === first && (ended || wait == AGAIN && message.round == round && !dropped && why == null)
        }

        /** What becomes of it without the exchange. True if there is something in it. */
        fun settle(message: Message): Boolean {
            val holds = message.holds
            when {
                dropped || !holds -> message.text.cancel()
                why != null -> message.text.stop(why!!)
                else -> {
                    if (!goes(message)) message.text.doubt = if (message.text.recording!!.voiced)
                        "It was cut off, so it was not sent." else "No voice was heard in it, so it was not sent."
                    finish(message)
                }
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
    /** What he sent and June may still have something to say about. She is asked about the last. */
    private val mine = ArrayList<Message>()
    private val answers = ArrayDeque<Reply>()
    /** She has said an answer to the last of them, to the end. */
    private var answered = false
    private var her = Her.Working
    private var speaking: Reply? = null
    /** Something he said since he last heard a tone was kept and not sent, which he is to hear. */
    private var missed = false
    /** The tone for this one is sounding: her words wait for it. */
    private var sounding: Message? = null
    /** He has heard nothing from June since the tone for what he sent, that has become a wait, and her word that she has it is asked for and not heard yet. */
    private var owed = false
    private var due = false
    private var early = false
    /** She has said that, and nothing of her own since. */
    private var acknowledged = false
    /** The newest line of patter he may hear if it is quiet for long, and whether it has been. */
    private var spare: Reply? = null
    private var room = false
    private var wait: (() -> Unit)? = null
    private var lull: (() -> Unit)? = null
    private var stale: (() -> Unit)? = null
    /** How often the microphone opened by itself since he last held an earbud. */
    private var often = 0
    /** The time limit rules out another automatic opening. */
    private var lastTurn = false
    /** So does a swipe with nothing to send: he is done. */
    private var done = false
    private var limit: (() -> Unit)? = null
    /** Which exchange this is, so that nothing late from one reaches the next. */
    private var round = 0

    private fun after(millis: Long, run: () -> Unit) { timers += later.after(millis, run) }
    /** Nothing is heard from here on: after MILLIS of that there is room for a spare line. */
    private fun lull(millis: Long) {
        lull?.invoke()
        room = false
        lull = later.after(millis) { room = true; if (spare != null) next() }
    }
    private fun calm() { timers.forEach { it() }; timers = ArrayList() }

    /** A touch and hold on an earbud. */
    fun held() {
        often = 0
        lastTurn = false
        done = false
        limit?.invoke()
        limit = later.after(LONG) { lastTurn = true }
        when {
            stage == Stage.Idle -> {
                if (phone.refuses() != null) return end(Tone.Closed)
                round++
                listen(FIRST) { replies.open() }
            }
            // It goes, or closes, once all of it is in.
            stage == Stage.Listening -> if (settled) { calm(); settled = false; ear?.let { it.ended = true; it.close() } }
            // The pause was long enough before he held it to send: there is nothing to add.
            ear != null -> ear?.close()
            else -> {
                if (stage == Stage.Speaking) { answers.clear(); if (speaking?.answer == true) mine.clear() }
                replies.hush()
                listen(FIRST)
            }
        }
    }

    /**
     * His sign on the buds that he has finished speaking, whoever else goes on: a swipe while the microphone is open
     * (Quieter in Turn.kt), and else a tap. It closes the microphone and sends at once. June listens again after her
     * answer, unless there was nothing to send. An Android media controller can only stop us.
     */
    fun earbudTap() {
        val current = ear
        if (current == null) {
            if (stage == Stage.Listening || stage == Stage.Speaking) end(null)
            return
        }
        if (current.swiped) return
        current.swiped = true
        current.ended = true
        done = mine.none { it.from === current && it.out }
        // It takes a while to turn into words. With nothing to send, the closing tone comes at once.
        if (current.message.holds) phone.play(Tone.Finished) {}
        current.close()
    }

    /** Keep the media button for the automatic question after her answer, until he sends or stops. */
    private var followUp = false
    val takesTap get() = stage == Stage.Speaking || stage == Stage.Listening && followUp

    fun tapped() {
        if (stage == Stage.Speaking) end(null)
        else if (takesTap) stop()
    }

    /** Stop, on the notification. What he was saying is thrown away. What he had finished is kept, unless it is in the outbox. */
    fun stop() {
        if (stage == Stage.Idle) return
        ear?.let { it.dropped = true; it.message.text.cancel() }
        val finished = working.toList()
        end(null)
        finished.forEach { it.text.hold("Stopped before it was sent.") }
    }

    /**
     * The headphones or the sound went, or a call came. What he has said so far is kept for June's screen, and a
     * notification says so. TONE is for when he can still hear one.
     */
    fun interrupted(why: String, tone: Tone? = null) {
        if (stage == Stage.Idle) return
        ear?.let { if (it.why == null) it.why = why }
        end(tone)
    }

    private fun message(sound: Recording, from: Ear): Message {
        val id = SendQueue.newId()
        val made = Message(id, make(id), round, from)
        var was = Dictating.Stage.Idle
        made.text.changed = { next -> val before = was; was = next; moved(made, before, next) }
        made.text.start(sound)
        return made
    }

    /** Open the microphone, by a hold or by itself, but only once he can see that and stop it. BEGUN when it may. */
    private fun listen(wait: Long, begun: () -> Unit = {}) {
        calm()
        quiet()
        if (phone.refuses() != null) return end(Tone.Closed)
        settled = false
        followUp = wait == AGAIN
        stage = Stage.Listening
        phone.begin { up ->
            // It may have rung meanwhile.
            if (!up || phone.refuses() != null) return@begin end(Tone.Closed)
            begun()
            if (phone.call()) ear = Ear(wait) else end(Tone.Closed)
        }
    }

    /** He speaks. After a pause, that is his message now, and what June says about the one before waits. */
    private fun goesOn() {
        if (stage == Stage.Listening) return
        calm()
        sounding = null
        settled = true
        stage = Stage.Listening
    }

    /** No word that she has it, nor patter, is heard from here on, least of all in his microphone. */
    private fun quiet() {
        phone.hush()
        sounding = null
        due = false
        early = false
        spare = null
        room = false
        for (timer in listOfNotNull(wait, lull, stale)) timer()
        wait = null
        lull = null
        stale = null
    }

    private fun finish(message: Message) {
        // Kept already, for a reason of its own.
        if (message.text.stage != Dictating.Stage.Recording) return
        working += message
        message.text.finish()
    }

    private fun send(message: Message) {
        followUp = false
        mine += message
        resume()
        finish(message)
    }

    /** Where he is with the last thing he sent. With nothing sent, it is over once nobody is speaking. */
    private fun resume() {
        val message = mine.lastOrNull()
        calm()
        sounding = null
        when {
            message == null -> if (ear != null) ear?.leave() else end(Tone.Closed)
            !message.out -> stage = Stage.Sending
            !message.taken -> { stage = Stage.Sending; after(TAKEN) { phone.waits(); end(Tone.Closed) } }
            !message.told -> {
                message.told = true
                sounding = message
                owed = !acknowledged
                waits()
                stage = Stage.Waiting
                phone.play(Tone.Sent) { if (sounding === message) { sounding = null; rested() } }
            }
            // He held an earbud and said nothing.
            else -> { stage = Stage.Waiting; if (lull == null) waits(); rested() }
        }
    }

    /** From here on he waits for June. */
    private fun waits() {
        due = false
        wait?.invoke()
        wait = if (owed) later.after(ACKNOWLEDGE) { due = true; if (her == Her.Working) next() } else null
        lull(COMPANY)
    }

    /** Somebody spoke in MESSAGE, and it does not go. */
    private fun misses(message: Message) {
        if (message.told || message.text.recording?.voiced != true) return
        message.told = true
        missed = true
    }

    /** MESSAGE is kept, and he is told. */
    private fun withhold(from: Ear, message: Message) { misses(message); from.settle(message) }

    /** The microphone is closed, and LAST has all it heard. */
    private fun heard(last: Ear) {
        ear = null
        val cut = last.why != null || last.full
        when {
            !cut && last.goes(last.message) -> send(last.message)
            cut && last.message.holds -> {
                // That notice says it goes.
                if (last.full && last.goes(last.message)) phone.full()
                last.settle(last.message)
                end(Tone.Closed)
            }
            else -> {
                withhold(last, last.message)
                // The tone goes on, or he has been told.
                if (sounding == null) resume()
            }
        }
    }

    private fun moved(message: Message, was: Dictating.Stage, next: Dictating.Stage) {
        if (next != Dictating.Stage.Idle && next != Dictating.Stage.Kept) return
        val looked = working.remove(message)
        if (message !in mine) {
            // Words were found where the detector heard nobody, or it failed. Noise is no message of his.
            if (next == Dictating.Stage.Kept && message.round == round && !message.told && !message.text.noise) {
                message.told = true
                missed = true
                next()
            } else if (looked && due) next()
            return
        }
        if (next == Dictating.Stage.Idle && was == Dictating.Stage.Sending) {
            message.out = true
            if (message.from.swiped) done = false
            answered = false
            her = Her.Working
            // Asked for before the network is, so an answer cannot come first.
            replies.expect(message.id)
        } else { mine -= message; missed = true }
        // If nothing came of what he added, it is the one before that June answers.
        if (stage == Stage.Sending) resume()
    }

    /** June has message ID. */
    fun taken(id: String) {
        (mine.find { it.id == id && !it.taken } ?: return).taken = true
        if (stage == Stage.Sending) resume()
    }

    /** She may speak now, unless he went on: that shows once nobody is in the middle of a word. */
    private fun rested() {
        ear?.let { return it.leave() }
        phone.music()
        next()
    }

    /** June said REPLY. */
    fun answered(reply: Reply) {
        if (mine.none { it.id == reply.to }) return
        if (!reply.spare) answers += reply
        else {
            spare = reply
            stale?.invoke()
            stale = later.after(STALE) { spare = null }
        }
        // What is not read still shows that she is at it, and his wait for her answer begins afresh.
        next()
    }

    fun she(now: Her) {
        if (her == now) return
        her = now
        next()
    }

    private fun next() {
        // Her own words wait for no patter.
        if (answers.any { !it.patter }) {
            answers.removeAll { it.patter }
            if (stage == Stage.Speaking && speaking?.patter == true) {
                stage = Stage.Waiting
                // A tone comes first.
                if (missed) replies.hush()
            }
        }
        if (stage != Stage.Waiting || ear != null) return
        // Nor for a word that is not heard yet.
        if (early && answers.isNotEmpty()) { phone.hush(); sounding = null; early = false }
        if (sounding != null) return
        calm()
        if (missed) {
            missed = false
            owed = false
            val last = mine.last()
            sounding = last
            return phone.play(Tone.Closed) { if (sounding === last) { sounding = null; next() } }
        }
        // What came after his message is still looked at for words of his: they would not have gone.
        if (owed && due && her == Her.Working && answers.isEmpty() && working.none { it.round == round }) {
            val last = mine.last()
            sounding = last
            early = true
            return phone.acknowledge({ early = false; owed = false; acknowledged = true }) { if (sounding === last) { sounding = null; early = false; owed = false; next() } }
        }
        val reply = answers.removeFirstOrNull() ?: spare?.takeIf { room && her == Her.Working }
        when {
            reply != null -> {
                owed = false
                spare = null
                if (!reply.patter) acknowledged = false
                stage = Stage.Speaking
                speaking = reply
                replies.say(reply.item) { how -> said(reply, how) }
            }
            her == Her.Elsewhere -> end(Tone.Closed)
            her == Her.Done && answered -> {
                if (lastTurn || done || often++ >= OFTEN) return end(Tone.Closed)
                mine.clear()
                listen(AGAIN)
            }
            else -> after(when (her) { Her.Done -> DONE; Her.Still -> NOTHING; else -> ANSWER }) { end(Tone.Closed) }
        }
    }

    private fun said(reply: Reply, how: Ending) {
        if (stage != Stage.Speaking || speaking !== reply) return
        when (how) {
            Ending.Said -> { lull(if (reply.patter) APART else COMPANY); if (reply.answer && reply.to == mine.last().id) answered = true; stage = Stage.Waiting; next() }
            // He goes on waiting for her own words, which say so themselves if they cannot be heard.
            Ending.Failed -> if (reply.patter) { lull(APART); stage = Stage.Waiting; next() } else end(Tone.Closed)
            Ending.Taken -> end(null)
        }
    }

    /** Over. What he sent goes on by itself. */
    private fun end(tone: Tone?) {
        calm()
        limit?.invoke()
        limit = null
        ear?.also { ear = null; it.shut = true }?.close()
        missed = false
        mine.clear()
        answers.clear()
        answered = false
        acknowledged = false
        owed = false
        quiet()
        her = Her.Working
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
 * only when that changes. Only what answers the phone app counts, so nothing June begins of herself is among it. PATTER
 * tells whether he wants to hear all of hers.
 */
internal class Answer(private val patter: () -> Boolean) {
    /** His messages, in the order he sent them. */
    private val refs = ArrayList<String>()
    /** What anybody wrote, by its number, and which message of his it is, if any. What follows it answers it. */
    private val asked = TreeMap<Long, String>()
    private val seen = HashSet<String>()
    private var busy = false
    private var worked = false
    /** Those she has. */
    val taken get() = asked.values.filter { it.isNotEmpty() }
    /** Where she is with the last. */
    val her: Her get() {
        val from = number() ?: return Her.Working
        return when {
            asked.lastKey() > from -> Her.Elsewhere
            busy -> Her.Working
            worked -> Her.Done
            else -> Her.Still
        }
    }

    private fun number() = asked.entries.find { it.value == refs.lastOrNull() }?.key

    /** He sent message REF too. */
    fun about(ref: String) {
        refs += ref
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
        for (item in items) if (item.optString("kind") == "user" && !item.optBoolean("private")) {
            val number = item.optString("id").toLongOrNull() ?: continue
            asked[number] = item.optString("ref").takeIf { it in refs } ?: ""
        }
        if (busy && number() != null) worked = true
        val out = ArrayList<Reply>()
        for (item in items) {
            val to = item.optString("id").toLongOrNull()?.let(asked::lowerEntry)?.value
            if (to.isNullOrEmpty() || item.optBoolean("private") || item.has("error") || item.optString("text").isBlank()) continue
            val reply = when (item.optString("kind")) {
                "assistant" -> if (item.optBoolean("streaming") || item.optString("answers") != "app" || QUIET.matches(item.optString("text"))) null
                    // The daemon marks the one that ends her turn.
                    else Reply(item.getString("id"), answer = item.optString("alert") == "app", to)
                "patter" -> Reply(item.getString("id"), answer = false, to, patter = true, spare = !patter())
                else -> null
            }
            // A whole view comes with a new connection: a line in it is from before.
            if (reply != null && seen.add(reply.item) && !(reply.spare && frame.has("items"))) out += reply
        }
        return out
    }

    private fun objects(all: JSONArray) = (0 until all.length()).mapNotNull(all::optJSONObject)

    private companion object {
        /** June's word for having nothing to say (src/speech.ts). */
        val QUIET = Regex("\\s*QUIET\\.?\\s*", RegexOption.IGNORE_CASE)
    }
}
