package net.suderman.june

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class DocketTest {
    @Test fun dialogGoesToTheNewestOnlyForARepliesRouteOrAQuestion() {
        assertTrue(dialogAtNewest("reply", firstView("reply", true, false, null)))
        assertTrue(dialogAtNewest("needs", firstView("needs", true, true, null)))
        // Opened by hand on Dialog, or flipped back to it: at its top.
        assertFalse(dialogAtNewest("", "dialog"))
        assertFalse(dialogAtNewest("reopen", firstView("reopen", true, false, "dialog")))
        // Routed to Task (no Dialog yet): nothing to go to.
        assertFalse(dialogAtNewest("reply", firstView("reply", false, false, null)))
    }

    @Test fun aReplysPictureIsNamedForTheJpegItWasReadAs() {
        assertEquals("Screenshot_2026.jpg", replyFileName("Screenshot_2026.png", "image/jpeg"))
        assertEquals("photo.jpeg", replyFileName("photo.jpeg", "image/jpeg"))
        assertEquals("recent-7.jpg", replyFileName("recent-7.jpg", "image/jpeg"))
        assertEquals("scan.jpg", replyFileName("scan", "image/jpeg"))
        assertEquals("notes.png", replyFileName("notes.png", "application/octet-stream"))
    }
}
