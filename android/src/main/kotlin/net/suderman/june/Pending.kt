package net.suderman.june

import android.content.Intent
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import java.time.Instant
import java.time.ZoneId
import java.time.format.DateTimeFormatter

/**
 * The outbox at the foot of the chat: each message or capture not yet in the conversation, with where it stands.
 * Waiting ones say when they were written; a delivered one keeps its words until the conversation shows it; a failed
 * one shows why in the error colour, with Edit (back to the draft, or the widget's box for a capture, to go with a new
 * id), Retry (the same id, after what waits) and Delete. A refused pairing says so; nothing in the outbox is lost to it.
 */
@Composable
fun Pending(entries: List<QueuedEntry>, paused: Boolean, palette: Style.Palette) {
    if (entries.isEmpty()) return
    val context = LocalContext.current
    val clock = DateTimeFormatter.ofPattern("H:mm")
    fun time(at: Long) = Instant.ofEpochMilli(at).atZone(ZoneId.systemDefault()).format(clock)
    val waiting = entries.count { it.waiting }
    Column(Modifier.fillMaxWidth().padding(top = 8.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
        if (paused && waiting > 0) Text("pairing needed; $waiting waiting to send", color = palette.accent, fontSize = 13.sp)
        for (e in entries) {
            val failed = e.state == QueuedEntry.FAILED
            Column(Modifier.fillMaxWidth().background(palette.field, RoundedCornerShape(8.dp)).padding(horizontal = 10.dp, vertical = 6.dp)) {
                val words = (if (e.kind == "capture") "TODO: " else "") + glance(e.text).ifBlank { e.files.joinToString(", ") { it.name } }
                Text(words, color = palette.pageInk, fontSize = 14.sp, maxLines = 2, overflow = TextOverflow.Ellipsis)
                val attached = if (e.files.isNotEmpty() && e.text.isNotBlank()) " · ${e.files.size} attached" else ""
                val status = when (e.state) {
                    QueuedEntry.SENDING -> "sending…"
                    QueuedEntry.ACCEPTED -> "delivered ${time(e.deliveredAt)}, waiting for June"
                    QueuedEntry.FAILED -> "not sent: ${e.error}"
                    else -> "waiting for June · written ${time(e.writtenAt)}"
                }
                Row(verticalAlignment = androidx.compose.ui.Alignment.CenterVertically) {
                    Text(status + attached, color = if (failed) palette.fail else palette.muted, fontSize = 12.sp, modifier = Modifier.weight(1f))
                    if (failed) Action("Retry", palette) { Delivery.retry(context, e.id) }
                    if (failed || e.state == QueuedEntry.QUEUED) {
                        Action("Edit", palette) {
                            // A capture stays in the outbox while its words are in the + box: Add replaces it, Cancel keeps it.
                            if (e.kind == "capture") context.startActivity(
                                Intent(context, QuickAddActivity::class.java).putExtra("text", e.text).putExtra("replace", e.id).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
                            )
                            else Delivery.take(context, e.id) { entry, bytes ->
                                if (entry == null) return@take
                                Outbox.restore(entry.text, bytes)
                                // Into the draft on disk at once, so the words outlast the process as they did in the outbox.
                                Outbox.flush()
                            }
                        }
                        Action("Delete", palette) { Delivery.take(context, e.id) { _, _ -> } }
                    }
                }
            }
        }
    }
}

@Composable
private fun Action(label: String, palette: Style.Palette, onClick: () -> Unit) {
    Text(label, color = palette.pageInk, fontSize = 12.sp, modifier = Modifier.clickable(onClick = onClick).padding(start = 12.dp, top = 6.dp, bottom = 6.dp))
}
