package net.suderman.june

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Test

class FloorNoticeTest {
    @Test fun theFloorCountsWorkAndNeedsAndNamesWhatAsks() {
        val agents = JSONObject("""{
          "workers": [{"host":"kit","terminal":"t1","agent":"claude","rosterAgent":"Bolt","status":"blocked"},{"host":"bot","terminal":"t2","agent":"pi","status":"working"}],
          "needs": [{"level":1,"kind":"blocked","worker":{"host":"kit","terminal":"t1"},"task":"a"},{"level":2,"kind":"asks","task":"b"},{"level":2,"kind":"review","task":"c"}],
          "tasks": {"a":{"title":"Fix the build"},"b":{"title":"Pick a name"}}
        }""")
        val (working, needs, asks) = FloorNotice.read(agents)
        assertEquals(1, working)
        assertEquals(3, needs)
        assertEquals(listOf("kit/t1", "task:b"), asks.map { it.id })
        assertEquals("Bolt on kit is waiting on you", asks[0].title)
        assertEquals("Fix the build", asks[0].text)
        assertEquals("Pick a name", asks[1].text)
    }

    @Test fun theSummarySaysOnlyWhatIsThere() {
        assertEquals("3 at work · 1 needs you", FloorNotice.summary(3, 1))
        assertEquals("2 need you", FloorNotice.summary(0, 2))
        assertEquals("", FloorNotice.summary(0, 0))
    }
}
