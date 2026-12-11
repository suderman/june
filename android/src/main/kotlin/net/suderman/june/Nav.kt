package net.suderman.june

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.runtime.staticCompositionLocalOf
import kotlin.properties.ReadWriteProperty
import kotlin.reflect.KProperty

/**
 * Back and forward through where the user has been, as a browser goes, by the rules of the desktop's history.mjs (its
 * tests, test/nav-history.test.mjs, state them; "Back and forward" in docs/interfaces.org describes both). A place is the
 * page on show and its [parts]: a board's lens and open sheet, the desk rail's pick, her page's sheet, the terminal's
 * task, which the pages keep here rather than in their own state ([part]), so a step puts back a page that is not
 * composed as well as one that is; and June's day and the terminal's session, which the Link keeps. Conversation.kt
 * records the place whenever it changes, and goes to [target]'s page, day and session when [seq] counts a step. One
 * lives as long as the app (ConversationActivity.nav), through the screen's being made again.
 */
class Nav {
    private var entries: List<Map<String, String>> = emptyList()
    var at by mutableIntStateOf(-1)
        private set
    private var size by mutableIntStateOf(0)
    val canBack: Boolean get() = at > 0
    val canForward: Boolean get() = at in 0 until size - 1

    /** The pages' parts of the place, by name; none for the default. */
    val parts = mutableStateMapOf<String, String>()

    /** A page's part as a string with DEFAULT when it has none. */
    fun part(name: String, default: String = ""): ReadWriteProperty<Any?, String> = object : ReadWriteProperty<Any?, String> {
        override fun getValue(thisRef: Any?, property: KProperty<*>): String = parts[name] ?: default
        override fun setValue(thisRef: Any?, property: KProperty<*>, value: String) {
            if (value == default || value.isEmpty()) parts.remove(name) else parts[name] = value
        }
    }

    /** A page's part as a whole number, none for 0. */
    fun int(name: String): ReadWriteProperty<Any?, Int> = object : ReadWriteProperty<Any?, Int> {
        override fun getValue(thisRef: Any?, property: KProperty<*>): Int = parts[name]?.toIntOrNull() ?: 0
        override fun setValue(thisRef: Any?, property: KProperty<*>, value: Int) {
            if (value == 0) parts.remove(name) else parts[name] = value.toString()
        }
    }

    /** A page's part as a flag, kept as "1". */
    fun flag(name: String): ReadWriteProperty<Any?, Boolean> = object : ReadWriteProperty<Any?, Boolean> {
        override fun getValue(thisRef: Any?, property: KProperty<*>): Boolean = parts[name] == "1"
        override fun setValue(thisRef: Any?, property: KProperty<*>, value: Boolean) {
            if (value) parts[name] = "1" else parts.remove(name)
        }
    }

    /** The place the last step went to, and the steps taken, which the pages watch. */
    var target: Map<String, String> by mutableStateOf(emptyMap())
        private set
    var seq by mutableIntStateOf(0)
        private set

    // The place a step went to while the pages get there: what shows meanwhile settles into that entry.
    private var pending: Map<String, String>? = null
    private var pendingAt = 0L

    /** The window is at PLACE: recorded, or, while a step is landing, settled into its entry. */
    fun take(place: Map<String, String>) {
        val clean = place.filterValues { it.isNotEmpty() }
        if (System.currentTimeMillis() - pendingAt > PENDING_MS) pending = null
        val p = pending
        if (p != null) {
            settle(clean)
            if (same(p, clean)) pending = null
            return
        }
        record(clean)
    }

    /** The current entry updated when it is the same place, a step back when it is the place before, else added. */
    fun record(place: Map<String, String>) {
        if (at >= 0 && same(entries[at], place)) { put(at, place); return }
        if (at > 0 && same(entries[at - 1], place)) { put(at - 1, place); return }
        val next = entries.take(at + 1) + listOf(place)
        val drop = maxOf(0, next.size - LIMIT)
        entries = next.drop(drop)
        size = entries.size
        at = entries.size - 1
    }

    private fun settle(place: Map<String, String>) {
        if (at < 0) record(place) else put(at, place)
    }

    private fun put(i: Int, place: Map<String, String>) {
        entries = entries.toMutableList().also { it[i] = place }
        at = i
    }

    fun back(): Boolean {
        if (!canBack) return false
        go(at - 1)
        return true
    }

    fun forward(): Boolean {
        if (!canForward) return false
        go(at + 1)
        return true
    }

    // The pages' parts as the place has them (the rest, OUTSIDE, Conversation puts back), then the step counted.
    private fun go(i: Int) {
        at = i
        pending = entries[i]
        pendingAt = System.currentTimeMillis()
        target = entries[i]
        val kept = entries[i].filterKeys { it !in OUTSIDE }
        for (k in parts.keys.toList()) if (k !in kept) parts.remove(k)
        parts.putAll(kept)
        seq++
    }

    companion object {
        const val LIMIT = 100
        private const val PENDING_MS = 1500L
        /** What Conversation reads into the place from outside the parts, and puts back itself. */
        val OUTSIDE = setOf("page", "day", "terminal")

        /** The same place, whatever the wide desktop's focus (which the phone does not have); empty parts are none. */
        fun same(a: Map<String, String>, b: Map<String, String>): Boolean =
            a.filterValues { it.isNotEmpty() } == b.filterValues { it.isNotEmpty() }
    }
}

/** The full screen's history (ConversationActivity.nav); none in the assistant sheet, which has no pages. */
val LocalNav = staticCompositionLocalOf<Nav?> { null }
