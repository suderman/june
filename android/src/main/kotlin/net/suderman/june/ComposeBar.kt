package net.suderman.june

import android.Manifest
import android.content.ContentUris
import android.content.Context
import android.content.pm.PackageManager
import android.graphics.BitmapFactory
import android.media.AudioManager
import android.net.Uri
import android.provider.MediaStore
import android.util.Base64
import androidx.activity.compose.LocalActivityResultRegistryOwner
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.layout.wrapContentSize
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicText
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.Icon
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.graphics.vector.PathParser
import androidx.compose.ui.graphics.vector.group
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.layout.Layout
import androidx.compose.ui.layout.layoutId
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.platform.LocalSoftwareKeyboardController
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextRange
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.input.TextFieldValue
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.IntRect
import androidx.compose.ui.unit.IntSize
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.window.Popup
import androidx.compose.ui.window.PopupPositionProvider
import androidx.compose.ui.window.PopupProperties
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.withContext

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
 * Shared Muse-style rounded compose bar used across June's chat page, the embedded Terminal page, and the task sheet:
 * a single plus button (tap for screenshot/camera/photos/files; long press for screenshot) on the left, multi-line text
 * field (onscreen Return inserts a newline) in the middle, and a circular up-arrow send button on the right, all
 * enclosed in one rounded bar.
 *
 * SUGGESTION is what the agent will likely hear next (src/suggest.ts), offered on a line above the words while the box is
 * empty and ON_SEND_SUGGESTION is given (Jon, 2026-12-21): its arrow sends it as it is, a tap on its words puts it in the
 * box to edit with the keyboard up, ✕ puts it away for this turn, and typing ignores it. The box is never filled.
 *
 * OFFERS are the answers to a question (src/answers.ts; Jon, 2026-12-28, from Muse), stacked there in the suggestion's place:
 * a tap sends one, a long press puts it in the box. TURN is the question, so another one's are offered afresh.
 *
 * PROMPTS puts a pencil beside the microphone while the field is empty, and what it brings (Prompts.kt) in the offers' place;
 * ON_PROMPT asks. ON_SEEK puts a magnifier before it, for June's search in this bar's place.
 *
 * While there is something suggested the pencil only hides and shows it; held, it asks for others (Jon, 2027-01-02).
 * With UNFOLDED, for a bar that stands over what it answers (the terminal's), nothing suggested is drawn until the pencil,
 * which wears how many wait, is pressed; ✕ folds them behind it again rather than losing them (Jon, 2027-01-02).
 * REPLY is drawn before the pencil while the field is empty: what can be done with the last words said.
 *
 * With DICTATING and an empty field, the microphone has Send's place, and the page puts Send beside what is attached
 * (SendArrow; Jon, 2026-12-28). A recording takes the whole bar.
 *
 * Words that fit on one line stand between the buttons. Longer ones get the bar's whole width, and the buttons a row
 * below them (Jon, 2026-12-27: "kinda cramped").
 */
@Composable
internal fun ComposeBar(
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
    chatMenu: androidx.compose.runtime.MutableState<Boolean>? = null,
    suggestion: String = "",
    onSendSuggestion: ((String) -> Unit)? = null,
    offers: List<String> = emptyList(),
    prompts: Prompts? = null,
    onPrompt: () -> Unit = {},
    unfolded: androidx.compose.runtime.MutableState<Boolean>? = null,
    reply: (@Composable () -> Unit)? = null,
    onSeek: (() -> Unit)? = null,
    turn: String = "",
    speech: Link? = null,
    dictating: Dictating? = null,
    onRecord: (() -> Unit)? = null,
    attachMenu: @Composable (dismiss: () -> Unit) -> Unit,
) {
    val context = LocalContext.current
    val haptics = LocalHapticFeedback.current
    // This turn's suggestion once sent, answered or put away; the next turn's comes back.
    var putAway by remember(turn) { mutableStateOf("") }
    val prompted = prompts?.texts.orEmpty()
    val first = offers.firstOrNull() ?: suggestion
    @Suppress("NAME_SHADOWING") val offers = prompted.ifEmpty { offers }
    // Sent or put away: all that was suggested is done with, prepared and asked for alike.
    val settle = { putAway = first; prompts?.drop(); Unit }
    val waiting = onSendSuggestion != null && (prompted.isNotEmpty() || first.isNotEmpty() && first != putAway) && value.text.isEmpty() && (dictating == null || dictating.stage == Dictating.Stage.Idle)
    val here = remember(turn, first) { mutableStateOf(true) }
    val out = unfolded ?: here
    val offered = waiting && out.value
    val putOff = { if (unfolded != null) unfolded.value = false else settle() }
    // Those just asked for are shown as they come.
    androidx.compose.runtime.LaunchedEffect(prompted) { if (prompted.isNotEmpty()) out.value = true }
    val focus = remember { FocusRequester() }
    val keyboard = LocalSoftwareKeyboardController.current
    val leave = LocalLeave.current
    val menuOpen = chatMenu ?: remember { mutableStateOf(false) }
    // The assistant sheet (JuneSession) is a VoiceInteractionSession, not a ComponentActivity, so it has no
    // ActivityResultRegistryOwner; route a missing permission through AttachActivity instead of crashing composition.
    val askPermission = if (LocalActivityResultRegistryOwner.current != null) {
        rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { granted ->
            if (granted) onRecentImage()
        }
    } else null
    val recent: () -> Unit = {
        if (RecentGallery.hasPermission(context) || RecentGallery.nextImage(context, emptySet()) != null) {
            onRecentImage()
        } else if (askPermission != null) {
            askPermission.launch(Manifest.permission.READ_MEDIA_IMAGES)
        } else {
            AttachActivity.open(context, "gallery", fromSheet = true)
            leave()
        }
    }
    val ink = palette.pageInk
    val muted = palette.muted
    val pillBg = palette.pill
    val action = palette.action
    val actionInk = if (palette.dark) palette.page else Color.White
    // What the user writes is in the comic's lettering, as the desktop's boxes have it.
    val fieldStyle = palette.type.lettering.copy(color = ink, fontSize = 15.sp, lineHeight = 20.sp)

    Column(
        modifier
            .fillMaxWidth()
            .then(
                if (framed) Modifier
                    .background(palette.field, RoundedCornerShape(26.dp))
                    .border(1.dp, palette.rule, RoundedCornerShape(26.dp))
                else Modifier,
            )
            .padding(horizontal = 4.dp, vertical = 3.dp),
    ) {
    val edit: (String) -> Unit = { words ->
        onValueChange(TextFieldValue(words, TextRange(words.length)))
        runCatching { focus.requestFocus() }
        keyboard?.show()
    }
    // They slide open and shut, still to be seen while they go.
    var stood by remember { mutableStateOf(offers) }
    if (offers.isNotEmpty()) androidx.compose.runtime.SideEffect { stood = offers }
    androidx.compose.animation.AnimatedVisibility(
        offered && offers.isNotEmpty(), enter = androidx.compose.animation.expandVertically(androidx.compose.animation.core.tween(160)) + androidx.compose.animation.fadeIn(),
        exit = androidx.compose.animation.shrinkVertically(androidx.compose.animation.core.tween(160)) + androidx.compose.animation.fadeOut(),
    ) { Offers(offers.ifEmpty { stood }, palette, ink, action, { settle(); onSendSuggestion?.invoke(it) }, edit, putOff) }
    if (offered && offers.isEmpty()) Row(Modifier.fillMaxWidth().padding(start = 2.dp, bottom = 4.dp), verticalAlignment = Alignment.CenterVertically) {
        Box(
            Modifier
                .weight(1f)
                .background(action.copy(alpha = 0.08f), RoundedCornerShape(18.dp))
                .border(1.dp, action.copy(alpha = 0.35f), RoundedCornerShape(18.dp))
                .clickable(onClickLabel = "Edit the suggestion", role = Role.Button) { edit(suggestion) }
                .padding(horizontal = 12.dp, vertical = 8.dp),
        ) { BasicText(suggestion, style = fieldStyle.copy(fontStyle = FontStyle.Italic), maxLines = 1, overflow = TextOverflow.Ellipsis) }
        Box(Modifier.width(6.dp))
        Box(
            Modifier
                .size(SLOT)
                .background(action, CircleShape)
                .clickable(onClickLabel = "Send the suggestion", role = Role.Button) { putAway = suggestion; onSendSuggestion?.invoke(suggestion) },
            contentAlignment = Alignment.Center,
        ) { Icon(UpArrowIcon, "Send the suggestion", Modifier.size(20.dp), tint = actionInk) }
        Box(
            Modifier.size(SLOT).clickable(onClickLabel = "Put the suggestion away", role = Role.Button, onClick = putOff),
            contentAlignment = Alignment.Center,
        ) { BasicText("✕", style = TextStyle(color = muted, fontSize = 14.sp)) }
    }
    val start: () -> Unit = onRecord ?: { dictating?.start() }
    val askMicrophone = if (dictating != null && LocalActivityResultRegistryOwner.current != null) {
        rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { granted ->
            if (granted) start() else dictating.notice = MICROPHONE_REFUSED
        }
    } else null
    if (dictating != null && dictating.stage != Dictating.Stage.Idle) DictationRow(dictating, palette, action, actionInk)
    else BarLayout(value.text) {
        Row(Modifier.layoutId("before")) {
        // ATTACH false: words only, without the attach button.
        if (attach) Box {
            Box(
                Modifier.size(SLOT).combinedClickable(
                    onClickLabel = "Attach",
                    onLongClickLabel = "Attach recent screenshot",
                    onClick = { menuOpen.value = true },
                    onLongClick = {
                        haptics.performHapticFeedback(HapticFeedbackType.LongPress)
                        menuOpen.value = false
                        recent()
                    },
                ),
                contentAlignment = Alignment.Center,
            ) { Icon(PlusIcon, "Attach", Modifier.size(22.dp), tint = ink) }
            DropdownMenu(
                menuOpen.value, onDismissRequest = { menuOpen.value = false },
                // Keep the chat field and keyboard up while adding several pictures.
                properties = androidx.compose.ui.window.PopupProperties(focusable = chatMenu == null),
            ) {
                androidx.compose.material3.DropdownMenuItem(
                    text = { androidx.compose.material3.Text("screenshot") },
                    onClick = recent,
                )
                attachMenu { menuOpen.value = false }
            }
        }
        if (speech != null && speech.speech.supported && speech.status is LinkStatus.Linked) SpeechMenu(speech, muted, action)
        }
        BasicTextField(
            value = value,
            onValueChange = onValueChange,
            modifier = fieldModifier
                .layoutId("words")
                .focusRequester(focus)
                .padding(horizontal = 8.dp, vertical = 10.dp)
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
        Row(Modifier.layoutId("after")) {
        val microphone = dictating != null && value.text.isEmpty()
        if (onSeek != null && value.text.isEmpty()) Box(
            Modifier.size(SLOT).clickable(onClickLabel = "Search what you and June said", role = Role.Button, onClick = onSeek),
            contentAlignment = Alignment.Center,
        ) { Icon(SeekIcon, "Search what you and June said", Modifier.size(20.dp), tint = muted) }
        if (value.text.isEmpty()) reply?.invoke()
        val folded = waiting && !offered
        if (onSendSuggestion != null && value.text.isEmpty() && (prompts != null || waiting))
            PromptPencil(prompts?.asking == true, muted, action, if (!folded) 0 else maxOf(1, offers.size), offered, if (prompts != null) onPrompt else null) { if (waiting) out.value = !out.value else onPrompt() }
        if (microphone) Box(
            Modifier
                .size(SLOT)
                .background(action, CircleShape)
                .clickable(onClickLabel = "Record a message", role = Role.Button) {
                    when {
                        context.checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED -> start()
                        askMicrophone != null -> askMicrophone.launch(Manifest.permission.RECORD_AUDIO)
                        else -> { AttachActivity.open(context, "microphone", fromSheet = true); leave() }
                    }
                },
            contentAlignment = Alignment.Center,
        ) { Icon(MicrophoneIcon, "Record a message", Modifier.size(20.dp), tint = actionInk) }
        if (!microphone) SendArrow(palette, canSend) { if (value.text.isNotBlank()) settle(); onSend() }
        }
    }
    }
}

/** The pencil that brings suggestions of what to say, writing while they are thought of, with how many are WAITING folded behind it. SHOWN, it hides them; held, it asks for others (AGAIN). */
@Composable
private fun PromptPencil(asking: Boolean, quiet: Color, busy: Color, waiting: Int, shown: Boolean, again: (() -> Unit)?, onClick: () -> Unit) {
    val does = if (shown) "Hide the suggestions" else if (waiting == 0) "Suggest what to say" else if (waiting == 1) "Show the suggestion" else "Show $waiting suggestions"
    val hand = remember { androidx.compose.animation.core.Animatable(0f) }
    androidx.compose.runtime.LaunchedEffect(asking) {
        if (asking) while (true) {
            hand.animateTo(1f, androidx.compose.animation.core.tween(420))
            hand.animateTo(0f, androidx.compose.animation.core.tween(200))
        } else hand.snapTo(0f)
    }
    Box(
        Modifier.size(SLOT).combinedClickable(enabled = !asking, onClickLabel = does, role = Role.Button, onLongClickLabel = "Suggest others", onLongClick = again, onClick = onClick),
        contentAlignment = Alignment.Center,
    ) {
        Icon(PencilIcon, if (asking) "Thinking of something to say" else does, Modifier.size(20.dp).graphicsLayer {
            if (asking) { translationX = (hand.value * 6 - 3).dp.toPx(); rotationZ = kotlin.math.sin(hand.value * 18f) * 9f }
        }, tint = if (asking || waiting > 0) busy else quiet)
        if (waiting > 0 && !asking) BasicText("$waiting", Modifier.align(Alignment.TopEnd).padding(top = 3.dp, end = 4.dp), style = TextStyle(color = busy, fontSize = 11.sp, lineHeight = 13.sp, fontWeight = androidx.compose.ui.text.font.FontWeight.Bold))
    }
}

/** The round arrow that sends, dim while there is nothing to. */
/** Up to three whole answers, one above the other in dashed outlines: a tap sends one, holding it puts it in the box. */
@Composable
private fun Offers(offers: List<String>, palette: Style.Palette, ink: Color, action: Color, send: (String) -> Unit, edit: (String) -> Unit, dismiss: () -> Unit) {
    val haptics = LocalHapticFeedback.current
    val corner = if (palette.console) 5.dp else 16.dp
    Column(Modifier.fillMaxWidth().padding(start = 3.dp, end = 3.dp, top = 4.dp, bottom = 5.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
            BasicText("tap to answer, hold to edit", Modifier.weight(1f).padding(start = 12.dp), style = TextStyle(color = palette.muted, fontSize = 12.sp))
            Box(Modifier.size(SLOT, 28.dp).clickable(onClickLabel = "Put the answers away", role = Role.Button, onClick = dismiss), contentAlignment = Alignment.Center) {
                Icon(ChipCross, "Put the answers away", Modifier.size(16.dp), tint = palette.muted)
            }
        }
        for (words in offers) Box(
            Modifier.fillMaxWidth().clip(RoundedCornerShape(corner)).background(action.copy(alpha = 0.06f))
                .drawBehind {
                    drawRoundRect(
                        action.copy(alpha = 0.7f), cornerRadius = androidx.compose.ui.geometry.CornerRadius(corner.toPx()),
                        style = androidx.compose.ui.graphics.drawscope.Stroke(1.5.dp.toPx(), pathEffect = androidx.compose.ui.graphics.PathEffect.dashPathEffect(floatArrayOf(6.dp.toPx(), 4.dp.toPx()))),
                    )
                }
                .combinedClickable(
                    role = Role.Button, onClickLabel = "Send this answer", onLongClickLabel = "Edit this answer",
                    onClick = { send(words) }, onLongClick = { haptics.performHapticFeedback(HapticFeedbackType.LongPress); edit(words) },
                )
                .padding(horizontal = 14.dp, vertical = 11.dp),
        ) { BasicText(words, style = palette.type.lettering.copy(color = ink, fontSize = 15.sp, lineHeight = 20.sp), maxLines = 4, overflow = TextOverflow.Ellipsis) }
    }
}

@Composable
internal fun SendArrow(palette: Style.Palette, canSend: Boolean, onSend: () -> Unit) = Box(
    Modifier.size(SLOT).background(if (canSend) palette.action else palette.pill, CircleShape).clickable(enabled = canSend, onClick = onSend),
    contentAlignment = Alignment.Center,
) { Icon(UpArrowIcon, "Send", Modifier.size(20.dp), tint = if (!canSend) palette.muted else if (palette.dark) palette.page else Color.White) }

/**
 * What waits to go with a message, in a row that scrolls: a tap on a picture shows it whole, and its ✕ takes it off
 * (Jon, 2026-12-28). A file has no picture to show, so a tap anywhere on it takes it off.
 */
@Composable
internal fun AttachedChips(items: List<Attachment>, palette: Style.Palette, modifier: Modifier = Modifier, enabled: Boolean = true, remove: (Attachment) -> Unit) {
    var shown by remember { mutableStateOf<Attachment?>(null) }
    val keyboard = LocalSoftwareKeyboardController.current
    Row(modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
        for (item in items) androidx.compose.runtime.key(item.key) {
            Row(Modifier.height(56.dp).clip(RoundedCornerShape(8.dp)).background(palette.field), verticalAlignment = Alignment.CenterVertically) {
                val thumb = item.thumb
                val off = Modifier.clickable(enabled, onClickLabel = "Remove ${item.name}", role = Role.Button) { remove(item) }
                if (thumb != null) {
                    val image = remember(item) { thumb.asImageBitmap() }
                    Box(Modifier.size(56.dp).clickable(enabled, role = Role.Button) { keyboard?.hide(); shown = item }, contentAlignment = Alignment.Center) {
                        Image(image, "Preview ${item.name}", Modifier.size(44.dp).clip(RoundedCornerShape(3.dp)))
                    }
                    Box(off.size(40.dp, 56.dp), contentAlignment = Alignment.Center) { Icon(ChipCross, "Remove ${item.name}", Modifier.size(18.dp), tint = palette.muted) }
                } else Row(off.fillMaxHeight().padding(horizontal = 10.dp), horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                    BasicText(item.name, Modifier.widthIn(max = 160.dp), style = TextStyle(color = palette.pageInk, fontSize = 13.sp), maxLines = 1, overflow = TextOverflow.Ellipsis)
                    Icon(ChipCross, "Remove ${item.name}", Modifier.size(18.dp), tint = palette.muted)
                }
            }
        }
    }
    val pictures = items.filter { it.picture }
    shown?.let { now -> if (now in pictures) AttachedPreview(pictures, now, { shown = it }) { shown = null } else shown = null }
}

/** One of PICTURES over everything, as it will be sent. A popup, since the assistant sheet's window can hold no dialog. */
@Composable
private fun AttachedPreview(pictures: List<Attachment>, now: Attachment, show: (Attachment) -> Unit, close: () -> Unit) {
    val at = pictures.indexOf(now)
    val picture by produceState<ImageBitmap?>(null, now) {
        value = null
        value = withContext(Dispatchers.Default) { runCatching { Base64.decode(now.data, Base64.NO_WRAP).let { BitmapFactory.decodeByteArray(it, 0, it.size) }?.asImageBitmap() }.getOrNull() } ?: now.thumb?.asImageBitmap()
    }
    // From the window's corner, not from the row it was opened in.
    val corner = remember { object : PopupPositionProvider { override fun calculatePosition(anchorBounds: IntRect, windowSize: IntSize, layoutDirection: LayoutDirection, popupContentSize: IntSize) = IntOffset.Zero } }
    Popup(corner, onDismissRequest = close, properties = PopupProperties(focusable = true, clippingEnabled = false)) {
        Box(Modifier.fillMaxSize().background(Color.Black.copy(alpha = 0.94f)).clickable(remember { MutableInteractionSource() }, null, onClick = close).safeDrawingPadding()) {
            Box(Modifier.fillMaxSize().padding(start = 12.dp, end = 12.dp, top = 60.dp, bottom = 60.dp).clipToBounds(), contentAlignment = Alignment.Center) {
                picture?.let { androidx.compose.runtime.key(now.key) { ZoomPicture(it, now.name, close) } }
            }
            Box(Modifier.align(Alignment.TopEnd).padding(12.dp)) { PreviewButton("Close preview", CloseIcon, onClick = close) }
            if (pictures.size > 1) Row(Modifier.align(Alignment.BottomCenter).padding(12.dp), horizontalArrangement = Arrangement.spacedBy(16.dp), verticalAlignment = Alignment.CenterVertically) {
                PreviewButton("Previous picture", ToolPrevious, enabled = at > 0) { show(pictures[at - 1]) }
                BasicText("${at + 1} of ${pictures.size}", style = TextStyle(color = Color.White, fontSize = 14.sp))
                PreviewButton("Next picture", ToolNext, enabled = at < pictures.size - 1) { show(pictures[at + 1]) }
            }
        }
    }
}

/** What a quiet button or the chosen pill is filled with. */
internal val Style.Palette.pill get() = when {
    neon -> Color(0xFF282242)
    console && dark -> Color(0xFF262A33)
    console -> Color(0xFFE5E9EF)
    else -> Color(0xFFE7DFD0)
}
/** The colour of what a tap does. */
internal val Style.Palette.action get() = when {
    neon -> Color(0xFF9D7BFF)
    console -> user
    else -> noteLine
}

/** One button's place in the bar, which stands 46 dp high with one line, as every page's bar does. */
internal val SLOT = 40.dp

/**
 * Places "before", "words" and "after" in one row while TEXT fits there on one line, and otherwise "words" across the
 * whole width above the other two. Only the width beside the buttons decides, so the bar cannot flip back and forth.
 */
@Composable
private fun BarLayout(text: String, content: @Composable () -> Unit) {
    Layout(content, Modifier.fillMaxWidth()) { parts, limits ->
        val loose = Constraints(maxWidth = limits.maxWidth)
        fun part(id: String) = parts.first { it.layoutId == id }
        val before = part("before").measure(loose)
        val after = part("after").measure(loose)
        val beside = (limits.maxWidth - before.width - after.width).coerceAtLeast(0)
        // No bar is wide enough for 200 characters, and measuring a pasted page on every keystroke would be slow.
        val long = text.length > 200 || '\n' in text ||
            text.isNotEmpty() && part("words").maxIntrinsicWidth(Constraints.Infinity) > beside
        val width = if (long) limits.maxWidth else beside
        val words = part("words").measure(Constraints(minWidth = width, maxWidth = width))
        val row = maxOf(before.height, after.height)
        val height = if (long) words.height + row else maxOf(row, words.height)
        layout(limits.maxWidth, height) {
            before.placeRelative(0, height - before.height)
            words.placeRelative(if (long) 0 else before.width, if (long) 0 else (height - words.height) / 2)
            after.placeRelative(limits.maxWidth - after.width, height - after.height)
        }
    }
}

/**
 * Holding power on June's sheet, as on her full screen: the hold that brings her up starts a recording if the message is
 * empty, and the next one stops and sends it. Without leave to use the microphone she only comes up: its own button asks.
 */
@Composable
internal fun PowerKey(showChat: () -> Unit) {
    val context = LocalContext.current
    val show by androidx.compose.runtime.rememberUpdatedState(showChat)
    LaunchedEffect(PowerHold.held) {
        if (!PowerHold.take(android.os.SystemClock.elapsedRealtime())) return@LaunchedEffect
        val message = Dictation.shown(context)
        message.power {
            if (Outbox.draft.isNotEmpty() || Outbox.items.isNotEmpty() || !Ear.installed(context) || Dictation.recording ||
                context.checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) return@power
            show()
            message.start()
        }
    }
}

/** Only the resumed full screen owns these shortcuts. A volume hold never waits for a permission answer. */
@Composable
internal fun MicrophoneKeys(showChat: () -> Unit) {
    val activity = androidx.activity.compose.LocalActivity.current as ConversationActivity
    val context = LocalContext.current
    val haptics = LocalHapticFeedback.current
    val view = androidx.compose.ui.platform.LocalView.current
    val show by androidx.compose.runtime.rememberUpdatedState(showChat)
    val keyguard = context.getSystemService(android.app.KeyguardManager::class.java)
    val screen = context.getSystemService(android.os.PowerManager::class.java)
    fun unlocked() = screen.isInteractive && !keyguard.isDeviceLocked && !keyguard.isKeyguardLocked
    fun empty() = Outbox.draft.isEmpty() && Outbox.items.isEmpty()
    fun ready() = empty() && Ear.installed(context) && !Dictation.recording

    // A permission answer can arrive before resume, or after leaving the screen. It can only start, never send.
    var asking by remember { mutableStateOf(false) }
    val ask = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { granted ->
        if (asking) {
            asking = false
            if (!granted) Dictation.of(context).notice = MICROPHONE_REFUSED
            else if (unlocked() && ready()) Dictation.shown(context).start()
        }
    }
    androidx.lifecycle.compose.LifecycleStartEffect(Unit) {
        onStopOrDispose { asking = false }
    }
    // Held over the lock screen, and unlocked into this screen: as soon as it can hear, and not before, since the page may
    // still give way to the prompt.
    LaunchedEffect(PowerHold.held) {
        while (PowerHold.waits(android.os.SystemClock.elapsedRealtime())) {
            val power = ConversationActivity.power
            if (power != null && view.hasWindowFocus() && unlocked()) {
                PowerHold.drop()
                if (Dictation.shown(context).stage == Dictating.Stage.Idle) power()
            } else delay(100)
        }
    }
    androidx.lifecycle.compose.LifecycleResumeEffect(Unit) {
        val audio = context.getSystemService(AudioManager::class.java)
        val volume = VolumeTalk(Dictation.of(context), allowed = {
            !asking && !activity.isFinishing && view.hasWindowFocus() && unlocked() && empty() && audio.mode == AudioManager.MODE_NORMAL &&
                context.checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED
        }, ready = {
            Ear.installed(context) && !Dictation.recording && Dictation.shown(context) === Dictation.of(context)
        }, show = { show() })
        val calls = AudioManager.OnModeChangedListener { if (it != AudioManager.MODE_NORMAL) volume.interrupt() }
        audio.addOnModeChangedListener(context.mainExecutor, calls)
        activity.volume = volume
        val handle: () -> Unit = handle@{
            if (volume.pressed) return@handle
            if (asking || !view.hasWindowFocus() || !unlocked()) return@handle
            val message = Dictation.shown(context)
            message.power {
                if (!ready()) return@power
                show()
                if (context.checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED) message.start()
                else {
                    asking = true
                    ask.launch(Manifest.permission.RECORD_AUDIO)
                }
            }
        }
        ConversationActivity.power = handle
        onPauseOrDispose {
            volume.interrupt()
            activity.volume = null
            audio.removeOnModeChangedListener(calls)
            if (ConversationActivity.power === handle) ConversationActivity.power = null
        }
    }
}

internal const val MICROPHONE_REFUSED = "June may not use the microphone. Allow it for her in Android's settings."

/** The bar while a spoken message is recorded, recognised, or kept: throw it away on the left, while it still can be, and stop or send on the right. */
@Composable
private fun DictationRow(dictating: Dictating, palette: Style.Palette, action: Color, actionInk: Color) {
    val stage = dictating.stage
    val recording = stage == Dictating.Stage.Recording
    val kept = stage == Dictating.Stage.Kept
    // Back while it listens is its ✕ (Jon, 2026-12-29). What is kept, back leaves alone.
    androidx.activity.compose.BackHandler(dictating.open) { dictating.cancel() }
    // The last few seconds' loudness, a bar for each tenth, and the time.
    var levels by remember { mutableStateOf(emptyList<Float>()) }
    var seconds by remember { mutableStateOf(0L) }
    LaunchedEffect(recording) {
        while (true) {
            val now = dictating.recording ?: break
            seconds = now.millis / 1000
            if (!recording) break
            levels = (levels + now.level).takeLast(BARS)
            delay(100)
        }
    }
    // A long message has no touches in it to keep the screen on, and the screen going off would end it.
    val view = LocalView.current
    DisposableEffect(dictating.open) {
        view.keepScreenOn = dictating.open
        onDispose { view.keepScreenOn = false }
    }
    val style = TextStyle(color = palette.pageInk, fontSize = 15.sp, lineHeight = 20.sp)
    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
        if (stage == Dictating.Stage.Sending) Box(Modifier.size(SLOT))
        else Box(
            Modifier.size(SLOT).clickable(onClickLabel = "Throw the recording away", role = Role.Button) { dictating.cancel() }
                .semantics { contentDescription = "Throw the recording away" },
            contentAlignment = Alignment.Center,
        ) { BasicText("✕", Modifier.clearAndSetSemantics {}, style = style.copy(color = palette.muted)) }
        BasicText("%d:%02d".format(seconds / 60, seconds % 60), Modifier.padding(horizontal = 6.dp), style = style.copy(fontFeatureSettings = "tnum"))
        if (recording) Canvas(Modifier.weight(1f).height(24.dp).padding(horizontal = 6.dp)
            .semantics { contentDescription = "Listening"; liveRegion = LiveRegionMode.Polite }) {
            val step = size.width / BARS
            for ((i, level) in levels.withIndex()) {
                val tall = maxOf(step / 2, size.height * level)
                val x = size.width - (levels.size - i - 0.5f) * step
                drawLine(action, Offset(x, (size.height - tall) / 2), Offset(x, (size.height + tall) / 2), step / 2, StrokeCap.Round)
            }
        } else BasicText(
            when (stage) {
                Dictating.Stage.Opening -> "Opening the microphone…"
                Dictating.Stage.Working -> "Working out the words…"
                Dictating.Stage.Sending -> "Sending…"
                else -> dictating.notice
            },
            Modifier.weight(1f).padding(horizontal = 6.dp).semantics { liveRegion = LiveRegionMode.Polite },
            style = style.copy(color = if (kept) palette.pageInk else palette.muted, fontSize = 14.sp),
        )
        if (recording || kept) {
            val label = if (recording) "Stop and send" else "${dictating.again} the recording"
            Row(
                Modifier.height(SLOT).widthIn(min = SLOT).background(action, CircleShape)
                    .clickable(onClickLabel = label, role = Role.Button) { dictating.finish() }
                    .padding(horizontal = if (recording) 8.dp else 14.dp),
                verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.Center,
            ) {
                if (recording) Icon(UpArrowIcon, label, Modifier.size(20.dp), tint = actionInk)
                else BasicText(dictating.again, Modifier.semantics { contentDescription = label }, style = style.copy(color = actionInk, fontSize = 14.sp))
            }
        }
    }
}

/**
 * WORDS, the masthead's line under June's name. While an earbud's microphone takes down what is said (HandsFree.kt) the
 * microphone and "Listening" stand there instead, in a pill that overlaps the line, so nothing moves as it comes and goes.
 * TalkBack reads it there and does not call it out: that would be recorded, and the tone has told him.
 * DROP lowers it, clear of the tail of her name where that stands close above.
 */
@Composable
internal fun ListeningOr(palette: Style.Palette, drop: androidx.compose.ui.unit.Dp = 0.dp, words: @Composable (Modifier) -> Unit) = Box {
    if (!HandsFree.hears) return@Box words(Modifier)
    words(Modifier.graphicsLayer { alpha = 0f }.clearAndSetSemantics {})
    val ink = if (palette.dark) palette.page else Color.White
    Row(
        Modifier.matchParentSize().wrapContentSize(Alignment.CenterStart, unbounded = true).offset(y = drop)
            .background(palette.action, if (palette.console) androidx.compose.ui.graphics.RectangleShape else CircleShape)
            .padding(start = 7.dp, end = 11.dp, top = 3.dp, bottom = 3.dp),
        verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(5.dp),
    ) {
        Icon(MicrophoneIcon, null, Modifier.size(17.dp), tint = ink)
        BasicText("Listening", style = palette.type.button.copy(color = ink), maxLines = 1)
    }
}

private const val BARS = 32

private fun composeIcon(name: String, path: String): ImageVector =
    ImageVector.Builder(name, 24.dp, 24.dp, 24f, 24f)
        .addPath(PathParser().parsePathString(path).toNodes(), fill = SolidColor(Color.White))
        .build()

private val PlusIcon by lazy { composeIcon("Plus", "M19 13h-6v6h-2v-6H5v-2h6V5h2v6h6v2z") }
internal val FlagIcon by lazy { composeIcon("Flag", "M5 3H7.5V21.5H5Z M9 4H21L17.5 8.75L21 13.5H9Z") }
internal val PlayIcon by lazy { composeIcon("Replay", "M7 4.5V19.5L19.5 12Z") }
internal val PauseIcon by lazy { composeIcon("Pause", "M6.5 5H10V19H6.5Z M14 5H17.5V19H14Z") }
internal val SelectIcon by lazy { composeIcon("Select text", "M5 4H19V7.5H17V6H13V18H15.5V20H8.5V18H11V6H7V7.5H5Z") }
internal val ChipCross by lazy { composeIcon("Remove", "M19 6.41L17.59 5 12 10.59 6.41 5 5 6.41 10.59 12 5 17.59 6.41 19 12 13.41 17.59 19 19 17.59 13.41 12z") }
private val SeekIcon by lazy { strokeIcon("Seek", "M17.5 10.5a7 7 0 1 1-14 0a7 7 0 1 1 14 0M15.5 15.5l5.5 5.5") }
private val PencilIcon by lazy { composeIcon("Pencil", "M3 17.25V21h3.75L17.81 9.94l-3.75-3.75L3 17.25zM20.71 7.04c.39-.39.39-1.02 0-1.41l-2.34-2.34c-.39-.39-1.02-.39-1.41 0l-1.83 1.83 3.75 3.75 1.83-1.83z") }
private val UpArrowIcon by lazy { composeIcon("SendUp", "M4 12l1.41 1.41L11 7.83V20h2V7.83l5.58 5.59L20 12l-8-8-8 8z") }
private val MicrophoneIcon by lazy {
    composeIcon("Microphone", "M12 14c1.66 0 3-1.34 3-3V5c0-1.66-1.34-3-3-3S9 3.34 9 5v6c0 1.66 1.34 3 3 3zM17 11c0 2.76-2.24 5-5 5s-5-2.24-5-5H5c0 3.53 2.61 6.43 6 6.92V21h2v-3.08c3.39-.49 6-3.39 6-6.92h-2z")
}
val StopSquareIcon by lazy { composeIcon("Stop", "M6 6h12v12H6z") }

/** Where June is heard, a speaker or headphones, with a wave for replies read by themselves and a second for all of them. */
private fun speechIcon(aloud: Boolean, mode: SpeechMode): ImageVector {
    val waves = when (mode) { SpeechMode.Manual -> 0; SpeechMode.Filtered -> 1; SpeechMode.Everything -> 2 }
    fun nodes(path: String) = PathParser().parsePathString(path).toNodes()
    val white = SolidColor(Color.White)
    return ImageVector.Builder("Speech", 24.dp, 24.dp, 24f, 24f).apply {
        // Alone it stands in the middle, and with waves to the left of them.
        if (aloud) group(translationX = if (waves == 0) 4f else 0f) { addPath(nodes("M3 9v6h4l5 5V4L7 9H3z"), fill = white) }
        else group(scaleX = if (waves == 0) .9f else .7f, scaleY = if (waves == 0) .9f else .7f, pivotX = if (waves == 0) 12f else 1f, pivotY = 12f) {
            addPath(nodes("M12 1c-4.97 0-9 4.03-9 9v7c0 1.66 1.34 3 3 3h3v-8H5v-2c0-3.87 3.13-7 7-7s7 3.13 7 7v2h-4v8h3c1.66 0 3-1.34 3-3v-7c0-4.97-4.03-9-9-9z"), fill = white)
        }
        group(translationX = if (aloud) 0f else 2.3f) {
            if (waves > 0) addPath(nodes("M16.5 12c0-1.77-1.02-3.29-2.5-4.03v8.05c1.48-.73 2.5-2.25 2.5-4.02z"), fill = white)
            if (waves > 1) addPath(nodes("M14 3.23v2.06c2.89.86 5 3.54 5 6.71s-2.11 5.85-5 6.71v2.06c4.01-.91 7-4.49 7-8.77s-2.99-7.86-7-8.77z"), fill = white)
        }
    }.build()
}
private val SpeechOffIcon by lazy {
    composeIcon("SpeechOff", "M16.5 12c0-1.77-1.02-3.29-2.5-4.03v2.21l2.45 2.45c.03-.2.05-.41.05-.63zm2.5 0c0 .94-.2 1.82-.54 2.64l1.51 1.51C20.63 14.91 21 13.5 21 12c0-4.28-2.99-7.86-7-8.77v2.06c2.89.86 5 3.54 5 6.71zM4.27 3L3 4.27 7.73 9H3v6h4l5 5v-6.73l4.25 4.25c-.67.52-1.42.93-2.25 1.18v2.06c1.38-.31 2.63-.95 3.69-1.81L19.73 21 21 19.73l-9-9L4.27 3zM12 4L9.91 6.09 12 8.18V4z")
}

/** An icon for the setting of the output in use; its menu names that output and shows each choice with its icon. */
@Composable
private fun SpeechMenu(link: Link, quiet: Color, automatic: Color) {
    val voice = link.speech
    val version = voice.outputVersion
    val comic = StyleChoice.living && !StyleChoice.console
    val opens = voice.canSave || voice.localReady || voice.masked || Workshop.able || comic
    val context = LocalContext.current
    val haptics = LocalHapticFeedback.current
    // Android names Bluetooth headphones only to an app allowed "Nearby devices". Not asked for in the assistant sheet, which
    // cannot show the question.
    val allow = if (LocalActivityResultRegistryOwner.current == null) null
        else rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { voice.refresh() }
    var open by remember(version, opens) { mutableStateOf(false) }
    val off = voice.state == "unavailable"
    var announcements by remember { mutableStateOf(false) }
    if (announcements) AnnouncementDialog { announcements = false }
    val room: @Composable () -> Unit = { Box(Modifier.size(22.dp)) } // Lines the words up with those beside an icon.
    val icons = remember(voice.aloud) { SpeechMode.entries.associateWith { speechIcon(voice.aloud, it) } }
    Box {
        Box(Modifier.size(SLOT).clickable(
            enabled = opens, role = Role.Button, onClickLabel = "Choose speech for ${voice.output}",
        ) { open = true }, contentAlignment = Alignment.Center) {
            Icon(if (off) SpeechOffIcon else icons.getValue(voice.mode),
                "Speech ${voice.mode.label}, ${voice.output}" + if (off) ", unavailable" else "",
                Modifier.size(22.dp), tint = if (off || voice.mode == SpeechMode.Manual) quiet else automatic)
        }
        // Keep the conversation focused while choosing a policy.
        DropdownMenu(open, onDismissRequest = { open = false },
            properties = androidx.compose.ui.window.PopupProperties(focusable = false)) {
            androidx.compose.material3.DropdownMenuItem(enabled = false, onClick = {},
                text = { androidx.compose.material3.Text(voice.output) })
            for (choice in SpeechMode.entries) androidx.compose.material3.DropdownMenuItem(
                enabled = voice.canSave,
                leadingIcon = { Icon(icons.getValue(choice), null, Modifier.size(22.dp)) },
                text = { androidx.compose.material3.Text(choice.label + if (choice == voice.mode) " ✓" else "") },
                onClick = { open = false; voice.select(choice, version) },
            )
            if (voice.canSave) androidx.compose.material3.DropdownMenuItem(
                enabled = voice.mode != SpeechMode.Manual, leadingIcon = room,
                text = { androidx.compose.material3.Text("Also when June is closed" + if (voice.whenClosed) " ✓" else "") },
                onClick = { open = false; voice.speakWhenClosed(!voice.whenClosed, version) },
            )
            if (voice.masked) {
                val allowed = context.checkSelfPermission(android.Manifest.permission.BLUETOOTH_CONNECT) == android.content.pm.PackageManager.PERMISSION_GRANTED
                androidx.compose.material3.DropdownMenuItem(
                    enabled = !allowed && allow != null, leadingIcon = room,
                    text = { androidx.compose.material3.Text(when {
                        allowed -> "Reconnect these headphones to use Automatic"
                        allow == null -> "Open June full screen to allow Automatic on Bluetooth"
                        else -> "Allow Automatic on Bluetooth…"
                    }) },
                    onClick = { open = false; allow?.launch(android.Manifest.permission.BLUETOOTH_CONNECT) },
                )
            }
            // Above are this output's settings, below those for every output.
            androidx.compose.material3.HorizontalDivider()
            if (allow != null) androidx.compose.material3.DropdownMenuItem(
                leadingIcon = room, text = { androidx.compose.material3.Text("Announcements…") },
                onClick = { open = false; announcements = true },
            )
            if (Workshop.able) androidx.compose.material3.DropdownMenuItem(
                leadingIcon = room, text = { androidx.compose.material3.Text("Radio June" + if (Workshop.now.wanted) " ✓" else "") },
                onClick = { open = false; if (Workshop.now.wanted) Workshop.off() else Workshop.start(context) },
            )
            androidx.compose.material3.DropdownMenuItem(
                leadingIcon = room, text = { androidx.compose.material3.Text("Speak patter" + if (voice.patter) " ✓" else "") },
                onClick = { open = false; voice.speakPatter(!voice.patter, version) },
            )
            if (voice.localReady) {
                for ((label, here) in listOf("Voice · kit" to false, "Voice · this phone" to true)) androidx.compose.material3.DropdownMenuItem(
                    leadingIcon = room, text = { androidx.compose.material3.Text(label + if (here == voice.local) " ✓" else "") },
                    onClick = { open = false; voice.speakHere(here, version) },
                )
            }
            // The living comic's (desktop/sounds.mjs NAMES).
            if (comic) {
                androidx.compose.material3.HorizontalDivider()
                for ((level, label) in listOf("off" to "off", "clicks" to "only my clicks", "answers" to "her reactions too", "everything" to "everything")) androidx.compose.material3.DropdownMenuItem(
                    leadingIcon = room, text = { androidx.compose.material3.Text("Sounds · $label" + if (level == StyleChoice.sounds) " ✓" else "") },
                    onClick = { open = false; StyleChoice.sound(context, level) },
                )
            }
        }
    }
}
