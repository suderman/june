package net.suderman.june

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.ui.draw.clip
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.wrapContentWidth
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import org.json.JSONObject

/**
 * The boards' lists as docket stubs: the masthead over its folder tabs, pads of ruled rows, and the docket for what
 * needs the user. The boards (Boards.kt) fill them from board.mjs.
 */

/** A worker row opens its task or terminal when it has one. */
internal fun clickOf(w: JSONObject, go: () -> Unit): (() -> Unit)? =
    if (w.optString("task").isNotEmpty() || w.optString("link").let { it.isNotEmpty() && it != "null" }) go else null

/** A docket for what needs the user: its kind on the band, the clanker and title, its last word, and where it opens. */
@Composable
internal fun NeedDocket(n: JSONObject, colours: Colours, page: () -> Unit, answer: ((JSONObject, String) -> Unit)? = null, open: (String) -> Unit) {
    val p = LocalPalette.current
    val shelf = LocalTaskShelf.current
    val urgent = n.optInt("level") == 1
    val kind = n.optString("kind")
    Column(Modifier.fillMaxWidth().inked(edge = if (urgent) p.tone("TODO") else if (kind == "asks") p.accent else null, lift = 3.dp, width = if (urgent) 2.5.dp else 2.dp).combinedClickable(onClick = page, onLongClickLabel = "Preview at half height", onLongClick = { shelf.peek(n.optString("task"), "floorTask") })) {
        Band(n.optString("label"), "") { Text(n.optString("where"), Modifier.padding(end = 6.dp), style = p.type.number.copy(color = p.surfaceMuted), maxLines = 1) }
        Row(Modifier.padding(start = 12.dp, end = 12.dp, top = 10.dp), horizontalArrangement = Arrangement.spacedBy(10.dp), verticalAlignment = Alignment.CenterVertically) {
            Clanker(n.optString("harness"), colours, 38, if (kind == "blocked") "!" else if (kind == "asks") "?" else "", if (kind == "blocked") p.tone("TODO") else p.accent)
            Text(n.optString("title"), Modifier.weight(1f), style = p.type.row.copy(color = p.surfaceInk))
        }
        val line = n.optString("line")
        if (line.isNotEmpty()) Text(
            "“$line”", Modifier.padding(horizontal = 12.dp, vertical = 6.dp), maxLines = 4, overflow = TextOverflow.Ellipsis,
            style = p.type.lettering.copy(color = p.surfaceInk.copy(alpha = 0.9f)),
        )
        val link = n.optString("link")
        // A permission prompt answered here, beside the terminal: the daemon presses only while it is on the screen.
        val request = n.optJSONObject("answer")?.takeIf { answer != null }
        Row(Modifier.fillMaxWidth().padding(horizontal = 12.dp).padding(bottom = 6.dp), horizontalArrangement = Arrangement.spacedBy(8.dp, Alignment.End), verticalAlignment = Alignment.CenterVertically) {
            if (request != null) {
                PressTab("Allow once", { answer!!(request, "allow") }, kind = Press.Primary, small = true)
                PressTab("Deny", { answer!!(request, "deny") }, kind = Press.Secondary, small = true)
            }
            if (link.isNotEmpty() && link != "null") PressTab(n.optString("action"), { open(link) }, kind = if (urgent && request == null) Press.Primary else Press.Secondary, small = true)
        }
    }
}

/** A list on ruled paper: one pad, its rows ruled off. */
@Composable
internal fun Pad(content: @Composable ColumnScope.() -> Unit) {
    Column(Modifier.fillMaxWidth().inked(lift = 2.dp, width = 1.75.dp), content = content)
}

/**
 * Where a key beside a title sits so its top meets the top of the title's capitals: [measure] goes to the title's
 * onTextLayout, and [top] is its first baseline less an H's height in STYLE's face, and a pixel more, the capitals'
 * faint anti-aliased top row, so the key's hard edge meets their first solid row, as the desktop's keys do (Jon,
 * 2026-12-11: a dp more, about 2.6 pixels, sat visibly below the capitals).
 */
internal class CapTop(private val capPx: Float, private val density: androidx.compose.ui.unit.Density) {
    var top by androidx.compose.runtime.mutableStateOf(0.dp)
        private set
    val measure: (androidx.compose.ui.text.TextLayoutResult) -> Unit = { layout ->
        top = with(density) { (layout.firstBaseline - capPx + 1f).coerceAtLeast(0f).toDp() }
    }
}

@Composable
internal fun rememberCapTop(style: androidx.compose.ui.text.TextStyle): CapTop {
    val resolver = androidx.compose.ui.platform.LocalFontFamilyResolver.current
    val density = androidx.compose.ui.platform.LocalDensity.current
    val face by resolver.resolve(
        style.fontFamily, style.fontWeight ?: androidx.compose.ui.text.font.FontWeight.Normal,
        style.fontStyle ?: androidx.compose.ui.text.font.FontStyle.Normal,
    )
    return androidx.compose.runtime.remember(face, style.fontSize, density) {
        val paint = android.graphics.Paint().apply {
            typeface = face as? android.graphics.Typeface
            textSize = with(density) { style.fontSize.toPx() }
        }
        val bounds = android.graphics.Rect()
        paint.getTextBounds("H", 0, 1, bounds)
        CapTop(bounds.height().toFloat(), density)
    }
}

/**
 * A docket stub: one ruled line of a pad with its LEAD (a time or day) in a column, its ART (a clanker), title,
 * a quoted last word and its meta. A STAMP that is an Org state is drawn as its transport key left of the title, after
 * the lead, as desktop/StubRow.qml and the task sheet keep it; STATEKEY asks for one on a row with no state too (an
 * asterisk). Any other stamp, such as OFFLINE, stays a stamp at the end. Rows without a lead, key or stamp take no space.
 * ART on a row with a key stands under it, in the key's column, so the titles line up (Jon, 2026-12-14).
 */
@Composable
internal fun StubRow(
    title: String, meta: String = "", lead: String = "", leadWidth: Dp = 0.dp, stamp: String = "", quote: String = "", overdue: Boolean = false,
    first: Boolean = false, stateKey: Boolean = stamp in KEY_STATES, art: (@Composable () -> Unit)? = null,
    /** An agent is at its task right now: a PROG key flashes. */
    working: Boolean = false,
    /** A time at the row's right end, as the desk puts them, so the key keeps the left; empty takes no room. */
    trail: String = "",
    /** A button at the row's right end, such as an archived task's restore; empty draws none. */
    action: String = "", onAction: (() -> Unit)? = null, preview: (() -> Unit)? = null,
    onClick: (() -> Unit)?,
) {
    val p = LocalPalette.current
    val t = p.type
    if (!first) Box(Modifier.padding(horizontal = 12.dp).fillMaxWidth().height(1.dp).background(p.rule))
    Row(
        Modifier.fillMaxWidth().heightIn(min = 48.dp).then(if (onClick != null) Modifier.combinedClickable(onClick = onClick, onLongClick = preview, onLongClickLabel = if (preview != null) "Preview at half height" else null) else Modifier).padding(horizontal = 12.dp, vertical = 9.dp),
        horizontalArrangement = Arrangement.spacedBy(10.dp), verticalAlignment = Alignment.CenterVertically,
    ) {
        if (leadWidth > 0.dp) Text(lead, Modifier.width(leadWidth), style = t.number.copy(color = if (overdue) p.accent else p.surfaceMuted))
        // The key's top at the top of the title's capitals, as the desktop's StubRow.qml keeps it (Jon, 2026-12-10).
        val capTop = rememberCapTop(t.row)
        Row(Modifier.weight(1f), horizontalArrangement = Arrangement.spacedBy(10.dp), verticalAlignment = Alignment.Top) {
            if (stateKey) Column(Modifier.padding(top = capTop.top), verticalArrangement = Arrangement.spacedBy(4.dp), horizontalAlignment = Alignment.CenterHorizontally) {
                StateKey(if (stamp in KEY_STATES) stamp else "", working = working)
                // No wider than the key, whatever its own size.
                if (art != null) Box(Modifier.width(22.dp).wrapContentWidth(Alignment.CenterHorizontally, unbounded = true)) { art() }
            }
            else if (art != null) Box(Modifier.align(Alignment.CenterVertically)) { art() }
            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                Text(title, style = t.row.copy(color = p.surfaceInk), maxLines = 3, overflow = TextOverflow.Ellipsis, onTextLayout = capTop.measure)
                if (quote.isNotEmpty()) Text("“$quote”", style = t.lettering.copy(color = p.surfaceMuted, fontSize = t.meta.fontSize.times(1.1f)), maxLines = 3, overflow = TextOverflow.Ellipsis)
                if (meta.isNotEmpty()) Text(meta, style = t.meta.copy(color = if (overdue) p.accent else p.surfaceMuted), maxLines = 1, overflow = TextOverflow.Ellipsis)
            }
        }
        if (trail.isNotEmpty()) Text(trail, style = t.number.copy(color = if (overdue) p.accent else p.surfaceMuted), maxLines = 1)
        if (action.isNotEmpty() && onAction != null) Text(
            action,
            Modifier.heightIn(min = 40.dp).clip(RoundedCornerShape(if (p.console) 0.dp else 8.dp)).border(1.dp, p.line, RoundedCornerShape(if (p.console) 0.dp else 8.dp))
                .clickable(onClick = onAction).padding(horizontal = 10.dp, vertical = 10.dp),
            style = t.meta.copy(color = p.pageInk), maxLines = 1,
        )
        if (stamp.isNotEmpty() && !stateKey) Stamp(stamp, p.tone(stamp))
    }
}

