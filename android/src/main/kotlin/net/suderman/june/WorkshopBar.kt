package net.suderman.june

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import org.json.JSONArray
import org.json.JSONObject

/** Something the living comic's counter can turn to, as desktop/LivingComic.qml `channels`. ON is what it shows now, LIT what is heard. */
internal class Tuned(val name: String, val note: String, val on: Boolean, val lit: Boolean, val turn: () -> Unit)

internal fun channels(done: () -> Unit): List<Tuned> {
    val now = Workshop.now
    if (!Workshop.able) return emptyList()
    val airs = Workshop.airs
    fun one(name: String, note: String, on: Boolean = false, lit: Boolean = false, turn: () -> Unit) = Tuned(name, note, on, lit) { done(); turn() }
    return listOf(
        one("Just June", if (airs && now.mine) "Your chat with her, and the radio goes on" else "Your chat with her", !airs, !airs) { Workshop.chat() },
        one("Radio June", if (!now.on) "What the workshop is up to, to hear or to watch" else if (!now.mine) "On ${now.device.ifEmpty { "another device" }} now; press Play to bring it here" else now.title.ifEmpty { "On the air" }, airs, now.phase == "saying") { Workshop.watch() },
    )
}

@Composable
internal fun ChannelRow(one: Tuned, palette: Style.Palette) = Row(
    Modifier.fillMaxWidth().clip(RoundedCornerShape(6.dp)).background(if (one.on) palette.chipFill else Color.Transparent).clickable(role = Role.Button, onClick = one.turn).padding(horizontal = 8.dp, vertical = 9.dp),
    horizontalArrangement = Arrangement.spacedBy(10.dp), verticalAlignment = Alignment.CenterVertically,
) {
    Box(Modifier.width(44.dp)) { Transport("live", if (one.lit) Color(0xFFFF2D2D) else palette.muted, 16.dp) }
    Column {
        Text(one.name, style = TextStyle(fontFamily = Style.caption, fontWeight = FontWeight.Bold, fontSize = 15.sp, color = palette.surfaceInk), maxLines = 1)
        Text(one.note, style = TextStyle(fontFamily = Style.caption, fontSize = 13.sp, color = palette.muted), maxLines = 1, overflow = TextOverflow.Ellipsis)
    }
}

/** Whether Radio June's corner caption box shows: never over a cutaway, and never a task or clanker report card in picture-in-picture where it cannot be tapped and covers the artwork. */
internal fun showStageCaption(airs: Boolean, afloat: Boolean, sliding: Boolean, third: JSONObject?, hasCrew: Boolean = false): Boolean {
    if (!airs || sliding || third == null) return false
    if (!afloat) return true
    return third.optString("task").isEmpty() && third.optString("who").isEmpty() && third.optString("state").isEmpty() && !hasCrew
}

/** What is being covered, whose work it is and how far along, in the corner of the stage as a panel's narration has it (desktop/StageCaption.qml). A press opens the job. ASKED: more was asked for, and has not come yet. */
@Composable
internal fun StageCaption(card: JSONObject, palette: Style.Palette, brief: Boolean, asked: Boolean, modifier: Modifier) {
    val open = androidx.compose.ui.platform.LocalUriHandler.current
    val task = card.optString("task")
    val steps = card.optJSONObject("steps")?.takeIf { it.optInt("all") > 1 }
    val under = if (asked) "More is coming" else listOfNotNull(card.optString("who"), card.optString("state"), steps?.let { "${it.optInt("done")} of ${it.optInt("all")}" }).filter { it.isNotEmpty() }.joinToString(" · ")
    val shape = RoundedCornerShape(2.dp)
    val neon = palette.neon
    val ink = if (neon) Color(0xFFFFECB3) else Color(0xFF1B1A1F)
    Column(modifier.background(if (neon) Color(0xFF332815) else Color(0xFFFFF3C4), shape).border(2.dp, if (palette.neon) palette.line else Style.ink, shape)
        .then(if (task.isEmpty()) Modifier else Modifier.clickable(onClickLabel = "Open its task", role = Role.Button) { open.openUri(task) }).padding(horizontal = if (brief) 8.dp else 11.dp, vertical = if (brief) 3.dp else 7.dp)) {
        Text(card.optString("title"), style = TextStyle(fontFamily = Style.caption, fontWeight = FontWeight.Bold, fontSize = if (brief) 13.sp else 15.sp, lineHeight = if (brief) 17.sp else 19.sp, color = ink), maxLines = if (brief) 1 else 3, overflow = TextOverflow.Ellipsis)
        if (under.isNotEmpty() && !brief) Text(under, style = TextStyle(fontFamily = Style.caption, fontWeight = FontWeight.Medium, fontSize = 13.sp, color = if (card.optBoolean("urgent")) palette.accent else ink), maxLines = 1, overflow = TextOverflow.Ellipsis)
    }
}

/** The job a line of the radio's is about, held up to the camera WIDE dp across (desktop/StageTicket.qml). CLANKER draws whose it is. */
@Composable
internal fun Ticket(card: JSONObject, wide: Float, palette: Style.Palette, clanker: @Composable (JSONObject, Float) -> Unit) {
    val shape = RoundedCornerShape(5.dp)
    val hand = TextStyle(fontFamily = Style.caption, fontWeight = FontWeight.Bold, color = palette.surfaceInk)
    Row(Modifier.width(wide.dp).background(palette.surface, shape).border(2.5.dp, if (palette.neon) palette.line else Style.ink, shape).padding(16.dp), verticalAlignment = Alignment.CenterVertically) {
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(10.dp)) {
            Text(card.optString("title"), style = hand.copy(fontSize = 21.sp, lineHeight = 24.sp), maxLines = 3, overflow = TextOverflow.Ellipsis)
            val state = card.optString("state")
            if (state.isNotEmpty()) Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                androidx.compose.runtime.CompositionLocalProvider(LocalPalette provides palette) { StateKey(card.optString("org").replace("ASK", "LOOK"), 24.dp) }
                Text(card.optString("who").let { if (it.isEmpty()) state else "$it, $state" }, style = hand.copy(fontSize = 16.sp, color = if (card.optBoolean("urgent")) palette.accent else palette.muted), maxLines = 1, overflow = TextOverflow.Ellipsis)
            }
            card.optJSONObject("steps")?.takeIf { it.optInt("all") > 1 }?.let { steps ->
                val all = steps.optInt("all"); val boxes = minOf(12, all); val done = Math.round(steps.optInt("done") * boxes / all.toFloat())
                Row(horizontalArrangement = Arrangement.spacedBy(3.dp), verticalAlignment = Alignment.CenterVertically) {
                    for (i in 0 until boxes) Box(Modifier.size(11.dp).background(if (i < done) palette.keyTone("WORK") else Color.Transparent, RoundedCornerShape(2.dp)).border(1.5.dp, palette.surfaceInk, RoundedCornerShape(2.dp)))
                    Text("${steps.optInt("done")} of $all done", Modifier.padding(start = 6.dp), style = hand.copy(fontSize = 14.sp, fontWeight = FontWeight.Medium), maxLines = 1)
                }
            }
            val facts = card.optJSONArray("facts") ?: JSONArray()
            for (i in 0 until minOf(3, facts.length())) Text(facts.getString(i), style = hand.copy(fontSize = 15.sp, fontWeight = FontWeight.Medium), maxLines = 3, overflow = TextOverflow.Ellipsis)
        }
        card.optJSONObject("crew")?.let { clanker(it, 64f) }
    }
}
