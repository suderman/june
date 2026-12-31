package net.suderman.june

import android.app.KeyguardManager
import android.content.Intent
import android.os.Bundle
import android.util.Log
import android.view.KeyEvent
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import android.widget.Toast
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.WindowInsetsSides
import androidx.compose.foundation.layout.displayCutout
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.only
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.darkColorScheme
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.layout.onSizeChanged

/**
 * June's conversation full screen, connected while it is in front. Opened from the session's lock-screen prompt, it
 * covers the lock screen and asks Android to unlock (fingerprint, face, or PIN), since only an opaque activity covering
 * the lock screen may ask; once unlocked the conversation shows, and a cancelled unlock closes it.
 */
class ConversationActivity : ComponentActivity() {
    companion object {
        /** Only the resumed full screen can answer a power hold. Never replay one on return. */
        internal var power: (() -> Unit)? = null
        /** Bumped when Jon summons June while this screen is in front (JuneSession): its text field takes focus. */
        var summoned by mutableIntStateOf(0)
        /** Back and forward through the screen's places (Nav.kt), kept through the screen's being made again. */
        val nav = Nav()
    }

    private lateinit var link: Link
    private var locked by mutableStateOf(false)
    private val afloat by lazy {
        if (packageManager.hasSystemFeature(android.content.pm.PackageManager.FEATURE_PICTURE_IN_PICTURE)) Afloat(::float) { moveTaskToBack(false) } else null
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        // June's icon while her task began from a link or a notification (june://, ntfy) would stack a fresh screen, on
        // chat, over the one she was on, since this activity launches in standard mode: finish it, and the screen under
        // it shows as it was, as the launcher means (found testing june://back on gem, 2026-12-05).
        if (!isTaskRoot && intent?.action == Intent.ACTION_MAIN && intent?.hasCategory(Intent.CATEGORY_LAUNCHER) == true) {
            finish()
            return
        }
        // The unsent draft, from disk if the process is new, before the composer reads it.
        Outbox.open(this)
        link = Link(this)
        // Opened for a moment in June's history (june://at/ID): its day shows once the link is up.
        intent?.dataString?.let(::momentOf)?.let(link::openMoment)
        openBoard(intent)
        // The agenda widget and reminders (AgendaWidget.kt, Reminders.kt) work from here on, and remind with notices.
        AgendaJob.schedule(this)
        Push.register(this)
        if (checkSelfPermission(android.Manifest.permission.POST_NOTIFICATIONS) != android.content.pm.PackageManager.PERMISSION_GRANTED) {
            requestPermissions(arrayOf(android.Manifest.permission.POST_NOTIFICATIONS), 7)
        }
        setContent {
            val palette = pagePalette()
            // Dark status bar icons on a light page, light ones on a dark page.
            androidx.compose.runtime.SideEffect {
                androidx.core.view.WindowCompat.getInsetsController(window, window.decorView).isAppearanceLightStatusBars = !palette.dark
            }
            // Swipes up and down on the header (Swipes.kt): close sends June to the back, staying in recents. June full
            // screen does nothing here.
            val swipe = remember { Swipe() }
            val allowed: (Swipes.Direction) -> Boolean = { Swipes.does(Swipes.get(this, it), fullScreen = true) }
            val act: (Swipes.Direction) -> Unit = { d ->
                when (val action = Swipes.get(this, d)) {
                    Swipes.Action.Close -> moveTaskToBack(true)
                    Swipes.Action.Full, Swipes.Action.None -> {}
                }
            }
            MaterialTheme(colorScheme = if (palette.dark) darkColorScheme() else androidx.compose.material3.lightColorScheme()) {
                Surface(Modifier.fillMaxSize(), color = palette.page, contentColor = palette.pageInk) {
                    Box(Modifier.fillMaxSize()) {
                        // The page moves with a swipe, so it is painted over what it uncovers.
                        Box(
                            Modifier.fillMaxSize().onSizeChanged { swipe.size = it }
                                .graphicsLayer {
                                    translationX = swipe.offset.value.x
                                    translationY = swipe.offset.value.y
                                }
                                .background(palette.page)
                                .statusBarsPadding()
                                .windowInsetsPadding(WindowInsets.displayCutout.only(WindowInsetsSides.Horizontal)),
                        ) {
                            if (locked) {
                                Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) { Text("Unlock to talk to June", style = MaterialTheme.typography.headlineSmall) }
                            } else {
                                androidx.compose.runtime.CompositionLocalProvider(LocalNav provides nav, LocalAfloat provides afloat) {
                                    // Off, or on another device: there is no picture to show over other apps.
                                    androidx.compose.runtime.LaunchedEffect(afloat?.on, Workshop.airs, Workshop.silent) { afloat?.let { if (it.on && (!Workshop.airs || Workshop.silent)) it.leave() } }
                                    Sheet(
                                        link, settings = { startActivity(android.content.Intent(this@ConversationActivity, MainActivity::class.java)) },
                                        header = Modifier.swipeHandle(swipe, allowed, act),
                                        summoned = summoned,
                                    )
                                }
                            }
                        }
                    }
                }
            }
        }
    }

    private fun float(from: androidx.compose.ui.geometry.Rect): Boolean {
        // As wide as the picture is, and as high as the window will be.
        val high = from.width * 9 / 16
        val top = from.top + (from.height - high) / 2
        val params = android.app.PictureInPictureParams.Builder().setAspectRatio(android.util.Rational(16, 9)).setSeamlessResizeEnabled(false)
            .setSourceRectHint(android.graphics.Rect(from.left.toInt(), top.toInt(), from.right.toInt(), (top + high).toInt())).build()
        val went = runCatching { enterPictureInPictureMode(params) }.onFailure { Log.w(TAG, "no picture-in-picture: $it") }.getOrDefault(false)
        if (!went) Toast.makeText(this, "Android has picture-in-picture turned off for June", Toast.LENGTH_LONG).show()
        return went
    }

    override fun onPictureInPictureModeChanged(isInPictureInPictureMode: Boolean, newConfig: android.content.res.Configuration) {
        super.onPictureInPictureModeChanged(isInPictureInPictureMode, newConfig)
        afloat?.on = isInPictureInPictureMode
    }

    internal var volume: VolumeTalk? = null

    override fun dispatchKeyEvent(event: KeyEvent): Boolean =
        volume?.dispatch(event) { window.decorView.dispatchKeyEvent(it) } == true || super.dispatchKeyEvent(event)

    private var asked = false

    private fun unlocked() {
        if (!locked) return
        locked = false
        Speaking.back(link)
        link.open()
    }

    // The small window (Afloat.kt) never has focus to ask with: it learns of an unlock from Android, and is June again.
    private val unlock = object : android.content.BroadcastReceiver() { override fun onReceive(context: android.content.Context, intent: Intent) = unlocked() }

    // Asked only once this screen has focus over the lock screen: a request made earlier is cancelled when Android
    // marks the lock screen as covered by it.
    override fun onWindowFocusChanged(hasFocus: Boolean) {
        if (!hasFocus) volume?.interrupt()
        super.onWindowFocusChanged(hasFocus)
        if (!hasFocus || !locked || asked) return
        asked = true
        getSystemService(KeyguardManager::class.java).requestDismissKeyguard(this, object : KeyguardManager.KeyguardDismissCallback() {
                override fun onDismissSucceeded() {
                    Log.i(TAG, "unlocked into the conversation")
                    unlocked()
                }

                override fun onDismissCancelled() {
                    Log.i(TAG, "unlock cancelled")
                    finish()
                }

                override fun onDismissError() {
                    Log.w(TAG, "unlock failed")
                    finish()
                }
            })
    }

    // The widget or a reminder opened June over herself: june://task?key=KEY, june://projects, june://editor.
    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        intent.dataString?.let(::momentOf)?.let(link::openMoment)
        openBoard(intent)
    }

    private fun openBoard(intent: Intent?) {
        val data = intent?.data ?: return
        if (data.scheme != "june") return
        when (data.host) {
            "task" -> data.getQueryParameter("key")?.takeIf { it.isNotEmpty() }?.let(link::openTask)
            // An agent's terminal inside June: june://terminal?link=herdr:... or ?host=kit&terminal=t7; bare, the last one.
            "terminal" -> {
                val named = data.getQueryParameter("link")?.let(TerminalTarget::of)
                    ?: data.getQueryParameter("host")?.let { h -> data.getQueryParameter("terminal")?.takeIf { Regex("^t[0-9a-z]{1,8}$").matches(it) }?.let { TerminalTarget(h, it) } }
                val target = named ?: Terminals.last(this)
                if (target != null) link.openTerminal(target, asked = named != null)
                // With none to name, the Terminal page itself, as its tab opens it: it finds one to show.
                else { link.terminalWanted = true; link.wantBoards() }
            }
            // June's terminal Emacs, the Editor page (the widget's Editor icon).
            "editor" -> link.wantEditor()
            "agents" -> { link.requested = "agents" to ""; link.wantBoards() }
            "chat", "conversation" -> link.requested = "chat" to data.getQueryParameter("sent").orEmpty()
            "projects" -> { link.requested = "projects" to ""; link.wantBoards() }
        }
    }

    // Checked every time the screen comes to the front, not only when it is made: Android brings back an existing one
    // over the lock screen, and one made while the phone was unlocked would otherwise show the conversation there.
    // isDeviceLocked, not isKeyguardLocked: the phone wants the user's credentials, whatever shows on screen.
    override fun onStart() {
        Notices.seen(this)
        super.onStart()
        Keep.restore(this)
        registerReceiver(unlock, android.content.IntentFilter(Intent.ACTION_USER_PRESENT))
        locked = getSystemService(KeyguardManager::class.java).isDeviceLocked
        if (locked) {
            asked = false
            if (!Speaking.holds(link)) link.close()
        } else {
            Speaking.back(link)
            link.open()
            Hands.resume(this)
        }
    }

    override fun onPause() {
        Outbox.flush()
        super.onPause()
    }

    override fun onStop() {
        unregisterReceiver(unlock)
        Outbox.flush()
        // Turning the phone makes the screen again and leaves nothing.
        if (!isChangingConfigurations) Dictation.left()
        Speaking.leave(this, link)
        super.onStop()
    }
}
