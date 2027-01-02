package net.suderman.june

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import androidx.compose.runtime.getValue
import androidx.compose.runtime.setValue

/** The phone's back and forward (Nav.kt) by the rules desktop/history.mjs keeps, as test/nav-history.test.mjs states them. */
class NavTest {
    private fun at(page: String, vararg more: Pair<String, String>) = mapOf("page" to page) + more
    private fun walk(vararg places: Map<String, String>) = Nav().also { n -> places.forEach { n.take(it) } }

    @Test fun keepsEachNewPlaceAfterTheCurrentOne() {
        val n = walk(at("chat"), at("agents"), at("projects"))
        assertEquals(2, n.at)
        assertTrue(n.canBack)
        assertFalse(n.canForward)
    }

    @Test fun theSamePlaceAgainAddsNothingAndEmptyPartsAreNone() {
        val n = walk(at("chat"), at("chat", "openTask" to ""))
        assertEquals(0, n.at)
        assertFalse(n.canBack)
    }

    @Test fun backAndForwardGoThroughThePlacesAndPutThePartsBack() {
        val n = walk(at("open", "desk" to "tasks"), at("open", "desk" to "tasks", "openTask" to "id:a"))
        n.parts["desk"] = "tasks"; n.parts["openTask"] = "id:a"
        assertTrue(n.back())
        assertEquals("open", n.target["page"])
        assertEquals(null, n.parts["openTask"])
        assertEquals("tasks", n.parts["desk"])
        assertTrue(n.canForward)
        assertTrue(n.forward())
        assertEquals("id:a", n.parts["openTask"])
        assertFalse(n.forward())
    }

    @Test fun puttingASheetAwayIsAStepBackSoForwardOpensItAgain() {
        val n = walk(at("agents"), at("open", "openTask" to "id:a"))
        n.take(at("agents"))
        assertEquals(0, n.at)
        assertTrue(n.canForward)
    }

    @Test fun aNewPlaceAfterGoingBackDropsWhatWasForward() {
        val n = walk(at("chat"), at("agents"), at("projects"))
        n.back()
        n.take(at("agents"))
        n.back()
        n.take(at("chat"))
        n.take(at("terminal"))
        assertEquals(1, n.at)
        assertFalse(n.canForward)
    }

    @Test fun whatShowsWhileAStepLandsSettlesIntoItsEntry() {
        val n = walk(at("chat"), at("open", "openTask" to "id:gone"))
        n.back()
        n.forward()
        // The page shows without the task, which has gone: that entry, not another.
        n.take(at("projects"))
        assertEquals(1, n.at)
        assertFalse(n.canForward)
    }

    @Test fun theOpenTaskWaitsWhileAStepShowsAnotherPage() {
        val n = walk(at("agents"), at("open", "openTask" to "id:a"), at("open"))
        n.parts["floorClanker"] = "pax"
        n.back()
        assertEquals(mapOf("openTask" to "id:a"), n.parts.toMap())
        n.back()
        assertEquals("the floor, and the task still on its own page", mapOf("openTask" to "id:a"), n.parts.toMap())
        n.jump(2)
        assertEquals("the open page's list, with none on show", emptyMap<String, String>(), n.parts.toMap())
    }

    @Test fun keepsAtMostLimitPlaces() {
        val n = Nav()
        repeat(Nav.LIMIT + 5) { n.take(at("chat", "day" to "d$it")) }
        assertEquals(Nav.LIMIT - 1, n.at)
    }

    @Test fun aPlacesTitleIsNotPartOfIt() {
        assertTrue(Nav.same(Nav.describe(at("chat")), at("chat", "title" to "other")))
        val n = walk(Nav.describe(at("agents")), Nav.describe(at("agents"), task = "x"))
        assertEquals(0, n.at)
    }

    @Test fun theMenuListsEachPlaceThatWayTheNearestLastAndAJumpGoesThere() {
        val n = walk(*listOf("chat", "agents", "projects", "terminal").map { Nav.describe(at(it)) }.toTypedArray())
        assertEquals(listOf(0 to "June", 1 to "Floor", 2 to "Desk"), n.menu(-1).map { it.index to it.title })
        assertTrue(n.menu(1).isEmpty())
        assertTrue(n.jump(0))
        assertEquals("chat", n.target["page"])
        assertEquals(null, n.parts["title"])
        assertEquals(listOf(3, 2, 1), n.menu(1).map { it.index })
        assertFalse(n.jump(0))
        assertFalse(n.jump(9))
    }

    @Test fun aPlaceIsTitledByWhatItShowsMostClosely() {
        fun t(p: Map<String, String>, task: String = "", terminal: String = "") =
            Nav.describe(p, task, terminal).let { it["title"] to it["detail"] }
        assertEquals("June" to "today", t(at("chat")))
        assertEquals("June" to "Dec 9", t(at("chat", "day" to "2026-12-09")))
        assertEquals("Plans" to "", t(at("chat", "juneSheet" to "1")))
        assertEquals("Settings" to "", t(at("chat", "juneSheet" to "settings")))
        assertEquals("Floor" to "crew", t(at("agents", "floor" to "crew")))
        assertEquals("Floor" to "capacity", t(at("agents", "floor" to "capacity")))
        assertEquals("pax" to "floor · clanker", t(at("agents", "floorClanker" to "pax")))
        assertEquals("Desk" to "states · WORK", t(at("projects", "desk" to "tasks", "deskState" to "WORK")))
        assertEquals("Desk" to "agenda · +2 days", t(at("projects", "deskDay" to "2")))
        assertEquals("Write docs" to "tasks", t(at("open", "openTask" to "id:b"), task = "Write docs"))
        assertEquals("pax (kit)" to "terminal", t(at("terminal"), terminal = "pax (kit)"))
        assertEquals("Tasks" to "", t(at("open")))
    }

    @Test fun aSheetsViewGoesWithItsTaskInOneStep() {
        val n = Nav()
        var task by n.part("openTask")
        task = "id:a"
        n.parts["openTaskView"] = "dialog"
        task = "id:b"
        assertEquals(null, n.parts["openTaskView"])
        n.parts["openTaskView"] = "properties"
        task = "id:b"
        assertEquals("properties", n.parts["openTaskView"])
        assertEquals("Fix it" to "tasks · session", Nav.describe(at("open", "openTask" to "id:a", "openTaskView" to "dialog"), task = "Fix it").let { it["title"] to it["detail"] })
    }

    @Test fun theDocumentsASheetReadsAreStepsOfTheirOwn() {
        val one = Trail.into("", "file:~/org/a/review.org", "kit", "dialog")
        val two = Trail.into(one, "file:~/org/a/a.org::*Work/Fix it", "", "task")
        assertEquals(listOf("file:~/org/a/review.org" to "kit", "file:~/org/a/a.org::*Work/Fix it" to ""), Trail.docs(two).map { it.optString("link") to it.optString("host") })
        assertEquals("dialog", Trail.from(two))
        assertEquals(two, Trail.into(two, "file:~/org/a/a.org::*Work/Fix it", "", "task"))
        assertEquals(listOf("file:~/org/a/review.org"), Trail.docs(Trail.back(two)).map { it.optString("link") })
        assertEquals("", Trail.back(Trail.back(two)))
        assertEquals(emptyList<Any>(), Trail.docs("{"))
        assertEquals(listOf("Fix it", "review.org", "a linked heading"), listOf("file:~/org/a/a.org::*Work/Fix it", "file:~/org/a/review.org", "id:16c9cb10-9615").map(Trail::name))
        // Each level is a place, back goes up one, and another task's sheet starts without them.
        val sheet = at("open", "openTask" to "id:a")
        val n = walk(sheet, sheet + ("openTaskDocs" to one), sheet + ("openTaskDocs" to two))
        assertEquals(2, n.at)
        n.back()
        assertEquals(one, n.parts["openTaskDocs"])
        var task by n.part("openTask")
        task = "id:b"
        assertEquals(null, n.parts["openTaskDocs"])
        assertEquals("Fix it" to "tasks · reading review.org", Nav.describe(sheet + ("openTaskDocs" to one), task = "Fix it").let { it["title"] to it["detail"] })
    }

    @Test fun junesSearchIsOnePlaceAndBackFromAHitReturnsToIt() {
        val days = at("chat", "june" to "days")
        val n = walk(days, at("chat", "june" to "days", "juneSearch" to "1", "juneQuery" to "bo"), at("chat", "june" to "days", "juneSearch" to "1", "juneQuery" to "boat", "juneHit" to "38100"))
        assertEquals(1, n.at)
        // The hit opens its moment, the search put away in the same step.
        n.take(at("chat", "june" to "days", "day" to "2026-11-17", "moment" to "38100"))
        assertEquals(2, n.at)
        n.parts["june"] = "days"
        assertTrue(n.back())
        assertEquals("boat", n.target["juneQuery"])
        assertEquals("38100", n.target["juneHit"])
        // What Conversation puts back itself stays out of the pages' parts.
        assertEquals(mapOf("june" to "days"), n.parts.toMap())
        assertEquals("“boat”" to "search · Nov 17", Nav.describe(at("chat", "juneSearch" to "1", "juneQuery" to "boat", "day" to "2026-11-17")).let { it["title"] to it["detail"] })
        assertEquals("Nov 17 · a moment", Nav.describe(at("chat", "day" to "2026-11-17", "moment" to "1"))["detail"])
    }

    // What the user did (Acts.kt), as test/nav-history.test.mjs states the rules.
    private fun act(id: Int, key: String, did: String = "DONE") = org.json.JSONObject().put("id", id).put("key", key).put("title", key).put("did", did).put("undo", org.json.JSONObject())
    private class Crossed(n: Nav) { val log = mutableListOf<String>(); init { n.onCross = { a, again -> log += (if (again) "redo " else "undo ") + a.joinToString(",") { it.optString("id") } } } }
    private fun desk(task: String) = at("open", "openTask" to task)

    @Test fun doneAndNextIsOneStepThatBackUndoesAndForwardMakesAgain() {
        val n = walk(at("projects"), desk("a"))
        val c = Crossed(n)
        val id = n.did()
        n.take(desk("b"))
        n.fill(id, act(id, "a"))
        assertEquals(2, n.at)
        assertEquals("undoes DONE: a", n.crossing(-1))
        assertEquals("undoes DONE: a", n.menu(-1).last().detail)
        assertTrue(n.back())
        assertEquals("a", n.target["openTask"])
        n.take(desk("a"))
        assertEquals("redoes DONE: a", n.crossing(1))
        assertTrue(n.forward())
        assertEquals(listOf("undo $id", "redo $id"), c.log)
    }

    @Test fun aChangeThatStaysIsItsOwnStep() {
        val n = walk(at("projects"), desk("a"))
        val c = Crossed(n)
        val ids = List(2) { n.did().also { id -> n.take(desk("a")); n.fill(id, act(id, "a", "a tick")) } }
        assertEquals(3, n.at)
        assertTrue(n.jump(0))
        assertTrue(n.jump(3))
        assertTrue(n.back())
        assertEquals(listOf("undo ${ids[1]},${ids[0]}", "redo ${ids[0]},${ids[1]}", "undo ${ids[1]}"), c.log)
    }

    @Test fun aRefusedChangeGoesAndTheOnesOwnUndoIsTheStepBack() {
        val n = walk(at("projects"), desk("a"))
        val lost = n.did(); n.take(desk("a")); n.forget(setOf(lost))
        assertEquals(1, n.at)
        assertFalse(n.canForward)
        // Answered before the place was taken, and forgotten before it was.
        val early = n.did(); n.fill(early, act(early, "a")); n.take(desk("a"))
        assertEquals("undoes DONE: a", n.crossing(-1))
        n.undone("a")
        assertEquals("redoes DONE: a", n.crossing(1))
        val gone = n.did(); n.forget(setOf(gone)); n.take(desk("a"))
        assertEquals(1, n.at)
    }

    @Test fun aTasksNewKeyIsFollowed() {
        val n = walk(at("projects"), desk("a"))
        val id = n.did(); n.take(desk("a")); n.fill(id, act(id, "a"))
        n.moved("a", "id:a")
        assertTrue(n.back())
        assertEquals("id:a", n.target["openTask"])
        n.take(desk("id:a"))
        n.forward()
        n.undone("id:a")
        assertEquals(1, n.at)
    }
}
