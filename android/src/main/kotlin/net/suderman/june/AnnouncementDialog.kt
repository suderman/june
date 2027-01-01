package net.suderman.june

import android.app.TimePickerDialog
import android.media.AudioDeviceInfo
import android.media.AudioManager
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp

@Composable
internal fun AnnouncementDialog(close: () -> Unit) {
    val context = LocalContext.current
    val audio = context.getSystemService(AudioManager::class.java)
    val output = Route.now(audio)
    var settings by remember { mutableStateOf(AnnounceSettings.load(context)) }
    fun save(next: AnnounceSettings) {
        settings = next
        next.save(context)
    }
    fun hour(value: Int, change: (Int) -> Unit) {
        TimePickerDialog(context, { _, h, m -> change(h * 60 + m) }, value / 60, value % 60, true).show()
    }
    fun time(minutes: Int) = "%02d:%02d".format(minutes / 60, minutes % 60)
    AlertDialog(onDismissRequest = close, title = { Text("Announcements") },
        confirmButton = { TextButton(onClick = close) { Text("Done") } },
        text = {
            Column(Modifier.verticalScroll(rememberScrollState())) {
                @Composable fun toggle(label: String, on: Boolean, change: (Boolean) -> Unit) {
                    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                        Text(label, Modifier.weight(1f))
                        Switch(on, onCheckedChange = change)
                    }
                }
                toggle("Announce updates", settings.enabled) { save(settings.copy(enabled = it, since = System.currentTimeMillis())) }
                Text("Even when June is closed. Uses this phone’s voice or a short chime. Radio takes priority.")
                toggle("Headphones only", settings.headphones) { save(settings.copy(headphones = it)) }
                if (output != null && audio.getDevices(AudioManager.GET_DEVICES_OUTPUTS).any {
                        it.id == output.id && it.type == AudioDeviceInfo.TYPE_BLUETOOTH_A2DP
                    }) {
                    if (output.key == null) Text("Allow Nearby devices in the speech menu to identify Bluetooth headphones.")
                    else toggle("Use ${output.label} as headphones", settings.headsetKey == output.key) {
                        if (Route.now(audio) == output) save(settings.copy(headsetKey = if (it) output.key else null))
                    }
                } else if (settings.headsetKey != null) {
                    TextButton(onClick = { save(settings.copy(headsetKey = null)) }) { Text("Forget Bluetooth headphones") }
                }
                toggle("Urgent only", settings.urgentOnly) { save(settings.copy(urgentOnly = it)) }
                if (settings.urgentOnly) Text("Only blocked agents and questions.")
                HorizontalDivider(Modifier.padding(vertical = 8.dp))
                ModeChoice("Default", settings.mode, false) { save(settings.copy(mode = it!!)) }
                for (kind in Bulletin.entries) ModeChoice(kind.label, settings.overrides[kind], true) {
                    val modes = if (it == null) settings.overrides - kind else settings.overrides + (kind to it)
                    save(settings.copy(overrides = modes))
                }
                Text("Interrupt asks media to pause. Duck asks it to lower volume. Mix plays only the chime over other audio.")
                Text("Volume · ${settings.volume}%", Modifier.padding(top = 12.dp))
                Slider(settings.volume.toFloat(), { save(settings.copy(volume = it.toInt())) }, valueRange = 0f..100f)
                Text("Quiet hours · local time")
                Row {
                    TextButton(onClick = { hour(settings.quietFrom) { save(settings.copy(quietFrom = it)) } }) {
                        Text("From ${time(settings.quietFrom)}")
                    }
                    TextButton(onClick = { hour(settings.quietUntil) { save(settings.copy(quietUntil = it)) } }) {
                        Text("Until ${time(settings.quietUntil)}")
                    }
                }
                Text("Set both times equal to turn quiet hours off.")
            }
        })
}

@Composable
private fun ModeChoice(label: String, value: Interruption?, category: Boolean, choose: (Interruption?) -> Unit) {
    var open by remember { mutableStateOf(false) }
    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
        Text(label, Modifier.weight(1f))
        Box {
            TextButton(onClick = { open = true }) { Text(value?.name ?: "Default") }
            DropdownMenu(open, onDismissRequest = { open = false }) {
                if (category) DropdownMenuItem(text = { Text("Default") }, onClick = { open = false; choose(null) })
                for (mode in Interruption.entries) if (category || mode != Interruption.Off)
                    DropdownMenuItem(text = { Text(mode.name) }, onClick = { open = false; choose(mode) })
            }
        }
    }
}
