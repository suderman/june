package net.suderman.june

/** What one opening of the microphone tells, in this order and on the main thread. */
internal interface Told {
    /** The first sound is in. */
    fun opened()
    /** His first word in the message he is at. */
    fun spoke()
    /** He stopped speaking for long enough. NEXT gets what he says from there on. */
    fun paused(next: Recording)
    /** Nobody spoke in the time he had, or nobody does any more after [Turn.leave]. */
    fun silent()
    /** The microphone has been open as long as it may, and closed. */
    fun full()
    /** It closed by itself, for WHY. */
    fun stopped(why: String)
    /** It is closed, and all it heard is in the messages. Always comes, and last. */
    fun over()
}

/** One opening of the microphone, for as many messages as he speaks in it. */
internal interface Turn {
    val first: Recording
    /** Stop, a moment later: [Told.over] follows once everything said until now is in. */
    fun close()
    /** Tell [Told.silent] as soon as nobody is in the middle of a word. */
    fun leave()
}

/** What is known of him and of the room from one message to the next: how loud each is. */
internal class Room {
    @Volatile var noise = 0f
    /** His own measure: how loud the message was that he last held an earbud for. */
    @Volatile var his = 0.0
}

/**
 * Deals SOUND, everything from the moment the microphone opened until it closed, out to the messages in it, without
 * losing or repeating any of it. A message ends a little after its last word, and the next one begins right there, with
 * the pause in front: a word he began before the pause was long enough is in it from its start. WAIT is the time he has
 * for a first word. If he HELD an earbud for it, the first message is his, and the measure of what is.
 */
internal class Dealer(private val sound: Recording, private val pauses: Pauses, private val wait: Long, private val room: Room, private val told: Told, private val held: Boolean = false) {
    companion object {
        /** What follows the last word at once still belongs to it. */
        const val AFTER = 600L
        /** Sound that never becomes speech of his keeps the microphone open no longer than this. */
        const val MOST = 12_000L
        /**
         * What is 11.5 decibels below his own measure is taken for somebody else: it neither keeps the microphone open for
         * him nor goes. In a quiet room and in steady noise a voice 15 below him never went in 320 trials, also when it
         * spoke all through his first message, and his own "yes" always did once the detector heard it, also with somebody
         * talking on after it. Of short words 6 below, five in six went, and half of those 8 below (measured 2026-12-27).
         */
        const val SOFTER = 0.266
        /** What the detector needs to be sure of a word, in bytes. */
        private const val SURE = 12 * Pauses.STEP * 2
        private const val PIECE = Pauses.STEP * 2
    }

    init { if (!held) pauses.limit = room.his * SOFTER }

    val first = Recording().also { it.noise = room.noise }
    private var message = first
    /** The pause so far: his thought, or the beginning of the next message. */
    private var pause = ArrayList<ByteArray>()
    private var spoke = false
    private var silent = false
    @Volatile private var leaving = false
    /** Where that was asked for. */
    private var left = -1

    /** Until SOUND ends. Whatever fails, what was heard is dealt out. */
    fun run() {
        var from = 0
        try {
            while (true) {
                val piece = sound.read(from) ?: break
                for (at in piece.indices step PIECE) {
                    val part = piece.copyOfRange(at, minOf(at + PIECE, piece.size))
                    from += part.size
                    hear(part, from)
                }
            }
        } catch (e: Throwable) {
            // First, since it would go on for minutes.
            told.stopped("Recording stopped: pauses could not be told.")
            keep()
            while (true) { val rest = runCatching { sound.read(from) }.getOrNull() ?: break; message.add(rest); from += rest.size }
            throw e
        } finally {
            keep()
            judge()
            // Nobody need look for words in what will be thrown away.
            if (message.voiced || !message.silent) message.end() else message.drop()
        }
    }

    /** Once nobody is in the middle of a word, there is nothing more to wait for. */
    fun leave() { leaving = true }

    private fun keep() { pause.forEach { message.add(it) }; pause = ArrayList() }

    private fun hear(part: ByteArray, at: Int) {
        pause += part
        pauses.add(part)
        if (pauses.heard) message.voiced = true
        if (pauses.still < AFTER) keep()
        if (!spoke && pauses.spoke) { spoke = true; message.spoke = true; told.spoke() }
        // What came in meanwhile may show that he went on.
        if (sound.beyond(at)) return
        if (pauses.paused) next() else if (!spoke && !silent && over(at)) { silent = true; told.silent() }
    }

    private fun over(at: Int): Boolean {
        if (!leaving) return message === first && (pauses.silent(wait) || at / 32 >= maxOf(wait, MOST))
        if (left < 0) left = at
        return pauses.rests(AFTER) || !pauses.heard && at - left >= SURE || (at - left) / 32 >= MOST
    }

    /** The first message says how loud he is, and every other whether it is his. */
    private fun judge() {
        if (pauses.limit > 0) { message.softer = !pauses.spoke; message.beside = pauses.beside(message.millis) }
        else if (message.voiced || !message.silent) room.his = pauses.own()
    }

    private fun next() {
        judge()
        room.noise = Loud.room(pause)
        message.end()
        message = Recording().also { it.noise = room.noise }
        keep()
        spoke = false
        leaving = false
        left = -1
        pauses.next(message.millis, room.his * SOFTER)
        told.paused(message)
    }
}

/** What an exchange borrows from Android. Each throws, or stays behind, when taken twice or never given back. */
internal interface Lender {
    fun awake(on: Boolean)
    /** Tell of calls. */
    fun calls(on: Boolean)
    /** The notification that lets the microphone work in the background. READY tells whether it shows. */
    fun serve(ready: (Boolean) -> Unit)
    fun unserve()
    /** The sound: with ALONE not even a notification sounds. False when another app keeps it. */
    fun focus(alone: Boolean): Boolean
    fun unfocus()
    /** The headphones' microphone, and with it their way of carrying a call. */
    fun take(): Boolean
    fun give()
}

/** Takes each of them once and gives each back once, in whatever order things happen. */
internal class Borrowed(private val android: Lender) {
    private var up = false
    private var focused = false
    /** The headphones carry a call. */
    var calling = false
        private set
    private var round = 0

    /** Again while it lasts, it only tells READY anew. */
    fun begin(ready: (Boolean) -> Unit) {
        android.awake(true)
        if (!up) { up = true; android.calls(true) }
        val mine = ++round
        android.serve { shown ->
            // Android gives the sound only to a service it already shows.
            if (up && round == mine) ready(shown && focus(calling))
        }
    }

    private fun focus(alone: Boolean): Boolean {
        if (!android.focus(alone)) return false
        focused = true
        return true
    }

    fun call(): Boolean {
        if (!up || !focus(true)) return false
        if (!calling) calling = android.take()
        return calling
    }

    fun music() {
        if (!calling) return
        calling = false
        android.give()
        focus(false)
    }

    fun end() {
        if (!up) return
        up = false
        round++
        if (calling) { calling = false; android.give() }
        if (focused) { focused = false; android.unfocus() }
        android.calls(false)
        android.unserve()
        android.awake(false)
    }
}
