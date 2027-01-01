package net.suderman.june

import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/** The phone's crew rail by board.mjs railFit's rules, as test/board-view.test.mjs states them. */
class RailFitTest {
    @Test fun roomForAllStepsAHeadAndHalfAGap() {
        val f = railFit(700f, 46f, 4f, 8f, 2, 2, 2)
        assertEquals(48f, f.step)
        assertTrue(f.named && f.pace && f.walkNamed)
    }

    @Test fun crowdedSidesFanSoWalkersKeepALane() {
        val f = railFit(360f, 46f, 4f, 8f, 3, 2, 3)
        assertTrue(f.step < 50f && f.step >= 46f * 0.45f)
        assertTrue(f.restStep < f.step)
        assertFalse(f.named)
        assertTrue(f.pace)
    }

    @Test fun walkersWithoutALaneStandSideBySide() {
        val f = railFit(340f, 46f, 4f, 8f, 4, 3, 4)
        assertFalse(f.pace)
        assertTrue(f.walkStart >= f.laneStart && f.walkStart + 46f + 2 * f.walkStep <= f.laneEnd + 1f)
    }

    @Test fun deskAgentsOfIgnoresIdleAndHostChurn() {
        val a = JSONObject()
            .put("hosts", JSONArray().put(JSONObject().put("host", "kit").put("cpu", 10)))
            .put("workers", JSONArray()
                .put(JSONObject().put("taskKey", "id:1").put("agent", "claude").put("status", "working").put("tail", JSONArray().put("a")))
                .put(JSONObject().put("taskKey", "id:2").put("agent", "pi").put("status", "idle").put("tail", JSONArray().put("b"))))
            .put("snoozed", JSONArray().put("id:3"))
            .put("reviewing", JSONArray())
        val b = JSONObject()
            .put("hosts", JSONArray().put(JSONObject().put("host", "kit").put("cpu", 88)))
            .put("workers", JSONArray()
                .put(JSONObject().put("taskKey", "id:1").put("agent", "claude").put("status", "working").put("tail", JSONArray().put("changed")))
                .put(JSONObject().put("taskKey", "id:2").put("agent", "pi").put("status", "idle").put("tail", JSONArray().put("changed"))))
            .put("snoozed", JSONArray().put("id:3"))
            .put("reviewing", JSONArray())
        val c = JSONObject(b.toString()).put("snoozed", JSONArray())
        assertEquals(deskAgentsOf(a).toString(), deskAgentsOf(b).toString())
        assertNotEquals(deskAgentsOf(a).toString(), deskAgentsOf(c).toString())
    }
}
