package net.suderman.june

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.size
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.layout.width
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.foundation.border
import androidx.compose.runtime.Composable
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch
import android.util.Log
import androidx.compose.foundation.Canvas
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.foundation.layout.ime
import androidx.compose.foundation.layout.isImeVisible
import androidx.compose.foundation.layout.navigationBars
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.input.key.KeyEventType
import androidx.compose.ui.input.key.isAltPressed
import androidx.compose.ui.input.key.isShiftPressed
import androidx.compose.ui.input.key.key
import androidx.compose.ui.input.key.onPreviewKeyEvent
import androidx.compose.ui.input.key.type
import androidx.compose.ui.layout.layout
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.layout.onSizeChanged
import kotlin.math.roundToInt
import androidx.compose.ui.layout.positionOnScreen
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.produceState
import androidx.compose.ui.platform.LocalContext
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.unit.dp
import androidx.compose.ui.zIndex
import androidx.compose.ui.unit.sp

/**
 * The conversation in the assistant session: a plain first pass, the newest at the bottom, the words to send below.
 * The phone's comic strip comes later, from the desktop client's shared decisions; see "What the phone shares with the
 * desktop" in docs/interfaces.org. A tap above the sheet puts June away.
 */
/**
 * This phone's look: the comic strip or the console, as the desktop's window toggles it per device. Kept in the app's
 * preferences, so the session and the full screen agree and the choice outlasts them.
 */
object StyleChoice {
    var console by mutableStateOf(false)
        private set
    /** Dark or light held, or "" to follow Android's dark mode: Settings' system, paper and neon, as the desktop's. */
    var scheme by mutableStateOf("")
        private set
    /** The living comic in the strip's place, a trial: off unless turned on in Settings. */
    var living by mutableStateOf(false)
        private set
    /** How much sounds in it (desktop/sounds.mjs LEVELS): nothing, only the user's own presses, what comes of something the user does, or June's idling and the clankers too. */
    val Sounds = listOf("off", "clicks", "answers", "everything")
    var sounds by mutableStateOf("answers")
        private set
    private var loaded = false

    fun load(context: android.content.Context) {
        if (loaded) return
        loaded = true
        val prefs = context.getSharedPreferences("look", android.content.Context.MODE_PRIVATE)
        console = prefs.getBoolean("console", false)
        scheme = prefs.getString("scheme", "") ?: ""
        living = prefs.getBoolean("living", false)
        sounds = prefs.getString("sounds", null)?.takeIf { it in Sounds } ?: "answers"
    }

    fun set(context: android.content.Context, on: Boolean) {
        console = on
        context.getSharedPreferences("look", android.content.Context.MODE_PRIVATE).edit().putBoolean("console", on).apply()
    }

    fun sound(context: android.content.Context, level: String) {
        sounds = level
        context.getSharedPreferences("look", android.content.Context.MODE_PRIVATE).edit().putString("sounds", level).apply()
    }

    fun live(context: android.content.Context, on: Boolean) {
        living = on
        context.getSharedPreferences("look", android.content.Context.MODE_PRIVATE).edit().putBoolean("living", on).apply()
    }

    /** Settings' appearance (Jon, 2026-12-15): "" to follow Android, "light" (paper) or "dark" (neon); the console style is its own switch. */
    fun hold(context: android.content.Context, to: String) {
        scheme = to
        context.getSharedPreferences("look", android.content.Context.MODE_PRIVATE).edit().putString("scheme", to).apply()
    }

    fun dark(system: Boolean) = when (scheme) { "dark" -> true; "light" -> false; else -> system }
}

/** The page's palette for this phone's look and Android's dark mode. */
@Composable
fun pagePalette(): Style.Palette {
    val context = LocalContext.current
    remember { StyleChoice.load(context) }
    return Style.palette(StyleChoice.console, StyleChoice.dark(isSystemInDarkTheme()))
}

@Composable
fun Conversation(link: Link, locked: Boolean, screen: Screen?, dismiss: () -> Unit, unlock: () -> Unit) {
    val context = LocalContext.current
    val sensor = remember { fingerprintSensor(context) }
    var origin by remember { mutableStateOf(androidx.compose.ui.geometry.Offset.Zero) }
    val palette = pagePalette()
    MaterialTheme(colorScheme = if (palette.dark) darkColorScheme() else lightColorScheme()) {
      // Swipes up and down on the header (Swipes.kt): June full screen opens as the lock-screen prompt does, and close
      // puts the sheet away. While locked, up unlocks and down closes, whatever is set.
      val swipe = remember { Swipe() }
      val allowed: (Swipes.Direction) -> Boolean = { d ->
          locked || Swipes.get(context, d) != Swipes.Action.None
      }
      val act: (Swipes.Direction) -> Unit = { d ->
          if (locked) {
              if (d == Swipes.Direction.UP) unlock() else dismiss()
          } else when (val action = Swipes.get(context, d)) {
              Swipes.Action.Full -> unlock()
              Swipes.Action.Close -> dismiss()
              Swipes.Action.None -> {}
          }
      }
      Box(Modifier.fillMaxSize().onGloballyPositioned { origin = it.positionOnScreen() }) {
        Column(Modifier.fillMaxSize()) {
            // Above the sheet a tap puts June away; it gives way as the sheet is swiped up toward full screen.
            Spacer(
                Modifier.fillMaxWidth()
                    .layout { measurable, constraints ->
                        val rise = (-swipe.offset.value.y).coerceAtLeast(0f)
                        val height = (constraints.maxHeight * 0.25f - rise).roundToInt().coerceAtLeast(0)
                        val placeable = measurable.measure(constraints.copy(minHeight = height, maxHeight = height))
                        layout(placeable.width, height) { placeable.place(0, 0) }
                    }
                    .clickable(interactionSource = remember { MutableInteractionSource() }, indication = null, onClick = dismiss),
            )
            Surface(
                Modifier.weight(1f).fillMaxWidth()
                    .onSizeChanged { swipe.size = it }
                    .graphicsLayer {
                        translationX = swipe.offset.value.x
                        translationY = swipe.offset.value.y.coerceAtLeast(0f)
                    },
                shape = RoundedCornerShape(topStart = 24.dp, topEnd = 24.dp),
                color = palette.page,
                contentColor = palette.pageInk,
            ) {
                val handle = Modifier.swipeHandle(swipe, allowed, act)
                // A file opened from the strip goes to another app, which this sheet would cover: it hides once that app opens.
                if (locked) Prompt("Unlock to talk to June", unlock, handle) else androidx.compose.runtime.CompositionLocalProvider(LocalLeave provides dismiss) { Sheet(link, screen = screen, fromSheet = true, header = handle) }
            }
        }
        // Where the fingerprint is read: the phone's own reader stays live under the session, and unlocking there
        // shows the conversation at once.
        if (locked && sensor != null) Canvas(Modifier.fillMaxSize()) {
            val centre = androidx.compose.ui.geometry.Offset(sensor[0] - origin.x, sensor[1] - origin.y)
            val r = sensor[2]
            val line = palette.pageInk
            drawCircle(line.copy(alpha = 0.12f), r, centre)
            drawCircle(line.copy(alpha = 0.7f), r, centre, style = Stroke(r * 0.04f))
            for (i in 1..3) {
                val a = r * (0.2f + i * 0.15f)
                drawArc(line.copy(alpha = 0.8f), 200f - i * 8, 140f + i * 16, false, topLeft = centre - androidx.compose.ui.geometry.Offset(a, a), size = androidx.compose.ui.geometry.Size(a * 2, a * 2), style = Stroke(r * 0.05f, cap = StrokeCap.Round))
            }
        }
      }
    }
}

/**
 * The under-display fingerprint sensor's centre and radius in screen pixels: from the framework resource
 * config_udfps_sensor_props (x, y, radius) where a phone sets it, else as the install app read it from SystemUI over
 * ADB (PairActivity); null when neither knows.
 */
private fun fingerprintSensor(context: android.content.Context): FloatArray? = runCatching {
    val system = android.content.res.Resources.getSystem()
    val id = system.getIdentifier("config_udfps_sensor_props", "array", "android")
    val props = if (id != 0) system.getIntArray(id).map { it.toFloat() } else emptyList()
    val known = props.takeIf { it.size >= 3 && it[2] > 0 }
        ?: context.getSharedPreferences("device", android.content.Context.MODE_PRIVATE).getString("fingerprint", null)?.split(",")?.mapNotNull { it.trim().toFloatOrNull() }?.takeIf { it.size == 3 && it[2] > 0 }
    known?.let { floatArrayOf(it[0], it[1], it[2]) }
}.getOrNull()

@Composable
private fun Prompt(text: String, onClick: () -> Unit, modifier: Modifier = Modifier) {
    Box(modifier.fillMaxSize().clickable(onClick = onClick), contentAlignment = Alignment.Center) {
        Text(text, style = MaterialTheme.typography.headlineSmall)
    }
}

/**
 * The conversation itself: the status line, the items newest last, and the words to send; `settings` opens June's
 * settings, and `header`, when given, makes the status line a swipe handle (Swipes.kt) with a grab bar above it. A
 * change in `summoned` puts the text field in focus with the keyboard up. It
 * pads itself above the keyboard: neither the app's window (Android 15 and later) nor the session's (set still in
 * JuneSession) moves or shrinks for one.
 */
@OptIn(androidx.compose.foundation.layout.ExperimentalLayoutApi::class)
@Composable
fun Sheet(link: Link, settings: (() -> Unit)? = null, screen: Screen? = null, fromSheet: Boolean = false, header: Modifier? = null, summoned: Int = 0) {
    // Here rather than in Conversation, so June full screen (ConversationActivity) listens as the assistant sheet does.
    // Neither draws this while locked.
    val listen = link.status is LinkStatus.Linked && link.speech.supported
    androidx.compose.runtime.DisposableEffect(link, listen, link.links) {
        link.speech.listen(listen)
        // She finishes what she is saying after the screen closes.
        onDispose { if (!Speaking.holds(link)) link.speech.listen(false) }
    }
    val list = rememberLazyListState()
    val shown = link.shownItems.filter { !it.private }
    // Stay on the newest item as the conversation grows.
    LaunchedEffect(shown.size, shown.lastOrNull()?.text?.length) { if (shown.isNotEmpty()) list.scrollToItem(shown.size - 1) }
    // The comic strip, from the decisions the phone shares with the desktop; the plain list until they load, or if
    // they cannot.
    val context = LocalContext.current
    val decisions by produceState<Decisions?>(null) {
        value = runCatching { Decisions.load(context) }.onFailure { Log.w(TAG, "decisions did not load: $it") }.getOrNull()
        awaitDispose { value?.close() }
    }
    val pictureStamp = link.pictureStamp
    val avatar = remember(pictureStamp) { runCatching { Avatar(context.applicationContext, pictureStamp) }.onFailure { Log.w(TAG, "avatar set did not load: $it") }.getOrNull() }
    // The small clankers of every board, before June's own page has loaded her art.
    LaunchedEffect(avatar, link.avatarPath) { if (avatar != null) SmallClankers.use(avatar, avatar.daemonManifest(link.avatarPath)) }

    val palette = pagePalette()
    val leave = LocalLeave.current
    // Where the full screen has been (Nav.kt), whose parts hold what makes a place; the assistant sheet's own, unused.
    val places = LocalNav.current ?: remember { Nav() }
    val taskbar = remember(places, fromSheet) {
        val pairing = if (fromSheet) null else Pairing.load(context)
        if (pairing == null) Taskbar(places) else {
            val prefs = context.getSharedPreferences("task-shelf", android.content.Context.MODE_PRIVATE)
            val owner = OutboxSteps.pairingHash(pairing.url, pairing.token)
            Taskbar(places, prefs.getString(owner, null).orEmpty(), sendSync = { edit -> link.sendTaskbar(edit, returning = Moves.home != null) }) { saved ->
                prefs.edit().putString(owner, saved).apply()
            }
        }
    }
    // June's page (JunePage.kt), opened from the status line, which says who is waiting on whom (june-page.mjs presence).
    // June's sheet: "1" for Plans, "settings" for Settings, "" shut; back and forward keep which (Nav.kt).
    var juneSheet by places.part("juneSheet")
    val pageOpen = juneSheet.isNotEmpty()
    val linked = link.status is LinkStatus.Linked
    // Asked for while this shows: every minute, every 15 seconds while the page is open or a brief runs, and soon after what she is doing changes.
    val pageOften = pageOpen || (link.junePage?.optJSONArray("briefs")?.length() ?: 0) > 0
    LaunchedEffect(linked, pageOften) { while (linked) { link.fetchPage(); kotlinx.coroutines.delay(if (pageOften) 15_000 else 60_000) } }
    val pageKey = listOf(link.state.running, link.state.raw.optInt("background"), link.state.raw.optInt("following"), link.state.raw.optInt("queued")).joinToString("|")
    LaunchedEffect(pageKey) { kotlinx.coroutines.delay(1_500); link.fetchPage() }
    val presence by produceState<org.json.JSONObject?>(null, decisions, link.items, link.state, link.junePage, linked) {
        val d = decisions
        value = if (d != null && linked) runCatching { org.json.JSONObject(d.call("page.presence", org.json.JSONArray(link.items.map { it.raw }), link.state.raw, link.junePage ?: org.json.JSONObject.NULL)) }.getOrNull() else null
    }
    // A row on the page that opens the Agents board puts the page away.
    LaunchedEffect(link.requested) { if (link.requested?.first == "agents") juneSheet = "" }
    // A tap on a link in June's words opens it as Links.kt allows, the sheet stepping aside for what opens.
    // A file link naming a task the boards know opens its sheet, as on the desktop (strip.mjs taskKeyOfLink); another
    // file opens in June's terminal Emacs on her host; Android Emacs only when that cannot.
    val boardsShown = remember { booleanArrayOf(false) }
    val linkScope = androidx.compose.runtime.rememberCoroutineScope()
    // Recall evidence June cited, open over the screen as its source shows it (Evidence.kt), or null.
    var evidenceRef by remember { mutableStateOf<org.json.JSONObject?>(null) }
    // What is being looked at over the full screen: media from a message, a task or a terminal, or evidence.
    var gallery by remember { mutableStateOf<MediaWindow?>(null) }
    val links = remember(leave, link) {
        Links.Handler(context, leave, link::openMoment) { url ->
            linkScope.launch {
                val cited = if (link.evidencePath != null) decisions?.let { d -> runCatching { org.json.JSONArray("[" + d.call("evidence.evidenceOf", url) + "]").optJSONObject(0) }.getOrNull() } else null
                if (cited != null) {
                    if (boardsShown[0]) {
                        gallery = MediaWindow(listOf(Previewing("evidence", "evidence/${cited.optInt("line")}/${android.net.Uri.encode(cited.optString("path"))}", "Recall")))
                    } else {
                        evidenceRef = cited
                    }
                    return@launch
                }
                val tasks = org.json.JSONObject()
                for (board in listOf(link.agenda, link.agents)) board?.optJSONObject("tasks")?.let { t -> t.keys().forEach { k -> tasks.put(k, t.get(k)) } }
                val key = decisions?.let { d -> runCatching { org.json.JSONArray("[" + d.call("strip.taskKeyOfLink", url, tasks) + "]").optString(0) }.getOrNull() }.orEmpty()
                val mediaPath = url.removePrefix("file://").removePrefix("file:").substringBefore("::")
                val kind = if (url.startsWith("file:") && (mediaPath.startsWith("/") || mediaPath.startsWith("~/"))) mediaKind(mediaPath) else ""
                when {
                    key.isNotEmpty() && boardsShown[0] -> link.openTask(key)
                    key.isNotEmpty() -> {
                        context.startActivity(android.content.Intent(android.content.Intent.ACTION_VIEW, AgendaWidget.taskUri(key)).setClass(context, ConversationActivity::class.java)
                            .addFlags(android.content.Intent.FLAG_ACTIVITY_NEW_TASK or android.content.Intent.FLAG_ACTIVITY_SINGLE_TOP or android.content.Intent.FLAG_ACTIVITY_CLEAR_TOP))
                        leave()
                    }
                    kind.isNotEmpty() && boardsShown[0] && link.mediaPath != null -> {
                        val name = mediaPath.substringAfterLast('/')
                        gallery = MediaWindow(listOf(Previewing(kind, "media/any/${android.net.Uri.encode(mediaPath)}", name)))
                    }
                    // Emacs is on the full screen's Terminal page; the assistant sheet has no pages to show it on.
                    boardsShown[0] && link.editInTerminal(url) -> leave()
                    else -> Links.open(context, url)?.let { android.widget.Toast.makeText(context, it, android.widget.Toast.LENGTH_LONG).show() } ?: leave()
                }
            }
        }
    }
    val served = rememberAttachments(link)
    // Where a file is opened from, as the recent files say it.
    var whereAt by remember { mutableStateOf("") }
    gallery?.let { window ->
        val from = remember(window) { whereAt }
        MediaOverlay(window, served, decisions, pop = { openMediaWindow(context, it, taskbar.canonicalMediaKey(it.current)) }, seen = { taskbar.look(it, from) }) { gallery = null }
    }
    val evidenceStamp = link.pictureStamp
    val evidenceDecisions = decisions
    evidenceRef?.let { ref ->
        if (evidenceStamp != null && evidenceDecisions != null) {
            val attachments = remember(evidenceStamp, link.evidencePath) { Attachments(context, evidenceClient, evidenceStamp, null, kept = false, evidence = link.evidencePath) }
            EvidenceOverlay(ref, attachments, evidenceDecisions) { evidenceRef = null }
        }
    }
    // June's lenses, as the desktop's (Jon, 2026-12-11; Browse.kt): chat, or days, her conversation a day at a time with
    // a week strip. A past day on show is the days lens.
    // The lens is a part of the place; the search's words, the day it keeps and the hit last opened ride along with it,
    // so back from a hit returns to the hits (Nav.kt).
    var juneLens by places.part("june")
    // Away from June live in the living comic the days lens shows (Jon, 2026-12-28). That is not a place of its own: only
    // the lens chosen by hand is.
    val living = remember { LivingHold() }
    val reading = StyleChoice.living && !StyleChoice.console && living.reading
    val onDays = juneLens == "days" || link.past != null || reading
    // Radio June keeps the compose bar and her rail: the days and the search are of her chat (Jon, 2026-12-30).
    val onAir = StyleChoice.living && !StyleChoice.console && Workshop.airs && link.past == null
    val dated = onDays && !onAir
    // The bottom bar talks to June wherever she is read, and searches all she and Jon have said only when asked to: its
    // magnifier, or a swipe on it (Jon, 2026-12-30). The lens at the top is no part of it.
    var seeking by androidx.compose.runtime.saveable.rememberSaveable { mutableStateOf(false) }
    val searches = seeking && !onAir
    LaunchedEffect(reading) { Flags.answering = false }
    // The row of what is being answered opens and closes, rather than being there at once.
    val chips = remember { androidx.compose.animation.core.MutableTransitionState(Flags.list.isNotEmpty()) }
    chips.targetState = Flags.list.isNotEmpty()
    val dayAt = if (reading) living.at else ""
    var juneQuery by androidx.compose.runtime.saveable.rememberSaveable { mutableStateOf("") }
    var juneFilter by androidx.compose.runtime.saveable.rememberSaveable { mutableStateOf("") }
    var juneMarked by androidx.compose.runtime.saveable.rememberSaveable { mutableStateOf(0L) }
    // A hit chosen, its moment on the way (the Link's landing count when it was chosen, -1 for none): the search stays
    // until the moment lands, so the two change in one step. The daemon answers with the first item shown at or after
    // the hit, which need not be the hit itself, so it is the landing that counts.
    var juneOpening by remember { androidx.compose.runtime.mutableIntStateOf(-1) }
    // The search away and the compose bar back; put away by hand, with what it kept the list to.
    fun juneFound() { seeking = false; juneQuery = ""; juneFilter = "" }
    fun juneUnseek() { juneFound(); if (living.filter.isNotEmpty()) living.sift(living.filter) }
    // A message marked to be answered is answered in the compose bar.
    LaunchedEffect(Flags.list) { if (Flags.answering) seeking = false }
    LaunchedEffect(onAir) { if (onAir) juneFound() }
    fun juneOpen(h: SearchHit) {
        if (reading && link.past == null && living.land(h.id.toString())) { juneMarked = h.id; juneFound(); return }
        juneMarked = h.id; juneOpening = link.landing; link.openMoment(h.id)
    }
    var juneFocused by remember { mutableStateOf(false) }
    // Asks the search field for the keys (the June tab's search lens).
    var juneAsk by remember { androidx.compose.runtime.mutableIntStateOf(0) }
    // Back to a search: its marked hit brought into view once the hits come.
    var juneScroll by remember { mutableStateOf(false) }
    val juneList = androidx.compose.foundation.lazy.rememberLazyListState()
    val juneSearching = juneQuery.isNotBlank()
    LaunchedEffect(juneQuery, linked) {
        val q = juneQuery.trim()
        if (q.isNotEmpty()) kotlinx.coroutines.delay(250)
        link.search(q)
    }
    LaunchedEffect(link.landing) {
        if (juneOpening >= 0 && link.landing != juneOpening) { juneOpening = -1; juneFound() }
    }
    LaunchedEffect(link.hits, link.searchDone, juneScroll) {
        if (!juneScroll) return@LaunchedEffect
        val rows = hitRows(keptHits(link.hits, juneFilter))
        val i = rows.indexOfFirst { it.item?.id == juneMarked }
        if (i >= 0) { juneScroll = false; juneList.scrollToItem(maxOf(0, i - 1)) }
        else if (link.searchDone && link.hits.isNotEmpty()) juneScroll = false
    }
    LaunchedEffect(onDays) { if (onDays) link.listDays() }
    fun juneToChat() {
        living.list = null
        if (link.past != null) living.savePlace()
        juneFound(); juneLens = ""; link.backToToday(); living.live()
    }
    /** The Chat lens at its newest, over whatever sheet, search or programme was up. */
    fun juneToLatest() {
        taskbar.leavePage()
        juneSheet = ""
        juneFound()
        link.backToToday()
        living.bookmark = null
        if (StyleChoice.living && !StyleChoice.console) living.list = { juneLens = "days" } else juneLens = "days"
        Workshop.chat()
    }
    // Days, chosen again: the search put away and back to today, or already there in the living comic, the month.
    fun juneToDays() {
        val month = reading && link.past == null && !juneFocused
        if (onDays) { juneUnseek(); link.backToToday() }
        juneLens = "days"
        if (month) { seeking = true; juneAsk++ }
    }
    // The masthead's lenses slide by one, and the bar at the bottom between June and the search by the other.
    val juneSwipe = rememberBarSwipe()
    val seekSwipe = rememberBarSwipe()
    // Her lenses in the masthead. The radio is the third (Jon, 2026-12-30): leaving it keeps it playing.
    val juneAir = Workshop.able && StyleChoice.living && !StyleChoice.console
    val juneLabels = if (juneAir) JuneLabels + "radio" else JuneLabels
    val juneAt = if (onAir) 2 else if (onDays) 0 else 1
    fun juneTo(i: Int) {
        val comic = StyleChoice.living && !StyleChoice.console && decisions != null && avatar != null
        when {
            i == 2 -> if (onAir) living.live() else { juneToChat(); Workshop.watch() }
            i == 0 && comic && (onAir || !onDays) -> {
                living.list = { juneLens = "days" }
                Workshop.chat()
            }
            onAir -> { living.list = null; Workshop.chat() }
            i == 1 -> juneToChat()
            else -> juneToDays()
        }
    }
    val juneSwitch: @Composable () -> Unit = {
        LensSwitch(juneLabels, juneAt, swipe = juneSwipe, dot = if (juneAir && !onAir && Workshop.now.on && !Workshop.now.paused) 2 else -1) { juneTo(it) }
    }
    fun juneDay(date: String) { if (!reading || !living.toDay(date)) { if (date == link.today) link.backToToday() else link.openDay(date) } }
    // Return to Studio when the reader leaves Chat.
    LaunchedEffect(juneLens) { if (juneLens == "days" && link.past == null) living.leave() }
    LaunchedEffect(living.reading) { if (!living.reading && StyleChoice.living && link.past == null) juneLens = "" }
    // The full screen's pages, side by side, the desktop's five: the terminal, the floor, the strip (June), the desk and
    // the open tasks (Boards.kt). A swipe moves the strip
    // aside to show one; the assistant sheet keeps the strip alone. The Terminal page
    // comes first, left of the floor, as its tab does (see "Navigation" under "Embedded terminal" in docs/interfaces.org);
    // FIRST is the floor. The pager keeps its page across Android remaking the screen, and each board its place.
    val first = 1
    val sections = AgentsSections.size
    val chatPage = sections
    // The desk's page follows the strip.
    val projectPages = (chatPage + 1) until (chatPage + 1 + DeskPages)
    // The lens on show, switched in the desk's masthead like tabs.
    var deskLens by places.part("desk", "agenda")
    // The floor's lens, as its board keeps it (Boards.kt FloorPage), for the floor tab's long-press list.
    var floorLens by places.part("floor", "activity")
    // The desk's find-or-capture field, shared by its three lenses; ENTER counts its search key. A find goes once the
    // words settle (board.mjs deskView shows "looking…" until it answers).
    var deskQuery by androidx.compose.runtime.saveable.rememberSaveable { mutableStateOf("") }
    var deskEnter by remember { androidx.compose.runtime.mutableIntStateOf(0) }
    var deskNew by remember { androidx.compose.runtime.mutableIntStateOf(0) }
    // The floor's find, in the same capsule (Boards.kt FloorPage): it searches what the board holds, so no request.
    var floorQuery by androidx.compose.runtime.saveable.rememberSaveable { mutableStateOf("") }
    var floorEnter by remember { androidx.compose.runtime.mutableIntStateOf(0) }
    // Asked again on a new link: one asked while there was none found nothing.
    LaunchedEffect(deskQuery, linked) {
        val q = deskQuery.trim()
        if (q.isEmpty()) return@LaunchedEffect
        kotlinx.coroutines.delay(250)
        link.findTasks(q)
    }
    // The terminal page's compose bar, drawn in the shared bottom capsule.
    val terminalSwipe = rememberBarSwipe()
    val terminalBar = remember(terminalSwipe) { TerminalBar(terminalSwipe) }
    // The open page (OpenList.kt), the last; its find is in the shared capsule.
    val openRel = sections + 1 + DeskPages
    var openQuery by androidx.compose.runtime.saveable.rememberSaveable { mutableStateOf("") }
    // June's terminal Emacs, on the Terminal page in a session's place (Link.editorTarget), and the list beside either.
    var emacsOn by places.flag("emacs")
    var terminalList by remember { mutableStateOf(false) }
    // The session the page is on: the one opened, else the one it was left on. With none, and no Emacs, the list is the page.
    val session = link.terminal ?: Terminals.last(context)
    val sessionsHome = !emacsOn && session == null
    var terminalQuery by androidx.compose.runtime.saveable.rememberSaveable { mutableStateOf("") }
    var terminalEnter by remember { androidx.compose.runtime.mutableIntStateOf(0) }
    var starting by remember { mutableStateOf(false) }
    // The one on show ended from the list over it: that list is the page now.
    LaunchedEffect(sessionsHome) { if (sessionsHome) terminalList = false }
    val putAway = { terminalList = false; emacsOn = false; link.putTerminalAway() }
    // The other pages' bars go between their lenses with a sideways swipe (BarSwipe.kt).
    val floorSwipe = rememberBarSwipe()
    val deskSwipe = rememberBarSwipe()
    val pager = androidx.compose.foundation.pager.rememberPagerState(initialPage = first + chatPage) { first + openRel + 1 }
    var prevFirst by remember { androidx.compose.runtime.mutableIntStateOf(first) }
    LaunchedEffect(first) {
        val delta = first - prevFirst
        prevFirst = first
        if (delta != 0) pager.scrollToPage((pager.currentPage + delta).coerceIn(0, first + openRel))
    }
    val board = pager.currentPage - first
    // A scroll to PAGE that ends there: something else scrolling the pager (the keyboard going, which resizes the
    // pages) cancels an animated one partway, so it goes again, and at last jumps.
    suspend fun settleOn(page: Int) {
        repeat(3) {
            try { pager.animateScrollToPage(page) } catch (e: kotlinx.coroutines.CancellationException) { kotlinx.coroutines.currentCoroutineContext().let { c -> if (c[kotlinx.coroutines.Job]?.isActive == false) throw e } }
            if (pager.currentPage == page && pager.currentPageOffsetFraction == 0f) return
        }
        pager.scrollToPage(page)
    }
    // The board Back returns to from the Terminal page: the last one settled on.
    var lastBoard by remember { androidx.compose.runtime.mutableIntStateOf(first) }
    LaunchedEffect(pager.settledPage) { if (pager.settledPage >= first) lastBoard = pager.settledPage }
    // q in June's terminal Emacs: back from the Terminal page as Back goes, to the ticket it opened from. Only a q since
    // this screen opened counts. Taken in turn, not restarted: a second leave (the soft keyboard can send q twice)
    // would otherwise cancel the first one's scroll partway and, no longer on the page, go nowhere.
    var left by remember { androidx.compose.runtime.mutableIntStateOf(link.terminalLeft) }
    val firstNow by androidx.compose.runtime.rememberUpdatedState(first)
    LaunchedEffect(Unit) {
        androidx.compose.runtime.snapshotFlow { link.terminalLeft }.collect { n ->
            if (n == left) return@collect
            left = n
            if (pager.currentPage < firstNow) settleOn(lastBoard)
            emacsOn = false
        }
    }
    // A link to a file, or Emacs picked from the list: the Terminal page, with it on show.
    LaunchedEffect(link.editorWanted) {
        if (!link.editorWanted) return@LaunchedEffect
        taskbar.leavePage()
        emacsOn = true
        // Cleared only once there: on a cold start the scroll waits for the pages, and a change of its key would end it.
        pager.scrollToPage(0)
        link.editorWanted = false
    }
    LaunchedEffect(link.terminalWanted) {
        if (!link.terminalWanted) return@LaunchedEffect
        taskbar.leavePage()
        emacsOn = false
        if (first == 1) pager.scrollToPage(0)
        link.terminalWanted = false
    }
    // A window of its own gives back what it showed (FrameActivity.goHome). Its unsent words wait for the page to take them.
    if (!fromSheet) LaunchedEffect(Moves.home) {
        val home = Moves.home ?: return@LaunchedEffect
        val terminal = TerminalTarget.of(home.key)
        when {
            home.media != null -> {
                // Where it was first opened from, still.
                seenFiles(link.syncedTaskbar).firstOrNull { it.key == taskbar.canonicalMediaKey(home.media.current) }?.let { whereAt = it.from }
                gallery = home.media
                Moves.home = null
            }
            terminal != null -> link.openTerminal(terminal)
            else -> { link.wantBoards(); taskbar.comeBack(home.key, home.view, home.docs) }
        }
    }
    val pages = androidx.compose.runtime.rememberCoroutineScope()
    // The place on show, recorded as it changes (Nav.kt): the settled page, the pages' parts, June's day and the
    // terminal's session; a step back or forward goes to its page, day and session, the parts having moved already.
    val pageNames = remember(openRel) { mapOf(-1 to "terminal", 0 to "agents", chatPage to "chat", chatPage + 1 to "projects", openRel to "open") }
    val firstNav by androidx.compose.runtime.rememberUpdatedState(first)
    LaunchedEffect(places) {
        androidx.compose.runtime.snapshotFlow {
            // What the user did is a step though the place stays (Nav.did).
            val done = places.done
            val onTerminal = pager.settledPage - firstNav == -1
            val page = pageNames[pager.settledPage - firstNav] ?: ""
            // The open page's task is part of no other page's place.
            val place = places.parts.filterKeys { page == "open" || !it.startsWith(OPEN) } + mapOf(
                "page" to page,
                "day" to (link.past?.date ?: ""),
                "moment" to (link.past?.at ?: ""),
                // The search, until a hit it opened lands.
                // The search's state read here, not this composition's vals, which the flow would keep from its first.
                "juneSearch" to (if (juneQuery.isNotBlank() && !(juneOpening >= 0 && link.landing != juneOpening)) "1" else ""),
                "juneQuery" to (if (juneQuery.isNotBlank()) juneQuery.trim() else ""),
                "juneFilter" to (if (juneQuery.isNotBlank()) juneFilter else ""),
                "juneHit" to (if (juneQuery.isNotBlank() && juneMarked != 0L) juneMarked.toString() else ""),
                // Where the living comic's tape was last taken, with its line in the menu.
                "talk" to living.visitOn(link.past?.date),
                "talkHeld" to (if (living.visitHeld) "1" else ""),
                "talkTime" to living.visitLine.first,
                "talkWords" to living.visitLine.second,
                "terminal" to (if (onTerminal) (link.terminal ?: Terminals.last(context))?.let { "${it.host}\t${it.terminal}\t${it.link}" } ?: "" else ""),
            )
            // Its line in the arrows' menu: the open tasks' titles and the session's name.
            done to Nav.describe(
                place,
                task = place[OPEN]?.let { link.task(it)?.optString("title") } ?: "",
                terminal = if (onTerminal) (link.terminal ?: Terminals.last(context))?.let { terminalName(link, it) } ?: "" else "",
            )
        }.collect { places.take(it.second) }
    }
    LaunchedEffect(places.seq) {
        // A screen made for a page that was asked for (the widget) goes there, not to where the last step went.
        if (places.seq == 0 || link.requested != null || link.terminalWanted || link.editorWanted) return@LaunchedEffect
        val t = places.target
        val named = t["terminal"]?.split("\t")?.takeIf { it.size == 3 }?.let { (host, terminal, l) -> TerminalTarget(host, terminal, l) }
        if (named != null) link.terminal = named else if (t["page"] == "terminal") link.putTerminalAway()
        val day = t["day"] ?: ""
        // June's day, or the moment a search opened in it; then the search itself, with its words, day and hit.
        val moment = t["moment"] ?: ""
        val at = link.past?.at.orEmpty()
        if (moment.isNotEmpty()) { if (at != moment) moment.toLongOrNull()?.let(link::openMoment) }
        else if ((link.past?.date ?: "") != day || at.isNotEmpty()) { if (day.isEmpty()) link.backToToday() else link.openDay(day) }
        if (StyleChoice.living && !StyleChoice.console) living.wanted = (t["talk"] ?: "") to (t["talkHeld"] == "1")
        juneOpening = -1
        seeking = t["juneSearch"] == "1"
        if (seeking) {
            juneQuery = t["juneQuery"] ?: ""
            juneFilter = t["juneFilter"] ?: ""
            juneMarked = t["juneHit"]?.toLongOrNull() ?: 0L
            juneScroll = true
        } else { juneQuery = ""; juneFilter = "" }
        val rel = pageNames.entries.firstOrNull { it.value == t["page"] }?.key ?: return@LaunchedEffect
        if (first + rel >= 0) settleOn(first + rel)
    }
    var asked by remember { mutableStateOf("") }
    // A link asked for a view (the agenda widget, a reminder): jump there; a plain tab jump clears itself so tapping it again works.
    LaunchedEffect(link.requested) {
        val r = link.requested ?: return@LaunchedEffect
        // The page itself, as its tab shows it: what lay over it goes.
        if (r.second.isEmpty()) {
            taskbar.leavePage()
            gallery = null
            when (r.first) {
                "agents" -> { floorQuery = ""; FloorSheets.forEach { places.parts.remove(it) } }
                "projects" -> { deskQuery = ""; places.parts.remove("deskNew") }
                "chat" -> juneSheet = ""
            }
        }
        pager.scrollToPage(first + when (r.first) { "agents" -> chatPage - 1; "chat" -> chatPage; "open" -> openRel; else -> chatPage + 1 })
        // The agenda widget asks for the agenda.
        if (r.first == "projects") deskLens = "agenda"
        // Asked about something from another app (Selection.kt): the end of the Chat lens, where the message shows.
        if (r.first == "chat" && r.second.isNotEmpty()) { juneToLatest(); asked = r.second; link.requested = null }
        if (r.second.isEmpty()) link.requested = null
    }
    // The message itself, by the id it was sent under, comes a moment later.
    LaunchedEffect(asked) {
        if (asked.isEmpty()) return@LaunchedEffect
        kotlinx.coroutines.withTimeoutOrNull(10_000) {
            androidx.compose.runtime.snapshotFlow { link.items.lastOrNull { it.raw.optString("ref") == asked }?.id }.first { it != null }
        }?.let { if (StyleChoice.living && !StyleChoice.console) living.coming = it }
        asked = ""
    }
    // Summoned again while this shows: back to the chat, whose field then takes focus. Only a change since this
    // screen opened counts, and each only once.
    var answered by remember { androidx.compose.runtime.mutableIntStateOf(summoned) }
    LaunchedEffect(summoned) { if (summoned != answered) pager.scrollToPage(first + chatPage) }
    val ready = decisions
    val sharedAgentsView = ready?.let { computeAgentsView(link, it) }
    // The terminal page's heads and task strip (TerminalPage), in the floor's order, and the task its sheet shows.
    val terminalHeads = ready?.let { rememberTerminalHeads(link, it, sharedAgentsView) } ?: emptyList()
    val terminalColours = ready?.let { rememberColours(it) }
    // Keep the pager mounted through an ordinary disconnect, even while a board is still loading.
    val boardsAvailable = link.status is LinkStatus.Linked || link.agenda != null || link.agents != null
    var hadBoards by remember(link.presentation) { mutableStateOf(false) }
    androidx.compose.runtime.SideEffect { if (boardsAvailable && !hadBoards) hadBoards = true }
    val boards = !fromSheet && ready != null && (boardsAvailable || hadBoards)
    boardsShown[0] = boards
    val cfg = androidx.compose.ui.platform.LocalConfiguration.current
    // In the small window over other apps (Afloat.kt) the page waits as it was, under the picture.
    val afloat = LocalAfloat.current?.on == true
    val was = remember { intArrayOf(0, 0, 0) }
    if (!afloat) was[0] = if (!fromSheet && isCompactLandscape(cfg.screenWidthDp, cfg.screenHeightDp)) 1 else 0
    val landscape = was[0] == 1
    val ime = androidx.compose.foundation.layout.WindowInsets.ime
    val nav = androidx.compose.foundation.layout.WindowInsets.navigationBars
    // The boards' changes to tasks, steps of the history (Acts.kt); it outlives any one sheet.
    val actsScope = androidx.compose.runtime.rememberCoroutineScope()
    val acts = remember(link, places, ready) { ready?.let { Acts(link, places, it, actsScope) } }
    val openMedia: ((List<Previewing>, Int) -> Unit)? = remember(boards) {
        if (boards) ({ set, at -> gallery = MediaWindow(set, at) }) else null
    }
    androidx.compose.runtime.CompositionLocalProvider(
        androidx.compose.ui.platform.LocalUriHandler provides links,
        LocalActs provides acts,
        LocalTaskbar provides taskbar,
        LocalOpenMedia provides openMedia,
        LocalAgentsView provides SharedAgentsView(sharedAgentsView),
        LocalLandscape provides landscape,
    ) {
    val chatMenu = remember { mutableStateOf(false) }
    // How far a back gesture has come to draw a list out.
    var backPull by remember { androidx.compose.runtime.mutableFloatStateOf(0f) }
    val hMargin = if (landscape) 12.dp else 16.dp
    val railStart = if (boards && landscape) RailWidth else 0.dp
    val onTabLens: (String, String) -> Unit = lens@{ page, lens ->
        taskbar.leavePage()
        if (page == "terminal") {
            if (lens == "emacs") link.openEditor() else link.terminalWanted = true
            return@lens
        }
        val target = when (page) { "agents" -> chatPage - 1; "projects" -> chatPage + 1; else -> chatPage }
        when {
            page == "agents" -> floorLens = lens
            page == "projects" -> deskLens = lens
            lens == "chat" -> { juneSheet = ""; juneToChat() }
            lens == "search" -> { juneSheet = ""; juneLens = "days"; seeking = true; juneAsk++ }
            lens == "page" -> juneSheet = "1"
            lens == "settings" -> juneSheet = "settings"
        }
        if (board != target) pages.launch { pager.animateScrollToPage(first + target) }
    }
    // A project named on a task's sheet: its page on the desk's projects lens, the task left where it is.
    val openProject: (String) -> Unit = { file ->
        taskbar.leavePage()
        deskQuery = ""
        deskLens = "projects"
        places.parts.remove("deskNew")
        places.parts.remove("deskArea")
        places.parts["deskProject"] = file
        if (board != chatPage + 1) pages.launch { pager.animateScrollToPage(first + chatPage + 1) }
    }
    // What is in a window of its own, looked at again as June comes forward and while the list is up.
    val lifecycle = (context as? androidx.lifecycle.LifecycleOwner)?.lifecycle
    var resumed by remember { androidx.compose.runtime.mutableIntStateOf(0) }
    androidx.compose.runtime.DisposableEffect(lifecycle) {
        val watch = androidx.lifecycle.LifecycleEventObserver { _, event -> if (event == androidx.lifecycle.Lifecycle.Event.ON_RESUME) resumed++ }
        lifecycle?.addObserver(watch)
        onDispose { lifecycle?.removeObserver(watch) }
    }
    val listUp = boards && (taskbar.drawer || board == openRel)
    var ownWindows by remember { mutableStateOf(emptySet<String>()) }
    LaunchedEffect(resumed, listUp, taskbar.away) {
        do {
            ownWindows = ownWindows(context)
            taskbar.away = ownWindows.filterTo(HashSet()) { !it.startsWith("media:") }
            if (listUp) kotlinx.coroutines.delay(2_000)
        } while (listUp)
    }
    androidx.compose.runtime.SideEffect {
        taskbar.front = { key -> frontWindow(context, key) }
        taskbar.turn = { if (pager.targetPage != first + openRel) pages.launch { settleOn(first + openRel) } }
        whereAt = when (board) { -1 -> if (emacsOn) "Emacs" else link.terminal?.let { terminalName(link, it) }.orEmpty().ifEmpty { "terminal" }; chatPage -> "June"; chatPage + 1 -> "desk"; openRel -> taskbar.current?.let { link.task(it.key)?.optString("title") }.orEmpty().ifEmpty { "tasks" }; else -> "floor" }
    }
    val openFile: (SeenFile) -> Unit = { file ->
        openQuery = ""
        taskbar.drawer = false
        if (!frontWindow(context, file.window)) { gallery = MediaWindow(listOf(file.item)); whereAt = file.from }
    }
    val openTicket: (Ticket) -> Unit = { openQuery = ""; taskbar.open(it.key, it.source, "reopen") }
    val newTask: (() -> Unit)? = if (link.createSupported && linked) ({
        taskbar.leavePage()
        pages.launch { settleOn(first + chatPage + 1); deskNew++ }
    }) else null
    // The floor, June and the desk go through their lenses, from end to end and back: on with a tap on the tab of the page on
    // show (WAY 1), the other way with the back gesture (-1; Jon, 2027-01-01 and 02). A search covers every lens, so it goes first.
    val headings = remember { IntArray(3) { 1 } }
    fun turned(page: Int, lenses: List<String>, at: String, way: Int): String = bounce(lenses, at, headings[page], way).also { headings[page] = it.second }.first
    val turnLens: (Int) -> Unit = { way ->
        when (board) {
            // Chat on its way is where it counts from: the comic scrolls there first.
            chatPage -> if (searches) juneUnseek() else juneTo(juneLabels.indexOf(turned(1, juneLabels, juneLabels[if (living.list != null) 0 else juneAt], way)))
            in AgentsSections.indices -> if (floorQuery.isNotEmpty()) floorQuery = "" else floorLens = turned(0, FloorLenses, floorLens, way)
            in projectPages -> if (deskQuery.isNotEmpty()) deskQuery = "" else deskLens = turned(2, ProjectsSections, deskLens, way)
        }
    }
    val tabRows = rememberTabRows(link, ready, terminalColours, terminalHeads, taskbar, onSession = { taskbar.leavePage(); terminalList = false; link.openTerminal(it) }, onTask = openTicket)
    val onTabPage: (Int) -> Unit = { page ->
        val listed = taskbar.drawer
        taskbar.leavePage()
        if (board == page) {
            when (page) {
                -1 -> if (starting) starting = false else terminalList = !terminalList && !sessionsHome
                chatPage - 1 -> if (FloorSheets.any { it in places.parts }) FloorSheets.forEach { places.parts.remove(it) } else turnLens(1)
                chatPage -> if (pageOpen) juneSheet = "" else turnLens(1)
                chatPage + 1 -> if ("deskNew" in places.parts) places.parts.remove("deskNew") else turnLens(1)
                openRel -> taskbar.drawer = !listed && taskbar.current != null
            }
        } else pages.launch { pager.animateScrollToPage(first + page) }
    }
    if (afloat && ready != null && avatar != null) androidx.compose.runtime.CompositionLocalProvider(LocalLandscape provides false, LocalFoot provides 10.dp) {
        LivingComic(link, ready, avatar, palette, living, 0.dp, false, Modifier.zIndex(1f).fillMaxSize(), afloat = true)
    }
    val waits = Modifier.layout { measurable, constraints ->
        if (!afloat) { was[1] = constraints.maxWidth; was[2] = constraints.maxHeight }
        val placeable = measurable.measure(androidx.compose.ui.unit.Constraints.fixed(was[1], was[2]))
        layout(constraints.maxWidth, constraints.maxHeight) { if (!afloat) placeable.place(0, 0) }
    }
    Box(waits.fillMaxSize().sheetOrigin(taskbar).navigationBarsPadding()) {
        if (boards && landscape) {
            val needs = link.agents?.optJSONArray("needs")?.length() ?: 0
            Box(Modifier.align(Alignment.CenterStart).fillMaxHeight()) {
                TabsRail(
                    board, needs, palette, terminal = board < 0,
                    onTerminal = { if (first == 1) onTabPage(-1) },
                    onLens = onTabLens, rows = tabRows,
                    onPage = onTabPage,
                )
            }
        }
        Box(Modifier.fillMaxSize().padding(start = railStart).padding(horizontal = hMargin)) {
        // The tab bar stays anchored at the bottom in portrait so the keyboard slides over it going up and reveals it going down.
        if (boards && !landscape) {
            val needs = link.agents?.optJSONArray("needs")?.length() ?: 0
            Box(Modifier.align(Alignment.BottomCenter).fillMaxWidth()) {
                Tabs(
                    board, needs, palette, terminal = board < 0,
                    canBack = places.canBack, canForward = places.canForward, onBack = { places.back() }, onForward = { places.forward() }, note = { places.crossing(it) },
                    menu = { dir -> places.menu(dir) }, onJump = { places.jump(it) },
                    onLens = onTabLens, rows = tabRows,
                    onTerminal = { if (first == 1) onTabPage(-1) },
                    onPage = onTabPage,
                )
            }
        }
        Column(
            Modifier.fillMaxWidth().layout { measurable, constraints ->
                val tabPad = if (boards && !landscape) TabsHeight.roundToPx() else 0
                val pad = maxOf(tabPad, (ime.getBottom(this) - nav.getBottom(this)).coerceAtLeast(0))
                val h = (constraints.maxHeight - pad).coerceAtLeast(0)
                val placeable = measurable.measure(constraints.copy(minHeight = h, maxHeight = h))
                layout(placeable.width, placeable.height) { placeable.place(0, 0) }
            },
        ) {
        // June's masthead, shaped as the floor's and the desk's (Jon's redesign; desktop Masthead.qml): her name, and
        // under it one live line of who is waiting on whom (june-page.mjs presence), both opening Plans; the day on
        // show on the right; and her rail under it (JuneRail), which opens Plans too. It is the chat page's alone, as
        // on the desktop, where the floor and the desk have their own; what needs the user is the floor tab's badge.
        val lastSaid = if (StyleChoice.living && !StyleChoice.console) link.items.lastOrNull { it.kind in setOf("user", "assistant", "worker") && it.raw.optLong("at") > 0 }?.raw?.optLong("at") else null
        val rail by produceState<org.json.JSONObject?>(null, ready, link.junePage, linked, lastSaid, pageKey, link.state.compacting) {
            val d = ready
            while (d != null && linked) {
                value = runCatching { org.json.JSONObject(d.call("page.rail", link.junePage ?: org.json.JSONObject.NULL, org.json.JSONObject.NULL, System.currentTimeMillis().toDouble(), lastSaid?.toDouble() ?: org.json.JSONObject.NULL, link.state.raw)) }.getOrNull()
                kotlinx.coroutines.delay(30_000)
            }
        }
        val juneHead: @Composable () -> Unit = {
            if (landscape) {
                Column(Modifier.fillMaxWidth().then(header ?: Modifier)) {
                    Row(Modifier.fillMaxWidth().padding(top = 4.dp, bottom = 2.dp), verticalAlignment = Alignment.CenterVertically) {
                        Row(
                            Modifier.weight(1f).padding(end = 8.dp).clickable(enabled = linked && ready != null) { juneSheet = "1" },
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(8.dp),
                        ) {
                            Text((if (palette.console) "$ " else "") + "june", style = palette.type.title.copy(color = palette.pageInk), maxLines = 1)
                            val you = presence?.optBoolean("you") == true
                            val shownDay = link.past?.date ?: dayAt.ifEmpty { link.today }
                            val said = link.days.firstOrNull { it.first == shownDay }?.second ?: 0
                            ListeningOr(palette) { mod -> if (dated) Text(
                                (if (shownDay != link.today) dayLabel(shownDay, link.today) else "today") + if (said > 0) " · $said said" else "",
                                style = palette.type.meta.copy(color = palette.here), maxLines = 1, overflow = androidx.compose.ui.text.style.TextOverflow.Ellipsis, modifier = mod,
                            ) else Text(
                                presence?.optString("text")?.takeIf { linked } ?: statusLine(link),
                                style = palette.type.meta.copy(color = if (you || !linked) palette.accent else palette.muted),
                                maxLines = 1, overflow = androidx.compose.ui.text.style.TextOverflow.Ellipsis, modifier = mod,
                            ) }
                        }
                        if (linked && (link.state.running || link.state.compacting)) Box(
                            Modifier.padding(end = 6.dp).size(36.dp)
                                .clickable(role = androidx.compose.ui.semantics.Role.Button, onClick = link::stop),
                            contentAlignment = Alignment.Center,
                        ) {
                            androidx.compose.material3.Icon(
                                StopSquareIcon, "Stop June", Modifier.size(30.dp)
                                    .background(palette.accent, androidx.compose.foundation.shape.CircleShape).padding(8.dp),
                                tint = if (palette.dark) palette.page else Color.White,
                            )
                        }
                        androidx.compose.runtime.CompositionLocalProvider(LocalPalette provides palette) {
                            juneSwitch()
                        }
                    }
                    if (dated && (juneSearching || !juneFocused)) Box(Modifier.padding(vertical = 2.dp)) {
                        JuneWeek(link, ready, palette, if (juneSearching) link.hits else null, juneFilter, dayAt) { date ->
                            if (juneSearching) juneFilter = if (juneFilter == date) "" else date
                            else juneDay(date)
                        }
                    }
                }
            } else Column(Modifier.fillMaxWidth().then(header ?: Modifier)) {
                if (header != null) Box(
                    Modifier.align(Alignment.CenterHorizontally).padding(top = 8.dp).size(width = 36.dp, height = 4.dp)
                        .background(palette.muted.copy(alpha = 0.5f), RoundedCornerShape(50)),
                )
                Row(Modifier.fillMaxWidth().padding(top = 8.dp), verticalAlignment = Alignment.Bottom) {
                    Column(Modifier.weight(1f).padding(end = 8.dp).clickable(enabled = linked && ready != null) { juneSheet = "1" }) {
                        Text((if (palette.console) "$ " else "") + "june", style = palette.type.masthead.copy(color = palette.pageInk))
                        val you = presence?.optBoolean("you") == true
                        // In days, the day on show and how much was said on it.
                        val shownDay = link.past?.date ?: dayAt.ifEmpty { link.today }
                        val said = link.days.firstOrNull { it.first == shownDay }?.second ?: 0
                        ListeningOr(palette, drop = 4.dp) { mod -> if (dated) Text(
                            (if (shownDay != link.today) dayLabel(shownDay, link.today) else "today") + if (said > 0) " · $said said" else "",
                            style = palette.type.meta.copy(color = palette.here), maxLines = 1, modifier = mod,
                        ) else Text(
                            presence?.optString("text")?.takeIf { linked } ?: statusLine(link),
                            style = palette.type.meta.copy(color = if (you || !linked) palette.accent else palette.muted),
                            maxLines = 2, overflow = androidx.compose.ui.text.style.TextOverflow.Ellipsis, modifier = mod,
                        ) }
                    }
                    if (linked && (link.state.running || link.state.compacting)) Box(
                        Modifier.padding(end = 8.dp).size(48.dp)
                            .clickable(role = androidx.compose.ui.semantics.Role.Button, onClick = link::stop),
                        contentAlignment = Alignment.Center,
                    ) {
                        androidx.compose.material3.Icon(
                            StopSquareIcon, "Stop June", Modifier.size(SLOT)
                                .background(palette.accent, androidx.compose.foundation.shape.CircleShape).padding(10.dp),
                            tint = if (palette.dark) palette.page else Color.White,
                        )
                    }
                    androidx.compose.runtime.CompositionLocalProvider(LocalPalette provides palette) {
                        // Days again, as on the desktop: the search put away and back to today (Jon, 2026-12-11).
                        juneSwitch()
                    }
                }
                LensPages(JuneLenses, if (dated) "days" else "chat", juneSwipe, Modifier.fillMaxWidth()) { shown, layer ->
                    Box(layer.fillMaxWidth()) {
                        // The month takes the strip's room while it shows, so it fits above the keyboard.
                        if (shown == "days" && (juneSearching || !juneFocused)) Box(Modifier.padding(top = 6.dp, bottom = 6.dp)) {
                            // A tap opens a day, or while searching keeps only that day's hits.
                            JuneWeek(link, ready, palette, if (juneSearching) link.hits else null, juneFilter, dayAt) { date ->
                                if (juneSearching) juneFilter = if (juneFilter == date) "" else date
                                else juneDay(date)
                            }
                        }
                        // Over the living comic's month it stays away: days are days there.
                        else rail?.takeIf { linked && (shown == "chat" || !reading) }?.let { r ->
                            androidx.compose.runtime.CompositionLocalProvider(LocalPalette provides palette) {
                                Box(Modifier.padding(top = 6.dp, bottom = 6.dp)) { JuneRail(r, palette) { juneSheet = "1" } }
                            }
                        }
                    }
                }
            }
        }
        val toTalk = {
            juneSheet = ""
            if (onDays || reading || searches) juneToChat()
            if (boards && board != chatPage) link.requested = "chat" to ""
        }
        if (fromSheet) PowerKey(toTalk) else MicrophoneKeys(toTalk)
        // Plans or Settings, as a sheet over the chat (the desktop's JuneSheet): what she does behind the scenes, or the
        // appearance, this device's settings and her identity files.
        val juneSheet: @Composable () -> Unit = {
            val d = ready
            androidx.compose.runtime.CompositionLocalProvider(LocalPalette provides palette) {
                DetailSheet(pageOpen && linked && d != null, { juneSheet = "" }) {
                    if (d != null) JunePage(
                        link, d, palette, if (juneSheet == "settings") "settings" else "now", { juneSheet = if (it == "settings") "settings" else "1" },
                    settings = {
                        // This device's connection, voice, swipes and assistant role, on Android's settings screen.
                        if (settings != null) Text(
                            "connection, voice, swipes, assistant ›", style = palette.type.button.copy(color = palette.pageInk),
                            modifier = Modifier.heightIn(min = 40.dp).clickable { juneSheet = ""; settings() }.padding(vertical = 10.dp),
                        )
                    },
                        modifier = Modifier.fillMaxSize(),
                        framed = false,
                    )
                }
            }
        }
        // The strip, with its day picker above it, which is the strip's alone.
        val stripPage: @Composable (Modifier) -> Unit = { modifier ->
            Box(modifier) {
                // Keep scroll and preview state mounted during the attach check. An unplaced chat has no
                // drawing, touch targets or accessibility nodes until the hidden revision is known.
                Column(Modifier.fillMaxSize().layout { measurable, constraints ->
                    val content = measurable.measure(constraints)
                    layout(content.width, content.height) {
                        if (!link.checking) content.place(0, 0)
                    }
                }) {
                    juneHead()
                    androidx.compose.runtime.key(link.presentation) {
                        val finds: @Composable (Modifier) -> Unit = { mod -> androidx.compose.runtime.CompositionLocalProvider(LocalPalette provides palette) {
                            val fm = androidx.compose.ui.platform.LocalFocusManager.current
                            JuneFind(
                                link, palette, juneQuery, juneFilter, juneMarked, juneList,
                                onDay = { date -> fm.clearFocus(); if (date == link.today) link.backToToday() else link.openDay(date) },
                                onHit = { h -> fm.clearFocus(); juneOpen(h) },
                                modifier = mod,
                            )
                        } }
                        val comic = StyleChoice.living && !StyleChoice.console && ready != null && avatar != null
                        // The words find over either lens; the month is the days'.
                        val covered = searches && (juneSearching || onDays && juneFocused)
                        if (!comic && covered) finds(Modifier.weight(1f).fillMaxWidth())
                        else if (link.status !is LinkStatus.Linked && link.shownFetchedAt == 0L) {
                            Box(Modifier.weight(1f).fillMaxWidth(), contentAlignment = Alignment.Center) {
                                Text("Not connected to June yet; nothing saved on this device.", color = palette.muted)
                            }
                        } else if (ready != null && StyleChoice.console) {
                            ConsoleStrip(link, ready, palette, Modifier.weight(1f).fillMaxWidth())
                        } else if (ready != null && avatar != null) {
                            if (StyleChoice.living) Box(Modifier.weight(1f).fillMaxWidth()) {
                                // The finds lie over the scroll, which keeps its place under them.
                                if (!afloat) LivingComic(link, ready, avatar, palette, living, hMargin, covered, Modifier.fillMaxSize())
                                if (covered) {
                                    // As wide as the scroll itself, which reaches past this place on both sides.
                                    Box(Modifier.fillMaxSize().drawBehind { drawRect(palette.page, Offset(-hMargin.toPx(), 0f), size.copy(width = size.width + 2 * hMargin.toPx())) }) { finds(Modifier.fillMaxSize()) }
                                }
                            }
                            else Strip(link, ready, avatar, palette, Modifier.weight(1f).fillMaxWidth())
                        } else {
                            LazyColumn(Modifier.weight(1f).fillMaxWidth(), state = list, verticalArrangement = Arrangement.spacedBy(8.dp)) {
                                items(shown, key = { it.id }) { ItemRow(it) }
                            }
                        }
                    }
                }
                androidx.activity.compose.BackHandler(!boards && searches) { juneUnseek() }
                if (link.checking) Text("Checking for updates…", Modifier.align(Alignment.Center), color = palette.muted)
            }
        }
        // The words to send belong to the chat alone. Leaving it, or putting the keyboard away, lets go of the field.
        val chat = !boards || board == chatPage
        val focus = androidx.compose.ui.platform.LocalFocusManager.current
        val keyboard = androidx.compose.ui.platform.LocalSoftwareKeyboardController.current
        val typing = androidx.compose.foundation.layout.WindowInsets.isImeVisible
        LaunchedEffect(typing) { if (!typing) { chatMenu.value = false; focus.clearFocus() } }
        LaunchedEffect(chat) { if (!chat) { focus.clearFocus(); keyboard?.hide() } }

        // Chat composer state lives above the pager's bottom-bar morph so swiping away and back keeps draft/cursor/attachments.
        var attach by remember(screen) { mutableStateOf(false) }
        var used by remember(screen) { mutableStateOf(false) }
        val offered = screen?.takeUnless { used }
        val showing = offered?.takeIf { attach }
        val waiting = Outbox.items
        val anything = Outbox.draft.isNotBlank() || showing != null || waiting.isNotEmpty()
        // Send keeps the message in the outbox first (Delivery.kt), linked or not; the draft clears once it is kept.
        var keeping by remember { mutableStateOf(false) }
        // Why Send did nothing (a command offline, /new, a message that could not be kept), until the words change.
        var sendNotice by remember { mutableStateOf("") }
        // A spoken message (Dictation.kt): its button shows once this phone can recognise speech.
        val dictation = Dictation.shown(context)
        var hears by remember { mutableStateOf(Ear.installed(context)) }
        androidx.lifecycle.compose.LifecycleResumeEffect(chat && !searches) {
            hears = Ear.installed(context)
            if (chat && !searches) Dictation.back()
            onPauseOrDispose {}
        }
        LaunchedEffect(chat && !searches) { if (!chat || searches) Dictation.hers() }
        // A kept recording says why in its own bar.
        val spokenNotice = if (dictation.stage == Dictating.Stage.Idle) dictation.notice else ""
        val sentBefore = remember(dictation) { dictation.sent }
        LaunchedEffect(dictation.sent) { if (dictation.sent != sentBefore) { Workshop.give(); link.speech.reclaim(); link.backToToday(); if (reading) living.live() } }
        LaunchedEffect(Outbox.draft) { sendNotice = ""; if (dictation.stage == Dictating.Stage.Idle) dictation.notice = "" }
        // The outbox as it is on disk, so what waits shows offline too, before any pass has run in this process.
        LaunchedEffect(Unit) { Delivery.refresh(context) }
        val canSend = anything && !keeping
        // The pencil's suggestions are about what was said last and what is marked.
        val marked = Flags.list
        val newest = link.items.lastOrNull { !it.private && (it.kind == "user" || it.kind == "assistant" || it.kind == "worker") }?.id.orEmpty()
        LaunchedEffect(newest, marked) { link.prompts.about(newest + "|" + marked.joinToString { it.id }) }
        val send = send@{
            if (!canSend) return@send
            val input = ChatInput.read(Outbox.draft)
            val plain = waiting.isEmpty() && showing == null
            when {
                plain && input is ChatInput.Command -> {
                    // A command acts now or not at all: it never queues. Its words stay until the daemon answers it,
                    // since a socket that outlived its network takes the frame without sending it.
                    val words = Outbox.draft
                    val name = input.name
                    keeping = true
                    val start = link.command(name, input.args) { result ->
                        keeping = false
                        // The reply itself shows as the link's notice; anything else keeps the words with why.
                        sendNotice = CommandGate.notice(name, result).orEmpty()
                        if (result is CommandResult.Done && Outbox.draft == words) Outbox.clear()
                    }
                    if (start != CommandGate.Start.SENT) keeping = false
                    sendNotice = CommandGate.notice(name, start).orEmpty()
                    return@send
                }
                plain && input is ChatInput.Refuse -> { sendNotice = input.message; return@send }
            }
            keeping = true
            val deliver = Outbox.chat(context, showing, voice = false) { used = true }
            val words = Outbox.draft
            deliver(Outbox.draft) { error ->
                keeping = false
                if (error == null) {
                    if (StyleChoice.living && !StyleChoice.console && !reading) SentWords.go(words)
                    // Speaking to her is regular chat again: the radio waits (Workshop.kt).
                    Workshop.give()
                    link.speech.reclaim()
                    // Sent from a past day, the message joins today's conversation, so the strip follows it there.
                    link.backToToday()
                    if (reading) living.live()
                } else sendNotice = "not saved, so not sent: ${error.message ?: error}"
            }
        }
        // Track in-flight recent-image IDs so rapid taps step cleanly through 1st, 2nd, 3rd newest screenshots.
        val pendingRecent = remember { mutableSetOf<Long>() }
        val addRecent = {
            val already = Outbox.items.mapNotNull { it.mediaId }.toSet() + pendingRecent
            val next = RecentGallery.nextImage(context, already)
            if (next == null) {
                Outbox.notice = "no more recent images"
            } else if (Outbox.pictures.size >= Outbox.MAX_PICTURES) {
                Outbox.notice = "at most ${Outbox.MAX_PICTURES} pictures a message"
            } else {
                pendingRecent.add(next.id)
                Thread {
                    val item = runCatching { Outbox.picture(context, next.uri, "recent-${next.id}.jpg", mediaId = next.id) }.getOrNull()
                    android.os.Handler(android.os.Looper.getMainLooper()).post {
                        pendingRecent.remove(next.id)
                        when {
                            item == null -> Outbox.notice = "recent image could not be read"
                            // Other taps can finish while this image is being read.
                            Outbox.pictures.size >= Outbox.MAX_PICTURES -> Outbox.notice = "at most ${Outbox.MAX_PICTURES} pictures a message"
                            Outbox.base64() + item.data.length > Outbox.MAX_BASE64 -> Outbox.notice = "one message carries at most 30 MiB of attachments"
                            else -> { Outbox.notice = ""; Outbox.add(item) }
                        }
                    }
                }.start()
            }
        }
        // The field keeps its cursor; the outbox keeps the words, so they outlast the chat page and the screen.
        var field by remember { mutableStateOf(androidx.compose.ui.text.input.TextFieldValue(Outbox.draft, androidx.compose.ui.text.TextRange(Outbox.draft.length))) }
        LaunchedEffect(Outbox.draft) { if (field.text != Outbox.draft) field = androidx.compose.ui.text.input.TextFieldValue(Outbox.draft, androidx.compose.ui.text.TextRange(Outbox.draft.length)) }
        // Summoned again while this shows: ready to type. Only a change since this screen opened counts, once.
        val words = remember { androidx.compose.ui.focus.FocusRequester() }
        LaunchedEffect(summoned) {
            if (summoned != answered) {
                answered = summoned
                // From the search, back to the compose bar first.
                if (searches) { juneUnseek(); kotlinx.coroutines.delay(100) }
                runCatching { words.requestFocus() }
                keyboard?.show()
            }
        }
        val chatAttachments: @Composable () -> Unit = {
            Column(Modifier.fillMaxWidth()) {
                // While the words are on their way up as a balloon, they are not below it as well.
                if (!SentWords.up || Delivery.entries.any { it.state == QueuedEntry.FAILED }) Pending(Delivery.entries, Delivery.paused, palette)
                Row(verticalAlignment = Alignment.Bottom, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    Column(Modifier.weight(1f)) {
                        if (offered != null) Row(
                            Modifier.padding(top = 8.dp)
                                .then(if (attach) Modifier.background(palette.field, RoundedCornerShape(8.dp)) else Modifier.border(1.dp, palette.muted, RoundedCornerShape(8.dp)))
                                .clickable(enabled = dictation.stage == Dictating.Stage.Idle) { attach = !attach }.padding(6.dp),
                            verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp),
                        ) {
                            if (attach) {
                                val thumb = remember(offered) { offered.picture.asImageBitmap() }
                                androidx.compose.foundation.Image(thumb, null, Modifier.size(width = 22.dp, height = 44.dp).clip(RoundedCornerShape(3.dp)))
                                Text("screen from ${offered.app}", fontSize = 13.sp, color = palette.pageInk)
                                Text("✕", fontSize = 15.sp, color = palette.muted, modifier = Modifier.padding(horizontal = 8.dp))
                            } else Text("+ add screen from ${offered.app}", fontSize = 13.sp, color = palette.muted, modifier = Modifier.padding(horizontal = 4.dp))
                        }
                        androidx.compose.animation.AnimatedVisibility(
                            chips, enter = androidx.compose.animation.expandVertically(androidx.compose.animation.core.tween(180)) + androidx.compose.animation.fadeIn(),
                            exit = androidx.compose.animation.shrinkVertically(androidx.compose.animation.core.tween(180)) + androidx.compose.animation.fadeOut(),
                        ) { FlagChips(palette, Modifier.padding(top = 8.dp)) }
                        if (waiting.isNotEmpty()) AttachedChips(waiting, palette, Modifier.fillMaxWidth().padding(top = 8.dp), dictation.stage == Dictating.Stage.Idle) { Outbox.remove(it) }
                    }
                    // With no words the microphone has Send's place in the bar, so what is attached is sent from here.
                    if (canSend && !searches && hears && Outbox.draft.isEmpty() && dictation.stage == Dictating.Stage.Idle)
                        Box(Modifier.padding(end = 4.dp, bottom = 8.dp)) { SendArrow(palette, true, send) }
                }
                if (spokenNotice.isNotEmpty()) Text(
                    spokenNotice, color = palette.accent, fontSize = 13.sp,
                    modifier = Modifier.padding(top = 4.dp).semantics { liveRegion = LiveRegionMode.Polite },
                )
                if (sendNotice.isNotEmpty()) Text(sendNotice, color = palette.accent, fontSize = 13.sp, modifier = Modifier.padding(top = 4.dp))
                if (Outbox.notice.isNotEmpty()) Text("not attached: ${Outbox.notice}", color = palette.accent, fontSize = 13.sp, modifier = Modifier.padding(top = 4.dp))
            }
        }
        val chatComposeBar: @Composable (Modifier, Boolean) -> Unit = { mod, framed ->
            ComposeBar(
                // Cleared with the draft, not a frame after it: the page may turn from the bar in between.
                value = if (field.text == Outbox.draft) field else androidx.compose.ui.text.input.TextFieldValue(Outbox.draft, androidx.compose.ui.text.TextRange(Outbox.draft.length)),
                onValueChange = { if (!Outbox.echo(it.text)) { field = it; Outbox.draft = it.text } },
                placeholder = if (showing != null) "about this screen..." else if (Flags.list.size > 1) "answer all ${Flags.list.size}..." else if (Flags.list.isNotEmpty()) "answer ${Flags.list[0].name.replace("Me", "it")}..." else "to june...",
                palette = palette,
                canSend = canSend,
                onSend = send,
                speech = link,
                dictating = dictation.takeIf { (hears && !keeping && Outbox.draft.isEmpty()) || it.stage != Dictating.Stage.Idle },
                onRecord = {
                    if (!keeping && Outbox.draft.isEmpty()) {
                        val files = if (anything || Flags.list.isNotEmpty()) Outbox.chat(context, showing, voice = true) { used = true } else null
                        dictation.start(withFiles = files)
                    }
                },
                offers = if (showing != null || anything || Flags.list.isNotEmpty() || keeping || link.status !is LinkStatus.Linked) emptyList() else link.state.raw.optJSONObject("offers")?.optJSONArray("answers").objects().map { it.optString("text") }.filter { it.isNotEmpty() },
                prompts = link.prompts.takeIf { link.suggestsJune && showing == null && !anything && !keeping && link.status is LinkStatus.Linked },
                onSeek = if (onAir || anything) null else ({ seeking = true; juneAsk++ }),
                onPrompt = { link.prompts.ask(link.state.raw.optJSONObject("offers")?.optJSONArray("answers").objects().map { it.optString("text") }, Flags.list) },
                turn = link.state.raw.optJSONObject("offers")?.optString("for").orEmpty(),
                onSendSuggestion = { text ->
                    keeping = true
                    Outbox.chat(context, null, voice = false) {}(text) { error ->
                        keeping = false
                        if (error == null) { link.prompts.drop(); Workshop.give(); link.speech.reclaim(); link.backToToday(); if (reading) living.live() } else sendNotice = "not saved, so not sent: ${error.message ?: error}"
                    }
                },
                onRecentImage = addRecent,
                chatMenu = chatMenu,
                modifier = mod,
                fieldModifier = Modifier.focusRequester(words),
                framed = framed,
            ) { dismiss ->
                for ((source, label) in listOf("camera" to "camera", "photos" to "photos", "files" to "files")) androidx.compose.material3.DropdownMenuItem(
                    text = { Text(label) },
                    onClick = {
                        dismiss()
                        // The screen goes with the rest if Jon added it: the sheet forgets it once it hides.
                        if (showing != null) {
                            Outbox.add(Outbox.picture(showing.picture, "screen from ${showing.app}"))
                            used = true
                        }
                        AttachActivity.open(context, source, fromSheet)
                        if (fromSheet) leave()
                    },
                )
            }
        }
        // Asked for, her search takes the compose bar's place (Browse.kt): the keyboard's search key opens the one hit, or puts
        // the keyboard away to leave the hits to tap.
        val juneField = remember { androidx.compose.ui.focus.FocusRequester() }
        var wordsAsk by remember { androidx.compose.runtime.mutableIntStateOf(0) }
        LaunchedEffect(wordsAsk) { if (wordsAsk > 0) { kotlinx.coroutines.delay(100); runCatching { words.requestFocus() }; keyboard?.show() } }
        LaunchedEffect(juneAsk) { if (juneAsk > 0) { kotlinx.coroutines.delay(300); runCatching { juneField.requestFocus() }; keyboard?.show() } }
        // A swipe while either is empty brings the other, and the keyboard with it when it was up.
        val juneBarSwipe: @Composable (Modifier) -> Modifier = { mod ->
            mod.lensSwipe(seekSwipe, !onAir && dictation.stage == Dictating.Stage.Idle && (if (searches) juneQuery.isEmpty() else field.text.isEmpty()), JuneBars, if (searches) "search" else "june") {
                if (it == "search") { seeking = true; if (typing) juneAsk++ }
                else { juneUnseek(); if (typing) wordsAsk++ }
            }
        }
        val juneBar: @Composable (Modifier, Boolean) -> Unit = { mod, framed ->
            if (!searches) chatComposeBar(mod, framed)
            else {
                val frame = if (palette.console) androidx.compose.ui.graphics.RectangleShape else RoundedCornerShape(23.dp)
                DeskField(
                    juneQuery, { juneQuery = it; juneFilter = ""; juneMarked = 0L }, palette,
                    modifier = if (framed) mod.background(palette.field, frame).border(1.dp, palette.rule, frame) else mod,
                    placeholder = if (linked) "search what you and June said…" else "search needs a connection",
                    fieldModifier = Modifier.focusRequester(juneField).onFocusChanged { juneFocused = it.isFocused },
                    tools = if (reading) ({ for (kind in listOf("files", "crew")) SiftKey(kind, living, palette) }) else null,
                ) {
                    val hits = keptHits(link.hits, juneFilter)
                    if (hits.size == 1) { focus.clearFocus(); juneOpen(hits[0]) }
                    else { focus.clearFocus(); keyboard?.hide() }
                }
            }
        }

        if (boards) {
            LaunchedEffect(Unit) { link.wantBoards() }
            // The pager spans the screen's full width, so the Terminal page has every column; the boards keep the
            // conversation's margins and status-header / bottom-bar room inside their pages.
            val edgeToEdge = Modifier.layout { measurable, constraints ->
                val margin = hMargin.roundToPx()
                val w = constraints.maxWidth + 2 * margin
                val placeable = measurable.measure(constraints.copy(minWidth = w, maxWidth = w))
                layout(constraints.maxWidth, placeable.height) { placeable.place(-margin, 0) }
            }
            val density = androidx.compose.ui.platform.LocalDensity.current
            var bottomBarPx by remember { androidx.compose.runtime.mutableIntStateOf(with(density) { 60.dp.roundToPx() }) }
            val pos = pager.currentPage + pager.currentPageOffsetFraction - first
            val agentsEnd = (AgentsSections.size - 1).toFloat()
            val chatPos = chatPage.toFloat()
            val projectsStart = projectPages.first.toFloat()
            // How far the open page is in view, the last of them.
            val openWeight = (pos - (openRel - 1)).coerceIn(0f, 1f)
            val headerReveal = if (first == 1) (pos + 1f).coerceIn(0f, 1f) else 1f
            // The terminal's compose bar joins the shared capsule while its page is there to hand it over; otherwise the
            // capsule slides off with the boards, as it did.
            // A task's sheet open on a page hands its own bar over in place of the page's (TaskSheet.kt), so the capsule
            // stays while the pages swipe by.
            val covers = remember { HashMap<Int, SheetCover>() }
            val coverOf: (Int) -> SheetCover = { covers.getOrPut(it) { SheetCover() }.also { c -> c.showing = it == pager.currentPage } }
            val deskPage = if (pager.currentPage in projectPages.map { it + first }) pager.currentPage else projectPages.first + first
            val terminalSheetBar = if (first == 1) coverOf(0).bar else null
            val floorSheetBar = coverOf(first).bar
            val deskSheetBar = coverOf(deskPage).bar
            val terminalBarContent = terminalSheetBar ?: terminalBar.content ?: if (!sessionsHome || ready == null) null else { mod ->
                DeskField(terminalQuery, { terminalQuery = it }, palette, mod, placeholder = terminalFinds(link)) { terminalEnter++ }
            }
            val terminalWeight = if (first == 1 && terminalBarContent != null) (-pos).coerceIn(0f, 1f) else 0f
            val agentsWeight = minOf(if (pos <= chatPos) (1f - (pos - agentsEnd).coerceAtLeast(0f)).coerceIn(0f, 1f) else 0f, 1f - terminalWeight)
            val chatWeight = (1f - kotlin.math.abs(pos - chatPos)).coerceIn(0f, 1f)
            val projectsWeight = minOf(if (pos >= chatPos) (1f - (projectsStart - pos).coerceAtLeast(0f)).coerceIn(0f, 1f) else 0f, 1f - openWeight)
            // A board page's open sheet without a bar of its own (a card, a host) takes its room: the bar slides away
            // under it and the page reaches down to the tab bar, which stays.
            val covered by androidx.compose.animation.core.animateFloatAsState(if (coverOf(pager.currentPage).let { it.open.isNotEmpty() && it.bar == null }) 1f else 0f, label = "cover")
            // The floor's and the desk's fields are in the bar too, so it stays up while typing there.
            val showBottomBar = (headerReveal > 0.001f || terminalWeight > 0.001f) && (!typing || chatWeight > 0.001f || terminalWeight > 0.001f || openWeight > 0.001f || projectsWeight > 0.001f || agentsWeight > 0.001f) && covered < 0.999f
            val barDp = if (showBottomBar) with(density) { bottomBarPx.toDp() } else 0.dp
            // The back gesture turns a page to its other view and back (Jon, 2027-01-01): the terminal and a task to their
            // list, and the floor, June and the desk through their lenses, the other way from a tap on their tab (turnLens).
            // It never goes back through the places, as the bar's rocker does, nor leaves June. What lies over a page takes it first.
            androidx.activity.compose.PredictiveBackHandler { swipe ->
                val task = board == openRel && taskbar.current != null
                val document = task && !places.parts[OPEN + "Docs"].isNullOrEmpty()
                try {
                    swipe.collect { if (board < 0 && !sessionsHome || task && !document) backPull = it.progress }
                    when {
                        board < 0 -> if (sessionsHome) terminalQuery = "" else terminalList = true
                        document -> taskbar.leaveDocument()
                        task -> taskbar.drawer = true
                        board == openRel -> openQuery = ""
                        else -> turnLens(-1)
                    }
                } finally {
                    backPull = 0f
                }
            }
            // With the keyboard up over a search with no words, one gesture leaves both: the keyboard would take the first.
            val view = androidx.compose.ui.platform.LocalView.current
            androidx.compose.runtime.DisposableEffect(view, typing && searches && board == chatPage && juneQuery.isEmpty()) {
                val back = if (typing && searches && board == chatPage && juneQuery.isEmpty()) android.window.OnBackInvokedCallback { juneUnseek() } else null
                val dispatcher = view.findOnBackInvokedDispatcher()
                if (back != null) dispatcher?.registerOnBackInvokedCallback(android.window.OnBackInvokedDispatcher.PRIORITY_OVERLAY, back)
                onDispose { if (back != null) dispatcher?.unregisterOnBackInvokedCallback(back) }
            }
            // While a sheet is open over the page, no sideways drag leaves it: what a view pager or a task flip inside the
            // sheet leaves over at its last view would otherwise carry on into the next board. Putting the sheet away
            // shows the board again, and its swipes with it.
            val sheetOpen = coverOf(pager.currentPage).open.isNotEmpty()
            Box(Modifier.weight(1f).fillMaxWidth()) {
                androidx.compose.foundation.pager.HorizontalPager(pager, Modifier.fillMaxSize().then(edgeToEdge), beyondViewportPageCount = 1, userScrollEnabled = !sheetOpen) { page ->
                    val inset = Modifier.fillMaxSize().padding(bottom = barDp, start = hMargin, end = hMargin)
                    // The boards span their page, keeping the margins inside, so a sheet over them reaches both edges.
                    val full = with(density) { bottomBarPx.toDp() }
                    val boardArea = Modifier.fillMaxSize().padding(bottom = if (page == pager.currentPage) full * (1f - covered) else barDp)
                    when (page - first) {
                        -1 -> androidx.compose.runtime.CompositionLocalProvider(LocalSheetCover provides coverOf(page), LocalPalette provides palette) { Box(Modifier.fillMaxSize()) { Box(Modifier.fillMaxSize()) {
                            if (sessionsHome) {
                                if (ready != null && terminalColours != null) {
                                    TerminalList(link, ready, terminalColours, terminalHeads, null, false, terminalQuery, terminalEnter, boardArea, if (link.status is LinkStatus.Linked) ({ starting = true }) else null) { terminalQuery = "" }
                                }
                                return@Box
                            }
                            if (emacsOn && link.status is LinkStatus.Linked) {
                                val target = link.editorTarget
                                val settled = pager.settledPage == page
                                // Settled here with no terminal yet: June starts one.
                                LaunchedEffect(settled, target == null) { if (settled && target == null) link.editInTerminal("") }
                                if (target != null) androidx.compose.runtime.key(target) {
                                    TerminalPage(link, target, palette, active = settled, modifier = Modifier.fillMaxSize(), bar = terminalBar, editor = true, heads = terminalHeads, onList = { terminalList = true }, onAway = putAway)
                                } else NoTerminal("Starting Emacs…", terminalHeads.size) { terminalList = true }
                                return@Box
                            }
                            val target = session
                            // One page per terminal: its view and stream belong to that target.
                            if (link.status !is LinkStatus.Linked) {
                                Box(Modifier.fillMaxSize().background(palette.page), contentAlignment = Alignment.Center) {
                                    Text("Terminals need a connection", color = palette.muted, fontSize = 14.sp)
                                }
                            } else if (target != null) androidx.compose.runtime.key(target) {
                                TerminalPage(
                                    link, target, palette, active = pager.settledPage == 0, modifier = Modifier.fillMaxSize(), bar = terminalBar,
                                    heads = terminalHeads, colours = terminalColours, onTask = { taskbar.open(it, "terminalTask") }, decisions = decisions, onList = { terminalList = true }, onAway = putAway,
                                )
                            }
                        }
                            if (terminalColours != null) StartSheet(link, sharedAgentsView, terminalColours, starting) { starting = false }
                        } }
                        in AgentsSections.indices -> androidx.compose.runtime.CompositionLocalProvider(LocalSheetCover provides coverOf(page), LocalMotionActive provides (pager.currentPage == page || pager.targetPage == page)) {
                            androidx.compose.runtime.key(link.presentation) { AgentsBoard(link, ready, palette, AgentsSections[page - first], boardArea, swipe = floorSwipe, query = floorQuery, enter = floorEnter, active = pager.currentPage == page || pager.targetPage == page) }
                        }
                        in projectPages -> androidx.compose.runtime.CompositionLocalProvider(LocalSheetCover provides coverOf(page), LocalMotionActive provides (pager.currentPage == page || pager.targetPage == page)) {
                            androidx.compose.runtime.key(link.presentation) {
                                ProjectsBoard(
                                    link, ready, palette, deskLens, boardArea, swipe = deskSwipe,
                                    query = deskQuery, enter = deskEnter, create = deskNew,
                                    onLens = { i -> deskLens = ProjectsSections[i] },
                                    onCaptured = { deskQuery = "" },
                                )
                            }
                        }
                        openRel -> if (ready != null) androidx.compose.runtime.CompositionLocalProvider(LocalPalette provides palette, LocalMotionActive provides (pager.currentPage == page)) {
                            OpenList(link, ready, taskbar, ownWindows, openQuery, boardArea, newTask, openTicket, openFile)
                        }
                        else -> androidx.compose.runtime.CompositionLocalProvider(LocalSheetCover provides coverOf(page)) {
                            Box(Modifier.fillMaxSize()) { stripPage(inset); juneSheet() }
                        }
                    }
                }
                // Continuous bottom bar: one shared capsule morphing smoothly between Agents sub-nav, Chat compose bar,
                // and Projects sub-nav in 1:1 lockstep with the pager (and sliding in from the right past Terminal).
                if (showBottomBar) {
                    val capsuleShape = if (palette.console) androidx.compose.ui.graphics.RectangleShape else RoundedCornerShape(23.dp)
                    val minBarDp = if (landscape) 40.dp else 46.dp
                    val minBarPx = with(density) { minBarDp.roundToPx() }
                    Column(
                        Modifier.align(Alignment.BottomCenter)
                            .fillMaxWidth()
                            .onSizeChanged { bottomBarPx = it.height }
                            .graphicsLayer {
                                translationX = if (terminalBarContent != null) 0f else (1f - headerReveal) * (size.width + 32.dp.toPx())
                                translationY = covered * size.height
                                alpha = 1f - covered
                            }
                            // Out to both screen edges, past the page margins, as the pages reach: otherwise the
                            // terminal's own background shows in the margins beside its compose bar, which only the
                            // light schemes make visible.
                            .drawBehind {
                                val margin = hMargin.toPx()
                                drawRect(palette.page, androidx.compose.ui.geometry.Offset(-margin, 0f), androidx.compose.ui.geometry.Size(size.width + 2 * margin, size.height))
                            },
                    ) {
                        if (chatWeight > 0.5f) SentBalloon()
                        // The outbox and Send's notices show here too, with or without anything attached to the draft.
                        if (chatWeight > 0.001f && (offered != null || chips.currentState || chips.targetState || waiting.isNotEmpty() || Outbox.notice.isNotEmpty() || Delivery.entries.isNotEmpty() || sendNotice.isNotEmpty() || spokenNotice.isNotEmpty())) {
                            Box(
                                Modifier.fillMaxWidth()
                                    .clipToBounds()
                                    .layout { measurable, constraints ->
                                        val placeable = measurable.measure(constraints)
                                        val h = (placeable.height * chatWeight).roundToInt()
                                        layout(placeable.width, h) { placeable.place(0, 0) }
                                    }
                                    .graphicsLayer {
                                        alpha = kotlin.math.sqrt(chatWeight)
                                        translationX = (chatPos - pos) * (size.width + 16.dp.toPx())
                                    },
                            ) { chatAttachments() }
                        }
                        Row(
                            Modifier.fillMaxWidth().padding(top = if (landscape) 4.dp else 10.dp, bottom = if (landscape) 2.dp else 4.dp),
                            verticalAlignment = Alignment.Bottom,
                        ) {
                            Box(
                                Modifier.weight(1f)
                                    .heightIn(min = minBarDp)
                                    .clip(capsuleShape)
                                    .background(palette.field, capsuleShape)
                                    .border(1.dp, palette.rule, capsuleShape),
                                contentAlignment = Alignment.BottomCenter,
                            ) {
                                if (terminalWeight > 0.001f) terminalBarContent?.invoke(
                                    Modifier
                                        .layout { measurable, constraints ->
                                            val placeable = measurable.measure(constraints)
                                            val h = (minBarPx + (placeable.height - minBarPx) * terminalWeight).roundToInt().coerceAtLeast(minBarPx)
                                            layout(placeable.width, h) { placeable.place(0, h - placeable.height) }
                                        }
                                        .graphicsLayer {
                                            translationX = (-1f - pos) * (size.width + 16.dp.toPx())
                                            alpha = kotlin.math.sqrt(terminalWeight)
                                        },
                                )
                                if (openWeight > 0.001f) DeskField(
                                    openQuery, { openQuery = it }, palette, placeholder = "find a task or file…",
                                    modifier = Modifier.shrinkTo(minBarPx) { openWeight }.graphicsLayer {
                                        translationX = (openRel - pos) * (size.width + 16.dp.toPx())
                                        alpha = kotlin.math.sqrt(openWeight)
                                    },
                                ) { openFirst(link, taskbar, openQuery, openTicket, openFile) }
                                if (chatWeight > 0.001f) {
                                    juneBar(
                                        juneBarSwipe(Modifier
                                            .layout { measurable, constraints ->
                                                val placeable = measurable.measure(constraints)
                                                val h = (minBarPx + (placeable.height - minBarPx) * chatWeight).roundToInt().coerceAtLeast(minBarPx)
                                                layout(placeable.width, h) { placeable.place(0, h - placeable.height) }
                                            }
                                            .graphicsLayer {
                                                translationX = (chatPos - pos) * (size.width + 16.dp.toPx())
                                                alpha = kotlin.math.sqrt(chatWeight)
                                            }),
                                        false,
                                    )
                                }
                                // The floor's find; its lenses are switched in its masthead, as the desk's are.
                                if (agentsWeight > 0.001f) SheetBarOr(
                                    floorSheetBar,
                                    Modifier.shrinkTo(minBarPx) { agentsWeight }.graphicsLayer {
                                        translationX = (agentsEnd - pos).coerceAtMost(0f) * (size.width + 16.dp.toPx())
                                        alpha = kotlin.math.sqrt(agentsWeight)
                                    },
                                ) { mod ->
                                    DeskField(floorQuery, { floorQuery = it }, palette, modifier = mod.lensSwipe(floorSwipe, floorQuery.isEmpty(), FloorLenses, floorLens) { floorLens = it }, placeholder = "find a terminal, clanker or host…") { if (agentsWeight > 0.5f) floorEnter++ }
                                }
                                // The desk's find-or-capture field; its lenses are switched in its masthead.
                                if (projectsWeight > 0.001f) SheetBarOr(
                                    deskSheetBar,
                                    Modifier.shrinkTo(minBarPx) { projectsWeight }.graphicsLayer {
                                        translationX = (projectsStart - pos).coerceAtLeast(0f) * (size.width + 16.dp.toPx())
                                        alpha = kotlin.math.sqrt(projectsWeight)
                                    },
                                ) { mod ->
                                    DeskField(
                                        deskQuery, { deskQuery = it }, palette,
                                        modifier = mod.lensSwipe(deskSwipe, deskQuery.isEmpty(), ProjectsSections, deskLens) { deskLens = it },
                                        onAdd = if (link.createSupported && link.status is LinkStatus.Linked) ({ if (projectsWeight > 0.5f) deskNew++ }) else null,
                                    ) { if (projectsWeight > 0.5f) deskEnter++ }
                                }
                            }
                        }
                    }
                }
            }
        } else Box(Modifier.weight(1f).fillMaxWidth()) { stripPage(Modifier.fillMaxSize()); juneSheet() }
        if (link.notice.isNotEmpty()) Text(link.notice, color = Color(0xFFFFD36B), fontSize = 13.sp, modifier = Modifier.padding(vertical = 4.dp))
        if (!boards) {
            SentBalloon()
            chatAttachments()
            juneBar(juneBarSwipe(Modifier.fillMaxWidth().padding(vertical = 10.dp).clipToBounds()), true)
        }
    }
    if (boards && ready != null && terminalColours != null) {
        androidx.compose.runtime.CompositionLocalProvider(LocalPalette provides palette) {
            Box(Modifier.fillMaxSize().layout { measurable, constraints ->
                val tabPad = if (!landscape) TabsHeight.roundToPx() else 0
                val pad = maxOf(tabPad, (ime.getBottom(this) - nav.getBottom(this)).coerceAtLeast(0))
                val h = (constraints.maxHeight - pad).coerceAtLeast(0)
                val margin = hMargin.roundToPx()
                val w = constraints.maxWidth + margin * 2
                val child = measurable.measure(androidx.compose.ui.unit.Constraints.fixed(w, h))
                layout(constraints.maxWidth, constraints.maxHeight) { child.place(-margin, 0) }
            }) {
                val off = { openRel + first - pager.currentPage - pager.currentPageOffsetFraction }
                val near by remember(openRel) { androidx.compose.runtime.derivedStateOf { off() < 1f } }
                TaskLayer(link, ready, terminalColours, taskbar, near, board == openRel, Modifier.graphicsLayer { translationX = off() * size.width }, onProject = openProject)
                LaunchedEffect(board) { if (board != openRel) taskbar.drawer = false; if (board >= 0) { terminalList = false; starting = false } }
                SideDrawer(taskbar.drawer && board == openRel, { taskbar.drawer = false }, if (board == openRel) backPull else 0f, right = true) {
                    var query by remember { mutableStateOf("") }
                    Column(Modifier.fillMaxSize()) {
                        OpenList(link, ready, taskbar, ownWindows, query, Modifier.weight(1f).fillMaxWidth(), newTask, openTicket, openFile)
                        DrawerField(query, { query = it }, "find a task or file…") { openFirst(link, taskbar, query, openTicket, openFile) }
                    }
                }
                SideDrawer(terminalList && !sessionsHome && board < 0, { terminalList = false }, if (board < 0) backPull else 0f) {
                    var query by remember { mutableStateOf("") }
                    var enter by remember { androidx.compose.runtime.mutableIntStateOf(0) }
                    Column(Modifier.fillMaxSize()) {
                        TerminalList(link, ready, terminalColours, terminalHeads, if (emacsOn) null else session, emacsOn, query, enter, Modifier.weight(1f).fillMaxWidth(), if (link.status is LinkStatus.Linked) ({ terminalList = false; starting = true }) else null) { terminalList = false }
                        DrawerField(query, { query = it }, terminalFinds(link)) { enter++ }
                    }
                }
            }
        }
    }
    // A non-focusable popup lets outside taps through. Dismiss without also sending or stopping.
    if (chatMenu.value) {
        androidx.activity.compose.BackHandler { chatMenu.value = false }
        Box(Modifier.matchParentSize().clickable(
            interactionSource = remember { MutableInteractionSource() }, indication = null,
            onClickLabel = "Dismiss attachments",
        ) { chatMenu.value = false })
    }
        }
    }
    }
}

/** One of the living comic's two filters at the right end of its search bar, as desktop/SiftKey.qml: files, or what the clankers reported. */
@Composable
private fun SiftKey(kind: String, living: LivingHold, p: Style.Palette) {
    val on = living.filter == kind
    val ink = if (on) p.page else p.muted
    Box(
        Modifier.size(38.dp, 36.dp).clip(RoundedCornerShape(18.dp)).background(if (on) p.pageInk else Color.Transparent)
            .clickable(role = androidx.compose.ui.semantics.Role.Button) { living.sift(kind) }
            .semantics { contentDescription = if (kind == "files") "Only files" else "Only the clankers' reports"; selected = on },
        contentAlignment = Alignment.Center,
    ) {
        if (kind == "files") androidx.compose.material3.Icon(PageIcon, null, Modifier.size(22.dp), tint = ink)
        else ClankerIcon(false, ink, if (on) p.pageInk else p.page, Modifier.size(22.dp))
    }
}
private val PageIcon by lazy { strokeIcon("Files", "M13.5 3H6V21H18V7.5ZM13.5 3V7.5H18M9.5 12.5H14.5M9.5 16.5H14.5") }

/** What the bar at the foot of June's page does: talk to her, or search. */
private val JuneBars = listOf("june", "search")
/** June's lenses, as her masthead switches them. */
private val JuneLenses = listOf("days", "chat")
/** The saved IDs are days for Chat and chat for Studio. */
private val JuneLabels = listOf("chat", "studio")
/** The floor's sheets, by their parts of the place (Nav.parts). */
private val FloorSheets = listOf("floorClanker", "floorNew", "floorHost", "floorAccount")

internal fun asOf(at: Long): String = java.time.Instant.ofEpochMilli(at).atZone(java.time.ZoneId.systemDefault())
    .format(java.time.format.DateTimeFormatter.ofPattern("EEE H:mm"))

private fun statusLine(link: Link): String {
    if (link.checking) return "connecting…"
    if (link.status !is LinkStatus.Linked && link.shownFetchedAt > 0) {
        val at = asOf(link.shownFetchedAt)
        val activity = link.lastActivity.takeIf { link.past == null && it in listOf("thinking", "working", "watching") }
        return "offline · as of $at" + if (activity != null) " · last seen $activity at $at" else ""
    }
    return when (link.status) {
        LinkStatus.Unpaired -> "not paired: open June's settings to pair this phone"
        LinkStatus.Connecting -> "connecting…"
        LinkStatus.Refused -> "pairing needed: this phone's token was refused"
        is LinkStatus.Offline -> "offline · retrying"
        is LinkStatus.Linked -> "june · " + (link.state.activity.ifEmpty { "on ${link.host}" }) +
            if (link.state.following > 0) " · following ${link.state.following}" else ""
    }
}

@Composable
private fun ItemRow(item: Item) {
    when (item.kind) {
        "user" -> Box(Modifier.fillMaxWidth(), contentAlignment = Alignment.CenterEnd) {
            Column(
                Modifier.widthIn(max = 300.dp).background(Color(0xFF263A66), RoundedCornerShape(16.dp)).padding(horizontal = 14.dp, vertical = 10.dp),
            ) {
                Text(item.text)
                val label = noteLabelText(item.raw)
                if (label.isNotEmpty()) Text(label, color = Color(0xFFD7DBE3), fontSize = 12.sp, modifier = Modifier.padding(top = 4.dp))
            }
        }
        "assistant" -> if (item.error.isNotEmpty()) Text("(${item.error})", color = Color(0xFFFF8F80)) else Text(
            orgText(item.text + if (item.streaming) " ▍" else "", code = Color(0xFFE9C46A)),
            color = Color(0xFFECE6DA),
        )
        "tool" -> Text(
            (if (item.status == "error") "✗ " else if (item.status == "running") "… " else "✓ ") + item.name + if (item.summary.isNotEmpty()) " · ${item.summary}" else "",
            color = Color(0xFF7D8697), fontFamily = FontFamily.Monospace, fontSize = 12.sp, maxLines = 1,
        )
        "patter" -> Text(item.text, color = Color(0xFF7D8697), fontStyle = FontStyle.Italic, fontSize = 13.sp)
        else -> Text(item.text, color = Color(0xFF9AA0AE), fontSize = 13.sp)
    }
}

/** A page's bar in the shared capsule, at least MIN pixels high and as much of the rest as WEIGHT, how far in it is. */
private fun Modifier.shrinkTo(min: Int, weight: () -> Float): Modifier = layout { measurable, constraints ->
    val placeable = measurable.measure(constraints)
    val h = (min + (placeable.height - min) * weight()).roundToInt().coerceAtLeast(min)
    layout(placeable.width, h) { placeable.place(0, h - placeable.height) }
}

/** The open sheet's BAR in place of the page's OWN, one fading into the other as the sheet opens and goes. */
@Composable
private fun SheetBarOr(bar: (@Composable (Modifier) -> Unit)?, modifier: Modifier, own: @Composable (Modifier) -> Unit) {
    val k by androidx.compose.animation.core.animateFloatAsState(if (bar != null) 1f else 0f, label = "sheet bar")
    var last by remember { mutableStateOf(bar) }
    androidx.compose.runtime.SideEffect { if (bar != null) last = bar }
    Box(modifier, contentAlignment = Alignment.BottomCenter) {
        if (k < 0.999f) own(Modifier.graphicsLayer { alpha = 1f - k })
        if (k > 0.001f) (bar ?: last)?.invoke(Modifier.graphicsLayer { alpha = k })
    }
}
