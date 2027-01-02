package net.suderman.june

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Test

class TaskSheetTest {
    @Test fun aWindowFollowsTheSessionAndAnAddressOnlyWithoutOne() {
        val link = "herdr:kit/pi:01234567-1234-1234-1234-123456789abc"
        assertEquals(link, frameIdentity("$link@t1"))
        assertEquals(link, frameIdentity("$link@t22"))
        assertFalse(link == frameIdentity(link.replace("kit", "cog")))
        assertFalse(link == frameIdentity(link.replace("01234567", "76543210") + "@t1"))
        assertEquals("id:asana-12345678", frameIdentity("id:asana-12345678"))
        assertEquals("herdr:kit/t3y", frameIdentity("herdr:kit/t3y"))
        assertEquals(TerminalTarget("kit", "t3y"), TerminalTarget.of("herdr:kit/t3y"))
        for (key in listOf("kit/t1", "herdr:kit/pi", "herdr:kit/", "file::*Title", "id:", "")) assertEquals(null, frameIdentity(key))
    }

    @Test fun aQuoteGoesAfterTheDraftAsBoardMjsWritesIt() {
        assertEquals("> Use the cache.\n>\n> Then retry.\n\n", quoteReply("", "Use the cache.\n\nThen retry."))
        assertEquals("Two things.\n\n>   first line\n\n", quoteReply("Two things.  \n", "\n  first line  \n\n"))
        assertEquals("keep", quoteReply("keep", " \n "))
    }

    @Test fun changingTicketHeightPreservesTheReadersFold() {
        assertEquals(0f, resizedFold(0f, 0f, 400f), 0f)
        assertEquals(0f, resizedFold(0f, 300f, 400f), 0f)
        assertEquals(200f, resizedFold(150f, 300f, 400f), 0f)
        assertEquals(400f, resizedFold(300f, 300f, 400f), 0f)
    }

    @Test fun dialogGoesToTheNewestOnlyForARepliesRouteOrAQuestion() {
        assertTrue(dialogAtNewest("reply", firstView("reply", false, null)))
        assertTrue(dialogAtNewest("needs", firstView("needs", true, null)))
        // Opened by hand on the floor, or flipped back to it: at its top.
        assertFalse(dialogAtNewest("", "dialog"))
        assertFalse(dialogAtNewest("reopen", firstView("reopen", false, "dialog")))
        // "Needs you" without a question goes home.
        assertFalse(dialogAtNewest("needs", firstView("needs", false, null)))
    }

    @Test fun aTaskOpensOnTheTabOfTheBoardItCameFrom() {
        assertEquals("dialog", firstView("", false, null, home = "dialog"))
        assertEquals("task", firstView("", false, null, home = "task"))
        assertEquals("task", firstView("reopen", false, "task", home = "dialog"))
        assertEquals("dialog", firstView("reply", false, null, home = "task"))
    }

    @Test fun aReplysPictureIsNamedForTheJpegItWasReadAs() {
        assertEquals("Screenshot_2026.jpg", replyFileName("Screenshot_2026.png", "image/jpeg"))
        assertEquals("photo.jpeg", replyFileName("photo.jpeg", "image/jpeg"))
        assertEquals("recent-7.jpg", replyFileName("recent-7.jpg", "image/jpeg"))
        assertEquals("scan.jpg", replyFileName("scan", "image/jpeg"))
        assertEquals("notes.png", replyFileName("notes.png", "application/octet-stream"))
    }

    @Test fun aReplySavedWithoutItsResumeIsStillSaved() {
        assertTrue(replySaved("saved"))
        assertTrue(replySaved("Reply saved, but not resumed: expected LOOK, found HOLD; read the task again"))
        assertFalse(replySaved("expected LOOK, found HOLD; read the task again"))
        assertFalse(replySaved(""))
    }

    @Test fun aPageKeepsItsStateUnderTheKeyItOpenedWith() {
        assertEquals("work/a.org::*Loose", PageSlots.of("work/a.org::*Loose"))
        PageSlots.moved("work/a.org::*Loose", "id:new-1")
        assertEquals("work/a.org::*Loose", PageSlots.of("id:new-1"))
        // A second move still leads back to where the page began.
        PageSlots.moved("id:new-1", "id:new-2")
        assertEquals("work/a.org::*Loose", PageSlots.of("id:new-2"))
        PageSlots.moved("id:same", "id:same")
        assertEquals("id:same", PageSlots.of("id:same"))
    }

    @Test fun onlyAReplyOnItsWayMovesThePageWhenTheBoardsReadItsNewIdFirst() {
        val reply = JSONObject().put("action", "reply").put("text", "x")
        val state = JSONObject().put("action", "state").put("state", "WORK")
        assertTrue(replying(JSONObject().put("change", reply).put("queue", JSONArray()).put("done", false)))
        assertTrue(replying(JSONObject().put("change", state).put("queue", JSONArray().put(reply)).put("done", false)))
        // Answered (it moved with its answer), another edit, or none (a dispatcher's claim): the page opens afresh.
        assertFalse(replying(JSONObject().put("change", reply).put("done", true)))
        assertFalse(replying(JSONObject().put("change", state).put("queue", JSONArray()).put("done", false)))
        assertFalse(replying(null))
    }

    @Test fun aReplyTheBoardsAlreadyReadIsNotDrawnTwice() {
        val entry = JSONObject().put("change", JSONObject().put("action", "reply").put("text", "x")).put("done", false)
        val outline = "work/a.org::*A"
        val withId = JSONObject().put("key", "id:1").put("id", "1")
        val landed = { t: JSONObject?, k: String, e: JSONObject? -> landedEntry(t, k, e)?.optJSONObject("change")?.optBoolean("landed") == true }
        // Read under its new ID before the answer, or after the answer moved it there.
        assertTrue(landed(withId, outline, entry))
        assertTrue(landed(withId, "id:1", JSONObject(entry.toString()).put("done", true).put("from", outline)))
        // A heading that had its ID, or one found by its old key alone (no ID yet): the reply still shows as sending.
        assertFalse(landed(withId, "id:1", entry))
        assertFalse(landed(JSONObject().put("key", "id:1"), "id:1", JSONObject(entry.toString()).put("from", outline)))
        assertFalse(landed(withId, outline, JSONObject().put("change", JSONObject().put("action", "state"))))
        assertEquals(null, landedEntry(withId, outline, null))
    }

    @Test fun aRefusedReplyComesBackAheadOfANewerDraft() {
        val same = { a: String, b: String -> a == b }
        // Written and attached meanwhile: both kept, the refused one first, no file twice.
        assertEquals("SecondDraft\n\nThirdDraft" to listOf("recent-27.jpg", "recent-28.jpg"),
            putBack("SecondDraft", listOf("recent-27.jpg"), "ThirdDraft", listOf("recent-28.jpg"), same))
        assertEquals("a" to listOf("x", "y"), putBack("a", listOf("x"), "a", listOf("x", "y"), same))
        // An empty composer takes it back as it was; nothing sent leaves the newer draft alone.
        assertEquals("a" to listOf("x"), putBack("a", listOf("x"), " ", emptyList(), same))
        assertEquals("b" to listOf("y"), putBack("", emptyList(), "b", listOf("y"), same))
    }

    @Test fun aReplyOverTheFileLimitSaysHowManyToRemove() {
        // A refused six-file reply put back with a newer six-file draft: all twelve kept, two to remove before it goes.
        val twelve = putBack("first", (1..6).map { "a$it" }, "second", (1..6).map { "b$it" }) { a, b -> a == b }.second
        assertEquals(12, twelve.size)
        assertEquals("12 files: remove 2 to send, at most 10 a reply", tooManyFiles(twelve.size))
        assertEquals("11 files: remove 1 to send, at most 10 a reply", tooManyFiles(11))
        // At the limit or under it, nothing to say, and it can go.
        assertEquals("", tooManyFiles(ReplyFiles))
        assertEquals("", tooManyFiles(0))
    }

    @Test fun aMoveLastsUntilTheBoardsReadTheNewKey() {
        val moves = mapOf("id:new" to "f.org::*Nu", "id:gone" to "f.org::*Left")
        // The boards still carry the old key, however long after the answer: kept. The other task left them: dropped.
        assertEquals(mapOf("id:new" to "f.org::*Nu"), stillMoved(moves) { it == "f.org::*Nu" })
        // They read it under the new key: dropped.
        assertEquals(emptyMap<String, String>(), stillMoved(moves) { it == "id:new" || it == "f.org::*Nu" })
        assertEquals(emptyMap<String, String>(), stillMoved(moves) { it == "id:new" })
    }

    @Test fun aNewMessageScrollsIntoViewOnlyNearTheEnd() {
        // The composer (the last of 30 items) in view: the reply that lands comes into view.
        assertTrue(nearEnd(29, 30))
        assertTrue(nearEnd(26, 30))
        // Scrolled back to read: it stays there, whoever wrote the new message.
        assertFalse(nearEnd(25, 30))
        assertFalse(nearEnd(8, 30))
    }

    @Test fun theFloorTakesTheQuestionAndUnreadWordsOutOfDialog() {
        fun m(kind: String, key: String, text: String = "") = org.json.JSONObject().put("kind", kind).put("key", key).put("text", text)
        val stand = { e: org.json.JSONObject -> m("message", "board" + e.optString("key"), e.optString("text")) }
        // The boards hold only Dialog's newest entries, so their keys differ from the heading's.
        val thread = listOf(m("day", "d1"), m("message", "0", "Old"), m("day", "d2"), m("message", "1", "A or B?"), m("message", "2", "B"))
        val board = listOf(m("", "0", "A or B?"), m("", "1", "B"), m("", "2", "Sending"))
        val f = floorDialog(thread, board, "0", listOf("1", "2"), stand)
        assertEquals("1", f.asks!!.optString("key"))
        assertEquals(listOf("2", "board2"), f.waiting.map { it.optString("key") })
        assertEquals(listOf("d1", "0"), f.earlier.map { it.optString("key") })
        assertEquals(thread.size, floorDialog(thread, board, "", emptyList(), stand).earlier.size)
    }

    @Test fun terminalCameraPhotoIsReadAndRemoved() {
        val dir = java.nio.file.Files.createTempDirectory("photo-drop").toFile()
        try {
            val ok = java.io.File(dir, "photo.jpg").apply { writeBytes(byteArrayOf(1, 2, 3, 4)) }
            val (drops, refused) = Drops.readPhoto(ok)
            assertEquals(1, drops.size)
            assertEquals("photo.jpg", drops[0].name)
            assertEquals(4, drops[0].bytes.size)
            assertTrue(refused.isEmpty())
            assertFalse("camera temp file is deleted after reading", ok.exists())

            val empty = java.io.File(dir, "empty.jpg").apply { createNewFile() }
            val (emptyDrops, emptyRefused) = Drops.readPhoto(empty)
            assertTrue(emptyDrops.isEmpty())
            assertEquals(listOf("the photo could not be read"), emptyRefused)
            assertFalse("empty temp file is still deleted", empty.exists())

            val missing = java.io.File(dir, "missing.jpg")
            val (missingDrops, missingRefused) = Drops.readPhoto(missing)
            assertTrue(missingDrops.isEmpty())
            assertEquals(listOf("the photo could not be read"), missingRefused)
        } finally {
            dir.deleteRecursively()
        }
    }
}
