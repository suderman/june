package net.suderman.june

import android.app.ActivityManager
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Paint
import android.net.Uri
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.BackHandler
import androidx.activity.compose.setContent
import androidx.compose.foundation.background
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.layout.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.unit.dp
import org.json.JSONArray
import org.json.JSONObject

// Only a document's component and data identify it to Android. Strip Herdr's volatile location hint.
internal fun frameIdentity(key: String): String? = when {
    key.matches(Regex("id:[A-Za-z0-9-]+")) -> key
    TerminalTarget.of(key) != null -> key.substringBefore('@')
    else -> null
}

/** What goes along between June and a window of its own: the task (its VIEW and DOCS) or session KEY, with unsent WORDS and FILES, or MEDIA. */
internal class GoingHome(
    val key: String, val view: String = "", val docs: String = "", val words: String = "", val files: List<Attachment> = emptyList(), val media: MediaWindow? = null,
)

/** Kept in this process, as the files are pictures in memory: what goes out, by task, and what last came home. */
internal object Moves {
    val out = mutableStateMapOf<String, GoingHome>()
    var home by mutableStateOf<GoingHome?>(null)
}

/** The same view for another window, its clip stopped here. */
internal fun MediaWindow.moved() = MediaWindow(set, at).also { it.page = page; it.asSource = asSource; it.playing = playing.take() }

/** KEY's arrow. On a sheet (PULL) it moves the task out, LEAVING first; a terminal's page has nothing to close, and stays. */
@Composable
internal fun WindowButton(key: String, terminalInk: Color? = null, view: String = "task", docs: String = "", pull: SheetPull? = null, leaving: () -> Unit = {}) {
    val context = LocalContext.current
    if (context is FrameActivity) return
    val target = frameIdentity(key) ?: return
    val label = if (terminalInk == null) "Move to its own window" else "Open in new window or switch to it"
    val open = open@{
        val owner = ReadCache.stamp(context)?.session?.key ?: return@open
        val uri = Uri.Builder().scheme("june-frame").authority("view").appendPath(owner).appendPath(target).build()
        val intent = Intent(context, FrameActivity::class.java).setData(uri).putExtra("view", view).putExtra("docs", docs).addFlags(Intent.FLAG_ACTIVITY_NEW_DOCUMENT)
        leaving()
        // Bringing a live document forward preserves its pickers, selection and scroll position.
        val tasks = context.getSystemService(ActivityManager::class.java).appTasks
        val existing = tasks.firstOrNull { task ->
            runCatching { task.taskInfo?.baseIntent?.data == uri }.getOrDefault(false)
        }
        if (existing == null || runCatching { existing.moveToFront() }.isFailure) context.startActivity(intent)
        pull?.moved?.invoke()
    }
    if (terminalInk == null) TaskbarButton(label, WindowIcon, open)
    else IconButton(onClick = open) { Icon(WindowIcon, label, Modifier.size(20.dp), tint = terminalInk) }
}

/** The file behind KEY (Taskbar canonicalMediaKey) as a document's name for Android, which is not told what it is called. */
internal fun mediaIdentity(key: String): String =
    "media:" + java.security.MessageDigest.getInstance("SHA-256").digest(key.toByteArray()).take(16).joinToString("") { "%02x".format(it) }

/** WINDOW for an intent, and back; null when what comes back names nothing. */
internal fun MediaWindow.pack(): String = JSONObject()
    .put("at", at).put("page", page).put("source", asSource).put("time", playing.at).put("on", playing.on)
    .put("set", JSONArray(set.map { JSONObject().put("kind", it.kind).put("path", it.path).put("name", it.name) })).toString()

internal fun mediaWindow(packed: String?): MediaWindow? = runCatching {
    val o = JSONObject(packed!!)
    val set = o.getJSONArray("set")
    MediaWindow(List(set.length()) { set.getJSONObject(it).run { Previewing(getString("kind"), getString("path"), optString("name")) } }.also { require(it.isNotEmpty()) }, o.optInt("at"))
        .also { it.page = o.optInt("page", 1); it.asSource = o.optBoolean("source"); it.playing = Playing(o.optInt("time"), o.optBoolean("on", true)) }
}.getOrNull()

/** The arrow in a media sheet's band: a tap moves what WINDOW shows to a window of its own, as a task's does; a hold opens it in the browser. */
@OptIn(androidx.compose.foundation.ExperimentalFoundationApi::class)
@Composable
internal fun MediaWindowButton(window: MediaWindow, key: String, pull: SheetPull?, browser: () -> Unit) {
    val context = LocalContext.current
    if (context is FrameActivity) return
    val open = open@{
        val owner = ReadCache.stamp(context)?.session?.key ?: return@open
        val uri = Uri.Builder().scheme("june-frame").authority("view").appendPath(owner).appendPath(mediaIdentity(key)).build()
        val plays = window.current.kind == "video" || window.current.kind == "audio"
        val kept = window.moved()
        val intent = Intent(context, FrameActivity::class.java).setData(uri).putExtra("media", kept.pack()).addFlags(Intent.FLAG_ACTIVITY_NEW_DOCUMENT)
        val existing = context.getSystemService(ActivityManager::class.java).appTasks.firstOrNull { task ->
            runCatching { task.taskInfo?.baseIntent?.data == uri }.getOrDefault(false)
        }
        // One already open keeps its place; what plays goes on there from where the sheet had it (onNewIntent).
        if (plays || existing == null || runCatching { existing.moveToFront() }.isFailure) context.startActivity(intent)
        pull?.moved?.invoke()
    }
    val held = if (window.current.kind == "evidence") null else browser
    Box(
        Modifier.size(48.dp).combinedClickable(role = androidx.compose.ui.semantics.Role.Button, onLongClickLabel = "Open in browser", onLongClick = held, onClick = open),
        contentAlignment = androidx.compose.ui.Alignment.Center,
    ) { Icon(WindowIcon, "Move to its own window", Modifier.size(20.dp), tint = LocalPalette.current.pageInk) }
}

class FrameActivity : ComponentActivity() {
    private var media by mutableStateOf<MediaWindow?>(null)
    private lateinit var link: Link
    private val nav = Nav()
    internal val key get() = intent.data?.lastPathSegment.orEmpty()

    /** Back to June (Jon, 2027-01-01): she comes forward with HOME open (Conversation.kt), and this window closes. */
    internal fun goHome(home: GoingHome) {
        Moves.home = home
        startActivity(Intent(this, ConversationActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP))
        finishAndRemoveTask()
    }

    private fun ownsDocument() = ReadCache.stamp(this)?.session?.key == intent.data?.pathSegments?.firstOrNull()
    private val checkOwner: () -> Unit = { if (!ownsDocument()) finishAndRemoveTask() }

    // Launchers can show only the icon. Keep both the badge and label free of titles and content.
    @Suppress("DEPRECATION") // The builder only accepts resource IDs before API 37.
    private fun describe(key: String, terminal: Boolean) {
        // Session prefixes can all be the same (e.g. ses_). Use the full key for their short mark.
        val number = if (!terminal && key.matches(Regex("id:[0-9a-fA-F-]{36}"))) key.substring(3, 7).uppercase()
            else key.hashCode().toUInt().toString(36).takeLast(3).uppercase()
        val media = key.startsWith("media:")
        val label = if (terminal) key.removePrefix("herdr:").substringBefore(':') else if (media) "Media" else "Task"
        val icon = Bitmap.createBitmap(192, 192, Bitmap.Config.ARGB_8888)
        val paint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            textAlign = Paint.Align.CENTER
            typeface = android.graphics.Typeface.MONOSPACE
            isFakeBoldText = true
            color = android.graphics.Color.WHITE
        }
        Canvas(icon).apply {
            drawColor(android.graphics.Color.parseColor(if (terminal) "#264362" else if (media) "#1B1E2B" else "#853C27"))
            paint.textSize = 54f
            drawText(if (terminal) ">_" else if (media) "▶" else "Nº", 96f, 84f, paint)
            paint.textSize = if (number.length == 3) 58f else 46f
            drawText(number, 96f, 142f, paint)
        }
        setTaskDescription(ActivityManager.TaskDescription("$label $number", icon))
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        for (part in listOf("deskDocs", "deskView")) savedInstanceState?.getString(part)?.let { nav.parts[part] = it }
        if (savedInstanceState == null) intent.getStringExtra("docs")?.takeIf { it.isNotEmpty() }?.let { nav.parts["deskDocs"] = it }
        link = Link(this)
        val key = key
        val terminal = TerminalTarget.of(key)
        describe(key, terminal != null)
        if (key.startsWith("media:")) {
            // Android remade it: where it was, but not playing by itself.
            media = mediaWindow(savedInstanceState?.getString("media"))?.also { it.playing.on = false } ?: mediaWindow(intent.getStringExtra("media"))
            if (media == null) return finishAndRemoveTask()
        }
        setContent {
            val p = pagePalette()
            SideEffect { androidx.core.view.WindowCompat.getInsetsController(window, window.decorView).isAppearanceLightStatusBars = !p.dark }
            val decisions by produceState<Decisions?>(null) {
                value = runCatching { Decisions.load(this@FrameActivity) }.getOrNull()
                if (value == null && terminal == null && media == null) {
                    android.widget.Toast.makeText(this@FrameActivity, "Could not load the task view", android.widget.Toast.LENGTH_SHORT).show()
                    finishAndRemoveTask()
                }
                awaitDispose { value?.close() }
            }
            val tasks = remember { Taskbar(nav) }
            val links = remember { Links.Handler(this, {}, file = { uri ->
                if (!link.editInTerminal(uri)) Links.Handler(this, {}).openUri(uri)
            }) }
            LaunchedEffect(link.editorWanted) {
                if (link.editorWanted) {
                    link.editorWanted = false
                    startActivity(Intent(this@FrameActivity, ConversationActivity::class.java)
                        .setData(Uri.parse("june://editor")).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP))
                }
            }
            val trail = nav.parts["deskDocs"]
            BackHandler {
                if (trail.isNullOrEmpty()) finishAndRemoveTask()
                else nav.parts["deskDocs"] = Trail.back(trail)
            }
            MaterialTheme(colorScheme = if (p.dark) darkColorScheme() else lightColorScheme()) {
                CompositionLocalProvider(LocalPalette provides p, LocalNav provides nav, LocalTaskbar provides tasks, LocalUriHandler provides links) {
                    Box(Modifier.fillMaxSize().background(p.page).safeDrawingPadding()) {
                        val ready = decisions
                        val shown = media
                        if (shown != null) {
                            MediaSheet(shown, rememberAttachments(link), tasks, ready) { finishAndRemoveTask() }
                        } else if (terminal != null) {
                            TerminalPage(link, terminal, p, true, Modifier.fillMaxSize(), decisions = ready)
                        } else if (ready != null) {
                            val colours = rememberColours(ready)
                            val detail by produceState<org.json.JSONObject?>(null, link.agenda, link.agents, link.pending) {
                                value = taskDetail(link, ready, key)
                            }
                            if (colours != null) TaskPage(link, ready, colours, key, detail, Modifier.fillMaxSize(), viewPart = "deskView", home = intent.getStringExtra("view") ?: "task")
                        }
                    }
                }
            }
        }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        mediaWindow(intent.getStringExtra("media"))?.let { setIntent(intent); media = it }
    }

    override fun onSaveInstanceState(outState: Bundle) {
        super.onSaveInstanceState(outState)
        media?.let { it.playing.view?.note(); outState.putString("media", it.pack()) }
        for ((part, value) in nav.parts) outState.putString(part, value)
    }

    override fun onStart() {
        super.onStart()
        if (!ownsDocument()) return finishAndRemoveTask()
        ReadCache.listen(checkOwner)
        link.open()
        link.wantBoards()
    }

    override fun onStop() {
        ReadCache.unlisten(checkOwner)
        link.close()
        super.onStop()
    }
}
