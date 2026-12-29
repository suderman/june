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

    @Test fun aQuestionCarriesItsSessionsWordsAndAnswers() {
        val agents = JSONObject("""{"tasks":{"id:1":{"title":"Shelf plans"},"id:2":{"title":"Shed"}},
            "workers":[{"host":"a","terminal":"t1","agent":"claude","rosterAgent":"ada","taskKey":"id:1","status":"idle","said":{"text":"All drawn.\n\nShall I **order** the wood?"},"suggestion":"yes, order it","suggestions":["yes, order it","wait until friday"]},
                       {"host":"a","terminal":"t2","agent":"pi","taskKey":"id:2","status":"working","said":{"text":"x?"}}],
            "needs":[{"kind":"asks","task":"id:1"},{"kind":"asks","task":"id:2"}]}""")
        val (first, second) = FloorNotice.read(agents).third
        assertEquals("Ada asks · Shelf plans", first.title)
        assertEquals("All drawn.\n\nShall I order the wood?", first.text)
        assertEquals(listOf("yes, order it", "wait until friday"), first.answers.map { it.text })
        assertEquals("t1", first.to!!.getString("terminal"))
        assertEquals(null, second.to)
    }

    @Test fun aPermissionShowsWhatItAsksAndOnlyAWholeOneIsAllowed() {
        fun asked(text: String) = FloorNotice.read(JSONObject().put("tasks", JSONObject("""{"id:1":{"title":"Shed"}}""")).put("needs", org.json.JSONArray("""[{"kind":"blocked","worker":{"host":"a","terminal":"t1"},"task":"id:1"}]"""))
            .put("workers", org.json.JSONArray().put(JSONObject("""{"host":"a","terminal":"t1","agent":"claude","status":"blocked","dialog":{"app":"claude-code","kind":"permission","msg":"permission prompt"}}""").put("ask", JSONObject().put("id", "f00").put("text", text))))).third.single()
        val short = asked("touch one.txt\nrm two.txt\n\nTidy up")
        assertEquals("Claude asks permission · Shed", short.title)
        assertEquals("touch one.txt\nrm two.txt\n\nTidy up", short.text)
        assertEquals(listOf("Allow once" to "allow", "Deny" to "deny"), short.answers.map { it.label to it.text })
        assertEquals("f00", short.to!!.getString("prompt"))
        for (long in listOf("x".repeat(321), "a\n".repeat(12) + "rm -rf b")) {
            val ask = asked(long)
            assertEquals(listOf("deny"), ask.answers.map { it.text })
            assertEquals(true, ask.text.startsWith("Too long to show here"))
        }
    }

    @Test fun aWatchsButtonAndItsPush() {
        assertEquals("Send it", button("Send it"))
        assertEquals("No, I'll write to them…", button("No, I'll write to them myself later this week."))
        assertEquals("the question?", gist("a".repeat(900) + "\n\nthe question?"))
        assertEquals("12", Notices.parse("notice 12 1000", 2000))
        assertEquals(null, Notices.parse("notice 12 1000", 2_000_000))
        assertEquals(null, Notices.parse("reply 12 1000", 2000))
    }
}
