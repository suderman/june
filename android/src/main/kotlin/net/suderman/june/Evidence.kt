package net.suderman.june

import android.net.Uri
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import org.json.JSONArray
import org.json.JSONObject

/**
 * Recall evidence June cited, as its source shows it (Jon, 2026-12-18), over the screen until back or a tap beside it:
 * a chat in its app's bubbles and colours, Slack's rows, or an email or event as a page, the cited message marked
 * among those around it. The daemon reads it (src/evidence.ts); the rows and looks are the desktop's (evidence.mjs),
 * through DECISIONS. REF is evidence.mjs evidenceOf's { path, line }.
 */
@Composable
internal fun EvidenceOverlay(ref: JSONObject, attachments: Attachments, decisions: Decisions, close: () -> Unit) {
    // Null while asking; then the page's parts, or an empty object when it could not be read.
    val page by produceState<JSONObject?>(null, ref) {
        val path = "evidence/${ref.optInt("line")}/${Uri.encode(ref.optString("path"))}"
        val evidence = attachments.bytes(path)?.let { runCatching { JSONObject(String(it)) }.getOrNull() }
        value = if (evidence == null) JSONObject() else runCatching {
            val now = System.currentTimeMillis()
            JSONObject()
                .put("look", JSONObject(decisions.call("evidence.evidenceLook", evidence.optString("source"))))
                .put("header", JSONObject(decisions.call("evidence.evidenceHeader", evidence, now)))
                .put("rows", JSONArray(decisions.call("evidence.evidenceRows", evidence, now)))
                .put("fields", JSONArray(decisions.call("evidence.evidenceFields", evidence)))
                .put("evidence", evidence)
        }.getOrDefault(JSONObject())
    }
    Dialog(close, DialogProperties(usePlatformDefaultWidth = false, decorFitsSystemWindows = false)) {
        Box(
            Modifier.fillMaxSize().background(Color.Black.copy(alpha = 0.86f))
                .clickable(interactionSource = remember { MutableInteractionSource() }, indication = null, onClick = close).safeDrawingPadding().padding(12.dp),
            contentAlignment = Alignment.Center,
        ) {
            val p = page
            when {
                p == null -> Text("loading…", color = Color.White, fontSize = 16.sp)
                !p.has("look") -> Text("June could not read this evidence. Recall may have rebuilt that day since she cited it.", color = Color.White, fontSize = 16.sp, modifier = Modifier.padding(24.dp))
                else -> EvidencePage(p)
            }
        }
    }
}

/**
 * Recall evidence as a MediaSheet's body, or, not FULL, as a page of its own on the preview's ground.
 */
@Composable
internal fun EvidenceSheetBody(
    path: String,
    attachments: Attachments,
    decisions: Decisions,
    modifier: Modifier = Modifier,
    full: Boolean = true,
    onLoaded: (title: String, source: String) -> Unit = { _, _ -> },
) {
    val page by produceState<JSONObject?>(null, path, attachments) {
        val evidence = attachments.bytes(path)?.let { runCatching { JSONObject(String(it)) }.getOrNull() }
        value = if (evidence == null) JSONObject() else runCatching {
            val now = System.currentTimeMillis()
            val header = JSONObject(decisions.call("evidence.evidenceHeader", evidence, now))
            JSONObject()
                .put("look", JSONObject(decisions.call("evidence.evidenceLook", evidence.optString("source"))))
                .put("header", header)
                .put("rows", JSONArray(decisions.call("evidence.evidenceRows", evidence, now)))
                .put("fields", JSONArray(decisions.call("evidence.evidenceFields", evidence)))
                .put("evidence", evidence)
        }.getOrDefault(JSONObject())
    }
    LaunchedEffect(page) {
        val p = page ?: return@LaunchedEffect
        if (p.has("header")) {
            val title = p.optJSONObject("header")?.optString("title").orEmpty()
            val source = p.optJSONObject("evidence")?.optString("source").orEmpty()
            onLoaded(title, source)
        }
    }
    Box(modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
        val p = page
        when {
            p == null -> Text("loading…", color = Color.White, fontSize = 16.sp)
            !p.has("look") -> Text(
                "June could not read this evidence. Recall may have rebuilt that day since she cited it.",
                color = Color.White,
                fontSize = 16.sp,
                modifier = Modifier.padding(24.dp),
            )
            else -> EvidencePage(p, full)
        }
    }
}

internal val evidenceClient by lazy { okhttp3.OkHttpClient() }

private fun hex(value: String, fallback: Color = Color.Black): Color = runCatching { Color(android.graphics.Color.parseColor(value)) }.getOrDefault(fallback)

@Composable
private fun EvidencePage(page: JSONObject, full: Boolean = false) {
    val look = page.getJSONObject("look")
    val header = page.getJSONObject("header")
    val evidence = page.getJSONObject("evidence")
    val rows = (0 until page.getJSONArray("rows").length()).map { page.getJSONArray("rows").getJSONObject(it) }
    val fields = page.getJSONArray("fields")
    val isPage = evidence.has("email") || evidence.has("event")
    val group = evidence.optBoolean("group")
    val source = evidence.optString("source")
    val bubbles = look.optBoolean("bubbles")
    val radius = look.optInt("radius", 12).dp
    val base = TextStyle(fontSize = 15.sp, lineHeight = 20.sp)
    val boxShape = if (full) androidx.compose.ui.graphics.RectangleShape else RoundedCornerShape(12.dp)
    val headerShape = if (full) androidx.compose.ui.graphics.RectangleShape else RoundedCornerShape(topStart = 12.dp, topEnd = 12.dp)
    Column(
        (if (full) Modifier.fillMaxSize() else Modifier.fillMaxWidth().widthIn(max = 560.dp))
            .background(hex(look.optString("ground"), Color.White), boxShape)
            .clickable(interactionSource = remember { MutableInteractionSource() }, indication = null) {},
    ) {
        Column(Modifier.fillMaxWidth().background(hex(look.optString("header"), Color.White), headerShape).padding(horizontal = 16.dp, vertical = 10.dp)) {
            Text(header.optString("title"), style = base.copy(fontSize = 16.sp, fontWeight = FontWeight.SemiBold, color = hex(look.optString("headerInk"))), maxLines = 1, overflow = TextOverflow.Ellipsis)
            Text(header.optString("meta"), style = base.copy(fontSize = 12.sp, color = hex(look.optString("headerMeta"))), maxLines = 1, overflow = TextOverflow.Ellipsis)
        }
        if (isPage) {
            Column(Modifier.fillMaxWidth().verticalScroll(rememberScrollState()).padding(16.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                for (i in 0 until fields.length()) {
                    val f = fields.getJSONArray(i)
                    Row { Text(f.optString(0), Modifier.size(width = 64.dp, height = 20.dp), style = base.copy(fontSize = 13.sp, color = hex(look.optString("meta")))); Text(f.optString(1), style = base.copy(fontSize = 13.sp, color = hex(look.optString("theirsInk")))) }
                }
                if (evidence.has("email")) {
                    Box(Modifier.padding(top = 4.dp).fillMaxWidth().height(1.dp).background(Color.Black.copy(alpha = 0.1f)))
                    SelectionContainer { Text(evidence.optJSONArray("messages")?.optJSONObject(0)?.optString("text").orEmpty(), style = base.copy(fontSize = 14.sp, color = hex(look.optString("theirsInk")))) }
                }
            }
            return@Column
        }
        val list = rememberLazyListState()
        val cited = rows.indexOfFirst { it.optBoolean("cited") }
        LaunchedEffect(cited) { if (cited >= 0) list.scrollToItem(cited, -200) }
        SelectionContainer {
            LazyColumn(Modifier.fillMaxWidth(), state = list, contentPadding = androidx.compose.foundation.layout.PaddingValues(vertical = 10.dp)) {
                itemsIndexed(rows, key = { _, r -> r.optString("key") }) { _, r ->
                    if (r.optString("kind") == "day") {
                        Box(Modifier.fillMaxWidth().padding(vertical = 8.dp), contentAlignment = Alignment.Center) {
                            val telegram = source == "telegram"
                            Text(
                                r.optString("text"),
                                Modifier.background(if (telegram) Color.Black.copy(alpha = 0.22f) else Color.Transparent, RoundedCornerShape(12.dp)).padding(horizontal = 10.dp, vertical = 3.dp),
                                style = base.copy(fontSize = 12.sp, fontWeight = FontWeight.SemiBold, color = if (telegram) Color.White else hex(look.optString("meta"))),
                            )
                        }
                        return@itemsIndexed
                    }
                    val mine = r.optBoolean("me")
                    val isCited = r.optBoolean("cited")
                    val photo = r.optBoolean("photo") && r.optString("text").isEmpty()
                    val words = if (photo) "📷 Photo" else r.optString("text")
                    val mark = if (isCited) hex(look.optString("cite")).copy(alpha = if (bubbles) 0.7f else 1f) else Color.Transparent
                    if (bubbles) {
                        Box(Modifier.fillMaxWidth().background(mark).padding(start = 12.dp, end = 12.dp, top = 2.dp, bottom = if (r.optBoolean("last")) 8.dp else 2.dp), contentAlignment = if (mine) Alignment.CenterEnd else Alignment.CenterStart) {
                            Column(
                                Modifier.widthIn(max = 300.dp).background(hex(look.optString(if (mine) "mine" else "theirs")), RoundedCornerShape(radius))
                                    .then(if (isCited) Modifier.border(2.dp, Color(0xFFE2B93B), RoundedCornerShape(radius)) else Modifier).padding(horizontal = 12.dp, vertical = 7.dp),
                            ) {
                                if (!mine && group && r.optBoolean("first")) Text(r.optString("who"), style = base.copy(fontSize = 13.sp, fontWeight = FontWeight.SemiBold, color = hex(r.optString("colour"))))
                                Text(words, style = base.copy(color = hex(look.optString(if (mine) "mineInk" else "theirsInk")), fontStyle = if (photo) FontStyle.Italic else FontStyle.Normal))
                                Text(r.optString("time"), Modifier.align(Alignment.End), style = base.copy(fontSize = 11.sp, lineHeight = 13.sp, color = hex(look.optString(if (mine) "mineMeta" else "meta"))))
                            }
                        }
                    } else {
                        Row(Modifier.fillMaxWidth().background(mark).padding(horizontal = 16.dp, vertical = 2.dp)) {
                            Box(Modifier.size(36.dp)) {
                                if (r.optBoolean("first")) Box(Modifier.size(36.dp).background(hex(r.optString("colour")), RoundedCornerShape(6.dp)), contentAlignment = Alignment.Center) {
                                    Text(r.optString("initials"), style = base.copy(fontSize = 14.sp, fontWeight = FontWeight.Bold, color = Color.White))
                                }
                            }
                            Column(Modifier.padding(start = 10.dp)) {
                                if (r.optBoolean("first")) Row(verticalAlignment = Alignment.Bottom) {
                                    Text(r.optString("who"), style = base.copy(fontWeight = FontWeight.Black, color = hex(look.optString("theirsInk"))))
                                    Text(r.optString("time"), Modifier.padding(start = 8.dp), style = base.copy(fontSize = 12.sp, color = hex(look.optString("meta"))))
                                }
                                Text(words, style = base.copy(color = hex(look.optString("theirsInk"))))
                            }
                        }
                    }
                }
            }
        }
    }
}
