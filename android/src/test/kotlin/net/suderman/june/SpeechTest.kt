package net.suderman.june

import android.media.AudioDeviceInfo
import org.junit.Assert.*
import org.junit.Test

class SpeechTest {
    @Test fun heldGestureCannotChangeActionOrOutput() {
        val stop = SpeechGesture("42", true, 1)
        assertTrue(stop.current("42", 1))
        assertFalse(stop.current("", 1))
        assertFalse(stop.current("43", 1))
        assertFalse(stop.current("42", 2))
        val play = SpeechGesture("42", false, 1)
        assertTrue(play.current("", 1))
        assertFalse(play.current("42", 1))
        assertFalse(play.current("", 2))
    }

    @Test fun onlyAnActivePlaybackTicketOffersPauseAndResume() {
        val loading = SpeechGesture("42", true, 1)
        val playing = loading.copy(ticket = "first")
        val paused = playing.copy(paused = true)
        assertEquals(listOf("Stop", "Pause", "Resume"), listOf(loading, playing, paused).map { it.action })
        assertNotEquals(playing, paused)
        assertNotEquals(paused, paused.copy(ticket = "next"))
        assertFalse(paused.current("43", 1))
        assertFalse(paused.current("42", 2))
    }

    @Test fun onlyExplicitEverythingEnablesUnfilteredAutomatic() {
        for (old in listOf(null, false, "manual", "true", "unknown", 1))
            assertEquals(SpeechMode.Manual, SpeechMode.saved(old))
        assertEquals(SpeechMode.Filtered, SpeechMode.saved(true))
        for (choice in SpeechMode.entries) assertEquals(choice, SpeechMode.saved(choice.wire))
        assertEquals("all", SpeechMode.Everything.wire)
    }

    @Test fun playSelectsJustOneIdAndRestoreNeverSelectsHistory() {
        val fixture = org.json.JSONObject().put("id", "42").put("text", "The door code is 0429.")
        for ((choice, wire) in listOf(SpeechMode.Manual to "manual", SpeechMode.Filtered to "auto", SpeechMode.Everything to "all")) {
            val play = choice.request(fixture.getString("id"))
            assertEquals(wire, play.getString("mode"))
            assertEquals("42", play.getString("item"))
            assertFalse(play.has("text"))
            assertFalse(choice.request().has("item"))
            assertFalse(choice.request("42", restore = true).has("item"))
        }
    }

    @Test fun anArrivedReplyIsAskedForByNumberWhileItIsNews() {
        val asked = SpeechMode.Filtered.request("42", local = true, arrived = true, cast = true)
        assertEquals("auto 42 true true", "${asked.getString("mode")} ${asked.getString("item")} ${asked.getBoolean("arrived")} ${asked.getBoolean("cast")}")
        assertFalse(SpeechMode.Filtered.request("42").has("arrived"))
        assertEquals("42", Arrival.of("reply 42 1000000", 1_005_000))
        assertEquals("42#w0", Arrival.of("reply 42#w0 1000000", 1_005_000))
        assertEquals(Arrival.Notice("42#w0", patter = false), Arrival.parse("reply 42#w0 1000000", 1_005_000))
        assertEquals(Arrival.Notice("43", patter = true), Arrival.parse("patter 43 1000000", 1_005_000))
        assertNull("patter is not a reply", Arrival.of("patter 43 1000000", 1_005_000))
        assertNull("patter cannot carry worker suffix", Arrival.parse("patter 43#w0 1000000", 1_005_000))
        assertNull("late", Arrival.of("reply 42 1000000", 1_120_000))
        assertNull("late patter", Arrival.parse("patter 43 1000000", 1_120_000))
        for (push in listOf("agenda", "floor", "reply 42", "reply x 1000000", "reply 42#w 1000000", "reply 42 1000000 more")) {
            assertNull(push, Arrival.of(push, 1_005_000))
            assertNull(push, Arrival.parse(push, 1_005_000))
        }
    }

    @Test fun patterIsLeftOutUnlessHeChoseIt() {
        for (choice in SpeechMode.entries) {
            assertFalse(choice.request().getBoolean("patter"))
            assertFalse(choice.request("42", local = true).getBoolean("patter"))
            assertTrue(choice.request(restore = true, patter = true).getBoolean("patter"))
        }
    }

    private fun heard(sound: Sound) = ArrayList<Byte>().apply { while (true) sound.feed { bytes, from, size -> addAll(bytes.slice(from until from + size)); size } ?: break }

    @Test fun eachReplyBeginsWithOneTone() {
        val wav = java.io.File("src/main/res/raw/attention.wav").readBytes()
        val head = java.nio.ByteBuffer.wrap(wav).order(java.nio.ByteOrder.LITTLE_ENDIAN)
        assertEquals("one channel of 24 kHz s16, and nothing before its sound", listOf(1, 24000, 16, wav.size - 44),
            listOf(head.getShort(22).toInt(), head.getInt(24), head.getShort(34).toInt(), head.getInt(40)))
        val tone = wav.drop(44)
        assertEquals("420 ms", 20160, tone.size)
        val attention = Attention(wav)
        val words = ByteArray(3000) { 7 }
        fun section(generation: String, item: String) = Sound(words, ended = false).also { attention.open(it, generation, item) }
        val first = section("g1", "42")
        first.add(words)
        first.ended = true
        assertEquals("the end is still the end of her words", 20160 + 8640 + 6000, first.total)
        assertEquals("the tone, 180 ms of quiet, then her words", tone + List(8640) { 0.toByte() } + words.toList() + words.toList(), heard(first))
        assertEquals("not between sections", words.toList(), heard(section("g1", "42")))
        assertEquals("the next reply", 31800, section("g1", "43").total)
        assertEquals("played again", 31800, section("g2", "43").total)
    }

    @Test fun herWordsFollowTheToneAtOnce() {
        val attention = Attention(ByteArray(44) + ByteArray(200) { 9 })
        val soft = ByteArray(4000) { if (it % 2 == 0) 20 else 0 }
        val loud = ByteArray(1000) { 7 }
        fun words(sound: Sound) = heard(sound).drop(200 + 8640)
        // The quiet comes in pieces of its own, and ends within one.
        val opening = Sound(soft, ended = false).also { attention.open(it, "g", "1") }
        opening.add(soft)
        opening.add(soft.copyOf(400) + loud)
        opening.add(soft)
        opening.add(loud)
        assertEquals("40 ms before the first word, and every pause after it", 200 + 8640 + 1920 + 1000 + 4000 + 1000, opening.total)
        assertEquals((soft + soft).takeLast(1520) + soft.take(400) + loud.toList() + soft.toList() + loud.toList(), words(opening))
        assertEquals("a later section keeps its own", 4000, Sound(soft, ended = true).also { attention.open(it, "g", "1") }.total)
        assertEquals("nothing but quiet still ends", 200 + 8640, Sound(soft, ended = true).also { attention.open(it, "g", "2") }.total)
    }

    @Test fun aClosedJuneNeverInterruptsACallOrQuiet() {
        val normal = android.media.AudioManager.RINGER_MODE_NORMAL
        val silent = android.media.AudioManager.RINGER_MODE_SILENT
        val vibrate = android.media.AudioManager.RINGER_MODE_VIBRATE
        val idle = android.media.AudioManager.MODE_NORMAL
        val call = android.media.AudioManager.MODE_IN_COMMUNICATION
        assertTrue(Speech.mayInterrupt(speaker = true, normal, idle, undisturbed = true))
        for (ringer in listOf(silent, vibrate)) {
            assertFalse(Speech.mayInterrupt(speaker = true, ringer, idle, undisturbed = true))
            assertTrue("headphones", Speech.mayInterrupt(speaker = false, ringer, idle, undisturbed = true))
        }
        for (speaker in listOf(true, false)) {
            assertFalse(Speech.mayInterrupt(speaker, normal, call, undisturbed = true))
            assertFalse(Speech.mayInterrupt(speaker, normal, idle, undisturbed = false))
        }
    }

    @Test fun pairedOutputsStaySeparateAndRedactedAddressesStayManual() {
        val type = AudioDeviceInfo.TYPE_BLUETOOTH_A2DP
        val first = outputKey(type, "AA:11:22:33:44:55")!!
        assertEquals(first, outputKey(type, "aa:11:22:33:44:55"))
        assertNotEquals(first, outputKey(type, "AA:11:22:33:44:56"))
        assertNotEquals(first, outputKey(AudioDeviceInfo.TYPE_BUILTIN_SPEAKER, ""))
        assertFalse(first.contains(":"))
        for (address in listOf("", "Headphones", "00:00:00:00:00:00", "02:00:00:00:00:00"))
            assertNull(outputKey(type, address))
        assertNull(outputKey(AudioDeviceInfo.TYPE_USB_HEADSET, "card=2;device=0"))
    }

    @Test fun deferredRepliesKeepOrderDeduplicateAndClear() {
        val deferred = DeferredReplies(limit = 3)
        assertTrue(deferred.isEmpty)
        deferred.add("")
        deferred.add("10")
        deferred.add("10")
        deferred.add("11")
        deferred.add("12")
        deferred.add("13")
        assertFalse(deferred.isEmpty)
        assertEquals(listOf("11", "12", "13"), deferred.takeAll())
        assertTrue(deferred.isEmpty)
        deferred.add("14")
        deferred.clear()
        assertTrue(deferred.isEmpty)
    }

    @Test fun dropActionDefersUnheardLiveLinesOnlyOnRecording() {
        assertEquals("pause", dropAction(band = true, recording = true, said = 0f))
        assertEquals("pause", dropAction(band = true, recording = false, said = 2f))
        assertEquals("defer", dropAction(band = false, recording = true, said = 0f))
        assertEquals("defer-next", dropAction(band = false, recording = true, said = 0.5f))
        assertEquals("cut", dropAction(band = false, recording = false, said = 0f))
        assertEquals("cut", dropAction(band = false, recording = false, said = 1.5f))
    }
}
