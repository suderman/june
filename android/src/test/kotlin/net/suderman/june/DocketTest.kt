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

    @Test fun theWayDownRidesAboveTheReplyOnlyWhileItIsInView() {
        // No reply in view, or another view's last row: where it always sits.
        assertEquals(0, toEndLift("dialog-3", 1500, 0, 2000, 192))
        assertEquals(0, toEndLift(null, 0, 0, 2000, 192))
        // The reply's top 300 px into view: up by that much.
        assertEquals(300, toEndLift("composer", 1700, 0, 2000, 192))
        // Never off the top, however much of the reply shows.
        assertEquals(1808, toEndLift("composer", -400, 0, 2000, 192))
        assertEquals(0, toEndLift("composer", 2100, 0, 2000, 192))
    }

    @Test fun aReplySavedWithoutItsResumeIsStillSaved() {
        assertTrue(replySaved("saved"))
        assertTrue(replySaved("Reply saved, but not resumed: expected EVAL, found HOLD; read the task again"))
        assertFalse(replySaved("expected EVAL, found HOLD; read the task again"))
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
}
