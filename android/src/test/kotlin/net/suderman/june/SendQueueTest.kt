package net.suderman.june

import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import java.io.File
import java.math.BigDecimal
import java.util.Base64
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit

/**
 * The phone's outbox against the contract it shares with June's Node tests (outbox-contract.json, read there by
 * test/outbox.test.ts), and what only the phone does: concurrent sends and a list a newer app wrote.
 */
class SendQueueTest {
    @get:Rule val tmp = TemporaryFolder()

    private val contract: JSONObject by lazy {
        JSONObject(javaClass.classLoader!!.getResource("outbox-contract.json")!!.readText())
    }

    private fun JSONArray?.objects() = (0 until (this?.length() ?: 0)).map { this!!.getJSONObject(it) }
    private fun JSONArray?.strings() = (0 until (this?.length() ?: 0)).map { this!!.getString(it) }

    /** A JSON value as plain data, numbers by value, so 3000 and 3000L compare equal. */
    private fun canon(value: Any?): Any? = when (value) {
        is JSONObject -> value.keys().asSequence().sorted().associateWith { canon(value.get(it)) }
        is JSONArray -> (0 until value.length()).map { canon(value.get(it)) }
        is Number -> BigDecimal(value.toString()).stripTrailingZeros().toPlainString()
        JSONObject.NULL -> null
        else -> value
    }

    @Test
    fun `words read as the desktop reads them, and commands never become messages`() {
        for (case in contract.getJSONArray("input").objects()) {
            val text = case.getString("text")
            val want = case.getJSONObject("read")
            val got = when (val r = ChatInput.read(text)) {
                ChatInput.Empty -> JSONObject().put("kind", "empty")
                is ChatInput.Command -> JSONObject().put("kind", "command").put("name", r.name).put("args", r.args)
                is ChatInput.Refuse -> JSONObject().put("kind", "refuse").put("message", r.message)
                is ChatInput.Submit -> JSONObject().put("kind", "submit").put("text", r.text)
            }
            assertEquals(JSONObject.quote(text), canon(want), canon(got))
        }
    }

    @Test
    fun `the app's Kotlin uses no regular expression flag Android refuses`() {
        // Android's ICU throws on Java's UNICODE_CHARACTER_CLASS, inline as (?U), at run time; the host JVM accepts it,
        // so only this check catches it before the phone does (it crashed Send on Jon's phone in the 96045fc build).
        val sources = File("src/main/kotlin").walk().filter { it.extension == "kt" }.toList()
        assertTrue("sources found from ${File(".").absolutePath}", sources.size > 10)
        val bad = sources.filter { f -> f.readText().let { "(?U" in it || "(?u" in it || "UNICODE_CHARACTER_CLASS" in it } }
        assertEquals(emptyList<File>(), bad)
    }

    @Test
    fun `each attempt sends the contract's submit`() {
        for (case in contract.getJSONArray("frames").objects()) {
            val entry = SendQueue.entryOf(case.getJSONObject("entry")) ?: return fail("unreadable entry: ${case.getString("about")}")
            val c = case.getJSONObject("clock")
            val data = case.optJSONObject("data") ?: JSONObject()
            val frame = SendQueue.frame(entry, case.getJSONArray("features").strings().toSet(), SendingClock(c.getLong("now"), c.getInt("boot"), c.getLong("elapsed"))) {
                Base64.getDecoder().decode(data.getString(it.key))
            }
            assertEquals(case.getString("about"), canon(case.getJSONObject("frame")), canon(frame))
        }
    }

    @Test
    fun `a spoken message is still one after the phone restarts`() {
        val dir = java.nio.file.Files.createTempDirectory("outbox").toFile()
        val written = WrittenClock(1, "UTC", 1, 1)
        SendQueue(dir).add(SendQueue.newId(), "chat", "spoken", emptyList(), written, voice = true)
        SendQueue(dir).add(SendQueue.newId(), "chat", "typed", emptyList(), written)
        assertEquals(listOf(true, false), SendQueue(dir).entries().map { it.voice })
        dir.deleteRecursively()
    }

    @Test
    fun `an attempt ends as its frames say, and only the unauthorized frame is a refusal`() {
        val id = "out-77777777-7777-4777-8777-777777777777"
        for (case in contract.getJSONArray("exchanges").objects()) {
            val about = case.getString("about")
            var built: Set<String>? = null
            val request = case.optJSONObject("build") ?: JSONObject().put("op", "submit")
            val exchange = Exchange(id, "bg-hello", case.optLong("maxFrame", Exchange.MAX_FRAME)) { features -> built = features; JSONObject(request.toString()) }
            var sent: JSONObject? = null
            for (frame in case.getJSONArray("frames").objects()) exchange.receive(frame)?.let { sent = JSONObject(it) }
            if (case.has("ended")) exchange.ended(case.getString("ended"))
            exchange.ended("no answer")
            assertEquals(about, case.getBoolean("sent"), sent != null)
            if (sent != null) {
                assertEquals(about, id, sent.getString("requestId"))
                assertEquals(about, case.getJSONArray("features").strings().toSet(), built)
            }
            val want = case.getJSONObject("outcome")
            when (val got = exchange.outcome) {
                is Outcome.Accepted -> { assertEquals(about, "accepted", want.getString("type")); assertEquals(about, want.getLong("submissionId"), got.submissionId) }
                is Outcome.Failed -> {
                    assertEquals(about, "failed", want.getString("type"))
                    if (want.has("reason")) assertEquals(about, want.getString("reason"), got.reason)
                    else assertTrue("$about: ${got.reason}", got.reason.startsWith(want.getString("reasonStarts")))
                }
                is Outcome.Refused -> assertEquals(about, "refused", want.getString("type"))
                is Outcome.Unreachable -> assertEquals(about, "unreachable", want.getString("type"))
                null -> fail("no outcome: $about")
            }
        }
    }

    @Test
    fun `the outbox moves as the contract's scenarios say`() {
        for (scenario in contract.getJSONArray("scenarios").objects()) {
            val about = scenario.getString("about")
            val dir = tmp.newFolder()
            var q = SendQueue(dir)
            var began: QueuedEntry? = null
            for ((n, step) in scenario.getJSONArray("steps").objects().withIndex()) {
                val at = "$about, step ${n + 1}"
                when {
                    step.has("add") -> {
                        val a = step.getJSONObject("add")
                        val files = a.optJSONArray("files").objects().map { f ->
                            QueuedFile(f.getString("key"), f.getString("name"), f.getString("mimeType"), f.getBoolean("picture")) to Base64.getDecoder().decode(f.getString("data"))
                        }
                        val added = runCatching { q.add(a.getString("id"), a.getString("kind"), a.getString("text"), files, WrittenClock(a.getLong("at"), "America/Edmonton", 12, 1000)) }
                        assertEquals(at, step.optBoolean("ok", true), added.isSuccess)
                    }
                    step.has("send") -> {
                        val script = step.getJSONArray("send").strings().toMutableList()
                        val sent = mutableListOf<String>()
                        q.deliver({ step.getLong("at") }) { e ->
                            sent += e.id
                            if (script.isEmpty()) fail("$at: more sent than scripted")
                            val o = script.removeAt(0)
                            when {
                                o == "accepted" -> Outcome.Accepted(sent.size.toLong())
                                o == "unreachable" -> Outcome.Unreachable("off the tailnet")
                                o == "refused" -> Outcome.Refused("This device is not paired with June")
                                o.startsWith("failed:") -> Outcome.Failed(o.removePrefix("failed:"))
                                else -> error("unknown outcome $o")
                            }
                        }
                        assertEquals(at, step.getJSONArray("sent").strings(), sent)
                    }
                    // The process died with an entry on its way: a new process finds it sending.
                    step.has("crash") -> { q.next(); q.crashed(); q = SendQueue(dir) }
                    // An attempt on its way, its answer not yet back.
                    step.has("begin") -> { began = q.next(); assertEquals(at, step.getString("begin"), began?.id) }
                    step.has("end") -> {
                        val o = step.getString("end")
                        q.settle(began!!.id, if (o == "accepted") Outcome.Accepted(1) else Outcome.Failed(o), step.getLong("at"))
                    }
                    step.has("retry") -> assertEquals(at, step.getBoolean("ok"), q.retry(step.getString("retry")))
                    step.has("resume") -> q.resume()
                    step.has("fold") -> q.folded(step.getJSONArray("fold").strings().toSet(), step.getLong("at"))
                    step.has("tidy") -> q.tidy(step.getLong("tidy"))
                    step.has("take") -> {
                        val got = q.take(step.getString("take"))
                        assertEquals(at, step.getBoolean("ok"), got != null)
                        if (got != null) {
                            assertEquals(at, step.getString("text"), got.first.text)
                            assertEquals(at, step.getInt("files"), got.second.size)
                        }
                    }
                    step.has("expect") -> {
                        val want = step.getJSONArray("expect").objects()
                        val got = q.entries()
                        assertEquals(at, want.map { it.getString("id") }, got.map { it.id })
                        for ((w, e) in want.zip(got)) {
                            assertEquals(at, w.getString("state"), e.state)
                            if (w.has("attempts")) assertEquals(at, w.getInt("attempts"), e.attempts)
                            if (w.has("text")) assertEquals(at, w.getString("text"), e.text)
                            if (w.has("error")) assertEquals(at, w.getString("error"), e.error)
                            if (w.has("files")) assertEquals(at, w.getInt("files"), e.files.size)
                            if (w.has("deliveredAt")) assertEquals(at, w.getLong("deliveredAt"), e.deliveredAt)
                        }
                        if (step.has("refused")) assertEquals(at, step.getBoolean("refused"), q.refused().isNotEmpty())
                        if (step.has("folders")) assertEquals(at, step.getJSONArray("folders").strings(), dir.listFiles()!!.filter { it.isDirectory }.map { it.name }.sorted())
                    }
                    else -> fail("$at: unknown step")
                }
            }
        }
    }

    @Test
    fun `an entry is kept on disk before anything is sent, and its bytes are read back as written`() {
        val dir = tmp.newFolder()
        val bytes = ByteArray(300_000) { (it * 31).toByte() }
        SendQueue(dir).add("out-a", "chat", "words", listOf(QueuedFile("k1", "big.bin", "application/octet-stream", false) to bytes), WrittenClock(1, "UTC", 3, 4))
        // Another instance, as a new process would open it.
        val again = SendQueue(dir)
        val e = again.entries().single()
        assertEquals("queued", e.state)
        assertTrue(bytes.contentEquals(again.bytes(e, e.files.single())))
        assertTrue(File(dir, "queue.json").readText().contains("\"words\""))
        assertFalse("no temporary files left", dir.walk().any { it.name.startsWith(".tmp") })
    }

    @Test
    fun `a picture's original checksum is kept with it through the draft, the queue and Edit, and a malformed one is dropped`() {
        val hexA = "a9993e364706816aba3e25717850c26c9cd0d89d" // SHA-1 of "abc"
        val hexB = "2".repeat(40)
        assertEquals(hexA, DraftStore.sha1("abc".toByteArray()))
        assertEquals(hexA, DraftStore.sha1(hexA))
        for (bad in listOf(hexA.uppercase(), hexA.drop(1), hexA + "0", "", null)) assertNull(bad, DraftStore.sha1(bad))
        assertTrue("abc".toByteArray().contentEquals(DraftStore.readAtMost("abc".byteInputStream(), 3)))
        assertNull("an original over the limit is not read whole", DraftStore.readAtMost("abcd".byteInputStream(), 3))

        // The draft on disk.
        val draft = DraftStore(tmp.newFolder())
        listOf("p1", "f1", "p2", "p3").forEach { draft.put(it, byteArrayOf(1)) }
        draft.save("who?", listOf(
            DraftFile("p1", "IMG_1.jpg", "image/jpeg", true, null, hexA),
            DraftFile("f1", "n.txt", "text/plain", false, null, hexB),
            DraftFile("p2", "screen", "image/jpeg", true, null, null),
            DraftFile("p3", "IMG_2.jpg", "image/jpeg", true, 7L, "NOT-A-CHECKSUM"),
        ))
        assertEquals(listOf(hexA, null, null, null), draft.load().files.map { it.sha1 })
        val damaged = DraftStore.parse(JSONObject().put("v", 1).put("text", "").put("items", JSONArray().put(JSONObject().put("key", "p1").put("picture", true).put("sha1", hexA.uppercase()))).toString())
        assertNull(damaged!!.files.single().sha1)

        // The queue on disk, and Edit taking an entry back.
        val dir = tmp.newFolder()
        val files = listOf(QueuedFile("p1", "IMG_1.jpg", "image/jpeg", true, hexA), QueuedFile("f1", "n.txt", "text/plain", false, hexB), QueuedFile("p2", "IMG_2.jpg", "image/jpeg", true, hexB))
        SendQueue(dir).add("out-s", "chat", "who?", files.map { it to byteArrayOf(1) }, WrittenClock(1, "UTC", 3, 4))
        assertEquals(listOf(hexA, null, hexB), SendQueue(dir).entries().single().files.map { it.sha1 })
        val (taken, bytes) = SendQueue(dir).take("out-s")!!
        assertEquals(listOf(hexA, null, hexB), taken.files.map { it.sha1 })
        assertEquals(listOf(hexA, null, hexB), bytes.map { it.first.sha1 })
        val read = SendQueue.entryOf(JSONObject(SendQueue.entryJson(taken).toString().replace(hexA, hexA.uppercase())))!!
        assertEquals(listOf(null, null, hexB), read.files.map { it.sha1 })
    }

    @Test
    fun `concurrent Sends and passes deliver every entry exactly once, in no lost or doubled state`() {
        val dir = tmp.newFolder()
        val pool = Executors.newFixedThreadPool(6)
        val delivered = ConcurrentHashMap<String, Int>()
        val ids = (0 until 120).map { "out-c$it" }
        for (chunk in ids.chunked(30)) pool.execute {
            val q = SendQueue(dir)
            for (id in chunk) q.add(id, "chat", id, emptyList(), WrittenClock(1, "UTC", 1, 1))
        }
        repeat(2) {
            pool.execute {
                val q = SendQueue(dir)
                repeat(200) {
                    q.deliver({ 5 }) { e -> delivered.merge(e.id, 1, Int::plus); Outcome.Accepted(1) }
                    Thread.sleep(1)
                }
            }
        }
        pool.shutdown()
        assertTrue(pool.awaitTermination(60, TimeUnit.SECONDS))
        SendQueue(dir).deliver({ 5 }) { e -> delivered.merge(e.id, 1, Int::plus); Outcome.Accepted(1) }
        assertEquals(ids.toSet(), delivered.keys)
        assertTrue("each sent once: $delivered", delivered.values.all { it == 1 })
        assertTrue(SendQueue(dir).entries().all { it.state == "accepted" })
    }

    @Test
    fun `an id added again never touches the first entry's bytes`() {
        val dir = tmp.newFolder()
        val q = SendQueue(dir)
        val first = byteArrayOf(1, 2, 3)
        q.add("out-a", "chat", "one", listOf(QueuedFile("k1", "a.bin", "application/octet-stream", false) to first), WrittenClock(1, "UTC", 1, 1))
        assertThrows(IllegalStateException::class.java) {
            q.add("out-a", "chat", "again", listOf(QueuedFile("k1", "a.bin", "application/octet-stream", false) to byteArrayOf(9, 9)), WrittenClock(1, "UTC", 1, 1))
        }
        val e = q.entries().single()
        assertEquals("one", e.text)
        assertTrue(first.contentEquals(q.bytes(e, e.files.single())))
    }

    @Test
    fun `a frame's size is its UTF-8 length`() {
        assertEquals(0L, Exchange.utf8(""))
        assertEquals(5L, Exchange.utf8("hello"))
        assertEquals(2L, Exchange.utf8("é"))
        assertEquals(2L, Exchange.utf8("·"))
        assertEquals(3L, Exchange.utf8("€"))
        assertEquals(4L, Exchange.utf8("😀"))
        assertEquals("a é · € 😀".toByteArray(Charsets.UTF_8).size.toLong(), Exchange.utf8("a é · € 😀"))
    }

    @Test
    fun `a kept message sets the job and the widget before the callback, and the pass after it`() {
        val seen = mutableListOf<String>()
        OutboxSteps.run({ seen += "keep"; true }, listOf({ seen += "job" }, { seen += "widget" }), { r -> seen += "done:${r.isSuccess}" }, { seen += "pass" }, { seen += "log" })
        assertEquals(listOf("keep", "job", "widget", "done:true", "pass"), seen)
    }

    @Test
    fun `a scheduler or widget that fails never holds up the callback or the pass`() {
        val seen = mutableListOf<String>()
        OutboxSteps.run(
            { seen += "keep"; true },
            listOf({ seen += "job"; throw IllegalStateException("the background job could not be set") }, { seen += "widget"; throw RuntimeException("no widget host") }),
            { r -> seen += "done:${r.isSuccess}" }, { seen += "pass" }, { seen += "log:${it.substringAfter(": ").substringBefore(':')}" },
        )
        assertEquals(listOf("keep", "job", "log:not arranged", "widget", "log:not arranged", "done:true", "pass"), seen)
    }

    @Test
    fun `a message not kept is reported, with nothing arranged and no pass`() {
        val seen = mutableListOf<String>()
        OutboxSteps.run({ throw IllegalStateException("disk full") }, listOf({ seen += "job" }), { r -> seen += "done:${r.exceptionOrNull()?.message}" }, { seen += "pass" }, { seen += "log" })
        assertEquals(listOf("done:disk full"), seen)
        seen.clear()
        // Retry on an entry that is no longer failed changes nothing.
        OutboxSteps.run({ false }, listOf({ seen += "job" }), { r -> seen += "done:${r.getOrNull()}" }, { seen += "pass" }, { seen += "log" })
        assertEquals(listOf("done:false"), seen)
    }

    @Test
    fun `a callback that throws still lets the pass start`() {
        val seen = mutableListOf<String>()
        OutboxSteps.run({ true }, emptyList(), { throw IllegalStateException("screen gone") }, { seen += "pass" }, { seen += "log" })
        assertEquals(listOf("log", "pass"), seen)
    }

    @Test
    fun `a refusal is for one address and token together`() {
        val a = OutboxSteps.pairingHash("wss://june.kit/", "token-1")
        assertEquals(a, OutboxSteps.pairingHash(" wss://june.kit/ ", "token-1 "))
        assertFalse("a corrected address is a new pairing", a == OutboxSteps.pairingHash("wss://june.cog/", "token-1"))
        assertFalse("a new token is a new pairing", a == OutboxSteps.pairingHash("wss://june.kit/", "token-2"))
        assertFalse(a.contains("token"))
        assertEquals(24, a.length)
    }

    @Test
    fun `a command on a link still called linked, with no usable network, is refused at once and never sent`() {
        // The phone test of 4a3c04c: radios off, the chat still open on a socket that had not noticed.
        val gate = CommandGate()
        var sent = 0
        var heard: CommandResult? = null
        assertEquals(CommandGate.Start.NO_CONNECTION, gate.send("c1", linked = true, network = false, send = { sent++; true }) { heard = it })
        assertEquals(0, sent)
        assertFalse(gate.busy)
        assertEquals(CommandGate.Start.NO_CONNECTION, gate.send("c2", linked = false, network = true, send = { sent++; true }) { heard = it })
        assertEquals(0, sent)
        assertNull(heard)
    }

    @Test
    fun `online, a command is done only when the daemon answers its request id`() {
        val gate = CommandGate()
        var sent = 0
        val heard = mutableListOf<CommandResult>()
        assertEquals(CommandGate.Start.SENT, gate.send("c1", linked = true, network = true, send = { sent++; true }) { heard += it })
        assertEquals(1, sent)
        assertTrue("words kept while waiting", gate.busy && heard.isEmpty())
        assertEquals(CommandGate.Start.BUSY, gate.send("c2", linked = true, network = true, send = { sent++; true }) { heard += it })
        assertFalse(gate.receive(JSONObject().put("type", "reply").put("requestId", "other").put("text", "not this one")))
        assertFalse(gate.receive(JSONObject().put("type", "view").put("requestId", "c1")))
        assertTrue(gate.receive(JSONObject().put("type", "reply").put("requestId", "c1").put("text", "June is idle")))
        assertEquals(listOf<CommandResult>(CommandResult.Done("June is idle")), heard)
        assertFalse(gate.busy)
        // The next command goes; the daemon refuses it.
        assertEquals(CommandGate.Start.SENT, gate.send("c3", linked = true, network = true, send = { sent++; true }) { heard += it })
        assertTrue(gate.receive(JSONObject().put("type", "error").put("requestId", "c3").put("message", "Unknown command /x")))
        assertEquals(CommandResult.Refused("Unknown command /x"), heard.last())
        assertEquals(2, sent)
    }

    @Test
    fun `a stale link that drops before the answer says the command may not have arrived, and a late answer changes nothing`() {
        val gate = CommandGate()
        val heard = mutableListOf<CommandResult>()
        assertEquals(CommandGate.Start.SENT, gate.send("c1", linked = true, network = true, send = { true }) { heard += it })
        gate.ended()
        assertEquals(listOf<CommandResult>(CommandResult.Dropped), heard)
        assertFalse(gate.receive(JSONObject().put("type", "reply").put("requestId", "c1").put("text", "late")))
        gate.ended()
        assertEquals(1, heard.size)
        // A send the socket refuses outright is no connection, and leaves nothing waiting.
        assertEquals(CommandGate.Start.NO_CONNECTION, gate.send("c2", linked = true, network = true, send = { false }) { heard += it })
        assertFalse(gate.busy)
        assertEquals(1, heard.size)
    }

    @Test
    fun `the network going away while a command waits settles it at once as needing a connection, once`() {
        // June's API 37 run of 445504f: tapped 0.13 s after the default network went, the app still saw it, the command
        // went into the dead socket's buffer, and the chat said it was waiting until the transport failed.
        val gate = CommandGate()
        val heard = mutableListOf<CommandResult>()
        var sent = 0
        assertEquals(CommandGate.Start.SENT, gate.send("c1", linked = true, network = true, send = { sent++; true }) { heard += it })
        gate.networkLost()
        assertEquals(listOf<CommandResult>(CommandResult.NoNetwork), heard)
        assertFalse("nothing waits, nothing is resent", gate.busy)
        // The socket Link then cancels, and a reply that somehow still arrives, change nothing.
        gate.ended()
        assertFalse(gate.receive(JSONObject().put("type", "reply").put("requestId", "c1").put("text", "late")))
        assertEquals(1, heard.size)
        assertEquals(1, sent)
        // With no command waiting, a lost network is nothing to report.
        gate.networkLost()
        assertEquals(1, heard.size)
        // Online again, the next command goes and is done by its reply, as before.
        assertEquals(CommandGate.Start.SENT, gate.send("c2", linked = true, network = true, send = { sent++; true }) { heard += it })
        assertTrue(gate.receive(JSONObject().put("type", "reply").put("requestId", "c2").put("text", "June is idle")))
        assertEquals(CommandResult.Done("June is idle"), heard.last())
    }

    @Test
    fun `the chat never says a command was sent before June answers, and says plainly why one was not`() {
        val waiting = CommandGate.notice("status", CommandGate.Start.SENT)!!
        assertEquals("/status: waiting for June to answer", waiting)
        assertFalse(waiting.contains("sent", ignoreCase = true))
        assertEquals("/status needs a connection", CommandGate.notice("status", CommandGate.Start.NO_CONNECTION))
        assertTrue(CommandGate.notice("status", CommandResult.NoNetwork)!!.startsWith("/status needs a connection"))
        assertTrue(CommandGate.notice("status", CommandResult.Dropped)!!.startsWith("/status may not have reached June"))
        assertEquals("Unknown command /x", CommandGate.notice("x", CommandResult.Refused("Unknown command /x")))
        assertNull("the reply itself is the news", CommandGate.notice("status", CommandResult.Done("June is idle")))
        for (r in listOf(CommandResult.NoNetwork, CommandResult.Dropped)) assertFalse(CommandGate.notice("status", r)!!.contains(" sent"))
    }

    @Test
    fun `a closed or replaced registration's late callbacks change nothing`() {
        val watch = NetworkWatch<String>()
        val first = Any()
        watch.start(first, listOf("wifi"))
        assertTrue(watch.up(live = false))
        // close(), then open() again while offline: the old registration still delivers what it had queued.
        watch.stop()
        val second = Any()
        watch.start(second, emptyList())
        watch.available(first, "wifi")
        assertFalse("a stale onAvailable does not bring the network back", watch.up(live = true))
        watch.available(second, "wifi")
        assertTrue(watch.up(live = false))
        assertFalse("a stale onLost is not a loss", watch.lost(first, "wifi"))
        assertTrue(watch.up(live = false))
    }

    @Test
    fun `a handoff in either order is no loss while another network is up, and the last network going is one loss`() {
        val watch = NetworkWatch<String>()
        val t = Any()
        // Mobile up beside Wi-Fi, then Wi-Fi goes (make before break): still a network.
        watch.start(t, listOf("wifi"))
        watch.available(t, "cell")
        assertFalse(watch.lost(t, "wifi"))
        assertTrue(watch.up(live = false))
        // The last one goes: one loss, then down even if a live check says otherwise.
        assertTrue(watch.lost(t, "cell"))
        assertFalse(watch.up(live = true))
        assertFalse("lost again, still one loss", watch.lost(t, "cell"))
        assertFalse("a network never seen is no loss", watch.lost(t, "other"))
        // Break before make: up again on the next network.
        watch.available(t, "wifi")
        assertTrue(watch.up(live = false))
        // An ordinary reconnect on the same network.
        assertTrue(watch.lost(t, "wifi"))
        watch.available(t, "wifi")
        assertTrue(watch.up(live = false))
    }

    @Test
    fun `a VPN that stays up is not the phone's network, so losing Wi-Fi and mobile under it is a loss`() {
        // gem runs Tailscale: the app's default network is the VPN, which outlives Wi-Fi and mobile data, so the
        // default-network callback of 880387e never heard of the loss. The watch counts the phone's own networks;
        // Link's request leaves VPNs out (NET_CAPABILITY_NOT_VPN), so the VPN never enters it.
        val watch = NetworkWatch<String>()
        val t = Any()
        watch.start(t, listOf("wifi", "cell"))
        assertFalse("mobile data off, Wi-Fi still up", watch.lost(t, "cell"))
        assertTrue("Wi-Fi off too: offline, whatever the VPN says", watch.lost(t, "wifi"))
        assertFalse(watch.up(live = true))
    }

    @Test
    fun `with no registration the live check decides, so a failed one never strands commands`() {
        val watch = NetworkWatch<String>()
        assertTrue("no ConnectivityManager: live", watch.up(live = true))
        assertFalse(watch.up(live = false))
        // Opened offline, then the registration failed: Link stops the watch, and coming online is seen live.
        watch.start(Any(), emptyList())
        watch.stop()
        assertTrue(watch.up(live = true))
        assertFalse(watch.lost(Any(), "wifi"))
    }

    @Test
    fun `only the last network going settles a waiting command, and the draft's command is never sent again`() {
        val watch = NetworkWatch<String>()
        val gate = CommandGate()
        val t = Any()
        val heard = mutableListOf<CommandResult>()
        var sent = 0
        watch.start(t, listOf("wifi"))
        fun onLost(net: String) { if (watch.lost(t, net)) gate.networkLost() }
        assertEquals(CommandGate.Start.SENT, gate.send("c1", linked = true, network = watch.up(live = true), send = { sent++; true }) { heard += it })
        watch.available(t, "cell")
        onLost("wifi")
        assertTrue("a handoff leaves the command waiting for its answer", heard.isEmpty() && gate.busy)
        onLost("cell")
        assertEquals(listOf<CommandResult>(CommandResult.NoNetwork), heard)
        assertEquals(CommandGate.Start.NO_CONNECTION, gate.send("c2", linked = true, network = watch.up(live = true), send = { sent++; true }) { heard += it })
        assertEquals(1, sent)
    }

    @Test
    fun `a list a newer June wrote is neither read nor overwritten`() {
        val dir = tmp.newFolder()
        val newer = """{"v":2,"entries":[{"id":"out-x"}]}"""
        File(dir, "queue.json").writeText(newer)
        val q = SendQueue(dir)
        assertThrows(IllegalStateException::class.java) { q.add("out-a", "chat", "hi", emptyList(), WrittenClock(1, "UTC", 1, 1)) }
        assertThrows(IllegalStateException::class.java) { q.next() }
        assertEquals(newer, File(dir, "queue.json").readText())
        assertFalse(File(dir, "out-a").exists())
    }

    @Test
    fun `a damaged list is an empty one, and an attachment gone from the phone fails for good`() {
        val dir = tmp.newFolder()
        File(dir, "queue.json").writeText("{not json")
        val q = SendQueue(dir)
        assertNull(q.next())
        q.add("out-a", "chat", "look", listOf(QueuedFile("k1", "a.jpg", "image/jpeg", true) to byteArrayOf(1, 2)), WrittenClock(1, "UTC", 1, 1))
        File(File(dir, "out-a"), "k1").delete()
        val e = q.next()!!
        val exchange = Exchange(e.id, "bg-hello") { f -> SendQueue.frame(e, f, SendingClock(2, 1, 2)) { q.bytes(e, it) } }
        assertNull(exchange.receive(JSONObject().put("type", "hello").put("features", JSONArray())))
        assertTrue(exchange.outcome is Outcome.Failed)
    }
}
