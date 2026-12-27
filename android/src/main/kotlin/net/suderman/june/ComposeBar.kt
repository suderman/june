package net.suderman.june

import android.Manifest
import android.content.ContentUris
import android.content.Context
import android.content.pm.PackageManager
import android.net.Uri
import android.provider.MediaStore
import androidx.activity.compose.LocalActivityResultRegistryOwner
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicText
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.Icon
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.graphics.vector.PathParser
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalSoftwareKeyboardController
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.text.TextRange
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.input.TextFieldValue
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp

/** One recent gallery image: its MediaStore row ID (so repeated taps skip already-attached ones) and content URI. */
data class GalleryImage(val id: Long, val uri: Uri)

/** Queries the device's gallery newest-first for one-tap screenshot/photo attaching. */
object RecentGallery {
    fun hasPermission(context: Context): Boolean =
        context.checkSelfPermission(Manifest.permission.READ_MEDIA_IMAGES) == PackageManager.PERMISSION_GRANTED

    /** Returns the newest gallery image whose MediaStore ID is not in EXCLUDE, or null if none is accessible. */
    fun nextImage(context: Context, exclude: Set<Long>): GalleryImage? = runCatching {
        val collection = MediaStore.Images.Media.EXTERNAL_CONTENT_URI
        val projection = arrayOf(MediaStore.Images.Media._ID)
        val sort = "${MediaStore.Images.Media.DATE_ADDED} DESC, ${MediaStore.Images.Media._ID} DESC"
        context.contentResolver.query(collection, projection, null, null, sort)?.use { cursor ->
            val col = cursor.getColumnIndexOrThrow(MediaStore.Images.Media._ID)
            var checked = 0
            while (cursor.moveToNext() && checked < 60) {
                checked++
                val id = cursor.getLong(col)
                if (id !in exclude) return@use GalleryImage(id, ContentUris.withAppendedId(collection, id))
            }
            null
        }
    }.getOrNull()
}

/**
 * Shared Muse-style rounded compose bar used on both June's chat page and the embedded Terminal page:
 * plus button + one-tap recent-image button on the left, multi-line text field (onscreen Return inserts a newline)
 * in the middle, and a circular up-arrow send button on the right, all enclosed in one rounded bar.
 *
 * SUGGESTION is what the agent will likely hear next (src/suggest.ts), offered on a line above the words while the box is
 * empty and ON_SEND_SUGGESTION is given (Jon, 2026-12-21): its arrow sends it as it is, a tap on its words puts it in the
 * box to edit with the keyboard up, ✕ puts it away for this turn, and typing ignores it. The box is never filled.
 */
@Composable
fun ComposeBar(
    value: TextFieldValue,
    onValueChange: (TextFieldValue) -> Unit,
    placeholder: String,
    palette: Style.Palette,
    canSend: Boolean,
    onSend: () -> Unit,
    onRecentImage: () -> Unit,
    modifier: Modifier = Modifier,
    fieldModifier: Modifier = Modifier,
    framed: Boolean = true,
    onFocusChange: ((Boolean) -> Unit)? = null,
    attach: Boolean = true,
    suggestion: String = "",
    onSendSuggestion: ((String) -> Unit)? = null,
    speech: Link? = null,
    attachMenu: @Composable (dismiss: () -> Unit) -> Unit,
) {
    val context = LocalContext.current
    // This turn's suggestion once sent, answered or put away; the next turn's comes back.
    var putAway by remember { mutableStateOf("") }
    val offered = onSendSuggestion != null && suggestion.isNotEmpty() && suggestion != putAway && value.text.isEmpty()
    val focus = remember { FocusRequester() }
    val keyboard = LocalSoftwareKeyboardController.current
    val leave = LocalLeave.current
    var menuOpen by remember { mutableStateOf(false) }
    // The assistant sheet (JuneSession) is a VoiceInteractionSession, not a ComponentActivity, so it has no
    // ActivityResultRegistryOwner; route a missing permission through AttachActivity instead of crashing composition.
    val askPermission = if (LocalActivityResultRegistryOwner.current != null) {
        rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { granted ->
            if (granted) onRecentImage()
        }
    } else null
    val ink = palette.pageInk
    val muted = palette.muted
    val pillBg = when {
        palette.neon -> Color(0xFF282242)
        palette.console && palette.dark -> Color(0xFF262A33)
        palette.console -> Color(0xFFE5E9EF)
        else -> Color(0xFFE7DFD0)
    }
    val action = when {
        palette.neon -> palette.line
        palette.console -> palette.user
        else -> palette.noteLine
    }
    val actionInk = if (palette.dark) palette.page else Color.White
    val fieldStyle = TextStyle(color = ink, fontSize = 15.sp, lineHeight = 20.sp)

    Column(
        modifier
            .fillMaxWidth()
            .then(
                if (framed) Modifier
                    .background(palette.field, RoundedCornerShape(26.dp))
                    .border(1.dp, palette.rule, RoundedCornerShape(26.dp))
                else Modifier,
            )
            .padding(horizontal = 6.dp, vertical = 5.dp),
    ) {
    if (offered) Row(Modifier.fillMaxWidth().padding(start = 2.dp, bottom = 4.dp), verticalAlignment = Alignment.CenterVertically) {
        Box(
            Modifier
                .weight(1f)
                .background(action.copy(alpha = 0.08f), RoundedCornerShape(18.dp))
                .border(1.dp, action.copy(alpha = 0.35f), RoundedCornerShape(18.dp))
                .clickable(onClickLabel = "Edit the suggestion", role = Role.Button) {
                    onValueChange(TextFieldValue(suggestion, TextRange(suggestion.length)))
                    runCatching { focus.requestFocus() }
                    keyboard?.show()
                }
                .padding(horizontal = 12.dp, vertical = 8.dp),
        ) { BasicText(suggestion, style = fieldStyle.copy(fontStyle = FontStyle.Italic), maxLines = 1, overflow = TextOverflow.Ellipsis) }
        Box(Modifier.width(6.dp))
        Box(
            Modifier
                .size(36.dp)
                .background(action, CircleShape)
                .clickable(onClickLabel = "Send the suggestion", role = Role.Button) { putAway = suggestion; onSendSuggestion?.invoke(suggestion) },
            contentAlignment = Alignment.Center,
        ) { Icon(UpArrowIcon, "Send the suggestion", Modifier.size(20.dp), tint = actionInk) }
        Box(
            Modifier.size(36.dp).clickable(onClickLabel = "Put the suggestion away", role = Role.Button) { putAway = suggestion },
            contentAlignment = Alignment.Center,
        ) { BasicText("✕", style = TextStyle(color = muted, fontSize = 14.sp)) }
    }
    Row(
        Modifier.fillMaxWidth(),
        verticalAlignment = Alignment.Bottom,
    ) {
        // ATTACH false: words only, without the attach and recent-image buttons.
        if (attach) Box {
            Box(
                Modifier.size(36.dp).clickable { menuOpen = true },
                contentAlignment = Alignment.Center,
            ) { Icon(PlusIcon, "Attach", Modifier.size(22.dp), tint = ink) }
            DropdownMenu(menuOpen, onDismissRequest = { menuOpen = false }) {
                attachMenu { menuOpen = false }
            }
        }
        if (attach) Box(
            Modifier.size(36.dp).clickable {
                if (RecentGallery.hasPermission(context) || RecentGallery.nextImage(context, emptySet()) != null) {
                    onRecentImage()
                } else if (askPermission != null) {
                    askPermission.launch(Manifest.permission.READ_MEDIA_IMAGES)
                } else {
                    AttachActivity.open(context, "gallery", fromSheet = true)
                    leave()
                }
            },
            contentAlignment = Alignment.Center,
        ) { Icon(RecentImageIcon, "Attach recent image", Modifier.size(20.dp), tint = muted) }
        if (speech != null && speech.speech.supported && speech.status is LinkStatus.Linked) SpeechMenu(speech, ink)
        BasicTextField(
            value = value,
            onValueChange = onValueChange,
            modifier = fieldModifier
                .focusRequester(focus)
                .weight(1f)
                .padding(horizontal = 6.dp, vertical = 8.dp)
                .let { m -> if (onFocusChange != null) m.onFocusChanged { onFocusChange(it.isFocused) } else m },
            textStyle = fieldStyle,
            cursorBrush = SolidColor(ink),
            maxLines = 6,
            keyboardOptions = KeyboardOptions(
                capitalization = KeyboardCapitalization.Sentences,
                imeAction = ImeAction.Default,
            ),
            decorationBox = { inner ->
                Box {
                    if (value.text.isEmpty()) BasicText(placeholder, style = fieldStyle.copy(color = muted))
                    inner()
                }
            },
        )
        Box(
            Modifier
                .size(36.dp)
                .background(if (canSend) action else pillBg, CircleShape)
                .clickable(enabled = canSend) { if (value.text.isNotBlank()) putAway = suggestion; onSend() },
            contentAlignment = Alignment.Center,
        ) {
            Icon(UpArrowIcon, "Send", Modifier.size(20.dp), tint = if (canSend) actionInk else muted)
        }
    }
    }
}

private fun composeIcon(name: String, path: String): ImageVector =
    ImageVector.Builder(name, 24.dp, 24.dp, 24f, 24f)
        .addPath(PathParser().parsePathString(path).toNodes(), fill = SolidColor(Color.White))
        .build()

private val PlusIcon by lazy { composeIcon("Plus", "M19 13h-6v6h-2v-6H5v-2h6V5h2v6h6v2z") }
private val UpArrowIcon by lazy { composeIcon("SendUp", "M4 12l1.41 1.41L11 7.83V20h2V7.83l5.58 5.59L20 12l-8-8-8 8z") }
private val RecentImageIcon by lazy {
    composeIcon(
        "RecentImage",
        "M19 7v2.99s-1.99.01-2 0V7h-3s.01-1.99 0-2h3V2h2v3h3v2h-3zm-3 4V8h-3V5H5c-1.1 0-2 .9-2 2v12c0 1.1.9 2 2 2h12c1.1 0 2-.9 2-2v-8h-3zM5 19l3-4 2 3 3-4 4 5H5z",
    )
}
val StopSquareIcon by lazy { composeIcon("Stop", "M6 6h12v12H6z") }

@Composable
private fun SpeechMenu(link: Link, ink: Color) {
    val voice = link.speech
    val version = voice.outputVersion
    val opens = voice.canSave || voice.localReady || voice.masked
    val context = LocalContext.current
    // Android names Bluetooth headphones only to an app allowed "Nearby devices". Not asked for in the assistant sheet, which
    // cannot show the question.
    val allow = if (LocalActivityResultRegistryOwner.current == null) null
        else rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { voice.refresh() }
    var open by remember(version, opens) { mutableStateOf(false) }
    val label = if (voice.state == "unavailable") "Unavailable" else voice.output
    Box {
        BasicText("${voice.mode.short}\n$label", Modifier.width(78.dp).clickable(
            enabled = opens, role = Role.Button, onClickLabel = "Choose speech for ${voice.output}",
        ) { open = true }.padding(vertical = 5.dp), maxLines = 2, overflow = TextOverflow.Ellipsis,
            style = TextStyle(color = ink, fontSize = 12.sp, lineHeight = 15.sp, textAlign = androidx.compose.ui.text.style.TextAlign.Center))
        // Keep the conversation focused while choosing a policy.
        DropdownMenu(open, onDismissRequest = { open = false },
            properties = androidx.compose.ui.window.PopupProperties(focusable = false)) {
            androidx.compose.material3.DropdownMenuItem(enabled = false, onClick = {},
                text = { androidx.compose.material3.Text(voice.output) })
            for (choice in SpeechMode.entries) androidx.compose.material3.DropdownMenuItem(
                enabled = voice.canSave,
                text = { androidx.compose.material3.Text(choice.label + if (choice == voice.mode) " ✓" else "") },
                onClick = { open = false; voice.select(choice, version) },
            )
            if (voice.canSave) androidx.compose.material3.DropdownMenuItem(
                enabled = voice.mode != SpeechMode.Manual,
                text = { androidx.compose.material3.Text("Also when June is closed" + if (voice.whenClosed) " ✓" else "") },
                onClick = { open = false; voice.speakWhenClosed(!voice.whenClosed, version) },
            )
            if (voice.masked) {
                val allowed = context.checkSelfPermission(android.Manifest.permission.BLUETOOTH_CONNECT) == android.content.pm.PackageManager.PERMISSION_GRANTED
                androidx.compose.material3.DropdownMenuItem(
                    enabled = !allowed && allow != null,
                    text = { androidx.compose.material3.Text(when {
                        allowed -> "Reconnect these headphones to use Automatic"
                        allow == null -> "Open June full screen to allow Automatic on Bluetooth"
                        else -> "Allow Automatic on Bluetooth…"
                    }) },
                    onClick = { open = false; allow?.launch(android.Manifest.permission.BLUETOOTH_CONNECT) },
                )
            }
            if (voice.localReady) {
                androidx.compose.material3.HorizontalDivider()
                for ((label, here) in listOf("Voice · kit" to false, "Voice · this phone" to true)) androidx.compose.material3.DropdownMenuItem(
                    text = { androidx.compose.material3.Text(label + if (here == voice.local) " ✓" else "") },
                    onClick = { open = false; voice.speakHere(here, version) },
                )
            }
        }
    }
}
