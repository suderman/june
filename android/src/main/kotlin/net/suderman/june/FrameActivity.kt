package net.suderman.june

import android.app.ActivityManager
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Paint
import android.net.Uri
import android.os.Bundle
import android.view.WindowManager
import androidx.activity.ComponentActivity
import androidx.activity.compose.BackHandler
import androidx.activity.compose.setContent
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.unit.dp

// Only a document's component and data identify it to Android. Strip Herdr's volatile location hint.
internal fun frameIdentity(key: String): String? = when {
    key.matches(Regex("id:[A-Za-z0-9-]+")) -> key
    TerminalTarget.of(key) != null -> key.substringBefore('@')
    else -> null
}

@Composable
internal fun SheetOpenButton(label: String, action: () -> Unit) {
    IconButton(onClick = action, modifier = Modifier.size(48.dp)) {
        Icon(OpenIcon, label, Modifier.size(14.dp), tint = LocalPalette.current.pageInk)
    }
}

@Composable
internal fun WindowButton(key: String, terminalInk: Color? = null, view: String = "task") {
    val context = LocalContext.current
    if (context is FrameActivity) return
    val target = frameIdentity(key) ?: return
    val label = "Open in new window or switch to it"
    val open = open@{
        val owner = ReadCache.stamp(context)?.session?.key ?: return@open
        val uri = Uri.Builder().scheme("june-frame").authority("view").appendPath(owner).appendPath(target).build()
        val intent = Intent(context, FrameActivity::class.java).setData(uri).putExtra("view", view).addFlags(Intent.FLAG_ACTIVITY_NEW_DOCUMENT)
        // Bringing a live document forward preserves its pickers, selection and scroll position.
        val tasks = context.getSystemService(ActivityManager::class.java).appTasks
        val existing = tasks.firstOrNull { task ->
            runCatching { task.taskInfo?.baseIntent?.data == uri }.getOrDefault(false)
        }
        if (existing == null || runCatching { existing.moveToFront() }.isFailure) context.startActivity(intent)
    }
    if (terminalInk == null) SheetOpenButton(label, open)
    else IconButton(onClick = open) { Icon(OpenIcon, label, tint = terminalInk) }
}

class FrameActivity : ComponentActivity() {
    private lateinit var link: Link
    private val nav = Nav()
    private fun ownsDocument() = ReadCache.stamp(this)?.session?.key == intent.data?.pathSegments?.firstOrNull()
    private val checkOwner: () -> Unit = { if (!ownsDocument()) finishAndRemoveTask() }

    // Launchers can show only the icon. Keep both the badge and label free of titles and content.
    @Suppress("DEPRECATION") // The builder only accepts resource IDs before API 37.
    private fun describe(key: String, terminal: Boolean) {
        // Session prefixes can all be the same (e.g. ses_). Use the full key for their short mark.
        val number = if (!terminal && key.matches(Regex("id:[0-9a-fA-F-]{36}"))) key.substring(3, 7).uppercase()
            else key.hashCode().toUInt().toString(36).takeLast(3).uppercase()
        val label = if (terminal) key.removePrefix("herdr:").substringBefore(':') else "Task"
        val icon = Bitmap.createBitmap(192, 192, Bitmap.Config.ARGB_8888)
        val paint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            textAlign = Paint.Align.CENTER
            typeface = android.graphics.Typeface.MONOSPACE
            isFakeBoldText = true
            color = android.graphics.Color.WHITE
        }
        Canvas(icon).apply {
            drawColor(android.graphics.Color.parseColor(if (terminal) "#264362" else "#853C27"))
            paint.textSize = 54f
            drawText(if (terminal) ">_" else "№", 96f, 84f, paint)
            paint.textSize = if (number.length == 3) 58f else 46f
            drawText(number, 96f, 142f, paint)
        }
        setTaskDescription(ActivityManager.TaskDescription("$label $number", icon))
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setRecentsScreenshotEnabled(false)
        for (part in listOf("deskDocs", "deskView")) savedInstanceState?.getString(part)?.let { nav.parts[part] = it }
        link = Link(this)
        val key = intent.data?.lastPathSegment.orEmpty()
        val terminal = TerminalTarget.of(key)
        describe(key, terminal != null)
        window.addFlags(WindowManager.LayoutParams.FLAG_SECURE)
        setContent {
            val p = pagePalette()
            SideEffect { androidx.core.view.WindowCompat.getInsetsController(window, window.decorView).isAppearanceLightStatusBars = !p.dark }
            val decisions by produceState<Decisions?>(null) {
                value = runCatching { Decisions.load(this@FrameActivity) }.getOrNull()
                if (value == null && terminal == null) {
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
                        if (terminal != null) {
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

    override fun onSaveInstanceState(outState: Bundle) {
        super.onSaveInstanceState(outState)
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
