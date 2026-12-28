package net.suderman.june

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class LandscapeTest {
    @Test
    fun compactLandscapeTriggersOnlyOnPhoneLandscape() {
        // Pixel portrait (~412x915 dp) stays portrait.
        assertFalse(isCompactLandscape(412, 915))
        // Pixel landscape (~915x412 dp) enables compact landscape.
        assertTrue(isCompactLandscape(915, 412))
        // Smaller landscape phone (~720x360 dp) enables compact landscape.
        assertTrue(isCompactLandscape(720, 360))
        // Square or split-screen portrait stays portrait.
        assertFalse(isCompactLandscape(500, 500))
        // Large tablet landscape (1280x800 dp) keeps full chrome.
        assertFalse(isCompactLandscape(1280, 800))
    }

    @Test
    fun landscapeStageWidthLeavesMajorityForChat() {
        val narrow = landscapeStageWidth(500f)
        assertEquals(180f, narrow, 0.01f)
        assertTrue("chat gets over half", 500f - narrow > 300f)

        val phone = landscapeStageWidth(840f)
        assertEquals(300f, phone, 0.01f)
        assertTrue("chat gets over half", 840f - phone > 500f)

        val tiny = landscapeStageWidth(380f)
        assertEquals(160f, tiny, 0.01f)
    }
}
