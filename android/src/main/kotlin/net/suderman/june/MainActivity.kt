package net.suderman.june

import android.app.role.RoleManager
import android.content.Context
import android.content.Intent
import android.os.Bundle
import android.provider.Settings
import androidx.activity.ComponentActivity
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.compose.setContent
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.heightIn
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.TextButton
import androidx.compose.ui.Alignment
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.darkColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.unit.dp
import java.time.Instant

object Report {
    private const val PREFS = "june"

    fun save(context: Context, lines: List<String>) {
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit()
            .putString("last", lines.joinToString("\n")).apply()
    }

    fun last(context: Context): String =
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getString("last", null) ?: "none yet"
}

/** June's settings (Status), the launcher entry: her connection, the header's swipes, the assistant role and this install. */
class MainActivity : ComponentActivity() {
    // Bumped on every resume, so the status reads the role and report afresh after a trip to Settings.
    private var resumed by mutableIntStateOf(0)

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        // Its title is the page's own, in June's look: the window's bar drew over the page, which reaches under it.
        actionBar?.hide()
        setContent {
            Status(resumed)
        }
    }

    override fun onResume() {
        super.onResume()
        Keep.restore(this)
        resumed++
    }
}

/**
 * June's settings, in her look (Jon, 2026-12-11: tidied, and the Terminal and Editor apps, the terminal choice and the
 * key row gone): the connection, the header's swipes, the assistant role, and about this install, with the last
 * invocation's report folded away under it.
 */
@Composable
private fun Status(resumed: Int) {
    val context = LocalContext.current
    var requestResult by remember { mutableStateOf("") }
    val request = rememberLauncherForActivityResult(ActivityResultContracts.StartActivityForResult()) { result ->
        requestResult = if (result.resultCode == android.app.Activity.RESULT_OK) "" else "Android did not grant it (result ${result.resultCode})"
    }
    val roles = context.getSystemService(RoleManager::class.java)
    val info = context.packageManager.getPackageInfo(context.packageName, 0)
    val held = remember(resumed, requestResult) { roles.isRoleHeld(RoleManager.ROLE_ASSISTANT) }
    val report = remember(resumed) { Report.last(context) }
    var showReport by remember { mutableStateOf(false) }
    val p = pagePalette()
    val scheme = (if (p.dark) darkColorScheme() else androidx.compose.material3.lightColorScheme()).copy(
        primary = p.accent, onPrimary = p.page, background = p.page, onBackground = p.pageInk, surface = p.page, onSurface = p.pageInk,
        surfaceVariant = p.field, onSurfaceVariant = p.muted, outline = p.rule,
    )
    // Dark status bar icons on a light page, light ones on a dark page, as June's screens set them.
    val view = androidx.compose.ui.platform.LocalView.current
    androidx.compose.runtime.SideEffect {
        (view.context as? android.app.Activity)?.window?.let { androidx.core.view.WindowCompat.getInsetsController(it, view).isAppearanceLightStatusBars = !p.dark }
    }
    MaterialTheme(colorScheme = scheme) {
        Surface(Modifier.fillMaxSize(), color = p.page, contentColor = p.pageInk) {
            // Clear of the status bar, the navigation bar and the keyboard, so every part scrolls into view.
            Column(
                Modifier.fillMaxSize().safeDrawingPadding().verticalScroll(rememberScrollState()).padding(horizontal = 20.dp, vertical = 16.dp),
                verticalArrangement = Arrangement.spacedBy(28.dp),
            ) {
                Text((if (p.console) "$ " else "") + "settings", style = p.type.masthead.copy(color = p.pageInk))
                Section("Connection", p) { PairingForm(p) }
                Section("Swipes on June's header", p) { SwipeSettings(p) }
                Section("Assistant", p) {
                    Setting("June is the assistant app", if (held) "yes" else "no", p)
                    if (requestResult.isNotEmpty()) Text(requestResult, style = MaterialTheme.typography.bodySmall, color = p.accent)
                    Row(Modifier.padding(top = 8.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        OutlinedButton(onClick = { context.startActivity(Intent(Settings.ACTION_MANAGE_DEFAULT_APPS_SETTINGS)) }) { Text("Default apps") }
                        if (!held) Button(onClick = {
                            try {
                                request.launch(roles.createRequestRoleIntent(RoleManager.ROLE_ASSISTANT))
                            } catch (e: Exception) {
                                requestResult = "The request failed: $e"
                            }
                        }) { Text("Make June the assistant") }
                    }
                }
                Section("Voice on this phone", p) { VoiceSettings(resumed, p) }
                Section("About", p) {
                    Setting("Installed", stamp(info.firstInstallTime), p)
                    Setting("Updated", stamp(info.lastUpdateTime), p)
                    Setting("Last invocation", if (showReport) "hide" else "show", p) { showReport = !showReport }
                    if (showReport) Text(report, Modifier.padding(top = 8.dp), fontFamily = FontFamily.Monospace, style = MaterialTheme.typography.bodySmall, color = p.muted)
                }
            }
        }
    }
}

/** A group of settings under its name, on a card. */
@Composable
private fun Section(title: String, p: Style.Palette, content: @Composable () -> Unit) {
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Text(title.uppercase(), style = p.type.label.copy(color = p.muted))
        val shape = if (p.console) androidx.compose.ui.graphics.RectangleShape else androidx.compose.foundation.shape.RoundedCornerShape(16.dp)
        Column(
            Modifier.fillMaxWidth().background(p.field, shape).border(1.dp, p.rule.copy(alpha = 0.5f), shape).padding(horizontal = 16.dp, vertical = 8.dp),
            verticalArrangement = Arrangement.spacedBy(4.dp),
        ) { content() }
    }
}

/** A setting's name and its value on one line; a tap does ON_TAP when given. */
@Composable
private fun Setting(name: String, value: String, p: Style.Palette, onTap: (() -> Unit)? = null) {
    Row(
        Modifier.fillMaxWidth().heightIn(min = 48.dp).then(if (onTap != null) Modifier.clickable(onClick = onTap) else Modifier),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text(name, Modifier.weight(1f), style = MaterialTheme.typography.bodyLarge, color = p.pageInk)
        Text(value, style = MaterialTheme.typography.bodyLarge, color = if (onTap != null) p.accent else p.muted)
    }
}

/** This phone's own voice (PocketService.kt): whether its files are here, and taking them off. The menu beside the composer chooses it. */
@Composable
private fun VoiceSettings(resumed: Int, p: Style.Palette) {
    val context = LocalContext.current
    var removed by remember { mutableStateOf(0) }
    /** The set of files Jon is asked about removing. */
    var asking by remember { mutableStateOf("") }
    val installed = remember(resumed, removed) { Pocket.files(context).isDirectory }
    val hears = remember(resumed, removed) { Ear.installed(context) }
    Setting("Pocket TTS", if (installed) "remove" else "not set up", p, if (installed) ({ asking = "voice" }) else null)
    if (installed) {
        val chosen = remember(resumed, removed) { VoiceSync.name(context) }
        Setting("Recording", chosen ?: "as set up", p)
        // Android keeps its preferred engine to itself on some versions; then this only opens the page.
        val engine = remember(resumed) { runCatching { Settings.Secure.getString(context.contentResolver, "tts_default_synth") }.getOrNull() }
        Setting("Reads for other apps", if (engine == context.packageName) "yes" else "choose", p) {
            runCatching { context.startActivity(Intent("com.android.settings.TTS_SETTINGS").addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) }
        }
    }
    Setting("Microphone button", if (hears) "remove" else "not set up", p, if (hears) ({ asking = "hearing" }) else null)
    if (hears || HandsFree.on) {
        var lacks by remember(resumed) { mutableStateOf(if (HandsFree.on) HandsFree.PERMISSIONS.filter { context.checkSelfPermission(it) != android.content.pm.PackageManager.PERMISSION_GRANTED } else emptyList()) }
        val asked = androidx.activity.compose.rememberLauncherForActivityResult(androidx.activity.result.contract.ActivityResultContracts.RequestMultiplePermissions()) { given ->
            lacks = HandsFree.PERMISSIONS.filter { given[it] != true }
            if (lacks.isEmpty()) HandsFree.switch(context, true)
        }
        val shows = remember(resumed, lacks) { Listening.allowed(context, locked = true) }
        Setting("Hands-free", when {
            !HandsFree.on -> "off"
            lacks.isNotEmpty() -> "on · not allowed"
            !shows -> "on · its notification is hidden"
            JuneInteractionService.current == null -> "on · June is not the assistant"
            else -> when (HandsFree.buds) { Buds.State.Off -> "on · no earbuds"; Buds.State.Connecting -> "on · connecting"; Buds.State.Ready -> "on · ready"; Buds.State.Lost -> "on · earbuds not reached" }
        }, p) { if (HandsFree.on) HandsFree.switch(context, false) else asked.launch(HandsFree.PERMISSIONS) }
        Text(
            "Touch and hold an earbud to talk to June with the phone locked. When her answer takes a while she says that she has your message, and now and then something to pass the time. After an answer June listens again for six seconds. While she listens, swipe back on an earbud, as for quieter, to close the microphone and send what she heard at once. With nothing said, that ends it. Use Stop on the notification to discard it. For Pixel Buds." + when {
                lacks.isNotEmpty() -> " It needs the microphone, nearby devices and notifications, which Android's settings for June can allow. The notification shows that June listens, and stops her."
                HandsFree.on && !shows -> " Its notification shows that June listens, and stops her, and Android's settings hide it. June does not listen where it does not show. Turn on June's notifications and the one named Hands-free, not as silent, and notifications on the lock screen."
                else -> ""
            }, Modifier.padding(bottom = 8.dp), style = MaterialTheme.typography.bodySmall, color = p.muted)
    }
    val unfinished = remember(resumed, removed) { VoiceFiles.unfinished(context) }
    if (unfinished.isNotEmpty()) Setting("Files of an unfinished setup", "remove", p) { unfinished.forEach { it.deleteRecursively() }; removed++ }
    Text(
        (if (installed) "" else "Set up the voice from a computer with nix run .#android-voice. ") +
            (if (hears) "" else "Set up the microphone button with nix run .#android-hearing. ") +
            "Pocket TTS by Kyutai, CC BY 4.0. ONNX export by KevinAHM. Speech is recognised on this phone by Parakeet TDT 0.6B v2 by NVIDIA, CC BY 4.0. " +
            "ONNX export by the sherpa-onnx project. Pauses are found by Silero VAD, © Silero Team, MIT License. All run on ONNX Runtime, © Microsoft Corporation, MIT License.",
        Modifier.padding(bottom = 8.dp), style = MaterialTheme.typography.bodySmall, color = p.muted,
    )
    if (asking.isNotEmpty()) AlertDialog(
        onDismissRequest = { asking = "" },
        confirmButton = { TextButton(onClick = { if (asking == "voice") VoiceFiles.remove(context) else VoiceFiles.removeHearing(context); removed++; asking = "" }) { Text("Remove") } },
        dismissButton = { TextButton(onClick = { asking = "" }) { Text("Cancel") } },
        title = { Text(if (asking == "voice") "Remove the voice from this phone?" else "Remove the microphone button's files from this phone?") },
        text = { Text("Setting it up again needs a computer.") },
    )
}

private fun stamp(at: Long): String = java.time.Instant.ofEpochMilli(at).atZone(java.time.ZoneId.systemDefault())
    .format(java.time.format.DateTimeFormatter.ofPattern("MMM d, yyyy · HH:mm", java.util.Locale.CANADA))

/** What a swipe up or down on June's header does (Swipes.kt), in the sheet and the full screen. */
@Composable
private fun SwipeSettings(p: Style.Palette) {
    val context = LocalContext.current
    var changed by remember { mutableIntStateOf(0) }
    var choosing by remember { mutableStateOf<Swipes.Direction?>(null) }
    for (direction in Swipes.Direction.entries) {
        val name = remember(changed) { Swipes.label(context, Swipes.get(context, direction)) }
        Setting(direction.label, name, p) { choosing = direction }
    }
    choosing?.let { direction ->
        AlertDialog(
            onDismissRequest = { choosing = null },
            confirmButton = {},
            dismissButton = { TextButton(onClick = { choosing = null }) { Text("Cancel") } },
            title = { Text(direction.label) },
            text = {
                Column {
                    for (action in listOf(Swipes.Action.None, Swipes.Action.Full, Swipes.Action.Close)) Text(
                        Swipes.label(context, action),
                        Modifier.fillMaxWidth().clickable { Swipes.set(context, direction, action); changed++; choosing = null }.padding(vertical = 12.dp),
                        style = MaterialTheme.typography.bodyLarge,
                    )
                }
            },
        )
    }
}

/**
 * Pairing: June's address and this phone's token from `june device add app` (or any name) on the daemon's host. The
 * token is shown only as whether one is saved; pasting a new one replaces it. Once paired, the form folds into one line,
 * the address, opened by a tap (Jon, 2026-12-11: rarely touched, but still needed).
 */
@Composable
private fun PairingForm(p: Style.Palette) {
    val context = LocalContext.current
    val saved = remember { Pairing.load(context) }
    var url by remember { mutableStateOf(saved?.url.orEmpty()) }
    var token by remember { mutableStateOf("") }
    var paired by remember { mutableStateOf(saved != null) }
    var editing by remember { mutableStateOf(saved == null) }
    Setting(
        if (paired) "Paired with" else "Not paired",
        if (editing && paired) "done" else url.removePrefix("wss://").removePrefix("ws://").trimEnd('/').ifEmpty { "set up" }, p,
    ) { if (paired) editing = !editing }
    if (editing) {
    if (!paired) Text("Enter June’s address and the token from `june device add NAME`.", style = MaterialTheme.typography.bodyMedium, color = p.muted)
    OutlinedTextField(url, { url = it }, Modifier.fillMaxWidth(), label = { Text("June's address") }, singleLine = true)
    OutlinedTextField(
        token, { token = it }, Modifier.fillMaxWidth(), label = { Text(if (paired) "New token" else "Token") }, singleLine = true,
        visualTransformation = PasswordVisualTransformation(),
    )
    Row(Modifier.padding(vertical = 8.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        // A new pairing lets a refused outbox go again.
        Button(onClick = { Pairing.save(context, Pairing(url, token)); token = ""; paired = true; editing = false; Delivery.paired(context) }, enabled = url.isNotBlank() && token.isNotBlank()) { Text("Save") }
        OutlinedButton(onClick = { Pairing.clear(context); paired = false }, enabled = paired) { Text("Forget") }
    }
    }
    // The outbox (Delivery.kt) in a file an older June cannot read: install an older build only while this says none.
    androidx.compose.runtime.LaunchedEffect(Unit) { Delivery.refresh(context) }
    val waiting = Delivery.entries.count { it.state != QueuedEntry.ACCEPTED }
    Text(
        if (waiting == 0) "Nothing waiting to send." else "$waiting ${if (waiting == 1) "message" else "messages"} waiting to send. Install an older June only once this says nothing waits.",
        Modifier.padding(bottom = 8.dp), style = MaterialTheme.typography.bodySmall, color = p.muted,
    )
}
