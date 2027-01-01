package net.suderman.june

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.runtime.staticCompositionLocalOf
import org.json.JSONArray
import org.json.JSONObject
import kotlin.properties.ReadWriteProperty
import kotlin.reflect.KProperty

/**
 * Back and forward through where the user has been, as a browser goes, by the rules of the desktop's history.mjs (its
 * tests, test/nav-history.test.mjs, state them; "Back and forward" in docs/interfaces.org describes both). A place is the
 * page on show and its [parts]: a board's lens and open sheet, the desk rail's pick, June's sheet (Plans or Settings), the terminal's
 * task, which the pages keep here rather than in their own state ([part]), so a step puts back a page that is not
 * composed as well as one that is; and June's day and the terminal's session, which the Link keeps. Conversation.kt
 * records the place whenever it changes, and goes to [target]'s page, day and session when [seq] counts a step. One
 * lives as long as the app (ConversationActivity.nav), through the screen's being made again. Each place also carries
 * the menu's title and detail for it ([describe]), which are not part of it: a long press on an arrow lists the places
 * that way ([menu]) to jump straight to one ([jump]). June's search is a place too, as on the desktop: its words, the day
 * it keeps and the hit last opened ride along ([ASIDE]), so typing updates one place, and a moment opened is part of its
 * place, so back from it returns to the hits. In the living comic each time the tape is taken to is a place ("talk").
 *
 * What the user did to a task is a step too ("act", Jon, 2026-12-14; board.mjs actOf's JSON, made by Acts.kt): the entry
 * it led to carries it, stepping back over that entry undoes it and forward over it makes it again ([onCross]).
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

    /**
     * A page's part as a string with DEFAULT when it has none. A sheet's view, the part named with View after it (a task
     * sheet's tab, floorTaskView), and the documents its desk reads, named with Docs (Trail), belong to what it shows:
     * changing the sheet puts them away in the same step.
     */
    fun part(name: String, default: String = ""): ReadWriteProperty<Any?, String> = object : ReadWriteProperty<Any?, String> {
        override fun getValue(thisRef: Any?, property: KProperty<*>): String = parts[name] ?: default
        override fun setValue(thisRef: Any?, property: KProperty<*>, value: String) {
            if ((parts[name] ?: default) != value) { parts.remove(name + "View"); parts.remove(name + "Docs") }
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

    // What the user did since the place was last taken, by number; its words come after ([fill]).
    private var doing: List<Int> = emptyList()
    private val early = HashMap<Int, JSONObject>()
    private var acts = 0
    /** Counts what the user did, so the screen takes the place again though it has not moved. */
    var done by mutableIntStateOf(0)
        private set
    /** The acts a step crossed, in order, to put back or, with true, make again (Acts.kt). */
    var onCross: ((List<JSONObject>, Boolean) -> Unit)? = null

    /** The user changed a task: a step of its own, with any move made in the same event (done & next). Returns its number. */
    fun did(): Int {
        acts++
        doing = doing + acts
        done++
        return acts
    }

    private fun act(i: Int): JSONObject? = entries.getOrNull(i)?.get("act")?.let { runCatching { JSONObject(it) }.getOrNull() }

    /** Act ID as board.mjs worked it out. */
    fun fill(id: Int, act: JSONObject) {
        if (id in doing) { early[id] = act; return }
        entries = entries.mapIndexed { i, e -> if (act(i)?.optInt("id") == id) e + ("act" to act.toString()) else e }
        done++
    }

    /** history.mjs forget: without the acts IDS, which were refused or have no way back; their entries stay, unless they were nothing else. */
    fun forget(ids: Set<Int>) {
        doing = doing - ids
        val kept = mutableListOf<Map<String, String>>()
        var now = at
        entries.forEachIndexed { i, e ->
            val lost = act(i)?.optInt("id") in ids
            if (lost && kept.isNotEmpty() && same(kept.last(), e)) { if (i <= at) now--; return@forEachIndexed }
            kept.add(if (lost) e - "act" else e)
        }
        set(kept, now)
    }

    /** history.mjs undone: the newest change to task KEY was undone by its own undo, which where it was made is the step back. */
    fun undone(key: String) {
        val i = (at downTo 0).firstOrNull { act(it)?.optString("key") == key } ?: return
        if (i == at && inPlace(i)) at = i - 1 else forget(setOf(act(i)!!.optInt("id")))
        done++
    }

    /** history.mjs moved: task FROM goes by the key TO. */
    fun moved(from: String, to: String) {
        entries = entries.mapIndexed { i, e ->
            val next = e.mapValues { (k, v) -> if (k in TASKS && v == from) to else v }
            act(i)?.takeIf { it.optString("key") == from }?.let { next + ("act" to it.put("key", to).toString()) } ?: next
        }
    }

    private fun set(next: List<Map<String, String>>, now: Int) {
        entries = next
        size = next.size
        at = now
        done++
    }

    // Whether entry I is only a change, made where the one before it already was.
    private fun inPlace(i: Int) = i > 0 && "act" in entries[i] && same(entries[i - 1], entries[i])

    /** What a step that way undoes or makes again, as history.mjs crossing says it; "" for nothing. */
    fun crossing(dir: Int): String {
        done
        val a = act(if (dir < 0) at else at + 1)?.takeIf { it.has("undo") } ?: return ""
        return (if (dir < 0) "undoes " else "redoes ") + a.optString("did") + ": " + a.optString("title")
    }

    /** The window is at PLACE: recorded, or, while a step is landing, settled into its entry. */
    fun take(place: Map<String, String>) {
        val clean = place.filterValues { it.isNotEmpty() }
        if (doing.isNotEmpty()) {
            val ids = doing
            doing = emptyList()
            pending = null
            ids.forEach { add(clean + ("act" to (early.remove(it) ?: JSONObject().put("id", it)).toString())) }
            return
        }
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
        if (at > 0 && "act" !in entries[at] && same(entries[at - 1], place)) { put(at - 1, place); return }
        add(place)
    }

    private fun add(place: Map<String, String>) {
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
        // What was done on the way there stays with the entry.
        entries = entries.toMutableList().also { l -> l[i] = l[i]["act"]?.let { place + ("act" to it) } ?: place }
        at = i
    }

    fun back(): Boolean {
        if (!canBack) return false
        go(at - 1)
        return true
    }

    // Where the system's Back goes: the entry before that is somewhere else, or -1.
    private fun leaveTo(): Int {
        var i = at
        while (inPlace(i)) i--
        return i - 1
    }
    val canLeave: Boolean get() = done.let { at > 0 && leaveTo() >= 0 }

    /**
     * The system's Back, which leaves what is on show: past the changes made there, keeping them, to the place before.
     * A change that itself moved on (done & next) is undone by it, as by the bar's back.
     */
    fun leave(): Boolean {
        val to = leaveTo()
        if (at <= 0 || to < 0) return false
        go(to, from = to + 1)
        return true
    }

    fun forward(): Boolean {
        if (!canForward) return false
        go(at + 1)
        return true
    }

    /** Straight to entry I, as the arrows' menu goes; false for the current one or none. */
    fun jump(i: Int): Boolean {
        if (i == at || i !in entries.indices) return false
        go(i)
        return true
    }

    /** An arrow's menu, back (DIR -1) or forward (1): each place that way, as it drops up from the arrow, the nearest last. */
    fun menu(dir: Int): List<MenuEntry> {
        val out = ArrayDeque<MenuEntry>()
        if (at < 0) return out
        var i = at + dir
        while (i in entries.indices) {
            val title = entries[i]["title"] ?: ""
            val a = act(if (dir < 0) i + 1 else i)?.takeIf { it.has("undo") }
            val what = if (a == null) null else (if (dir < 0) "undoes " else "redoes ") + a.optString("did") + if (a.optString("title") == title) "" else ": " + a.optString("title")
            out.addFirst(MenuEntry(i, title, join(what, entries[i]["detail"])))
            i += dir
        }
        return out
    }

    // The pages' parts as the place has them (the rest, OUTSIDE, Conversation puts back), then the step counted, and
    // the changes it crossed put back or made again: going back, those of the entries after I up to FROM.
    private fun go(i: Int, from: Int = at) {
        val was = at
        val undo = (from downTo i + 1).mapNotNull { n -> act(n)?.takeIf { it.has("undo") } }
        val redo = (was + 1..i).mapNotNull { n -> act(n)?.takeIf { it.has("undo") } }
        at = i
        pending = entries[i]
        pendingAt = System.currentTimeMillis()
        target = entries[i]
        val kept = entries[i].filterKeys { it !in OUTSIDE && it !in ASIDE }
        for (k in parts.keys.toList()) if (k !in kept) parts.remove(k)
        parts.putAll(kept)
        seq++
        if (undo.isNotEmpty()) onCross?.invoke(undo, false)
        if (redo.isNotEmpty()) onCross?.invoke(redo, true)
    }

    companion object {
        const val LIMIT = 100
        private const val PENDING_MS = 1500L
        /** What Conversation reads into the place from outside the parts, and puts back itself. */
        val OUTSIDE = setOf("page", "day", "terminal", "moment", "juneSearch", "talk")

        /** What names a place without being part of it: the menu's title and detail, and June's search words, day and hit. */
        val ASIDE = setOf("title", "detail", "juneQuery", "juneFilter", "juneHit", "act", "talkHeld", "talkTime", "talkWords")

        /** The parts that name a task by its key. */
        private val TASKS = setOf("floorTask", "deskTask", "terminalTask")

        /** The same place, whatever its title (the wide desktop's focus the phone does not have); empty parts are none. */
        fun same(a: Map<String, String>, b: Map<String, String>): Boolean =
            a.filter { it.value.isNotEmpty() && it.key !in ASIDE } == b.filter { it.value.isNotEmpty() && it.key !in ASIDE }

        private val MONTHS = listOf("Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec")

        /** A day as the menu writes it: "Dec 9" for 2026-12-09. */
        fun dayName(day: String): String {
            val m = Regex("^(\\d{4})-(\\d{2})-(\\d{2})$").find(day) ?: return day
            return "${MONTHS[m.groupValues[2].toInt() - 1]} ${m.groupValues[3].toInt()}"
        }

        private fun join(vararg parts: String?): String = parts.filterNot { it.isNullOrEmpty() }.joinToString(" · ")

        /**
         * PLACE with the menu's line for it, as history.mjs describe: TITLE what it shows most closely (a sheet's task,
         * clanker or host, else the page), DETAIL where. FLOOR_TASK and DESK_TASK are the open tasks' titles, TERMINAL
         * the session's name.
         */
        fun describe(place: Map<String, String>, floorTask: String = "", deskTask: String = "", terminal: String = ""): Map<String, String> {
            fun has(k: String) = !place[k].isNullOrEmpty()
            val day = place["day"]?.let(::dayName) ?: ""
            val floorLens = place["floor"] ?: "activity"
            val d = place["deskDay"]?.toIntOrNull() ?: 0
            val days = if (d == 0) "" else (if (d > 0) "+$d" else "$d") + if (kotlin.math.abs(d) == 1) " day" else " days"
            val deskLens = join(place["desk"] ?: "agenda", days, place["deskState"], place["deskArea"])
            fun viewName(v: String?) = when (v) { "dialog" -> "session"; "properties" -> "properties"; else -> "" }
            val floorSheet = when {
                has("floorTask") -> floorTask.ifEmpty { "Task" } to join("floor", floorLens, viewName(place["floorTaskView"]), Trail.reading(place["floorTaskDocs"]))
                has("floorClanker") -> place["floorClanker"]!! to "floor · clanker"
                place["floorNew"] == "1" -> "New clanker" to "floor"
                has("floorHost") -> place["floorHost"]!! to "floor · host"
                else -> null
            }
            val line = when {
                place["page"] == "terminal" && place["emacs"] == "1" -> "Emacs" to "terminal"
                place["page"] == "terminal" -> terminal.ifEmpty { "Terminal" } to join("terminal", if (has("terminalTask")) "task" else "")
                place["page"] == "open" -> "Open" to ""
                place["juneSheet"] == "settings" -> "Settings" to ""
                place["juneSheet"] == "1" -> "Plans" to day
                place["juneSearch"] == "1" -> "“${place["juneQuery"] ?: ""}”" to join("search", day)
                place["page"] == "agents" -> floorSheet ?: ("Floor" to floorLens)
                place["page"] == "projects" -> if (has("deskTask")) deskTask.ifEmpty { "Task" } to join("desk", deskLens, viewName(place["deskTaskView"]), Trail.reading(place["deskTaskDocs"])) else "Desk" to deskLens
                has("talk") -> (place["talkTime"].orEmpty().ifEmpty { "June" }) to place["talkWords"].orEmpty()
                else -> "June" to join(day.ifEmpty { "today" }, if (has("moment")) "a moment" else "")
            }
            return place + mapOf("title" to line.first, "detail" to line.second)
        }
    }
}

/**
 * The documents read on a sheet's desk, one inside another, as desktop/heading.mjs trailOf keeps them: "" when the desk
 * shows its task, else { from, docs } with the tab the first link was followed from and each { link, host }, the newest
 * last. A part of the place, so back goes up a level.
 */
internal object Trail {
    private fun read(trail: String?) = runCatching { JSONObject(trail.orEmpty().ifEmpty { "{}" }) }.getOrDefault(JSONObject())
    fun docs(trail: String?): List<JSONObject> = read(trail).optJSONArray("docs").objects().filter { it.optString("link").isNotEmpty() }
    fun from(trail: String?): String = if (read(trail).optString("from") == "dialog") "dialog" else "task"
    private fun write(from: String, docs: List<JSONObject>) = JSONObject().put("from", from).put("docs", JSONArray(docs)).toString()

    /** TRAIL a level deeper, at LINK, looked for first on HOST; the same link again is the same level. */
    fun into(trail: String?, link: String, host: String, from: String): String {
        val docs = docs(trail)
        if (docs.lastOrNull()?.optString("link") == link) return trail.orEmpty()
        return write(if (docs.isEmpty()) from else from(trail), docs + JSONObject().put("link", link).put("host", host))
    }

    /** TRAIL one level back; "" once that is the task. */
    fun back(trail: String?): String = docs(trail).let { if (it.size < 2) "" else write(from(trail), it.dropLast(1)) }

    /** Where LINK goes, in a few words: the heading it names, else its file. */
    fun name(link: String): String = Regex("::\\*(.+)$").find(link)?.let { it.groupValues[1].substringAfterLast('/').trim() }
        ?: link.takeUnless { it.startsWith("id:") }?.substringBefore("::")?.substringAfterLast('/')?.removePrefix("file:")?.ifEmpty { null } ?: "a linked heading"

    fun reading(trail: String?): String = docs(trail).lastOrNull()?.let { "reading " + name(it.optString("link")) } ?: ""
}

/** A line of an arrow's menu: the entry it jumps to, and what it shows there. */
data class MenuEntry(val index: Int, val title: String, val detail: String)

/** The full screen's history (ConversationActivity.nav); none in the assistant sheet, which has no pages. */
val LocalNav = staticCompositionLocalOf<Nav?> { null }
