package net.suderman.june

import org.json.JSONObject
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class StageCaptionTest {
    private val report = JSONObject()
        .put("task", "id:11111111-1111-1111-1111-111111111111")
        .put("title", "Review rhymes")
        .put("who", "pax")
        .put("state", "ready to look at")

    private val opening = JSONObject()
        .put("task", "")
        .put("title", "What is on today")
        .put("who", "")
        .put("state", "")

    @Test fun reportCardShowsOutsidePipAndHidesInPip() {
        assertTrue(showStageCaption(airs = true, afloat = false, sliding = false, third = report, hasCrew = true))
        assertFalse(showStageCaption(airs = true, afloat = true, sliding = false, third = report, hasCrew = true))
        // Even a task story without a clanker on stage stays hidden in PiP because it cannot be tapped.
        assertFalse(showStageCaption(airs = true, afloat = true, sliding = false, third = JSONObject().put("task", "id:2").put("title", "Task"), hasCrew = false))
        // A clanker report fixture without a task key still hides in PiP.
        assertFalse(showStageCaption(airs = true, afloat = true, sliding = false, third = JSONObject().put("title", "Task").put("who", "pax").put("state", "at work"), hasCrew = true))
    }

    @Test fun nonTaskCaptionAndExistingGuardsRemainIntact() {
        assertTrue(showStageCaption(airs = true, afloat = false, sliding = false, third = opening, hasCrew = false))
        assertTrue(showStageCaption(airs = true, afloat = true, sliding = false, third = opening, hasCrew = false))
        assertFalse(showStageCaption(airs = true, afloat = false, sliding = true, third = report, hasCrew = true))
        assertFalse(showStageCaption(airs = false, afloat = false, sliding = false, third = report, hasCrew = true))
        assertFalse(showStageCaption(airs = true, afloat = false, sliding = false, third = null, hasCrew = false))
    }
}
