package net.suderman.june

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.draggable
import androidx.compose.animation.togetherWith
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.RectangleShape
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import org.json.JSONArray
import org.json.JSONObject
import java.time.Instant
import java.time.LocalDate
import java.time.YearMonth
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.util.Locale

// June's days lens on the phone, as the desktop's (JuneDays.qml, JuneFind.qml; Jon, 2026-12-11): her masthead switches
// between chat and days; days has a week strip in place of her status rail, built as the desk's agenda rail. In either, the
// compose bar's magnifier or a swipe on it brings a search of all she and Jon have said in its place (Jon, 2026-12-30).
// Typing fills her column with the hits under each day's rule; a tap opens that moment, and back returns to the hits with
// it marked (Nav.kt). In days the field taken with nothing typed shows the month. See "Browse June's history by day" in docs/interfaces.org.

private val LABEL = DateTimeFormatter.ofPattern("EEEE, MMMM d", Locale.CANADA)
private val LABEL_YEAR = DateTimeFormatter.ofPattern("EEEE, MMMM d, yyyy", Locale.CANADA)

/** A day's name for the header, "Tuesday, November 17", with the year when it is not `today`'s (strip.mjs dayLabel). */
fun dayLabel(date: String, today: String): String = runCatching {
    val day = LocalDate.parse(date)
    day.format(if (today.take(4) == date.take(4)) LABEL else LABEL_YEAR)
}.getOrDefault(date)

/** The day with conversation before (-1) or after (1) `date`, today counting as after every day (strip.mjs stepDay). */
fun stepDay(days: List<String>, date: String, direction: Int, today: String): String? {
    val dates = (days.filter { it != today } + listOf(today).filter { it.isNotEmpty() }).sorted()
    return if (direction < 0) dates.lastOrNull { it < date } else dates.firstOrNull { it > date }
}

/**
 * Whether a day opens: today always, which the phone keeps; online, any day with conversation; offline, only the days
 * kept on the phone.
 */
fun dayOpens(key: String, today: String, linked: Boolean, said: Set<String>, cached: Collection<String>): Boolean =
    key == today || if (linked) key in said else key in cached

/** DATE moved N days, as strip.mjs shiftDay. */
fun shiftDay(date: String, n: Int): String = runCatching { LocalDate.parse(date).plusDays(n.toLong()).toString() }.getOrDefault(date)

/** The search's words in TEXT marked in COLOUR, case ignored, as strip.mjs markWords marks them on the desktop. */
fun markWords(text: String, query: String, colour: Color): AnnotatedString {
    val words = query.trim().split(Regex("\\s+")).filter { it.isNotEmpty() }
    if (words.isEmpty()) return AnnotatedString(text)
    val pattern = Regex(words.joinToString("|") { Regex.escape(it) }, RegexOption.IGNORE_CASE)
    return buildAnnotatedString {
        var at = 0
        for (m in pattern.findAll(text)) {
            append(text.substring(at, m.range.first))
            withStyle(SpanStyle(color = colour, fontWeight = FontWeight.Bold)) { append(m.value) }
            at = m.range.last + 1
        }
        append(text.substring(at))
    }
}

/** A row of the hits: a day's rule (DAY) or a hit (HIT, its index among the hits shown). */
data class HitRow(val day: String = "", val hit: Int = -1, val item: SearchHit? = null)

/** The hits with a rule before each day's first, as JuneFind.qml lays them out. */
fun hitRows(hits: List<SearchHit>): List<HitRow> {
    val out = mutableListOf<HitRow>()
    var day = ""
    hits.forEachIndexed { i, h ->
        if (h.date != day) { day = h.date; out += HitRow(day = h.date) }
        out += HitRow(hit = i, item = h)
    }
    return out
}

/** The hits a day keeps: all of them for none. */
fun keptHits(hits: List<SearchHit>, filter: String): List<SearchHit> = if (filter.isEmpty()) hits else hits.filter { it.date == filter }

/**
 * June's rail in her days lens: a week of days, each with dots for how much was said (strip.mjs weekStrip), or while a
 * search is out (HITS) how many hits it has; the day on show, or the day the hits are kept to (FILTER), is filled. A tap
 * opens a day, or picks the day whose hits show; ‹ and ›, or a swipe (Jon, 2026-12-11), page by week, the days sliding
 * in from the side they come from.
 */
@Composable
internal fun JuneWeek(link: Link, decisions: Decisions?, palette: Style.Palette, hits: List<SearchHit>?, filter: String, at: String = "", onPick: (String) -> Unit) {
    val p = palette
    val today = link.today
    // AT is the day the living comic's reader has scrolled to, "" for today.
    val shown = link.past?.date ?: at.ifEmpty { today }
    val linked = link.status is LinkStatus.Linked
    // The week's last day: today's week to start, and whichever week holds the day on show after that (strip.mjs weekEnd).
    var end by remember { mutableStateOf("") }
    LaunchedEffect(shown, today) {
        if (today.isEmpty()) return@LaunchedEffect
        val from = end.ifEmpty { today }
        end = if (shown <= from && shown > shiftDay(from, -7)) from else minOf(shiftDay(shown, 3), today)
    }
    val d = decisions
    // Each week's cells by its last day: this one and the weeks either side, worked out ahead so a page slides in whole.
    val weeks = remember { androidx.compose.runtime.mutableStateMapOf<String, List<JSONObject>>() }
    LaunchedEffect(d, end, link.days, hits, filter, shown, today) {
        if (d == null || end.isEmpty()) return@LaunchedEffect
        val days = JSONArray(link.days.map { JSONObject().put("date", it.first).put("count", it.second) })
        val found = hits?.let { JSONArray(it.map { h -> JSONObject().put("date", h.date) }) }
        for (e in listOf(end, shiftDay(end, -7), minOf(shiftDay(end, 7), today))) {
            runCatching { JSONArray(d.call("strip.weekStrip", days, e, today, if (hits == null) shown else filter, found)).objects() }.getOrNull()?.let { weeks[e] = it }
        }
    }
    val said = link.days.filter { it.second > 0 }.map { it.first }.toSet()
    val earlier = end.isNotEmpty() && link.days.any { it.first < shiftDay(end, -6) }
    val later = end.isNotEmpty() && end < today
    val toEarlier = { if (earlier) end = shiftDay(end, -7) }
    val toLater = { if (later) end = minOf(shiftDay(end, 7), today) }
    // A swipe's distance, to page once it is far enough or quick enough.
    var swept by remember { mutableStateOf(0f) }
    val far = with(androidx.compose.ui.platform.LocalDensity.current) { 40.dp.toPx() }
    Column {
        Row(Modifier.fillMaxWidth().height(70.dp), horizontalArrangement = Arrangement.spacedBy(2.dp)) {
            WeekArrow("‹", earlier, p) { toEarlier() }
            androidx.compose.animation.AnimatedContent(
                end,
                Modifier.weight(1f).fillMaxHeight().draggable(
                    androidx.compose.foundation.gestures.rememberDraggableState { swept += it },
                    androidx.compose.foundation.gestures.Orientation.Horizontal,
                    onDragStarted = { swept = 0f },
                    onDragStopped = { v -> if (swept > far || v > 600f) toEarlier() else if (swept < -far || v < -600f) toLater() },
                ),
                transitionSpec = {
                    // Later weeks come in from the right, earlier ones from the left.
                    val way = if (targetState > initialState) 1 else -1
                    (androidx.compose.animation.slideInHorizontally(androidx.compose.animation.core.tween(220)) { w -> way * w } togetherWith
                        androidx.compose.animation.slideOutHorizontally(androidx.compose.animation.core.tween(220)) { w -> -way * w })
                        .using(androidx.compose.animation.SizeTransform(clip = true))
                },
                label = "week",
            ) { e ->
            Row(Modifier.fillMaxSize(), horizontalArrangement = Arrangement.spacedBy(2.dp)) {
            for (c in weeks[e].orEmpty()) {
                val date = c.optString("date")
                val opens = if (hits != null) c.optBoolean("open") else dayOpens(date, today, linked, said, link.cachedDayDates)
                val on = c.optBoolean("picked")
                val shape = if (p.console) RectangleShape else RoundedCornerShape(topStart = 10.dp, topEnd = 10.dp)
                Column(
                    Modifier.weight(1f).fillMaxHeight().clip(shape)
                        .background(if (on) (if (p.console) p.pageInk.copy(alpha = 0.08f) else p.chipFill) else Color.Transparent)
                        .semantics { role = Role.Tab; selected = on }
                        .clickable(enabled = opens) { onPick(date) }
                        .alpha(if (opens || c.optBoolean("today")) 1f else 0.45f)
                        .padding(bottom = 7.dp),
                    horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(3.dp, Alignment.Bottom),
                ) {
                    Text(c.optString("weekday").uppercase(), style = p.type.label.copy(fontSize = 9.sp, color = p.muted), maxLines = 1)
                    Text(c.optInt("day").toString(), style = p.type.title.copy(fontSize = 17.sp, lineHeight = 19.sp, color = p.pageInk, fontWeight = if (c.optBoolean("today")) FontWeight.Bold else null, textDecoration = if (c.optBoolean("today")) TextDecoration.Underline else null))
                    Row(Modifier.height(5.dp), horizontalArrangement = Arrangement.spacedBy(2.dp)) {
                        repeat(c.optInt("dots")) { Box(Modifier.size(5.dp).background(p.chipLine, if (p.console) RectangleShape else CircleShape)) }
                    }
                }
            }
            }
            }
            WeekArrow("›", later, p) { toLater() }
        }
        Box(Modifier.fillMaxWidth().height(2.dp).background(if (p.console) p.line else p.rule))
    }
}

@Composable
private fun WeekArrow(mark: String, can: Boolean, p: Style.Palette, onTap: () -> Unit) {
    Box(
        Modifier.width(26.dp).fillMaxHeight().semantics { role = Role.Button }.clickable(enabled = can, onClick = onTap).alpha(if (can) 1f else 0.3f),
        contentAlignment = Alignment.Center,
    ) { Text(mark, style = p.type.title.copy(color = p.pageInk)) }
}

/**
 * Her column while searching: with words, the hits under each day's rule (the day picked on the week strip keeps only
 * its own), the one last opened (MARKED) outlined, a tap opening its moment; with the field taken and nothing typed, the
 * month, where a dotted day opens.
 */
@Composable
internal fun JuneFind(
    link: Link, palette: Style.Palette, query: String, filter: String, marked: Long, list: LazyListState,
    onDay: (String) -> Unit, onHit: (SearchHit) -> Unit, modifier: Modifier = Modifier,
) {
    val p = palette
    val shape = if (p.console) RectangleShape else RoundedCornerShape(12.dp)
    if (query.isBlank()) {
        JuneMonth(link, p, onDay, modifier)
        return
    }
    val hits = keptHits(link.hits, filter)
    val rows = hitRows(hits)
    val time = DateTimeFormatter.ofPattern("HH:mm", Locale.CANADA)
    LazyColumn(modifier, state = list, verticalArrangement = Arrangement.spacedBy(8.dp)) {
        items(rows.size, key = { i -> rows[i].item?.let { "h${it.id}" } ?: "d${rows[i].day}" }) { i ->
            val r = rows[i]
            val h = r.item
            if (h == null) SectionRule(if (r.day == link.today) "today" else dayLabel(r.day, link.today), Modifier.padding(top = if (i == 0) 0.dp else 8.dp))
            else {
                val on = h.id == marked
                Column(
                    Modifier.fillMaxWidth().clip(shape).background(p.surface, shape)
                        .border(if (on) 2.dp else 1.5.dp, if (on) p.here else p.rule, shape)
                        .semantics { role = Role.Button; selected = on }
                        .clickable { onHit(h) }.padding(horizontal = 16.dp, vertical = 12.dp),
                    verticalArrangement = Arrangement.spacedBy(4.dp),
                ) {
                    val clock = Instant.ofEpochMilli(h.at).atZone(ZoneId.systemDefault()).format(time)
                    Text(clock + " · " + (if (h.kind == "user") "you" else "June"), style = p.type.meta.copy(color = p.surfaceMuted))
                    Text(markWords(h.text, query, p.here), style = p.type.body.copy(fontSize = 16.sp, lineHeight = 22.sp, color = p.surfaceInk), maxLines = 4, overflow = TextOverflow.Ellipsis)
                }
            }
        }
        item(key = "note") {
            val note = when {
                hits.isEmpty() -> if (link.searchDone) "nothing found" else "searching…"
                link.hitsMore -> "older hits left out; add words to narrow it"
                else -> ""
            }
            if (note.isNotEmpty()) Text(note, Modifier.fillMaxWidth().padding(top = 10.dp, bottom = 16.dp), style = p.type.meta.copy(color = p.muted), textAlign = TextAlign.Center)
            else Spacer(Modifier.height(16.dp))
        }
    }
}

/** The month the day on show is in: ‹ and › between months, today, and the days, those with conversation dotted. */
@Composable
private fun JuneMonth(link: Link, p: Style.Palette, onDay: (String) -> Unit, modifier: Modifier) {
    val shown = link.past?.date ?: link.today
    val todayMonth = runCatching { YearMonth.from(LocalDate.parse(link.today)) }.getOrDefault(YearMonth.now())
    var month by remember(shown) { mutableStateOf(runCatching { YearMonth.from(LocalDate.parse(shown)) }.getOrDefault(todayMonth)) }
    LaunchedEffect(Unit) { link.listDays() }
    val linked = link.status is LinkStatus.Linked
    val counts = link.days.toMap()
    val round = if (p.console) RectangleShape else RoundedCornerShape(12.dp)
    @Composable
    fun Square(label: String, can: Boolean, width: androidx.compose.ui.unit.Dp = 44.dp, onTap: () -> Unit) {
        Box(
            Modifier.size(width, 44.dp).clip(round).background(p.surface, round).border(1.5.dp, p.rule, round)
                .semantics { role = Role.Button }.clickable(enabled = can, onClick = onTap).alpha(if (can) 1f else 0.35f),
            contentAlignment = Alignment.Center,
        ) { Text(label, style = (if (label.length > 1) p.type.button else p.type.title).copy(color = p.surfaceInk)) }
    }
    Column(modifier.verticalScroll(rememberScrollState()).padding(top = 8.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
            Square("‹", true) { month = month.minusMonths(1) }
            Box(Modifier.weight(1f).height(44.dp).clip(round).background(p.surface, round).border(1.5.dp, p.rule, round), contentAlignment = Alignment.Center) {
                Text(month.format(DateTimeFormatter.ofPattern("MMMM yyyy", Locale.CANADA)), style = p.type.title.copy(color = p.surfaceInk), maxLines = 1)
            }
            Square("›", month < todayMonth) { month = month.plusMonths(1) }
            Square("today", month != todayMonth || shown != link.today, 72.dp) { onDay(link.today) }
        }
        Row(Modifier.fillMaxWidth()) {
            for (name in listOf("SUN", "MON", "TUE", "WED", "THU", "FRI", "SAT")) Text(name, Modifier.weight(1f), style = p.type.label.copy(fontSize = 10.sp, color = p.muted), textAlign = TextAlign.Center)
        }
        // Six weeks from the Sunday on or before the first of the month.
        val first = month.atDay(1)
        val start = first.minusDays((first.dayOfWeek.value % 7).toLong())
        Column {
            for (week in 0 until 6) Row(Modifier.fillMaxWidth()) {
                for (d in 0 until 7) {
                    val day = start.plusDays((week * 7 + d).toLong())
                    val key = day.toString()
                    val said = counts[key] ?: 0
                    val opens = dayOpens(key, link.today, linked, counts.filterValues { it > 0 }.keys, link.cachedDayDates)
                    val current = key == shown
                    val isToday = key == link.today
                    // Offline, a day with conversation the phone did not keep stays in view, greyed and closed.
                    val waiting = said > 0 && !opens
                    val cell = if (p.console) RectangleShape else RoundedCornerShape(10.dp)
                    Box(
                        Modifier.weight(1f).height(44.dp).clip(cell)
                            .background(if (current) p.here else Color.Transparent, cell)
                            .border(2.dp, if (isToday && !current) p.line else Color.Transparent, cell)
                            .clickable(enabled = opens) { onDay(key) }
                            .then(if (waiting) Modifier.semantics { stateDescription = "needs a connection" } else Modifier)
                            .alpha(if (day.month == first.month && key <= link.today) 1f else 0.35f),
                        contentAlignment = Alignment.Center,
                    ) {
                        Column(horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(4.dp)) {
                            Text(
                                day.dayOfMonth.toString(),
                                style = (if (opens) p.type.row else p.type.body).copy(fontSize = 17.sp, color = if (current) p.page else if (opens) p.pageInk else p.muted),
                            )
                            Row(Modifier.height(5.dp), horizontalArrangement = Arrangement.spacedBy(2.dp)) {
                                val dots = if (said > 0) minOf(3, kotlin.math.ceil(kotlin.math.log2(said + 1.0) / 2).toInt()) else 0
                                repeat(dots) { Box(Modifier.size(5.dp).background(if (current) p.page else if (waiting) p.muted.copy(alpha = 0.45f) else p.chipLine, if (p.console) RectangleShape else CircleShape)) }
                            }
                        }
                    }
                }
            }
        }
        Text("a dotted day opens it · type to search all you and June have said", Modifier.fillMaxWidth().padding(bottom = 16.dp), style = p.type.meta.copy(color = p.muted), textAlign = TextAlign.Center)
    }
}
