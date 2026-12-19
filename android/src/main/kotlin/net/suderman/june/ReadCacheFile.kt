package net.suderman.june

import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.nio.file.Files
import java.nio.file.StandardCopyOption

/** The file holds only complete snapshots. All access is serialized by ReadCache. */
internal class ReadCacheFile(private val file: File) {
    private val tmp = File(file.parentFile, "${file.name}.tmp")

    fun load(): JSONObject = runCatching {
        tmp.delete()
        if (file.length() !in 1..MAX_BYTES.toLong()) JSONObject()
        else JSONObject(stateWords(file.readText())).takeIf { it.optInt("version") == 1 } ?: JSONObject()
    }.getOrDefault(JSONObject())

    fun save(record: JSONObject) {
        bound(record)
        val bytes = record.put("version", 1).toString().toByteArray()
        check(bytes.size <= MAX_BYTES)
        writeAtomic(file, bytes)
    }

    fun delete() {
        Files.deleteIfExists(file.toPath())
        Files.deleteIfExists(tmp.toPath())
    }

    companion object {
        fun writeAtomic(file: File, bytes: ByteArray) {
            file.parentFile?.mkdirs()
            val tmp = File(file.parentFile, "${file.name}.tmp")
            try {
                tmp.outputStream().use { it.write(bytes); it.fd.sync() }
                Files.move(tmp.toPath(), file.toPath(), StandardCopyOption.ATOMIC_MOVE, StandardCopyOption.REPLACE_EXISTING)
            } finally {
                tmp.delete()
            }
        }

        const val MAX_BYTES = 2_000_000
        const val MAX_AGE = 7 * 24 * 60 * 60 * 1000L
        private val parts = listOf("chat", "days", "agenda", "agents")

        fun part(value: Any, revision: String, now: Long) =
            JSONObject().put("fetchedAt", now).put("revision", revision).put("value", value)

        private fun current(part: JSONObject?, now: Long): Boolean {
            val age = now - (part?.optLong("fetchedAt") ?: 0L)
            return age in 0 until MAX_AGE
        }

        /** Expire each snapshot independently. The date of a past day can be much older than its fetch. */
        fun expire(record: JSONObject, now: Long): Boolean {
            var changed = false
            val days = record.optJSONObject("opened")
            for (name in days?.keys()?.asSequence()?.toList().orEmpty()) {
                if (!current(days?.optJSONObject(name), now)) { days?.remove(name); changed = true }
            }
            for (name in parts) {
                if (record.has(name) && !current(record.optJSONObject(name), now)) { record.remove(name); changed = true }
            }
            return changed
        }

        fun bound(record: JSONObject) {
            record.put("version", 1)
            val days = record.optJSONObject("opened")
            val names = days?.keys()?.asSequence()?.sorted()?.toList().orEmpty()
            fun sizeOf(value: JSONObject) = value.toString().toByteArray().size
            if (names.size <= 7 && sizeOf(record) <= MAX_BYTES) return
            val header = JSONObject()
            for (key in record.keys()) {
                if (key != "opened" && key !in parts) header.put(key, record.get(key))
            }
            if (days != null) {
                val alone = JSONObject(header.toString())
                val oneDay = JSONObject()
                alone.put("opened", oneDay)
                for (date in names) {
                    oneDay.put(date, days.get(date))
                    if (sizeOf(alone) > MAX_BYTES) days.remove(date)
                    oneDay.remove(date)
                }
            }
            for (name in parts) {
                val part = record.optJSONObject(name) ?: continue
                header.put(name, part)
                if (sizeOf(header) > MAX_BYTES) record.remove(name)
                header.remove(name)
            }
            val dates = names.filter { days?.has(it) == true }
            if (days != null) dates.dropLast(7).forEach { days.remove(it) }
            val discard = dates.takeLast(7).map { days!! to it } +
                parts.sortedBy { record.optJSONObject(it)?.optLong("fetchedAt") ?: 0L }.map { record to it }
            for ((owner, name) in discard) {
                if (sizeOf(record) <= MAX_BYTES) break
                owner.remove(name)
            }
        }
    }
}

/**
 * LOOK was EVAL until 2026-12-18. A daemon not yet switched, and what the phone cached from one, still say EVAL; the
 * daemon reads either word from us.
 */
internal fun stateWords(json: String): String =
    json.replace("\"EVAL\"", "\"LOOK\"").replace("\"liveFrom\":\"EVAL", "\"liveFrom\":\"LOOK")

/** The simple client never asks for detail. Strip fields that can keep stale activity or full tool output. */
private val simpleKinds = setOf("user", "assistant", "tool", "shown", "note", "patter", "worker")

internal fun cachedItems(items: List<Item>): JSONArray = JSONArray(items.mapNotNull { item ->
    if (item.private || item.raw.optBoolean("detail") || item.kind !in simpleKinds) null
    else if (item.kind == "tool" && item.status == "running") null
    else JSONObject(item.raw.toString()).apply {
        remove("output")
        if (item.kind == "assistant") put("streaming", false)
    }
})

internal fun cachedState(state: ViewState): JSONObject = JSONObject()
    .put("expression", state.raw.optString("expression", "idle"))
    .put("running", false).put("compacting", false).put("following", 0).put("background", 0)

/** Provider quota is a live read. Keep the workers, roster and hosts without their last account readings. */
internal fun cachedAgents(agents: JSONObject): JSONObject = JSONObject(agents.toString()).apply {
    val hosts = optJSONArray("hosts")
    val lists = listOfNotNull(optJSONArray("harnesses"), optJSONArray("roster")) +
        (0 until (hosts?.length() ?: 0)).mapNotNull { hosts?.optJSONObject(it)?.optJSONArray("harnesses") }
    for (rows in lists) for (i in 0 until rows.length()) rows.optJSONObject(i)?.remove("battery")
}
