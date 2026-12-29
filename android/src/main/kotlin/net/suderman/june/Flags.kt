package net.suderman.june

import android.content.Context
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.border
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import org.json.JSONArray
import org.json.JSONObject

/** A message marked to be answered, as desktop/flags.mjs flagOf has it. */
internal class Flag(val id: String, val name: String, val at: String, val text: String) {
    constructor(spec: JSONObject) : this(spec.getString("id"), spec.getString("name"), spec.getString("at"), spec.getString("text"))
    fun json(): JSONObject = JSONObject().put("id", id).put("name", name).put("at", at).put("text", text)
}

/** FLAGS with FLAG added in the order they were said, or taken out if it was there (flags.mjs toggled). */
internal fun toggled(flags: List<Flag>, flag: Flag): List<Flag> = when {
    flags.any { it.id == flag.id } -> flags.filter { it.id != flag.id }
    flags.size >= Flags.MOST -> flags
    else -> (flags + flag).sortedBy { it.at }
}
/** What is sent: TEXT under a line of each of FLAGS (flags.mjs answer). */
internal fun answer(flags: List<Flag>, text: String) = if (flags.isEmpty()) text else flags.joinToString("\n") { "> ${it.name}, ${it.at}: ${it.text}" } + "\n\n" + text
private val QUOTE = Regex("^> ([^,:\n]{1,60}), \\d{4}-\\d\\d-\\d\\d \\d\\d:\\d\\d: .+$")
/** Sent words where there is room for a line or two: whom they answer, then the words (flags.mjs glance). */
internal fun glance(sent: String): String {
    val lines = sent.split("\n")
    val quotes = lines.takeWhile(QUOTE::matches)
    if (quotes.isEmpty() || lines.getOrNull(quotes.size).orEmpty().isNotEmpty()) return sent
    return "↩ " + quotes.joinToString(", ") { QUOTE.find(it)!!.groupValues[1] } + " · " + lines.drop(quotes.size + 1).joinToString("\n")
}

/**
 * The messages marked to be answered, one or several of anybody's, and answered together (Jon, 2026-12-28; the desktop's are
 * in shell.qml). Kept by this phone until they are. While ANSWERING, the compose bar stays with what is being read, in the
 * search's place, and a tap marks.
 */
internal object Flags {
    const val MOST = 12
    var list by mutableStateOf(emptyList<Flag>())
        private set
    var answering by mutableStateOf(false)
    private var kept: android.content.SharedPreferences? = null

    fun open(context: Context) {
        if (kept != null) return
        val prefs = context.applicationContext.getSharedPreferences("flags", Context.MODE_PRIVATE)
        kept = prefs
        list = runCatching { JSONArray(prefs.getString("marked", "[]")).let { all -> List(all.length()) { Flag(all.getJSONObject(it)) } } }.getOrDefault(emptyList())
    }
    fun has(id: String) = list.any { it.id == id }
    fun toggle(flag: Flag) { set(toggled(list, flag)); answering = list.isNotEmpty() }
    /**
     * Those that were answered, and none marked since. ANSWERING stands until June is live again (Conversation.kt): a compose
     * bar taken away while the keyboard still holds its words would get them back.
     */
    fun done(which: List<Flag>) = set(list.filter { f -> which.none { it.id == f.id } })
    private fun set(next: List<Flag>) {
        list = next
        kept?.edit()?.putString("marked", JSONArray(next.map(Flag::json)).toString())?.apply()
    }
}

/** What the words being written answer, a chip each over the compose bar; one pressed is let go. */
@Composable
internal fun FlagChips(palette: Style.Palette, modifier: Modifier = Modifier) {
    val scroll = rememberScrollState()
    // They stay to be seen while their row closes.
    var shown by androidx.compose.runtime.remember { androidx.compose.runtime.mutableStateOf(Flags.list) }
    if (Flags.list.isNotEmpty()) androidx.compose.runtime.SideEffect { shown = Flags.list }
    val flags = Flags.list.ifEmpty { shown }
    androidx.compose.runtime.LaunchedEffect(Flags.list.size) { scroll.animateScrollTo(scroll.maxValue) }
    Row(modifier.horizontalScroll(scroll), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
        for (flag in flags) androidx.compose.runtime.key(flag.id) {
            Row(
                Modifier.height(40.dp).clip(RoundedCornerShape(8.dp)).background(palette.noteFill).border(1.5.dp, palette.noteLine, RoundedCornerShape(8.dp))
                    .clickable(onClickLabel = "Stop answering this", role = Role.Button) { Flags.toggle(flag) }.padding(horizontal = 10.dp),
                horizontalArrangement = Arrangement.spacedBy(7.dp), verticalAlignment = Alignment.CenterVertically,
            ) {
                Icon(FlagIcon, null, Modifier.size(14.dp), tint = palette.accent)
                Text(
                    buildAnnotatedString { withStyle(SpanStyle(fontWeight = FontWeight.Bold)) { append(flag.name) }; append(" " + flag.text.take(120)) },
                    Modifier.widthIn(max = if (flags.size == 1) 280.dp else 190.dp), maxLines = 1, overflow = TextOverflow.Ellipsis,
                    style = TextStyle(fontFamily = Style.caption, fontSize = 14.sp, color = palette.noteInk),
                )
                Icon(ChipCross, null, Modifier.size(15.dp), tint = palette.noteLine)
            }
        }
    }
}
