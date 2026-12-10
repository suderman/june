package net.suderman.june

import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

class ReadCacheTest {
    @get:Rule val folder = TemporaryFolder()
    private val now = 1_800_000_000_000L

    @Test fun `parts age independently and exactly seven days is expired`() {
        val record = JSONObject()
            .put("chat", ReadCacheFile.part(JSONObject(), "h1", now - ReadCacheFile.MAX_AGE))
            .put("agenda", ReadCacheFile.part(JSONObject(), "agenda1", now - ReadCacheFile.MAX_AGE + 1))
            .put("agents", ReadCacheFile.part(JSONObject(), "agents1", now + 1))
            .put("opened", JSONObject().put("2001-01-01", ReadCacheFile.part(JSONArray(), "h1", now)))
        assertTrue(ReadCacheFile.expire(record, now))
        assertFalse(record.has("chat"))
        assertFalse(record.has("agents"))
        assertEquals("agenda1", record.getJSONObject("agenda").getString("revision"))
        assertTrue(record.getJSONObject("opened").has("2001-01-01"))
    }

    @Test fun `past days drop oldest first and cap measures UTF-8`() {
        val past = JSONObject()
        for (day in 1..10) past.put("2026-11-${day.toString().padStart(2, '0')}", ReadCacheFile.part("é".repeat(175_000), "h1", now))
        val record = JSONObject().put("opened", past).put("chat", ReadCacheFile.part("current", "h1", now))
        ReadCacheFile.bound(record)
        assertEquals((6..10).map { "2026-11-${it.toString().padStart(2, '0')}" }.toSet(), past.keys().asSequence().toSet())
        assertTrue(record.has("chat"))
        assertTrue(record.toString().toByteArray().size <= ReadCacheFile.MAX_BYTES)
    }

    @Test fun `an oversized newer day cannot displace a smaller opened day`() {
        val older = "2026-11-01"
        val oversized = "2026-11-17"
        val days = JSONObject()
            .put(older, ReadCacheFile.part("small", "h1", now))
            .put(oversized, ReadCacheFile.part("é".repeat(ReadCacheFile.MAX_BYTES / 2), "h1", now))
        val file = ReadCacheFile(folder.root.resolve("pair.json"))
        file.save(JSONObject().put("opened", days))
        val saved = file.load().getJSONObject("opened")
        assertTrue(saved.has(older))
        assertFalse(saved.has(oversized))
    }

    @Test fun `every save bounds combined boards before atomic replacement`() {
        val file = ReadCacheFile(folder.root.resolve("pair.json"))
        val record = JSONObject().put("hidden", "next")
            .put("agenda", ReadCacheFile.part("a".repeat(1_250_000), "a1", now))
            .put("agents", ReadCacheFile.part("g".repeat(1_250_000), "g1", now + 1))
        file.save(record)
        val saved = file.load()
        assertEquals("next", saved.getString("hidden"))
        assertFalse(saved.has("agenda"))
        assertEquals("g1", saved.getJSONObject("agents").getString("revision"))
    }

    @Test fun `atomic snapshots replace whole records and ignore interrupted temp files`() {
        val path = folder.root.resolve("pair.json")
        val file = ReadCacheFile(path)
        file.save(JSONObject().put("hidden", "first"))
        folder.root.resolve("pair.json.tmp").writeText("{interrupted")
        assertEquals("first", file.load().getString("hidden"))
        assertFalse(folder.root.resolve("pair.json.tmp").exists())
        file.save(JSONObject().put("hidden", "second"))
        assertEquals("second", file.load().getString("hidden"))
        file.delete()
        assertFalse(path.exists())
    }

    @Test fun `only simple items are kept and a cached view is settled`() {
        val array = JSONArray("""[
            {"id":"1","kind":"user","text":"public"},
            {"id":"2","kind":"assistant","private":true,"text":"private"},
            {"id":"3","kind":"assistant","detail":true,"text":"detail"},
            {"id":"4","kind":"assistant","streaming":true,"text":"visible partial"},
            {"id":"5","kind":"tool","output":"full output","status":"done"},
            {"id":"6","kind":"tool","status":"running"},
            {"id":"7","kind":"terminal","text":"terminal output"}
        ]""")
        val kept = parseItems(cachedItems(parseItems(array)))
        assertEquals(listOf("1", "4", "5"), kept.map { it.id })
        assertFalse(kept[1].streaming)
        assertFalse(kept[2].raw.has("output"))
        val state = ViewState.from(JSONObject("""{"running":true,"compacting":true,"background":4,"following":8,"activity":"working","follows":[1]}"""))
        val settled = ViewState.from(cachedState(state))
        assertFalse(settled.running)
        assertFalse(settled.compacting)
        assertEquals(0, settled.background)
        assertEquals(0, settled.following)
        assertFalse(settled.raw.has("follows"))
    }

    @Test fun `agents cache keeps the roster and omits provider quota`() {
        val live = JSONObject("""{"roster":[{"slug":"test","battery":{"level":5}}],"harnesses":[{"harness":"pi","battery":{"level":5}}],"hosts":[{"host":"kit","harnesses":[{"harness":"agy","battery":{"level":5}}]},{"host":"cog"}]}""")
        val cached = cachedAgents(live)
        assertEquals("test", cached.getJSONArray("roster").getJSONObject(0).getString("slug"))
        assertEquals("pi", cached.getJSONArray("harnesses").getJSONObject(0).getString("harness"))
        assertFalse(cached.getJSONArray("roster").getJSONObject(0).has("battery"))
        assertFalse(cached.getJSONArray("harnesses").getJSONObject(0).has("battery"))
        assertEquals("agy", cached.getJSONArray("hosts").getJSONObject(0).getJSONArray("harnesses").getJSONObject(0).getString("harness"))
        assertFalse(cached.getJSONArray("hosts").getJSONObject(0).getJSONArray("harnesses").getJSONObject(0).has("battery"))
        assertTrue(live.getJSONArray("roster").getJSONObject(0).has("battery"))
    }
}
