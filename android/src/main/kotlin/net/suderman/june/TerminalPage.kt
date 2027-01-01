package net.suderman.june

import android.content.Context
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.ime
import androidx.compose.foundation.layout.isImeVisible
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.verticalScroll
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.async
import org.json.JSONObject

/**
 * The phone's terminal settings, the font size, and the last terminal shown. Agent terminals always open inside June
 * (since 2026-12-11, when Jon let the Terminal app and Termux choice and the key row go), Termux only for a session June
 * cannot show. See "Settings and fallbacks" in docs/interfaces.org.
 */
object Terminals {
    private fun prefs(context: Context) = context.getSharedPreferences("terminal", Context.MODE_PRIVATE)
    /** Terminal font size in sp, adjusted by pinch-to-zoom. */
    fun fontSize(context: Context): Float = prefs(context).getFloat("fontSp", TerminalView.DEFAULT_SP).coerceIn(TerminalView.MIN_SP, TerminalView.MAX_SP)
    fun setFontSize(context: Context, sp: Float) = prefs(context).edit().putFloat("fontSp", sp.coerceIn(TerminalView.MIN_SP, TerminalView.MAX_SP)).apply()

    /** What is written in each terminal's compose box and not yet sent, while the app runs. */
    val drafts = HashMap<String, String>()

    fun last(context: Context): TerminalTarget? {
        val p = prefs(context)
        val host = p.getString("host", null) ?: return null
        return TerminalTarget(host, p.getString("terminal", "") ?: "", p.getString("link", "") ?: "")
    }

    fun remember(context: Context, t: TerminalTarget) =
        prefs(context).edit().putString("host", t.host).putString("terminal", t.terminal).putString("link", t.link).apply()

    fun clearLast(context: Context) =
        prefs(context).edit().remove("host").remove("terminal").remove("link").apply()
}

/**
 * The agents the board lists, as the switcher offers them; `folder` is the last part of the directory it works in, and
 * `changedAt` when its status last changed (0 when the board does not say).
 */
internal data class Agent(val target: TerminalTarget, val name: String, val detail: String, val status: String, val folder: String, val worker: JSONObject, val changedAt: Long = 0L)

/** Working and blocked first; the rest by when each last did something. "done" only means a turn ended, so an agent
 * waiting for a reply says it too, and it is no reason to sink a live session below old runs. */
private val statusRank = mapOf("working" to 0, "blocked" to 1)

/** How long ago, briefly: "now", "5m", "3h", "2d"; "" when unknown. */
internal fun ago(changedAt: Long, now: Long): String {
    if (changedAt <= 0L) return ""
    val s = ((now - changedAt) / 1000).coerceAtLeast(0)
    return when {
        s < 60 -> "now"
        s < 3600 -> "${s / 60}m"
        s < 86_400 -> "${s / 3600}h"
        else -> "${s / 86_400}d"
    }
}

/** Herdr numbers terminals in base 36 after a "t" (t8t, then t12z), so their text sorts out of order. */
internal fun terminalOrder(terminal: String): Long = terminal.removePrefix("t").toLongOrNull(36) ?: -1

/** Every word of QUERY in the agent's name, harness and place, status, folder, or task title, ignoring case. */
internal fun Agent.answers(query: String): Boolean {
    val text = listOf(name, detail, status, folder, worker.optString("title"), worker.optString("cwd")).joinToString(" ").lowercase()
    return query.lowercase().split(Regex("\\s+")).filter { it.isNotEmpty() }.all { it in text }
}

internal fun sortAgents(agents: List<Agent>): List<Agent> =
    agents.sortedWith(compareBy<Agent>({ statusRank[it.status] ?: 2 }, { -it.changedAt }, { -terminalOrder(it.target.terminal) }, { it.target.host }))

private fun agentsOf(link: Link): List<Agent> {
    val workers = link.agents?.optJSONArray("workers") ?: return emptyList()
    return (0 until workers.length()).mapNotNull { i ->
        val w = workers.optJSONObject(i) ?: return@mapNotNull null
        val host = w.optString("host")
        val terminal = w.optString("terminal")
        if (host.isEmpty() || terminal.isEmpty()) return@mapNotNull null
        val herdr = w.optString("herdrLink").takeIf { it.startsWith("herdr:") } ?: ""
        val roster = w.optString("rosterAgent")
        val harness = w.optString("agent")
        Agent(
            TerminalTarget(host, terminal, herdr),
            roster.ifEmpty { harness }.replaceFirstChar { it.uppercase() },
            listOfNotNull(harness.takeIf { roster.isNotEmpty() }, "$host/$terminal").joinToString(" · "),
            w.optString("status"),
            w.optString("cwd").trimEnd('/').substringAfterLast('/'),
            w,
            w.optLong("changedAt"),
        )
    }.let(::sortAgents)
}

/**
 * The terminal's heads follow the picker's latest-first order (desktop terminal.mjs floorAgents), each with
 * its target, name, mood and mark, and its task's key, state, title and project.
 */
@Composable
internal fun rememberTerminalHeads(link: Link, decisions: Decisions, sharedView: JSONObject? = null): List<JSONObject> {
    val view = sharedView ?: rememberAgentsView(link, decisions)
    val heads by androidx.compose.runtime.produceState(emptyList<JSONObject>(), link.agents, view) {
        val agents = link.agents
        value = if (agents == null) emptyList() else runCatching {
            val list = decisions.terminalAgents(agents)
            decisions.callArray("terminal.floorAgents", list, view ?: JSONObject.NULL).objects()
        }.getOrDefault(value)
    }
    return heads
}

/** A head's session, to open (terminal.mjs terminalAgents target). */
internal fun headTarget(h: JSONObject): TerminalTarget {
    val t = h.optJSONObject("target") ?: JSONObject()
    return TerminalTarget(t.optString("host"), t.optString("terminal"), t.optString("link"))
}

/** Whether a head is the session on show: by session link when there is one, else by host and terminal. */
internal fun headIs(h: JSONObject, t: TerminalTarget): Boolean {
    val at = headTarget(h)
    val session = h.optString("session")
    return (t.link.isNotEmpty() && (at.link == t.link || (session.isNotEmpty() && t.link.contains(":$session")))) ||
        (t.terminal.isNotEmpty() && at.host == t.host && at.terminal == t.terminal)
}

/** The session's name for the arrows' menu (Nav.describe), as the desktop's TerminalOverlay label: its worker's name and
 * detail, else its link or terminal. */
internal fun terminalName(link: Link, t: TerminalTarget): String =
    agentsOf(link).firstOrNull { it.matches(t) }?.let { "${it.name} (${it.detail})" } ?: t.link.removePrefix("herdr:").ifEmpty { t.terminal }

/** The first agent the board lists, for the Terminal tab before any terminal was shown. */
fun firstTerminal(link: Link): TerminalTarget? = agentsOf(link).firstOrNull()?.target

/** The board's worker for TARGET: by session link when it has one, else by host and terminal. */
private fun Agent.matches(t: TerminalTarget): Boolean =
    (t.link.isNotEmpty() && (target.link == t.link || (worker.optString("session").isNotEmpty() && t.link.contains(":" + worker.optString("session"))))) ||
        (t.terminal.isNotEmpty() && target.host == t.host && target.terminal == t.terminal)

/**
 * The terminal page's compose bar, handed to the pager's shared bottom capsule so it morphs in place like the chat's
 * and the boards' bars as the pages swipe, rather than sliding past as a capsule of its own. It outlives each session's
 * page, so a SWIPE on the bar to the next one settles there, and the HEADS stay where they were scrolled.
 */
internal class TerminalBar(val swipe: BarSwipe) {
    var content: (@Composable (Modifier) -> Unit)? by mutableStateOf(null)
    val heads = androidx.compose.foundation.lazy.LazyListState()

    companion object {
        /** The shared bar's height with one line: what the terminal keeps clear, so a wrapping draft covers the grid
         * rather than resizing it and making the agent redraw. */
        val ONE_LINE = 60.dp
    }
}

/**
 * An agent's live terminal over the boards (see "Embedded terminal" in docs/interfaces.org): a line naming it, with
 * a switcher to every agent the board lists, and the terminal itself, drawn by libghostty-vt. Leaving the page, or
 * the app going to the background, only detaches; the agent keeps running.
 */
@OptIn(androidx.compose.foundation.layout.ExperimentalLayoutApi::class)
/** The last reply's media put away, by terminal: the key of what was showing (board.mjs saidMedia), until a reply names other media. */
private val putAwayMedia = androidx.compose.runtime.mutableStateMapOf<String, String>()

@Composable
internal fun TerminalPage(
    link: Link, target: TerminalTarget, palette: Style.Palette, active: Boolean, modifier: Modifier = Modifier, bar: TerminalBar? = null, editor: Boolean = false,
    heads: List<JSONObject> = emptyList(), colours: Colours? = null, onTask: ((String) -> Unit)? = null, decisions: Decisions? = null,
) {
    val context = LocalContext.current
    val openMedia = LocalOpenMedia.current
    val termColors = remember(palette.kind, palette.dark) { TerminalColors.of(palette) }
    var state by remember(target) { mutableStateOf<TerminalStream.State>(TerminalStream.State.Connecting()) }
    val view = remember(target) { TerminalView(context, Terminals.fontSize(context), termColors) }
    val stream = remember(target) { TerminalStream(context, target, view) { state = it } }
    // The keyboard goes first: its closing otherwise cuts the pager's scroll back short of the board.
    LaunchedEffect(stream) { stream.onLeave = { view.hideKeyboard(); view.clearFocus(); link.leaveTerminal() } }
    var grid by remember(target) { mutableIntStateOf(0) }
    // What is written in its own window and not sent, which goes along to June.
    var unsent by remember(target) { mutableStateOf("") }
    var zoomingSp by remember(target) { mutableStateOf<Float?>(null) }
    // Scrolled back into what was said, where the ready answers would only be in the way (Jon, 2026-12-29).
    var back by remember(target) { mutableStateOf(false) }
    LaunchedEffect(termColors) {
        if (view.setColors(termColors) && active && state is TerminalStream.State.Attached) {
            stream.stop()
            stream.start(resumed = true)
            stream.focus(true)
        }
    }
    DisposableEffect(target) {
        // The Editor page's terminal is not an agent's, for the Terminal page to come back to.
        if (!editor && context !is FrameActivity) Terminals.remember(context, target)
        view.onGrid = { c, r, _, _ -> grid = c * 10_000 + r }
        view.onFontSize = { sp -> Terminals.setFontSize(context, sp) }
        view.onZooming = { sp -> zoomingSp = sp }
        view.onBack = { away -> back = away }
        onDispose {
            stream.release()
            view.release()
        }
    }
    // One resize once the size settles, and only while this page is active: never resize the terminal from off-tab.
    LaunchedEffect(grid, active) {
        if (!active || grid == 0) return@LaunchedEffect
        delay(150)
        stream.resize(grid / 10_000, grid % 10_000)
    }
    val lifecycle = (context as? androidx.lifecycle.LifecycleOwner)?.lifecycle
    // Attached only while the page is the one on show and the app is started: a page drawn beside the agents board
    // during a swipe must not take the terminal's size from the desktop. Leaving for another board releases focus at
    // once and waits a few seconds before detaching, so peeking at a board and swiping back keeps the live stream.
    val shown by androidx.compose.runtime.rememberUpdatedState(active)
    // Asked for again while on show, a session that has closed since starts again.
    val asked = !editor && link.terminalAsked == target.key
    LaunchedEffect(active, asked) {
        if (active) {
            if (lifecycle == null || lifecycle.currentState.isAtLeast(Lifecycle.State.STARTED)) {
                stream.start(asked = !editor && link.takeAsked(target))
                stream.focus(true)
            }
        } else {
            stream.focus(false)
            view.hideKeyboard()
            view.clearFocus()
            delay(5_000)
            stream.stop()
        }
    }
    DisposableEffect(lifecycle, target) {
        if (lifecycle == null) return@DisposableEffect onDispose {}
        val observer = LifecycleEventObserver { _, event ->
            when (event) {
                Lifecycle.Event.ON_START -> if (shown) { stream.start(asked = !editor && link.takeAsked(target)); stream.focus(true) }
                Lifecycle.Event.ON_STOP -> stream.stop()
                else -> {}
            }
        }
        lifecycle.addObserver(observer)
        onDispose { lifecycle.removeObserver(observer) }
    }
    // June's terminal Emacs has no agents to switch between.
    val workers = if (editor) emptyList() else agentsOf(link)
    val replyWorker = workers.firstOrNull { it.matches(target) }?.worker
    val agents = if (context is FrameActivity) emptyList() else workers
    val here = agents.firstOrNull { it.matches(target) }
    var picking by remember { mutableStateOf(false) }
    // A long press: the terminal's text in a sheet, to select and copy with Android's own handles, or paste.
    var copying by remember(target) { mutableStateOf<String?>(null) }
    // The keyboard goes first, so the sheet has the whole screen for the history.
    LaunchedEffect(view) { view.onLongPress = { view.hideKeyboard(); copying = view.text().trimEnd() } }
    // Files for the agent (see "Files and screenshots" under "Embedded terminal" in docs/interfaces.org): each goes
    // beside its terminal once attached, and its path is pasted where the cursor is, as dropping a file on a desktop
    // terminal pastes it. Picked while the picker had June stopped, they wait for the stream to attach again.
    val queue = remember(target) { androidx.compose.runtime.mutableStateListOf<Drop>() }
    var note by remember(target) { mutableStateOf("") }
    var sending by remember(target) { mutableIntStateOf(0) }
    fun take(read: () -> Pair<List<Drop>, List<String>>) = Thread {
        val (drops, refused) = read()
        view.post {
            queue.addAll(drops)
            if (refused.isNotEmpty()) note = refused.joinToString("; ")
        }
    }.start()
    val pickers = rememberTerminalPickers(context, ::take)
    LaunchedEffect(view) {
        view.onImage = { info, flags ->
            take {
                if (flags and android.view.inputmethod.InputConnection.INPUT_CONTENT_GRANT_READ_URI_PERMISSION != 0) runCatching { info.requestPermission() }
                try {
                    Drops.read(context, listOf(info.contentUri), info.description.getMimeType(0))
                } finally {
                    runCatching { info.releasePermission() }
                }
            }
        }
    }
    val attached = state is TerminalStream.State.Attached
    LaunchedEffect(attached, queue.size) {
        if (!attached || queue.isEmpty()) return@LaunchedEffect
        val batch = queue.toList()
        queue.clear()
        for (drop in batch) {
            sending++
            note = "sending ${drop.name}…"
            stream.put(drop) { path, error ->
                sending--
                if (path != null) {
                    view.pastePath(path)
                    if (sending == 0) note = ""
                } else note = "${drop.name}: $error"
            }
        }
    }
    val barBg = palette.page
    val ink = palette.pageInk
    val muted = palette.muted
    val rule = palette.rule
    // Pictures, PDFs, videos and recordings, as on the task sheet (Jon, 2026-12-19): those the session's last reply
    // named, as thumbnails over the compose bar until put away, and any path tapped on the grid, read from the
    // terminal's host. A tap anywhere else raises the keyboard as before.
    var viewing by remember(target) { mutableStateOf<Pair<List<Previewing>, Int>?>(null) }
    val stamp = link.pictureStamp
    val mediaPath = link.mediaPath
    val attachedHost = (state as? TerminalStream.State.Attached)?.host?.ifEmpty { null } ?: target.host
    val showInTaskbar by androidx.compose.runtime.rememberUpdatedState(openMedia)
    val media = remember(stamp, mediaPath, attachedHost) {
        if (stamp == null || mediaPath == null) null
        else TaskMedia(Attachments(context, mediaClient, stamp, null, kept = false, media = mediaPath), attachedHost) { set, at ->
            val opener = showInTaskbar
            if (opener != null) opener(set, at) else viewing = set to at
        }
    }
    LaunchedEffect(stream, media, attachedHost) {
        stream.onPreview = { path, host ->
            val kind = mediaKind(path)
            if (kind.isNotEmpty()) {
                val from = host.ifEmpty { attachedHost }.ifEmpty { "any" }
                val name = path.substringAfterLast('/')
                val item = Previewing(kind, "media/$from/${android.net.Uri.encode(path)}", name)
                view.hideKeyboard()
                val opener = showInTaskbar
                if (opener != null) opener(listOf(item), 0)
                else if (media != null) viewing = listOf(item) to 0
            }
        }
        stream.onEvidence = { line, path ->
            val item = Previewing("evidence", "evidence/$line/${android.net.Uri.encode(path)}", "Recall")
            view.hideKeyboard()
            showInTaskbar?.invoke(listOf(item), 0)
        }
    }
    val folder by androidx.compose.runtime.rememberUpdatedState(here?.worker?.optString("cwd").orEmpty())
    // Opened by its session's link, the terminal is the one the board has it in.
    val sessionTerminal by androidx.compose.runtime.rememberUpdatedState(target.terminal.ifEmpty { replyWorker?.optString("terminal").orEmpty() })
    val said = replyWorker?.optJSONObject("said")
    val saidMedia by androidx.compose.runtime.produceState<JSONObject?>(null, decisions, said?.optString("text"), said?.opt("at"), replyWorker?.optString("cwd")) {
        value = if (decisions == null || said == null) null
        else runCatching { JSONObject(decisions.call("board.saidMedia", replyWorker)) }.getOrNull()
    }
    val saidKey = saidMedia?.optString("key").orEmpty()
    // A separate terminal has no picker or reply strip. Decode the same candidates without changing its grid.
    LaunchedEffect(media, saidKey, active) {
        if (active && context is FrameActivity && media != null) {
            for (ref in saidMedia?.optJSONArray("refs").objects()) {
                if (ref.optString("kind") == "picture") launch { media.thumb(media.previewing(ref)) }
            }
        }
    }
    val showSaid = context !is FrameActivity && !editor && media != null && saidKey.isNotEmpty() && putAwayMedia[target.key] != saidKey
    val tapScope = androidx.compose.runtime.rememberCoroutineScope()
    DisposableEffect(view, media, decisions, editor, saidKey, active) {
        var pictureJob: kotlinx.coroutines.Job? = null
        view.onPictures = { pictures, at ->
            val set = pictures.map { image ->
                Previewing("picture", "terminal/${image.generationId}", "Terminal image", inlineImage = image.asImageBitmap())
            }
            pictureJob?.cancel()
            val refs = saidMedia?.optJSONArray("refs").objects()
            pictureJob = tapScope.launch {
                val matched = if (media != null && decisions != null) media.originals(set, refs, decisions) else set
                // One the reply strip does not have, such as a picture the user sent, is looked for in the session itself.
                val resolved = if (editor || media == null || decisions == null || sessionTerminal.isEmpty() || !link.threadSupported || matched.all { it.originalPath != null }) matched else {
                    val found = tapScope.async {
                        val key = "terminal|$attachedHost|$sessionTerminal"
                        val before = link.threads[key]
                        link.fetchThread(JSONObject().put("key", key).put("host", attachedHost).put("terminal", sessionTerminal).put("live", true))
                        val thread = kotlinx.coroutines.withTimeoutOrNull(15_000) { androidx.compose.runtime.snapshotFlow { link.threads[key] }.first { it != null && it !== before } } ?: before
                        if (thread == null || thread.has("error")) emptyMap() else media.sessionOriginals(matched, thread, folder, decisions)
                    }
                    matched.mapIndexed { i, tile -> if (tile.originalPath != null) tile else tile.copy(finding = tapScope.async { found.await()[i] }) }
                }
                showInTaskbar?.invoke(resolved, at) ?: run { viewing = resolved to at }
            }
        }
        view.onTapText = if (editor || media == null || decisions == null) null else { text, at ->
            tapScope.launch {
                val ref = runCatching { decisions.call("board.mediaAt", text, at, folder) }.getOrNull()
                    ?.takeIf { it.startsWith("{") }?.let { JSONObject(it) }
                if (ref != null) { view.hideKeyboard(); media.show(listOf(media.previewing(ref)), 0) } else view.showKeyboard()
            }
        }
        onDispose { pictureJob?.cancel(); view.onTapText = null; view.onPictures = null }
    }
    var saidPx by remember { mutableIntStateOf(0) }
    val saidDp = with(androidx.compose.ui.platform.LocalDensity.current) { (if (showSaid) saidPx else 0).toDp() }
    val pillBg = palette.pill
    val action = palette.action
    val termBg = Color(termColors.background)
    val termFg = Color(termColors.foreground)
    var confirmClose by remember(target) { mutableStateOf(false) }
    var closing by remember(target) { mutableStateOf(false) }
    // Whether the compose box has the keyboard; a tap on the terminal takes it back.
    var composing by remember { mutableStateOf(false) }
    // Find in the terminal's output (the desktop's g, then n and p): opened from the long-press sheet, a bar under the
    // line whose arrows step to the older and newer match, each highlighted and scrolled into view.
    var finding by remember(target) { mutableStateOf(false) }
    // The sticky Ctrl and Alt the key row and the editor's toolbar share, lit until the next key uses them.
    var ctrl by remember(target) { mutableStateOf(false) }
    var alt by remember(target) { mutableStateOf(false) }
    LaunchedEffect(view) { view.onModifiersUsed = { ctrl = false; alt = false } }
    val setCtrl: (Boolean) -> Unit = { ctrl = it; view.ctrl = it }
    val setAlt: (Boolean) -> Unit = { alt = it; view.alt = it }
    var findText by remember(target) { mutableStateOf("") }
    var found by remember(target) { mutableStateOf(0 to -1) }
    val focus = androidx.compose.ui.platform.LocalFocusManager.current
    LaunchedEffect(view) { view.onTap = { focus.clearFocus(true); stream.focus(true) } }
    val landscape = LocalLandscape.current
    val shownHead = if (!editor) heads.firstOrNull { headIs(it, target) } else null
    val shownTask = shownHead?.optString("task").orEmpty()
    // A pointer target over its whole area, so no tap falls through to the board beneath.
    Box(modifier) {
    Column(Modifier.fillMaxSize().background(termBg).pointerInput(Unit) { awaitPointerEventScope { while (true) awaitPointerEvent() } }) {
        // The line, as the desktop's (Jon, 2026-12-10): what is on show at the left, a tap listing the others (the sessions,
        // or the editor's buffers); at the right, the editor's save and step out to Emacs, or the session's Close pane.
        val header = if (bar != null && !landscape) Modifier.dragTaskbar(LocalTaskbar.current) else Modifier
        Row(header.fillMaxWidth().background(barBg).padding(horizontal = 10.dp, vertical = if (landscape) 1.dp else 3.dp), verticalAlignment = Alignment.CenterVertically) {
            val buffers = if (editor) (0 until link.editorBuffers.length()).mapNotNull { link.editorBuffers.optJSONObject(it) } else emptyList()
            val shownBuffer = buffers.firstOrNull { it.optBoolean("current") }
            Box(Modifier.weight(1f)) {
                Row(
                    Modifier.clip(RoundedCornerShape(if (palette.console) 0.dp else 8.dp))
                        .clickable(enabled = if (editor) buffers.isNotEmpty() else agents.isNotEmpty()) { picking = true }
                        .heightIn(min = 36.dp).padding(horizontal = 4.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Box(Modifier.size(8.dp).background(statusColour(here?.status ?: "", state, palette), CircleShape))
                    Text(
                        when {
                            editor && shownBuffer != null -> shownBuffer.optString("name") + if (shownBuffer.optBoolean("modified")) " ●" else ""
                            editor -> "Emacs · ${target.host}"
                            here != null -> "${here.name} · ${here.detail} · ${here.status.ifEmpty { "unknown" }}"
                            state is TerminalStream.State.Attached -> (state as TerminalStream.State.Attached).let { "${it.agent} · ${it.host}/${it.terminal}" }
                            else -> target.key.removePrefix("herdr:")
                        },
                        Modifier.weight(1f, fill = false).padding(start = 8.dp), color = ink, fontSize = 13.sp, fontFamily = FontFamily.Monospace,
                        fontWeight = androidx.compose.ui.text.font.FontWeight.Bold, maxLines = 1, overflow = TextOverflow.Ellipsis,
                    )
                    if (if (editor) buffers.isNotEmpty() else agents.isNotEmpty()) Text(" ▾", color = muted, fontSize = 12.sp)
                }
                if (editor) DropdownMenu(picking, onDismissRequest = { picking = false }) {
                    var query by remember(picking) { mutableStateOf("") }
                    if (buffers.size > 6) androidx.compose.material3.OutlinedTextField(
                        query, { query = it }, Modifier.padding(horizontal = 12.dp, vertical = 4.dp).fillMaxWidth(),
                        placeholder = { Text("filter buffers", fontSize = 13.sp) }, singleLine = true,
                        textStyle = androidx.compose.ui.text.TextStyle(fontSize = 14.sp),
                    )
                    val q = query.trim().lowercase()
                    val found = buffers.filter { q.isEmpty() || (it.optString("name") + " " + it.optString("file")).lowercase().contains(q) }
                    if (found.isEmpty()) DropdownMenuItem(text = { Text("Nothing matches", color = muted) }, onClick = {}, enabled = false)
                    for (b in found) DropdownMenuItem(
                        text = {
                            Column {
                                Text(b.optString("name") + if (b.optBoolean("modified")) "  ●" else "", fontSize = 14.sp,
                                    fontWeight = if (b.optBoolean("current")) androidx.compose.ui.text.font.FontWeight.Bold else null)
                                val file = b.optString("file")
                                if (file.isNotEmpty()) Text(file, fontSize = 12.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
                            }
                        },
                        onClick = { picking = false; if (!b.optBoolean("current")) link.askBuffers(b.optString("name")) },
                    )
                }
                else DropdownMenu(picking, onDismissRequest = { picking = false }) {
                    if (agents.isEmpty()) DropdownMenuItem(text = { Text("No agents listed yet") }, onClick = { picking = false })
                    // With dozens of sessions, words narrow the list: a name, harness, folder, status, or task.
                    var query by remember(picking) { mutableStateOf("") }
                    if (agents.size > 6) androidx.compose.material3.OutlinedTextField(
                        query, { query = it }, Modifier.padding(horizontal = 12.dp, vertical = 4.dp).fillMaxWidth(),
                        placeholder = { Text("find by name, folder or task", fontSize = 13.sp) }, singleLine = true,
                        textStyle = androidx.compose.ui.text.TextStyle(fontSize = 14.sp),
                    )
                    val found = agents.filter { it.answers(query) }.sortedByDescending { it.changedAt }
                    if (agents.isNotEmpty() && found.isEmpty()) DropdownMenuItem(text = { Text("Nothing matches", color = muted) }, onClick = {}, enabled = false)
                    val now = System.currentTimeMillis()
                    for (a in found) {
                        DropdownMenuItem(
                            text = {
                                Row(verticalAlignment = Alignment.CenterVertically) {
                                    Box(Modifier.size(8.dp).background(statusColour(a.status, null, palette), CircleShape))
                                    Column(Modifier.padding(start = 10.dp)) {
                                        Text(a.name + if (a.matches(target)) "  ·  shown" else "", fontSize = 14.sp)
                                        Text(
                                            listOf(a.detail, listOf(a.status, ago(a.changedAt, now)).filter { it.isNotEmpty() }.joinToString(" "), a.folder, a.worker.optString("title")).filter { it.isNotEmpty() }.joinToString(" · "),
                                            fontSize = 12.sp, maxLines = 1, overflow = TextOverflow.Ellipsis,
                                        )
                                    }
                                }
                            },
                            onClick = {
                                picking = false
                                link.openTerminal(a.target)
                            },
                        )
                    }
                }
            }
            if (editor) {
                if (shownBuffer?.optBoolean("modified") == true) LineIcon(SaveIcon, "Save", ink) { link.askBuffers(save = true) }
                val hosts = link.editorHosts
                if (hosts.size > 1) {
                    val activeHost = target.host.ifEmpty { link.editorHost }.ifEmpty { hosts.first() }
                    Row(Modifier.padding(end = 4.dp), horizontalArrangement = Arrangement.spacedBy(4.dp), verticalAlignment = Alignment.CenterVertically) {
                        for (h in hosts) {
                            val chosen = h == activeHost
                            val chipShape = if (palette.console) androidx.compose.ui.graphics.RectangleShape else RoundedCornerShape(12.dp)
                            Box(
                                Modifier.clip(chipShape)
                                    .background(if (chosen) palette.accent.copy(alpha = 0.22f) else pillBg)
                                    .border(1.dp, if (chosen) palette.accent else rule, chipShape)
                                    .clickable { if (!chosen) link.switchEditorHost(h) }
                                    .padding(horizontal = 8.dp, vertical = 4.dp),
                                contentAlignment = Alignment.Center,
                            ) {
                                Text(h, color = if (chosen) ink else muted, fontSize = 12.sp, fontWeight = if (chosen) androidx.compose.ui.text.font.FontWeight.Bold else androidx.compose.ui.text.font.FontWeight.Normal, maxLines = 1)
                            }
                        }
                    }
                }
                // The step out: the buffer on show's file in Android Emacs, else the task it last opened, else Emacs itself.
                LineIcon(EmacsIcon, "Open in Emacs", ink) {
                    val file = shownBuffer?.optString("file").orEmpty()
                    val target = if (file.isNotEmpty()) "file:$file" else link.editorLink
                    (if (target.isNotEmpty()) Links.open(context, target) else Links.launch(context, "org.gnu.emacs"))?.let { note = it }
                }
            } else {
                // What the session said when its latest turn ended (the daemon reads it from its session file), whole
                // and without tool calls, onto the clipboard: easier on a phone than selecting it from the screen.
                if (landscape && onTask != null && shownTask.isNotEmpty() && link.task(shownTask) != null) {
                    TerminalTaskChip(palette) { view.hideKeyboard(); onTask(shownTask) }
                }
                val said = here?.worker?.optJSONObject("said")?.optString("text").orEmpty()
                if (said.isNotEmpty()) LineIcon(CopyIcon, "Copy the last reply", ink) {
                    context.getSystemService(android.content.ClipboardManager::class.java)?.setPrimaryClip(android.content.ClipData.newPlainText("last reply", said))
                    android.widget.Toast.makeText(context, "Copied the last reply", android.widget.Toast.LENGTH_SHORT).show()
                }
                // And heard, for when he is not looking at the phone.
                here?.worker?.let { worker -> aloud(link, target.key, said, worker.optString("agent"), worker.optString("rosterAgent")) }?.let {
                    val action = it.gesture.action
                    LineIcon(when (action) { "Pause" -> PauseIcon; "Stop" -> StopSquareIcon; else -> PlayIcon },
                        if (action == "Play") "Read the last reply aloud" else "$action reading", ink, it.press)
                }
                if (context is FrameActivity) {
                    LineIcon(HomeIcon, "Show in June", ink) { context.goHome(GoingHome(context.key, words = unsent)) }
                    LineIcon(CloseIcon, "Close window", ink) { context.finishAndRemoveTask() }
                }
                else TerminalWindowButton(target, state, ink)
                if (context !is FrameActivity && attached && !closing) LineIcon(TrashIcon, "Close terminal", palette.fail) { confirmClose = true }
            }
        }
        if (finding) {
            val field = remember { androidx.compose.ui.focus.FocusRequester() }
            fun close() { view.find("", 0); view.matching = false; finding = false; found = 0 to -1; focus.clearFocus(true) }
            DisposableEffect(Unit) { view.matching = true; onDispose { view.matching = false } }
            androidx.activity.compose.BackHandler { close() }
            LaunchedEffect(Unit) { field.requestFocus(); if (findText.isNotEmpty()) found = view.find(findText, 0) }
            Row(Modifier.fillMaxWidth().background(barBg).padding(start = 14.dp, end = 6.dp), verticalAlignment = Alignment.CenterVertically) {
                androidx.compose.foundation.text.BasicTextField(
                    findText,
                    { findText = it; found = view.find(it, 0) },
                    Modifier.weight(1f).focusRequester(field),
                    singleLine = true,
                    textStyle = androidx.compose.ui.text.TextStyle(color = ink, fontSize = 15.sp, fontFamily = FontFamily(androidx.compose.ui.text.font.Typeface(view.face))),
                    cursorBrush = androidx.compose.ui.graphics.SolidColor(ink),
                    keyboardOptions = androidx.compose.foundation.text.KeyboardOptions(imeAction = androidx.compose.ui.text.input.ImeAction.Search),
                    keyboardActions = androidx.compose.foundation.text.KeyboardActions(onSearch = { found = view.find(findText, 1) }),
                    decorationBox = { inner -> Box { if (findText.isEmpty()) Text("find", color = muted, fontSize = 15.sp); inner() } },
                )
                Text(
                    if (findText.isEmpty()) "" else if (found.first == 0) "no matches" else "${found.second + 1} of ${found.first}",
                    Modifier.padding(horizontal = 6.dp), color = muted, fontSize = 12.sp, maxLines = 1,
                )
                BarIcon(OlderIcon, "Older match", ink) { found = view.find(findText, 1) }
                BarIcon(NewerIcon, "Newer match", ink) { found = view.find(findText, -1) }
                BarIcon(CloseIcon, "Close find", muted) { close() }
            }
        }
        // The editor's buffers while its page is the one on show.
        if (editor) LaunchedEffect(active, link.buffersSupported) {
            while (active && link.buffersSupported) {
                link.askBuffers()
                kotlinx.coroutines.delay(3_000)
            }
        }
        // The sessions as clanker heads, latest first; the one on show is lit, and a tap switches to it. Under
        // them, the shown session's task strip raises its task in a sheet over the terminal (as the desktop's).
        val shown = heads.indexOfFirst { headIs(it, target) }
        val strip = bar?.heads ?: androidx.compose.foundation.lazy.rememberLazyListState()
        // The one on show stays in sight, however it was come to.
        LaunchedEffect(target, shown) {
            if (shown < 0) return@LaunchedEffect
            androidx.compose.runtime.snapshotFlow { strip.layoutInfo.visibleItemsInfo.isNotEmpty() }.first { it }
            val at = strip.layoutInfo.visibleItemsInfo.firstOrNull { it.index == shown }
            if (at == null || at.offset < 0 || at.offset + at.size > strip.layoutInfo.viewportEndOffset) strip.animateScrollToItem(maxOf(0, shown - 1))
        }
        if (!editor && !landscape && heads.isNotEmpty() && colours != null) TerminalHeads(link, target, heads, colours, palette, strip)
        if (!editor && !landscape && onTask != null && shownHead != null && shownTask.isNotEmpty() && link.task(shownTask) != null)
            TerminalTask(shownHead, palette) { view.hideKeyboard(); onTask(shownTask) }
        Box(Modifier.fillMaxWidth().heightIn(min = 1.dp, max = 1.dp).background(rule))
        // Files another app shared, waiting for Jon to send them here or switch first; and how sending is going.
        val shared = Drops.shared
        if (shared.isNotEmpty() || Drops.notice.isNotEmpty() || note.isNotEmpty()) Column(
            Modifier.fillMaxWidth().background(barBg).padding(horizontal = 10.dp, vertical = 4.dp),
        ) {
            if (shared.isNotEmpty()) Row(verticalAlignment = Alignment.CenterVertically) {
                Text(
                    "shared: " + shared.joinToString(", ") { it.name }, Modifier.weight(1f), color = ink, fontSize = 13.sp,
                    maxLines = 1, overflow = TextOverflow.Ellipsis,
                )
                Text("send here", Modifier.clickable { queue.addAll(shared); shared.clear() }.padding(6.dp), color = action, fontSize = 13.sp)
                Text("✕", Modifier.clickable { shared.clear() }.padding(6.dp), color = muted, fontSize = 13.sp)
            }
            val said = listOf(Drops.notice, note).filter { it.isNotEmpty() }.joinToString("; ")
            if (said.isNotEmpty()) Text(said, Modifier.clickable { Drops.notice = ""; note = "" }.padding(vertical = 2.dp), color = muted, fontSize = 12.sp, maxLines = 2, overflow = TextOverflow.Ellipsis)
        }
        // Keep the terminal sized for a one-line compose bar: when a long message wraps to 2..6 lines, the compose
        // bar expands upward over the bottom of the terminal instead of resizing the grid and forcing the agent to redraw.
        var oneLineBarPx by remember { mutableIntStateOf(0) }
        val oneLineBarDp = with(androidx.compose.ui.platform.LocalDensity.current) { oneLineBarPx.toDp() }
        var draft by if (context is FrameActivity) {
            androidx.compose.runtime.saveable.rememberSaveable(stateSaver = androidx.compose.ui.text.input.TextFieldValue.Saver) {
                mutableStateOf(androidx.compose.ui.text.input.TextFieldValue(""))
            }
        } else remember(target) {
            val saved = Terminals.drafts[target.key] ?: ""
            mutableStateOf(androidx.compose.ui.text.input.TextFieldValue(saved, androidx.compose.ui.text.TextRange(saved.length)))
        }
        if (context is FrameActivity) LaunchedEffect(draft.text) { unsent = draft.text }
        // Words begun in this session's own window come first.
        else LaunchedEffect(Moves.home) {
            val home = Moves.home?.takeIf { it.key == target.key } ?: return@LaunchedEffect
            Moves.home = null
            if (home.words.isBlank()) return@LaunchedEffect
            val words = if (draft.text.isBlank()) home.words else home.words + "\n\n" + draft.text
            draft = androidx.compose.ui.text.input.TextFieldValue(words, androidx.compose.ui.text.TextRange(words.length))
            Terminals.drafts[target.key] = words
        }
        // Track gallery images quick-attached during this turn so repeated taps attach 1st, 2nd, 3rd newest.
        val recentAttached = remember(target) { mutableSetOf<Long>() }
        val agentName = (here?.name?.takeIf { it.isNotBlank() }
            ?: (state as? TerminalStream.State.Attached)?.agent?.takeIf { it.isNotBlank() }
            ?: "agent").lowercase()
        // Handed to the shared capsule when there is one; drawn here, under the terminal, when not.
        // A sideways swipe on it goes through the sessions as the heads line up, round and round as the desktop's [ and ].
        val swipe = bar?.swipe ?: rememberBarSwipe()
        val dictation = rememberAside(context, target.key)
        // What to say to the agent next, when the pencil asks.
        val prompts = remember(target.key) { Prompts(link::suggest) { link.toast("no suggestions just now") } }
        val heard = here?.worker?.let { "${it.optString("session")}|${it.optJSONObject("said")?.optLong("at") ?: 0}" }.orEmpty()
        LaunchedEffect(prompts, heard) { prompts.about(heard) }
        val compose: @Composable (Modifier, Boolean) -> Unit = { mod, framed ->
            ComposeBar(
                value = draft,
                onValueChange = { draft = it; if (context !is FrameActivity) Terminals.drafts[target.key] = it.text },
                placeholder = "to $agentName...",
                palette = palette,
                canSend = draft.text.isNotBlank() && attached,
                onSend = {
                    prompts.drop()
                    view.send(draft.text.trimEnd())
                    draft = androidx.compose.ui.text.input.TextFieldValue("")
                    if (context !is FrameActivity) Terminals.drafts.remove(target.key)
                    recentAttached.clear()
                },
                onRecentImage = {
                    val next = RecentGallery.nextImage(context, recentAttached)
                    if (next == null) note = "no more recent images"
                    else {
                        recentAttached.add(next.id)
                        take { Drops.read(context, listOf(next.uri)) }
                    }
                },
                modifier = mod.barSwipe(swipe, draft.text.isEmpty(), { heads.size > 1 }) { way ->
                    val from = if (shown < 0 && way > 0) -1 else maxOf(0, shown)
                    link.openTerminal(headTarget(heads[(from + way + heads.size) % heads.size]), asked = false)
                },
                framed = framed,
                onFocusChange = { composing = it },
                // What the session will likely hear next, while it rests (src/suggest.ts): sent as it is, or edited.
                suggestion = if (editor || back || here?.worker?.optString("status") == "working") "" else here?.worker?.optString("suggestion").orEmpty(),
                offers = if (editor || back || here?.worker?.optString("status") == "working") emptyList() else here?.worker?.optJSONArray("suggestions").strings(),
                prompts = prompts.takeIf { !editor && !back && attached && here?.worker != null && link.suggestsSessions && link.status is LinkStatus.Linked },
                onPrompt = { here?.worker?.let { w -> prompts.ask(w.optJSONArray("suggestions").strings().ifEmpty { listOf(w.optString("suggestion")).filter { it.isNotEmpty() } }, to = sessionAsk(target.host, target.terminal)) } },
                dictating = dictation?.takeIf { here?.worker != null || it.stage != Dictating.Stage.Idle },
                onRecord = {
                    here?.worker?.let { to -> dictation?.start { words, done -> ClankerWords.say(context, to.optString("host"), to.optString("terminal"), to.optString("agent"), words) { why -> done(why?.let(::IllegalStateException)) } } }
                },
                onSendSuggestion = if (attached) { text ->
                    prompts.drop()
                    view.send(text)
                    draft = androidx.compose.ui.text.input.TextFieldValue("")
                    if (context !is FrameActivity) Terminals.drafts.remove(target.key)
                    recentAttached.clear()
                } else null,
            ) { dismiss ->
                DropdownMenuItem(text = { Text("camera") }, onClick = { dismiss(); pickers.camera() })
                DropdownMenuItem(text = { Text("photos") }, onClick = { dismiss(); pickers.photos() })
                DropdownMenuItem(text = { Text("files") }, onClick = { dismiss(); pickers.files() })
            }
        }
        // The editor's toolbar where the others have their compose bar (Jon, 2026-12-10), as the desktop's EditorBar.qml.
        val tools: @Composable (Modifier) -> Unit = { mod ->
            EditorTools(view, ink, palette.busy, ctrl, alt, setCtrl, setAlt, { link.askBuffers(command = it) }, mod.barSwipe(swipe, true, { true }) { way ->
                setCtrl(false); setAlt(false)
                link.askBuffers(command = if (way > 0) "next" else "previous")
            })
        }
        if (bar != null) {
            // One lambda per target for the capsule, reading the latest bar through state, so handing it over never
            // recomposes this page.
            val latest by androidx.compose.runtime.rememberUpdatedState(compose)
            val latestTools by androidx.compose.runtime.rememberUpdatedState(tools)
            val handed: @Composable (Modifier) -> Unit = remember(target, editor) { if (editor) { mod -> latestTools(mod) } else { mod -> latest(mod, false) } }
            androidx.compose.runtime.DisposableEffect(bar, handed) {
                bar.content = handed
                onDispose { if (bar.content === handed) bar.content = null }
            }
        }
        Box(Modifier.weight(1f).fillMaxWidth()) {
            // The editor has no compose bar (Jon, 2026-12-10: "to emacs" was no use there), but its toolbar in that place.
            Box(Modifier.fillMaxSize().padding(bottom = (if (bar != null) TerminalBar.ONE_LINE else if (editor) 46.dp else oneLineBarDp) + saidDp)) {
                AndroidView({ view }, Modifier.fillMaxSize().clipToBounds())
                zoomingSp?.let { sp ->
                    Text(
                        "%.1f sp".format(sp),
                        Modifier.align(Alignment.TopCenter).padding(top = 12.dp)
                            .background(barBg.copy(alpha = 0.92f), RoundedCornerShape(8.dp))
                            .border(1.dp, rule, RoundedCornerShape(8.dp))
                            .padding(horizontal = 10.dp, vertical = 4.dp),
                        color = ink, fontSize = 12.sp, fontFamily = FontFamily.Monospace,
                    )
                }
                val s = state
                if (s !is TerminalStream.State.Attached) TerminalStopped(s, target, palette, Modifier.align(Alignment.Center)) { stream.start(asked = true) }
            }
            TerminalFoot(bar != null, rule, said = {
                if (showSaid) androidx.compose.runtime.CompositionLocalProvider(LocalTaskMedia provides media) {
                    Row(
                        Modifier.fillMaxWidth().background(barBg).onSizeChanged { saidPx = it.height }.padding(start = 10.dp, top = 6.dp, bottom = 4.dp),
                        verticalAlignment = Alignment.Top,
                    ) {
                        MediaThumbs(saidMedia?.optJSONArray("refs")?.objects().orEmpty(), Modifier.weight(1f), compact = true)
                        Text("✕", Modifier.clickable { putAwayMedia[target.key] = saidKey }.padding(horizontal = 12.dp, vertical = 6.dp), color = muted, fontSize = 15.sp)
                    }
                }
            }) {
                // Without a shared capsule, the Muse-style rounded compose bar sits here: plus and quick recent
                // screenshot on the left, a newline-capable field ("to <name>..."), and a circular send on the right.
                if (editor) tools(Modifier.background(barBg))
                else Box(
                    Modifier.fillMaxWidth().background(barBg).onSizeChanged { size ->
                        if (draft.text.isEmpty() || oneLineBarPx == 0 || size.height < oneLineBarPx) oneLineBarPx = size.height
                    }.padding(horizontal = 8.dp, vertical = 6.dp),
                ) { compose(Modifier, true) }
            }
        }
    }
    viewing?.let { (set, at) -> MediaOverlay(set, at, media?.attachments) { viewing = null } }
    if (confirmClose) {
        val busy = here?.status == "working" || here?.worker?.optString("task")?.isNotEmpty() == true
        val label = here?.let { "${it.name} (${it.detail})" } ?: target.key.removePrefix("herdr:")
        androidx.compose.material3.AlertDialog(
            onDismissRequest = { confirmClose = false },
            title = { Text("Close terminal?") },
            text = {
                Text(
                    if (busy) "$label is ${if (here?.status == "working") "currently working" else "linked to a task"}. Closing ends its terminal without changing the task's state."
                    else "End the terminal program and remove $label from Herdr?",
                )
            },
            dismissButton = { androidx.compose.material3.TextButton(onClick = { confirmClose = false }) { Text("Cancel") } },
            confirmButton = {
                androidx.compose.material3.TextButton(
                    onClick = {
                        confirmClose = false
                        closing = true
                        note = "closing pane…"
                        val next = agents.firstOrNull { !it.matches(target) }?.target
                        stream.kill { err ->
                            closing = false
                            if (err != null) {
                                note = "close failed: $err"
                            } else {
                                if (context !is FrameActivity) Terminals.drafts.remove(target.key)
                                if (editor) { link.editorClosed(); link.leaveTerminal() }
                                else if (next != null) link.openTerminal(next, asked = false)
                                else {
                                    Terminals.clearLast(context)
                                    link.terminal = null
                                    link.wantBoards()
                                }
                            }
                        }
                    },
                ) { Text("Close terminal", color = palette.fail) }
            },
        )
    }
    // Over the page itself rather than in a window of its own, so it grows with the page as the keyboard goes down.
    copying?.let { text ->
        androidx.activity.compose.BackHandler { copying = null }
        CopySheet(
            text, view, palette, termBg, termFg, action, Modifier.matchParentSize(),
            canKill = context !is FrameActivity && attached && !closing,
            onKill = { copying = null; confirmClose = true },
            onFind = { copying = null; finding = true },
            close = { copying = null },
            paste = { view.paste(it); copying = null },
            pasteFile = { uri -> take { Drops.read(context, listOf(uri)) }; copying = null },
            resetZoom = { view.setFontSize(TerminalView.DEFAULT_SP); copying = null },
        )
    }
    }
}

/** The session whose tab was last on show: each session has a page of its own, and the heads turn from how they stood on the last one. */
private var lastTab = ""

/** The sessions as clanker heads, latest first, the TARGET's lit. Pieces of TerminalPage, apart as TerminalFoot is. */
@Composable
private fun TerminalHeads(link: Link, target: TerminalTarget, heads: List<JSONObject>, colours: Colours, palette: Style.Palette, strip: androidx.compose.foundation.lazy.LazyListState) {
    var before by remember { mutableStateOf(lastTab) }
    // Only as the page opens: a head scrolled back into view later stands as it is.
    LaunchedEffect(target) { lastTab = target.key; kotlinx.coroutines.delay(700); before = "" }
    androidx.compose.foundation.lazy.LazyRow(
        Modifier.fillMaxWidth().background(palette.page).padding(vertical = 4.dp), state = strip,
        contentPadding = androidx.compose.foundation.layout.PaddingValues(horizontal = 10.dp),
        horizontalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        items(heads.size, key = { i -> headTarget(heads[i]).key }) { i ->
            val h = heads[i]
            val chosen = headIs(h, target)
            val pill = if (palette.console) androidx.compose.ui.graphics.RectangleShape else RoundedCornerShape(17.dp)
            Row(
                Modifier.heightIn(min = 36.dp).clip(pill).background(if (chosen) palette.pill else Color.Transparent)
                    .border(1.dp, if (chosen) palette.rule else Color.Transparent, pill)
                    .clickable { if (!chosen) link.openTerminal(headTarget(h)) }.padding(horizontal = 8.dp),
                verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(7.dp),
            ) {
                val mark = h.optString("mark")
                Clanker(h.optString("harness"), colours, 24, mark, if (mark == "?") palette.accent else palette.tone("TODO"), claws = false, mood = h.optString("mood"), chosen = chosen, before = if (before.isEmpty()) chosen else headTarget(h).key == before)
                Text(h.optString("name"), color = if (chosen) palette.pageInk else palette.muted, fontSize = 12.sp, fontFamily = FontFamily.Monospace, fontWeight = if (chosen) androidx.compose.ui.text.font.FontWeight.Bold else null, maxLines = 1)
            }
        }
    }
}

/** The shown session's task: a tap raises it in a sheet over the terminal. */
@Composable
private fun TerminalTask(head: JSONObject, palette: Style.Palette, open: () -> Unit) {
    Row(
        Modifier.fillMaxWidth().background(palette.page).padding(horizontal = 10.dp).padding(bottom = 4.dp).clip(RoundedCornerShape(if (palette.console) 0.dp else 6.dp))
            .background(palette.pill.copy(alpha = 0.6f)).clickable(onClick = open).heightIn(min = 36.dp).padding(horizontal = 8.dp),
        verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        StateKey(head.optString("state"), 18.dp, working = head.optString("status") == "working")
        val project = head.optString("project")
        // A long project name is cut, so it never takes the title's room or squeezes "task ›" to a letter a line.
        if (project.isNotEmpty()) Text(project, Modifier.widthIn(max = 120.dp), color = palette.muted, fontSize = 12.sp, fontFamily = FontFamily.Monospace, maxLines = 1, overflow = TextOverflow.Ellipsis)
        Text(head.optString("taskTitle"), Modifier.weight(1f), color = palette.pageInk, fontSize = 13.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
        Text("task ›", color = palette.accent, fontSize = 12.sp, fontFamily = FontFamily.Monospace, fontWeight = androidx.compose.ui.text.font.FontWeight.Bold, maxLines = 1, softWrap = false)
    }
}

/** Why there is no live terminal, and how to have it again. */
@Composable
private fun TerminalStopped(s: TerminalStream.State, target: TerminalTarget, palette: Style.Palette, modifier: Modifier, again: () -> Unit) {
    val context = LocalContext.current
    Column(
        modifier.padding(24.dp)
            .background(palette.page.copy(alpha = 0.94f), RoundedCornerShape(10.dp))
            .border(1.dp, palette.rule, RoundedCornerShape(10.dp))
            .padding(16.dp),
        horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        Text(
            when (s) {
                is TerminalStream.State.Connecting -> if (s.reopening) "Reopening the session…" else "Attaching…"
                is TerminalStream.State.Dropped -> "Reconnecting: ${s.reason}"
                is TerminalStream.State.Closed -> s.reason
                else -> ""
            },
            color = palette.pageInk, fontSize = 14.sp,
        )
        // A session that has ended starts again here. Termux is left for when June cannot.
        if (s is TerminalStream.State.Closed) Text(
            if (target.link.isNotEmpty()) "reopen" else "try again", Modifier.clickable(onClick = again).padding(6.dp), color = palette.action, fontSize = 14.sp,
        )
        if (s is TerminalStream.State.Closed && target.link.isNotEmpty()) Text(
            "open in Termux", Modifier.clickable { Links.termux(context, target.link) }.padding(6.dp), color = palette.action, fontSize = 14.sp,
        )
    }
}

/**
 * What sits over the terminal's foot: SAID, a hairline, and the page's OWN bar unless a SHARED capsule draws it. Apart
 * from TerminalPage because R8 compiled these checks inside that very large function into code Android refuses to load.
 */
@Composable
private fun androidx.compose.foundation.layout.BoxScope.TerminalFoot(shared: Boolean, rule: Color, said: @Composable () -> Unit, own: @Composable () -> Unit) {
    // Above the shared capsule's line when it draws the compose bar.
    Column(Modifier.align(Alignment.BottomCenter).fillMaxWidth().padding(bottom = if (shared) TerminalBar.ONE_LINE else 0.dp)) {
        said()
        // Subtle top hairline so the compose bar separates cleanly from the dark terminal behind it.
        Box(Modifier.fillMaxWidth().heightIn(min = 1.dp, max = 1.dp).background(rule))
        if (!shared) own()
    }
}

@Composable
private fun TerminalWindowButton(target: TerminalTarget, state: TerminalStream.State, ink: Color) {
    val session = state as? TerminalStream.State.Attached
    val key = target.link.ifEmpty {
        if (session == null || session.session.isEmpty()) return
        "herdr:${session.host}/${session.agent}:${session.session}"
    }
    WindowButton(key, ink)
}

/** A control of the terminal's top line, as large to the finger as a sheet's (TaskbarButton). */
@Composable
private fun LineIcon(icon: androidx.compose.ui.graphics.vector.ImageVector, label: String, tint: Color, onClick: () -> Unit) =
    androidx.compose.material3.IconButton(onClick, Modifier.size(48.dp)) { androidx.compose.material3.Icon(icon, label, Modifier.size(20.dp), tint = tint) }

@Composable
private fun BarIcon(icon: androidx.compose.ui.graphics.vector.ImageVector, label: String, tint: Color, fill: Color? = null, onClick: () -> Unit) {
    Box(
        Modifier.size(36.dp).then(if (fill != null) Modifier.background(fill, CircleShape) else Modifier).clickable(onClick = onClick),
        contentAlignment = Alignment.Center,
    ) { androidx.compose.material3.Icon(icon, label, Modifier.size(20.dp), tint = tint) }
}

/**
 * The terminal's text with its history, to select with Android's own handles: over the whole page, in the terminal's face at
 * its size, cell width and line height, so each line sits as it did on the terminal.
 */
@Composable
private fun CopySheet(
    text: String,
    view: TerminalView,
    palette: Style.Palette,
    termBg: Color,
    termFg: Color,
    action: Color,
    modifier: Modifier,
    canKill: Boolean,
    onKill: () -> Unit,
    onFind: () -> Unit,
    close: () -> Unit,
    paste: (String) -> Unit,
    pasteFile: (android.net.Uri) -> Unit,
    resetZoom: () -> Unit,
) {
    val context = LocalContext.current
    val density = androidx.compose.ui.platform.LocalDensity.current
    val clipboard = context.getSystemService(android.content.ClipboardManager::class.java)
    val scroll = androidx.compose.foundation.rememberScrollState()
    val style = remember(view, view.textSize, termFg) {
        val advance = android.graphics.Paint().apply { typeface = view.face; textSize = view.textSize }.measureText("M")
        with(density) {
            androidx.compose.ui.text.TextStyle(
                color = termFg,
                fontFamily = FontFamily(androidx.compose.ui.text.font.Typeface(view.face)),
                fontSize = view.textSize.toSp(),
                lineHeight = view.cellHeight.toFloat().toSp(),
                letterSpacing = (view.cellWidth - advance).toSp(),
                lineHeightStyle = androidx.compose.ui.text.style.LineHeightStyle(
                    androidx.compose.ui.text.style.LineHeightStyle.Alignment.Center, androidx.compose.ui.text.style.LineHeightStyle.Trim.None,
                ),
            )
        }
    }
    // Half a cell spare, so rounding never wraps a line that filled the terminal.
    val width = with(density) { (view.cols.coerceAtLeast(1) * view.cellWidth + view.cellWidth / 2).toDp() }
    val muted = palette.muted
    run {
        Column(modifier.background(termBg).pointerInput(Unit) { awaitPointerEventScope { while (true) awaitPointerEvent() } }) {
            Row(Modifier.fillMaxWidth().background(palette.page).padding(horizontal = 10.dp, vertical = 4.dp), horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.CenterVertically) {
                Text("Select to copy", Modifier.weight(1f), color = muted, fontSize = 13.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
                if (canKill) {
                    BarIcon(TrashIcon, "Close terminal", palette.fail) { onKill() }
                    androidx.compose.foundation.layout.Spacer(Modifier.width(10.dp))
                }
                if (kotlin.math.abs(view.fontSp - TerminalView.DEFAULT_SP) > 0.3f) BarIcon(ResetZoomIcon, "Reset zoom", action) { resetZoom() }
                BarIcon(FindIcon, "Find", action) { onFind() }
                val item = clipboard?.primaryClip?.takeIf { it.itemCount > 0 }?.getItemAt(0)
                // A copied image or file goes to the agent as a file; anything else pastes as text.
                val uri = item?.uri?.takeIf { it.scheme == "content" }
                val clip = if (uri == null) item?.coerceToText(context)?.toString() else null
                if (uri != null) BarIcon(AttachIcon, "Paste file", action) { pasteFile(uri) }
                else if (!clip.isNullOrEmpty()) BarIcon(PasteIcon, "Paste", action) { paste(clip) }
                BarIcon(CopyIcon, "Copy all", action) { clipboard?.setPrimaryClip(android.content.ClipData.newPlainText("terminal", text)); close() }
                BarIcon(CloseIcon, "Close", muted) { close() }
            }
            Box(Modifier.fillMaxWidth().heightIn(min = 1.dp, max = 1.dp).background(palette.rule))
            // Scrolled from the bottom, so the latest lines stay in view whatever the sheet's height.
            Box(Modifier.weight(1f).fillMaxWidth().verticalScroll(scroll, reverseScrolling = true), contentAlignment = Alignment.TopCenter) {
                androidx.compose.foundation.text.selection.SelectionContainer {
                    Text(text, Modifier.width(width), style = style)
                }
            }
        }
    }
}

/**
 * The editor's toolbar, Jon's own Emacs toolbar (suderman-toolbar.el) with its icons: sticky Ctrl and Meta, the previous
 * and next buffer, IBuffer, Dirvish, isearch, Meow's keypad, Tab and Esc. Keys go to Emacs through the
 * terminal; the buffer commands run in June's terminal frame by name (june-terminal-commands).
 */
@Composable
private fun TerminalTaskChip(palette: Style.Palette, onClick: () -> Unit) {
    val shape = RoundedCornerShape(if (palette.console) 0.dp else 10.dp)
    Box(
        Modifier.padding(end = 4.dp).clip(shape)
            .background(palette.pill, shape)
            .border(1.dp, palette.rule, shape)
            .clickable(onClickLabel = "Open task", onClick = onClick)
            .padding(horizontal = 8.dp, vertical = 4.dp),
        contentAlignment = Alignment.Center,
    ) {
        Text("task ›", color = palette.accent, fontSize = 12.sp, fontWeight = androidx.compose.ui.text.font.FontWeight.Bold, maxLines = 1)
    }
}

@Composable
private fun EditorTools(
    view: TerminalView, ink: Color, lit: Color, ctrl: Boolean, alt: Boolean,
    setCtrl: (Boolean) -> Unit, setAlt: (Boolean) -> Unit, command: (String) -> Unit, modifier: Modifier,
) {
    val barHeight = if (LocalLandscape.current) 40.dp else 46.dp
    // One group in the middle, spaced as the task sheet's desk bar is (TaskSheet.kt DeskTools).
    Row(modifier.fillMaxWidth().heightIn(min = barHeight).padding(horizontal = 4.dp), horizontalArrangement = Arrangement.Center, verticalAlignment = Alignment.CenterVertically) {
        @Composable
        fun tool(icon: androidx.compose.ui.graphics.vector.ImageVector, label: String, on: Boolean = false, act: () -> Unit) = Box(
            Modifier.weight(1f, fill = false).width(62.dp).heightIn(min = barHeight).clickable(onClick = act), contentAlignment = Alignment.Center,
        ) {
            Box(Modifier.size(34.dp).then(if (on) Modifier.background(lit.copy(alpha = 0.28f), CircleShape) else Modifier), contentAlignment = Alignment.Center) {
                androidx.compose.material3.Icon(icon, label, Modifier.size(21.dp), tint = if (on) lit else ink)
            }
        }
        tool(ToolControl, "Ctrl", ctrl) { setCtrl(!ctrl) }
        tool(ToolMeta, "Meta", alt) { setAlt(!alt) }
        tool(ToolPrevious, "Previous buffer") { setCtrl(false); setAlt(false); command("previous") }
        tool(ToolNext, "Next buffer") { setCtrl(false); setAlt(false); command("next") }
        tool(ToolBuffers, "IBuffer") { setCtrl(false); setAlt(false); command("buffers") }
        tool(ToolFiles, "Dirvish") { setCtrl(false); setAlt(false); command("files") }
        // Escape sequences June's terminal Emacs decodes to its keypad and search (june--terminal-tool-keys), which
        // must run from its own command loop.
        tool(ToolSearch, "Search the buffer") { setCtrl(false); setAlt(false); view.onInput("\u001b[9002~".toByteArray(), false) }
        tool(ToolKeypad, "Meow keypad") { setCtrl(false); setAlt(false); view.onInput("\u001b[9001~".toByteArray(), false) }
        tool(ToolTab, "Tab") { view.press(64, 0) }
        tool(ToolEscape, "Esc") { view.press(120, 0) }
    }
}

/** Jon's toolbar icons (his Emacs config's assets/toolbar), stroked at 2 with round ends as they are there. */
internal fun strokeIcon(name: String, path: String) = androidx.compose.ui.graphics.vector.ImageVector.Builder(name, 24.dp, 24.dp, 24f, 24f)
    .addPath(
        androidx.compose.ui.graphics.vector.PathParser().parsePathString(path).toNodes(),
        stroke = androidx.compose.ui.graphics.SolidColor(Color.White), strokeLineWidth = 2f,
        strokeLineCap = androidx.compose.ui.graphics.StrokeCap.Round, strokeLineJoin = androidx.compose.ui.graphics.StrokeJoin.Round,
    )
    .build()
private val ToolControl by lazy { strokeIcon("Control", "M18 12a6 6 0 1 1-12 0a6 6 0 1 1 12 0M12 3v3M12 18v3M3 12h3M18 12h3M5.6 5.6l2.1 2.1M16.3 16.3l2.1 2.1M18.4 5.6l-2.1 2.1M7.7 16.3l-2.1 2.1") }
private val ToolMeta by lazy { strokeIcon("Meta", "M12 2.5 21.5 12 12 21.5 2.5 12ZM12 12h.01") }
internal val ToolPrevious by lazy { strokeIcon("Previous", "M20 12H4M11 5l-7 7 7 7") }
internal val ToolNext by lazy { strokeIcon("Next", "M4 12h16M13 5l7 7-7 7") }
private val ToolBuffers by lazy { strokeIcon("Buffers", "M10 8h9a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2h-9a2 2 0 0 1-2-2v-9a2 2 0 0 1 2-2ZM16 8V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h3") }
private val ToolFiles by lazy { strokeIcon("Files", "M2.5 6a2 2 0 0 1 2-2h4.5l2.5 3h8a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2h-15a2 2 0 0 1-2-2Z") }
private val ToolSearch by lazy { strokeIcon("Search", "M17.5 10.5a7 7 0 1 1-14 0a7 7 0 1 1 14 0M15.5 15.5l5.5 5.5") }
private val ToolKeypad by lazy { strokeIcon("Keypad", "M4.5 3h4A1.5 1.5 0 0 1 10 4.5v4A1.5 1.5 0 0 1 8.5 10h-4A1.5 1.5 0 0 1 3 8.5v-4A1.5 1.5 0 0 1 4.5 3ZM15.5 3h4A1.5 1.5 0 0 1 21 4.5v4a1.5 1.5 0 0 1-1.5 1.5h-4A1.5 1.5 0 0 1 14 8.5v-4A1.5 1.5 0 0 1 15.5 3ZM4.5 14h4a1.5 1.5 0 0 1 1.5 1.5v4A1.5 1.5 0 0 1 8.5 21h-4A1.5 1.5 0 0 1 3 19.5v-4A1.5 1.5 0 0 1 4.5 14ZM15.5 14h4a1.5 1.5 0 0 1 1.5 1.5v4a1.5 1.5 0 0 1-1.5 1.5h-4a1.5 1.5 0 0 1-1.5-1.5v-4a1.5 1.5 0 0 1 1.5-1.5Z") }
private val ToolTab by lazy { strokeIcon("Tab", "M5 6l6 6-6 6M18 5v14") }
private val ToolEscape by lazy { strokeIcon("Escape", "M4 12a8 8 0 1 0 8-8M10.5 10.5 3.5 3.5M3.5 8.5v-5h5") }

private fun statusColour(status: String, state: TerminalStream.State?, palette: Style.Palette): Color = when {
    state is TerminalStream.State.Closed -> palette.muted
    state is TerminalStream.State.Dropped || state is TerminalStream.State.Connecting -> palette.busy
    status == "working" -> palette.tone("WORK")
    status == "blocked" -> palette.fail
    status == "done" -> palette.ok
    status == "idle" -> palette.muted
    else -> palette.muted
}

private fun iconOf(name: String, path: String) = androidx.compose.ui.graphics.vector.ImageVector.Builder(name, 24.dp, 24.dp, 24f, 24f)
    .addPath(androidx.compose.ui.graphics.vector.PathParser().parsePathString(path).toNodes(), fill = androidx.compose.ui.graphics.SolidColor(Color.White))
    .build()

/** A paperclip, as Material's Attach File icon draws it. */
private val AttachIcon by lazy { iconOf("Attach", "M16.5 6v11.5c0 2.21-1.79 4-4 4s-4-1.79-4-4V5c0-1.38 1.12-2.5 2.5-2.5s2.5 1.12 2.5 2.5v10.5c0 .55-.45 1-1 1s-1-.45-1-1V6H10v9.5c0 1.38 1.12 2.5 2.5 2.5s2.5-1.12 2.5-2.5V5c0-2.21-1.79-4-4-4S7 2.79 7 5v12.5c0 3.04 2.46 5.5 5.5 5.5s5.5-2.46 5.5-5.5V6h-1.5z") }

/** Outline trash can for closing (killing and removing) a pane, from the line or the copy sheet. */
private val TrashIcon by lazy { iconOf("ClosePane", "M6 19c0 1.1.9 2 2 2h8c1.1 0 2-.9 2-2V7H6v12zM8 9h8v10H8V9zm7.5-5l-1-1h-5l-1 1H5v2h14V4h-3.5z") }

/** Out to a window of June's own, on every header that has one; and the step out to Emacs, its E in a disc. */
internal val WindowIcon by lazy { strokeIcon("Window", "M6 18L18 6M8.5 6H18v9.5") }
internal val HomeIcon by lazy { strokeIcon("Home", "M18 6L6 18M6 8.5V18h9.5") }
private val EmacsIcon by lazy { strokeIcon("Emacs", "M12 3a9 9 0 1 0 0 18a9 9 0 1 0 0-18M15.2 7.6c-2.6-.9-5.9-.2-5.9 1.8c0 1.8 2.2 2.2 3.9 2.2c-2.3 0-4.9.7-4.9 2.7c0 2.5 4 2.9 7.3 1.9") }

/** Material's Save: the editor's buffer on show, when it has unsaved changes. */
private val SaveIcon by lazy { iconOf("Save", "M17 3H5c-1.11 0-2 .9-2 2v14c0 1.1.89 2 2 2h14c1.1 0 2-.9 2-2V7l-4-4zm-5 16c-1.66 0-3-1.34-3-3s1.34-3 3-3 3 1.34 3 3-1.34 3-3 3zm3-10H5V5h10v4z") }

/** Clipboard icon for pasting text into the terminal. */
private val PasteIcon by lazy { iconOf("Paste", "M19 2h-4.18C14.4.84 13.3 0 12 0c-1.3 0-2.4.84-2.82 2H5c-1.1 0-2 .9-2 2v16c0 1.1.9 2 2 2h14c1.1 0 2-.9 2-2V4c0-1.1-.9-2-2-2zm-7 0c.55 0 1 .45 1 1s-.45 1-1 1-1-.45-1-1 .45-1 1-1zm7 18H5V4h2v3h10V4h2v16z") }

/** Double-sheet icon for copying the terminal's text. */
internal val CopyIcon by lazy { iconOf("CopyAll", "M16 1H4c-1.1 0-2 .9-2 2v14h2V3h12V1zm3 4H8c-1.1 0-2 .9-2 2v14c0 1.1.9 2 2 2h11c1.1 0 2-.9 2-2V7c0-1.1-.9-2-2-2zm0 16H8V7h11v14z") }

/** Frame-fit icon for resetting pinch-to-zoom font size back to default. */
private val ResetZoomIcon by lazy { iconOf("ResetZoom", "M17 4h3c1.1 0 2 .9 2 2v2h-2V6h-3V4zM4 8V6h3V4H4c-1.1 0-2 .9-2 2v2h2zm16 8v2h-3v2h3c1.1 0 2-.9 2-2v-2h-2zM7 18H4v-2H2v2c0 1.1.9 2 2 2h3v-2zM18 8H6v8h12V8z") }

/** Magnifier for finding in the terminal's output, and chevrons for its older and newer match. */
private val FindIcon by lazy { iconOf("Find", "M15.5 14h-.79l-.28-.27A6.47 6.47 0 0 0 16 9.5 6.5 6.5 0 1 0 9.5 16c1.61 0 3.09-.59 4.23-1.57l.27.28v.79l5 4.99L20.49 19l-4.99-5zm-6 0C7.01 14 5 11.99 5 9.5S7.01 5 9.5 5 14 7.01 14 9.5 11.99 14 9.5 14z") }
private val OlderIcon by lazy { iconOf("Older", "M7.41 15.41L12 10.83l4.59 4.58L18 14l-6-6-6 6z") }
private val NewerIcon by lazy { iconOf("Newer", "M7.41 8.59L12 13.17l4.59-4.58L18 10l-6 6-6-6z") }

/** June's one ×: a sheet, a window, a preview, the copy sheet and the find bar. */
internal val CloseIcon by lazy { strokeIcon("Close", "M6 6l12 12M18 6L6 18") }

private class TerminalPickers(val camera: () -> Unit, val photos: () -> Unit, val files: () -> Unit)

@Composable
private fun rememberTerminalPickers(
    context: android.content.Context,
    take: (() -> Pair<List<Drop>, List<String>>) -> Unit,
): TerminalPickers {
    val camera = androidx.activity.compose.rememberLauncherForActivityResult(androidx.activity.result.contract.ActivityResultContracts.TakePicture()) { taken ->
        if (taken) take { Drops.readPhoto(AttachActivity.photoFile(context)) }
    }
    val photos = androidx.activity.compose.rememberLauncherForActivityResult(androidx.activity.result.contract.ActivityResultContracts.PickMultipleVisualMedia(10)) { uris ->
        if (uris.isNotEmpty()) take { Drops.read(context, uris) }
    }
    val files = androidx.activity.compose.rememberLauncherForActivityResult(androidx.activity.result.contract.ActivityResultContracts.OpenMultipleDocuments()) { uris ->
        if (uris.isNotEmpty()) take { Drops.read(context, uris) }
    }
    return TerminalPickers(
        camera = { camera.launch(AttachActivity.photoUri(context)) },
        photos = { photos.launch(androidx.activity.result.PickVisualMediaRequest(androidx.activity.result.contract.ActivityResultContracts.PickVisualMedia.ImageOnly)) },
        files = { files.launch(arrayOf("*/*")) },
    )
}
