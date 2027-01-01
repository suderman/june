package net.suderman.june

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.fillMaxWidth as fillWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalFontFamilyResolver
import androidx.compose.ui.unit.isSpecified
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.LinkAnnotation
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.TextLinkStyles
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.text.withLink
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.dp
import org.json.JSONArray
import org.json.JSONObject

/*
 * The three views of a task's page, drawn from desktop/heading.mjs taskPage (one Org heading read whole): Task, the
 * heading's own content in its order and nesting; Sessions, its agent sessions and its Dialog as a thread; Properties, its drawer as an
 * inspector. Org stays the record: the only edit here is a checklist tick, which goes through org-edit's checkbox
 * command at the revision the page read. See "Redesign June's Org task detail interface" in the June project notes.
 */

/** Org inline runs (heading.mjs inlineRuns) as text with its links tappable through OPEN. */
internal fun runsText(runs: JSONArray?, ink: Color, link: Color, code: Color, open: (String) -> Unit): AnnotatedString = buildAnnotatedString {
    for (r in runs.objects()) {
        val text = r.optString("text")
        when (r.optString("kind")) {
            "link" -> {
                val target = r.optString("target")
                withLink(LinkAnnotation.Clickable(target, TextLinkStyles(SpanStyle(color = link, textDecoration = TextDecoration.Underline))) { open(target) }) { append(text) }
            }
            "verbatim", "code" -> withStyle(SpanStyle(fontFamily = FontFamily.Monospace, background = code, color = ink)) { append(text) }
            "bold" -> withStyle(SpanStyle(fontWeight = FontWeight.Bold)) { append(text) }
            "italic" -> withStyle(SpanStyle(fontStyle = FontStyle.Italic)) { append(text) }
            "strike" -> withStyle(SpanStyle(textDecoration = TextDecoration.LineThrough)) { append(text) }
            "underline" -> withStyle(SpanStyle(textDecoration = TextDecoration.Underline)) { append(text) }
            // An active timestamp, read into its date and time (heading.mjs inlineRuns).
            "stamp" -> withStyle(SpanStyle(fontWeight = FontWeight.Bold)) { append(text) }
            else -> append(text)
        }
    }
}

/** A checklist tick: the item's line and words as the page read them, and whether it is now checked. */
internal class Tick(val line: Int, val text: String, val checked: Boolean, val partial: Boolean = false)

/**
 * Org body blocks (heading.mjs readBlocks): paragraphs, lists with their checkboxes (tappable with ONTICK), source and
 * example blocks, tables, drawers and keywords. INK and MUTED are the surface's colours.
 */
@Composable
internal fun OrgBlocks(blocks: List<JSONObject>, ink: Color, muted: Color, style: TextStyle, open: (String) -> Unit, onTick: ((Tick) -> Unit)?) {
    val p = LocalPalette.current
    val linkInk = if (p.neon) p.accent else p.tone("WORK")
    val codeFill = if (p.neon || p.console) p.rule.copy(alpha = 0.35f) else Color(0x14000000)
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        for (b in blocks) when (b.optString("kind")) {
            "para" -> {
                Text(runsText(b.optJSONArray("runs"), ink, linkInk, codeFill, open), style = style.copy(color = ink))
                MediaThumbs(b.optJSONArray("media").objects())
            }
            "list" -> Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
                val ordered = b.optBoolean("ordered")
                var n = 0
                for (item in b.optJSONArray("items").objects()) {
                    n++
                    ListItem(item, if (ordered) item.optString("mark").ifEmpty { "$n." } else "•", ink, muted, linkInk, codeFill, style, open, onTick)
                    MediaThumbs(item.optJSONArray("media").objects(), Modifier.padding(start = (18 * item.optInt("depth") + 28).dp, top = 4.dp, bottom = 6.dp))
                }
            }
            "src", "example" -> CodeBlock(b.optString("text"), b.optString("lang").takeIf { b.optString("kind") == "src" } ?: "")
            "quote" -> Row(Modifier.height(androidx.compose.foundation.layout.IntrinsicSize.Min)) {
                Box(Modifier.width(3.dp).fillMaxHeight().background(muted))
                Text(runsText(b.optJSONArray("runs"), ink, linkInk, codeFill, open), Modifier.padding(start = 10.dp), style = style.copy(color = ink, fontStyle = FontStyle.Italic))
            }
            "table" -> OrgTable(b, ink, muted, linkInk, codeFill, open)
            "drawer" -> Drawer(b.optString("name"), b.optString("text"), muted)
            "keyword" -> Text(b.optString("text"), style = p.type.number.copy(color = muted), maxLines = 2, overflow = TextOverflow.Ellipsis)
            "rule" -> Box(Modifier.fillMaxWidth().height(1.dp).background(muted.copy(alpha = 0.5f)))
        }
    }
}

@Composable
private fun ListItem(item: JSONObject, mark: String, ink: Color, muted: Color, link: Color, code: Color, style: TextStyle, open: (String) -> Unit, onTick: ((Tick) -> Unit)?) {
    val p = LocalPalette.current
    val depth = item.optInt("depth")
    val check = item.opt("check")
    val boxed = check != null && check != JSONObject.NULL
    val checked = check == true
    val partial = check == "partial"
    val words = item.optString("text")
    val tap = if (boxed && onTick != null) Modifier.semantics {
        role = Role.Checkbox
        stateDescription = if (checked) "checked" else if (partial) "partly done" else "not checked"
    }.clickable { onTick(Tick(item.optInt("line"), words, !checked, partial)) } else Modifier
    // A checkbox's top meets the top of its words' capitals on their first line, however many lines they wrap to. The
    // capitals are measured from the font, since Zen Kaku Gothic's sit low in its tall em: a box centred on the line
    // stood well above the words. The first line's baseline comes from the laid-out text.
    val density = LocalDensity.current
    val fonts = LocalFontFamilyResolver.current
    val capPx = remember(style.fontFamily, style.fontWeight, style.fontSize, density) {
        val face = fonts.resolve(style.fontFamily, style.fontWeight ?: FontWeight.Normal).value as? android.graphics.Typeface
        val bounds = android.graphics.Rect()
        android.graphics.Paint().apply { typeface = face; textSize = with(density) { style.fontSize.toPx() } }.getTextBounds("H", 0, 1, bounds)
        bounds.height().toFloat()
    }
    val linePx = with(density) { (if (style.lineHeight.isSpecified) style.lineHeight else style.fontSize * 1.3f).toPx() }
    // Until the text is laid out, a baseline where a line's usually is.
    var baseline by remember { mutableStateOf(linePx * 0.75f) }
    val boxTop = with(density) { maxOf(0f, baseline - capPx).toDp() }
    Row(Modifier.fillMaxWidth().padding(start = (18 * depth).dp).heightIn(min = if (boxed) 44.dp else 0.dp).then(tap), verticalAlignment = Alignment.Top) {
        if (boxed) CheckBox(checked, partial, ink, Modifier.padding(top = 5.dp + boxTop, end = 10.dp))
        else Text(mark, Modifier.width(if (mark.length > 2) 30.dp else 20.dp), style = style.copy(color = muted, fontWeight = FontWeight.Bold))
        Text(
            runsText(item.optJSONArray("runs"), ink, link, code) { open(it) },
            Modifier.weight(1f).padding(top = if (boxed) 5.dp else 0.dp, bottom = if (boxed) 4.dp else 0.dp),
            style = style.copy(color = if (checked) muted else ink, textDecoration = if (checked) TextDecoration.LineThrough else null),
            onTextLayout = { if (boxed) baseline = it.firstBaseline },
        )
    }
}

/** An inked checkbox, ticked, partly done (a bar), or empty. */
@Composable
private fun CheckBox(checked: Boolean, partial: Boolean, ink: Color, modifier: Modifier) {
    val p = LocalPalette.current
    // A tick made while it is on show is drawn in one stroke.
    val pen by androidx.compose.animation.core.animateFloatAsState(if (checked) 1f else 0f, if (checked) androidx.compose.animation.core.tween(380) else androidx.compose.animation.core.snap(), label = "Tick")
    Box(modifier.size(18.dp).drawBehind {
        val w = 2.dp.toPx()
        val r = CornerRadius(if (p.console) 0f else 3.dp.toPx())
        drawRoundRect(if (checked) ink else Color.Transparent, cornerRadius = r)
        drawRoundRect(ink, cornerRadius = r, style = Stroke(w))
        if (checked) {
            val c = if (p.neon) p.page else p.surface
            val down = (pen / 0.36f).coerceIn(0f, 1f)
            val rise = ((pen - 0.36f) / 0.64f).coerceIn(0f, 1f)
            if (down > 0f) drawLine(c, Offset(size.width * 0.22f, size.height * 0.52f), Offset(size.width * (0.22f + 0.2f * down), size.height * (0.52f + 0.2f * down)), w * 1.2f)
            if (rise > 0f) drawLine(c, Offset(size.width * 0.42f, size.height * 0.72f), Offset(size.width * (0.42f + 0.36f * rise), size.height * (0.72f - 0.42f * rise)), w * 1.2f)
        } else if (partial) drawLine(ink, Offset(size.width * 0.26f, size.height / 2), Offset(size.width * 0.74f, size.height / 2), w * 1.2f)
    })
}

/** A source or example block, monospaced on a tinted card that scrolls sideways rather than wrapping code. */
@Composable
internal fun CodeBlock(text: String, lang: String) {
    val p = LocalPalette.current
    val fill = if (p.neon || p.console) p.rule.copy(alpha = 0.25f) else Color(0x0F000000)
    Column(Modifier.fillMaxWidth().background(fill, p.corner(4.dp)).padding(horizontal = 10.dp, vertical = 8.dp)) {
        if (lang.isNotEmpty()) Text(lang, style = p.type.label.copy(color = p.surfaceMuted))
        Text(text, Modifier.horizontalScroll(rememberScrollState()), style = p.type.number.copy(color = p.surfaceInk, fontWeight = FontWeight.Normal, fontSize = p.type.body.fontSize * 0.9f, lineHeight = p.type.body.lineHeight), softWrap = false)
    }
}

@Composable
private fun OrgTable(b: JSONObject, ink: Color, muted: Color, link: Color, code: Color, open: (String) -> Unit) {
    val p = LocalPalette.current
    val cells = b.optJSONArray("cells")
    Row(Modifier.horizontalScroll(rememberScrollState())) {
        Column {
            for (i in 0 until (cells?.length() ?: 0)) {
                val row = cells!!.optJSONArray(i)
                Row(Modifier.drawBehind { drawLine(muted.copy(alpha = 0.4f), Offset(0f, size.height), Offset(size.width, size.height), 1.dp.toPx()) }) {
                    for (j in 0 until (row?.length() ?: 0)) Text(
                        runsText(row!!.optJSONArray(j), ink, link, code, open), Modifier.widthIn(min = 64.dp, max = 220.dp).padding(horizontal = 6.dp, vertical = 6.dp),
                        style = p.type.body.copy(color = ink, fontWeight = if (i == 0) FontWeight.Bold else FontWeight.Medium),
                    )
                }
            }
        }
    }
}

/** A drawer other than the properties and LOGBOOK, folded to its name until tapped. */
@Composable
private fun Drawer(name: String, text: String, muted: Color) {
    val p = LocalPalette.current
    var open by rememberSaveable(name, text) { mutableStateOf(false) }
    Column {
        Text(
            ":${name.uppercase()}: ${if (open) "▾" else "▸"}",
            Modifier.heightIn(min = 40.dp).semantics { role = Role.Button }.clickable { open = !open }.padding(vertical = 10.dp),
            style = p.type.number.copy(color = muted),
        )
        if (open) CodeBlock(text, "")
    }
}

/** A section's progress, "3 of 6", as a small bar, when it has checkboxes. */
@Composable
internal fun Progress(done: Int, all: Int, modifier: Modifier = Modifier) {
    val p = LocalPalette.current
    if (all == 0) return
    Row(modifier, verticalAlignment = Alignment.CenterVertically) {
        Box(Modifier.width(36.dp).height(6.dp).background(p.rule.copy(alpha = 0.5f), p.corner(3.dp))) {
            Box(Modifier.fillWidth(done.toFloat() / all).height(6.dp).background(if (done == all) p.tone("DONE") else p.surfaceInk, p.corner(3.dp)))
        }
        Text("$done/$all", Modifier.padding(start = 6.dp), style = p.type.number.copy(color = p.surfaceMuted))
    }
}

/** A thread's day: "Today", "Yesterday", or "Thu Dec 3", from YYYY-MM-DD. */
internal fun dayLabel(day: String): String {
    val d = runCatching { java.time.LocalDate.parse(day) }.getOrNull() ?: return day
    val today = java.time.LocalDate.now()
    return when (d) {
        today -> "Today"
        today.minusDays(1) -> "Yesterday"
        else -> d.format(java.time.format.DateTimeFormatter.ofPattern(if (d.year == today.year) "EEE MMM d" else "EEE MMM d, yyyy"))
    }
}

/** An Org timestamp's time of day, "21:47", or "". */
internal fun clock(stamp: String): String = Regex("""\d{4}-\d{2}-\d{2}(?: [^\d\]>\s]+)? (\d{1,2}:\d{2})""").find(stamp)?.groupValues?.get(1) ?: ""

/** The words of a workflow notice in the thread, as the brief has them: "Handed to pax on kit". */
internal fun eventWords(e: JSONObject): String = when (e.optString("event")) {
    "handoff" -> "Handed to ${e.optString("agent")} on ${e.optString("host")}"
    "resume" -> "Resumed with ${e.optString("agent")} on ${e.optString("host")}"
    "state" -> "${e.optString("from").ifEmpty { "no state" }} → ${e.optString("to").ifEmpty { "no state" }}"
    else -> e.optString("text").lineSequence().firstOrNull().orEmpty()
}

/** A notice in the thread: a centred, quiet line with its time; the dispatcher's longer ones open on a tap. */
@Composable
internal fun ThreadNotice(e: JSONObject) {
    val p = LocalPalette.current
    val long = e.optString("event") == "dispatcher" && e.optString("text").length > 90
    var open by rememberSaveable(e.optString("key"), e.optString("at")) { mutableStateOf(false) }
    val at = clock(e.optString("at"))
    val words = if (open) e.optString("text") else eventWords(e)
    Box(Modifier.fillMaxWidth().padding(vertical = 4.dp), contentAlignment = Alignment.Center) {
        Text(
            (if (e.optString("event") == "dispatcher") "Dispatcher: " else "") + words + if (at.isNotEmpty()) " · $at" else "",
            Modifier.widthIn(max = 320.dp)
                .then(if (long) Modifier.semantics { role = Role.Button }.clickable { open = !open } else Modifier)
                .background(p.rule.copy(alpha = if (p.neon) 0.25f else 0.18f), p.corner(10.dp)).padding(horizontal = 10.dp, vertical = 4.dp),
            style = p.type.meta.copy(color = p.muted, textAlign = TextAlign.Center),
            maxLines = if (open) Int.MAX_VALUE else 2, overflow = TextOverflow.Ellipsis,
        )
    }
}

/** How many blocks a long message shows folded. */
private const val PREVIEW_CHARS = 520

/**
 * One message in the thread: the user's on the right in the blue note, others on the left in warm paper, the clanker's
 * portrait at the foot of its group. A long message folds to a preview with "Read all · N words" and opens in place;
 * its links show as chips below. ASKS marks the question the task puts to the user.
 */
@Composable
internal fun ThreadMessage(m: JSONObject, colours: Colours, asks: Boolean, open: (String) -> Unit) {
    val p = LocalPalette.current
    val t = p.type
    val who = m.optJSONObject("who") ?: JSONObject()
    val kind = who.optString("kind")
    val user = kind == "user"
    val first = m.optBoolean("first")
    val last = m.optBoolean("last")
    val ink = if (user && !p.neon && !p.console) Style.noteInk else p.surfaceInk
    val muted = if (user && !p.neon && !p.console) Style.noteInk.copy(alpha = 0.7f) else p.surfaceMuted
    val text = m.optString("text")
    val long = text.length > PREVIEW_CHARS
    var read by rememberSaveable(m.optString("key"), m.optString("at")) { mutableStateOf(asks) }
    val blocks = m.optJSONArray("blocks").objects()
    val style = (if (kind == "june" && !long) t.lettering else t.body).copy(color = ink)
    Row(
        Modifier.fillMaxWidth().padding(top = if (first) 10.dp else 2.dp),
        horizontalArrangement = if (user) Arrangement.End else Arrangement.Start, verticalAlignment = Alignment.Bottom,
    ) {
        if (!user && !p.console) Box(Modifier.width(36.dp)) {
            if (last) when (kind) {
                "agent" -> Clanker(who.optString("harness").ifEmpty { "other" }, colours, 30, claws = false)
                "june" -> Text("J", Modifier.size(30.dp).background(p.tone("HOLD"), p.corner(15.dp)).padding(top = 4.dp), style = t.button.copy(color = p.page, textAlign = TextAlign.Center))
            }
        }
        Column(
            (if (user) Modifier.fillMaxWidth(0.84f) else Modifier.weight(1f, fill = false))
                .inked(
                    p.corner(if (kind == "june") 16.dp else 8.dp),
                    edge = if (asks) p.accent else if (user) (if (p.neon) p.user else if (p.console) p.line else Style.noteLine) else null,
                    fill = if (user && !p.neon && !p.console) Style.noteFill else p.surface,
                    lift = if (asks) 3.dp else if (last) 2.dp else 0.dp, width = if (asks) 2.5.dp else 1.75.dp,
                )
                .padding(horizontal = 12.dp, vertical = 9.dp),
            verticalArrangement = Arrangement.spacedBy(4.dp),
        ) {
            if (asks) Text(if (p.console) "asks you:" else "ASKS YOU", style = t.label.copy(color = p.accent))
            if (first && !user) Text(who.optString("name"), style = t.label.copy(color = muted, letterSpacing = t.number.letterSpacing))
            if (!long || read) OrgBlocks(blocks, ink, muted, style, open, null)
            // Folded: its first blocks as they read, cut off at about eight lines.
            else Box(Modifier.heightIn(max = 200.dp).clipToBounds()) { OrgBlocks(blocks.take(3), ink, muted, style, open, null) }
            if (long) Text(
                if (read) (if (p.console) "[less]" else "Show less ▴") else (if (p.console) "[read all · ${m.optInt("words")} words]" else "Read all · ${m.optInt("words")} words ▾"),
                Modifier.heightIn(min = 40.dp).semantics { role = Role.Button }.clickable { read = !read }.padding(top = 10.dp),
                style = t.label.copy(color = if (asks) p.accent else muted, textDecoration = TextDecoration.Underline),
            )
            val links = m.optJSONArray("links").objects().filter { it.optString("target").let { tgt -> tgt.startsWith("file:") || tgt.startsWith("herdr:") } }
            if (links.isNotEmpty()) Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                for (l in links) Text(
                    (if (l.optString("target").startsWith("herdr:")) "▸ " else "▤ ") + l.optString("text"),
                    Modifier.heightIn(min = 40.dp).semantics { role = Role.Button }.clickable { open(l.optString("target")) }
                        .inked(p.corner(6.dp), lift = 0.dp, width = 1.25.dp).padding(horizontal = 10.dp, vertical = 8.dp),
                    style = t.meta.copy(color = p.surfaceInk), maxLines = 1, overflow = TextOverflow.Ellipsis,
                )
            }
            val at = clock(m.optString("at"))
            if (last && at.isNotEmpty()) Text(at, Modifier.align(Alignment.End), style = t.number.copy(color = muted, fontWeight = FontWeight.Normal))
        }
    }
}

/** The day between messages: a small centred date. */
@Composable
internal fun DaySeparator(day: String) {
    val p = LocalPalette.current
    Box(Modifier.fillMaxWidth().padding(top = 14.dp, bottom = 4.dp), contentAlignment = Alignment.Center) {
        Text(if (p.console) "── ${dayLabel(day)} ──" else dayLabel(day).uppercase(), style = p.type.label.copy(color = p.muted))
    }
}

/** What the Properties view calls each group of the drawer, and says about it. */
internal val PropertyGroups = listOf(
    "ticket" to ("On the ticket" to "Change these from the ticket above."),
    "setting" to ("Settings" to "Ordinary metadata, edited in Emacs."),
    "identifier" to ("Identifiers" to "Links, replays and dependencies name the task by these; copy, don't change."),
    "managed" to ("Kept by June and the dispatcher" to "Written as work runs; changing them by hand breaks their checks."),
)

/** One property: its name, its value folded to three lines with a way to open it, copy, and a secret hidden. */
@Composable
internal fun PropertyRow(prop: JSONObject, owner: String, onCopy: (String, String) -> Unit) {
    val p = LocalPalette.current
    val t = p.type
    val name = prop.optString("name")
    val value = prop.optString("value")
    val secret = prop.optBoolean("secret")
    // A reveal is for one task (OWNER), property and value: the pages of a flip share their slots, and a new value under
    // the same name starts hidden again and needs its own tap, even if it changes back.
    var revealed by rememberSaveable(owner, name, value) { mutableStateOf<String?>(null) }
    val shown = secret && Reveals.shows(revealed, owner, name, value)
    // A mark restored from saved state may be for a value this row no longer holds; once that value is drawn hidden,
    // drop the mark, so a later return to the earlier value stays hidden too.
    if (revealed != null && !Reveals.shows(revealed, owner, name, value)) SideEffect { revealed = null }
    var open by rememberSaveable(owner, name, "open") { mutableStateOf(false) }
    // Whether the folded value runs past its lines, measured again when the value changes.
    var more by remember(owner, name, value) { mutableStateOf(false) }
    val id = prop.optString("group") == "identifier" || value.matches(Regex("[0-9a-f-]{16,}"))
    Column(Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 6.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Text(name, Modifier.weight(1f), style = t.number.copy(color = p.surfaceMuted), maxLines = 1, overflow = TextOverflow.Ellipsis)
            if (secret) Text(
                if (shown) "hide" else "show", Modifier.heightIn(min = 40.dp).semantics { role = Role.Button }.clickable { revealed = if (shown) null else Reveals.mark(owner, name, value) }.padding(horizontal = 10.dp, vertical = 12.dp),
                style = t.label.copy(color = p.surfaceInk, textDecoration = TextDecoration.Underline),
            )
            if (value.isNotEmpty() && (!secret || shown)) CopyIcon(name, p.surfaceInk) { onCopy(name, value) }
        }
        // A planning stamp shows in words (LABEL), with its Org text below; copying takes the Org text.
        val label = prop.optString("label").takeIf { it.isNotEmpty() && it != value && !secret }
        val shownValue = when {
            value.isEmpty() -> "(empty)"
            secret && !shown -> "•".repeat(minOf(12, value.length))
            else -> label ?: value
        }
        Text(
            shownValue,
            style = (if (id) t.number.copy(fontWeight = FontWeight.Normal) else t.value).copy(color = if (value.isEmpty()) p.surfaceMuted else p.surfaceInk),
            maxLines = if (open) Int.MAX_VALUE else 3, overflow = TextOverflow.Ellipsis,
            onTextLayout = { if (!open) more = it.hasVisualOverflow },
        )
        if (label != null) Text(value, Modifier.padding(top = 2.dp), style = t.number.copy(color = p.surfaceMuted, fontWeight = FontWeight.Normal), maxLines = 1, overflow = TextOverflow.Ellipsis)
        if (more) Text(
            if (open) "Show less" else "Show all", Modifier.heightIn(min = 40.dp).semantics { role = Role.Button }.clickable { open = !open }.padding(vertical = 10.dp),
            style = t.label.copy(color = p.surfaceInk, textDecoration = TextDecoration.Underline),
        )
    }
}

/** Copy, as two overlapping outlined sheets: a 40 dp target named for what it copies (NAME). */
@Composable
internal fun CopyIcon(name: String, ink: Color, onCopy: () -> Unit) {
    val p = LocalPalette.current
    Box(
        Modifier.size(40.dp).semantics { role = Role.Button; contentDescription = "Copy $name" }.clickable(onClick = onCopy),
        contentAlignment = Alignment.Center,
    ) {
        Box(Modifier.size(18.dp).drawBehind {
            val w = 1.6.dp.toPx()
            val r = CornerRadius(if (p.console) 0f else 2.5.dp.toPx())
            val sheet = androidx.compose.ui.geometry.Size(size.width * 0.66f, size.height * 0.72f)
            // The sheet behind, up and left, drawn only where the front one does not cover it.
            drawRoundRect(ink, Offset.Zero, sheet, r, style = Stroke(w))
            val front = Offset(size.width - sheet.width, size.height - sheet.height)
            drawRoundRect(p.surface, front, sheet, r)
            drawRoundRect(ink, front, sheet, r, style = Stroke(w))
        })
    }
}

/** A heading in the Task view: its title, progress and a fold mark, a 48 dp target. */
@Composable
internal fun SectionHead(title: String, state: String, depth: Int, open: Boolean, done: Int, all: Int, onToggle: () -> Unit) {
    val p = LocalPalette.current
    Row(
        Modifier.fillMaxWidth().padding(start = (14 * depth).dp).heightIn(min = 48.dp)
            .semantics { role = Role.Button; stateDescription = if (open) "open" else "folded" }.clickable(onClick = onToggle),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text(if (open) "▾" else "▸", Modifier.width(20.dp), style = p.type.row.copy(color = p.muted))
        // The key's top at the top of the title's capitals, as the boards' rows keep theirs (Pads.kt PadRow).
        val style = (if (depth == 0) p.type.title.copy(fontSize = p.type.title.fontSize * 0.85f) else p.type.row).copy(color = p.pageInk)
        val capTop = rememberCapTop(style)
        Row(Modifier.weight(1f), verticalAlignment = Alignment.Top) {
            if (state.isNotEmpty()) StateKey(state, modifier = Modifier.padding(end = 8.dp, top = capTop.top))
            Text(title, Modifier.weight(1f), style = style, maxLines = 2, overflow = TextOverflow.Ellipsis, onTextLayout = capTop.measure)
        }
        Progress(done, all, Modifier.padding(start = 8.dp))
    }
}

/** Space at the foot of a view, so its last line clears the composer's shadow. */
@Composable
internal fun ViewFoot() = Spacer(Modifier.height(24.dp))
