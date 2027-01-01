package net.suderman.june

import org.junit.Assert.*
import org.junit.Test

class TaskbarTest {
    @Test fun closeOnlyAfterADeliberatePullReleasedAtTheBottom() {
        assertTrue(bottomRelease(420f, 10f, 0f, 2f))
        assertFalse(bottomRelease(120f, 10f, 0f, 2f))
        assertFalse(bottomRelease(420f, 60f, 0f, 2f))
        assertFalse(bottomRelease(420f, 10f, 22f, 2f))
    }

    @Test fun theKeyboardDoesNotMoveTheSplit() {
        val bar = Taskbar(Nav())
        bar.open("a", "deskTask")
        bar.settleSheet(270f, 900f, false)
        assertEquals(0.3f, bar.top)
        bar.settleSheet(0f, 420f, true)
        assertEquals(0.3f, bar.top)
        assertEquals("a", bar.current?.key)
    }

    @Test fun reopenInSavedOrderWithoutTakingFocusOrReopeningClosedTickets() {
        var saved = ""
        fun restart() = Taskbar(Nav(), saved) { saved = it }
        val taskbar = restart()
        taskbar.open("a", "floorTask")
        taskbar.minimize()
        taskbar.open("b", "deskTask")
        taskbar.move(taskbar.current!!, -1)
        taskbar.moved("a", "id:a")
        taskbar.open("id:a", "terminalTask")
        val restored = restart()
        assertNull(restored.active)
        assertEquals(listOf("b", "id:a"), restored.tickets.map { it.key })
        assertEquals(listOf("deskTask", "terminalTask"), restored.tickets.map { it.source })
        restored.dismiss(restored.tickets.first())
        assertEquals("id:a", restart().tickets.single().key)
        restored.dismiss(restored.tickets.single())
        assertTrue(restart().tickets.isEmpty())
    }

    @Test fun skipDamagedAndDuplicateSavedTickets() {
        assertTrue(Taskbar(Nav(), "broken").tickets.isEmpty())
        val saved = """[null,["","deskTask"],["a","invalid"],["a","deskTask"],["a","floorTask"]]"""
        assertEquals("deskTask", Taskbar(Nav(), saved).tickets.single().source)
    }

    @Test fun addMinimizedKeepsFocusSplitAndOrder() {
        var saved = ""
        val taskbar = Taskbar(Nav()) { saved = it }
        taskbar.addMinimized("first", "floorTask")
        assertNull(taskbar.active)
        assertEquals(0f, taskbar.top)
        taskbar.open("first", "floorTask")
        taskbar.resize(0.6f)
        val current = taskbar.current
        taskbar.addMinimized("second", "deskTask")
        taskbar.addMinimized("first", "deskTask")
        assertSame(current, taskbar.current)
        assertEquals("floorTask", taskbar.source)
        assertEquals(0.6f, taskbar.top)
        assertEquals(listOf("first", "second"), Taskbar(Nav(), saved).tickets.map { it.key })
    }

    @Test fun partialSheetStaysAcrossTabsAndRestoresItsHeader() {
        val taskbar = Taskbar(Nav())
        taskbar.resize(0.5f)
        taskbar.open("new", "deskTask")
        val ticket = taskbar.current!!
        assertTrue(ticket.tabs.fold.startCompact)
        taskbar.leavePage()
        assertSame(ticket, taskbar.current)
        taskbar.resize(0f)
        assertFalse(ticket.tabs.fold.startCompact)
        taskbar.leavePage()
        assertNull(taskbar.active)
        assertSame(ticket, taskbar.tickets.single())
        taskbar.open("new", "floorTask")
        assertSame(ticket, taskbar.current)
    }

    @Test fun ticketFoldsWithThePullAndKeepsWhatTheReaderChose() {
        assertEquals(0f, sheetCompact(0f), 0f)
        assertEquals(1f, sheetCompact(ShortSheet), 0.001f)
        // From tall to short it folds all the way, from short to tall it opens to what it was.
        assertEquals(0.5f, pulledFold(0f, 0f, 0f, 0.5f), 0f)
        assertEquals(1f, pulledFold(0f, 0f, 0f, 1f), 0f)
        assertEquals(0.5f, pulledFold(1f, 0f, 1f, 0.5f), 0f)
        assertEquals(0f, pulledFold(1f, 0f, 1f, 0f), 0f)
        assertEquals(1f, pulledFold(1f, 1f, 1f, 0f), 0f)
        // Opened by hand on a short sheet, it does not jump shut under the finger.
        assertEquals(0f, pulledFold(0f, 0f, 1f, 1f), 0f)
        assertEquals(0f, pulledFold(0f, 1f, 1f, 0.5f), 0f)
    }

    @Test fun aTicketOpenedOnAShortSheetStaysOpenAsTheSheetGrows() {
        val ticket = Ticket("a", "deskTask", "")
        val fold = ticket.tabs.fold.apply { range = 100f; px.floatValue = 100f }
        ticket.setCompact(true)
        ticket.setCompact(false)
        assertEquals("folded by its reader before, it is folded again", 100f, fold.px.floatValue, 0f)
        ticket.setCompact(true)
        fold.px.floatValue = 0f
        ticket.setCompact(false)
        assertEquals("opened since, it is not shut", 0f, fold.px.floatValue, 0f)
        // Open before, it opens again.
        ticket.setCompact(true)
        assertEquals(100f, fold.px.floatValue, 0f)
        ticket.setCompact(false)
        assertEquals(0f, fold.px.floatValue, 0f)
    }

    @Test fun onlyTheSheetThatAskedForATerminalMakesWay() {
        val taskbar = Taskbar(Nav())
        taskbar.resize(0.5f)
        taskbar.open("a", "deskTask")
        taskbar.toTerminal = taskbar.current
        taskbar.forTerminal()
        assertNull("the short sheet that asked goes to its tab", taskbar.active)
        // The link was down, so its terminal never came, and another sheet is up when some other terminal does.
        taskbar.open("a", "deskTask")
        taskbar.toTerminal = taskbar.current
        taskbar.open("b", "deskTask")
        taskbar.forTerminal()
        assertEquals("b", taskbar.active)
        assertNull(taskbar.toTerminal)
        taskbar.open("a", "deskTask")
        taskbar.forTerminal()
        assertEquals("asked for once, not again", "a", taskbar.active)
    }

    @Test fun gatheringAndReturningFromOtherTabs() {
        val nav = Nav()
        val taskbar = Taskbar(nav)
        taskbar.open("a", "floorTask")
        val a = taskbar.current!!
        nav.parts["floorTaskView"] = "task"
        nav.parts["floorTaskDocs"] = "notes"
        taskbar.resize(0.27f)
        taskbar.open("b", "deskTask")
        assertEquals(listOf("a", "b"), taskbar.tickets.map { it.key })
        val b = taskbar.current!!
        assertEquals(mapOf("deskTask" to "b"), nav.parts.toMap())
        taskbar.minimize()
        assertTrue(nav.parts.isEmpty())
        assertSame(b, taskbar.returning)
        assertEquals(listOf(a, b), taskbar.tickets.toList())
        taskbar.open("a", "terminalTask")
        taskbar.returned(b)
        assertNull(taskbar.returning)
        assertSame(a, taskbar.current)
        assertEquals("task", nav.parts["terminalTaskView"])
        assertEquals("notes", nav.parts["terminalTaskDocs"])
        assertEquals(0.27f, taskbar.top, 0.001f)
        taskbar.move(a, 1)
        assertSame(a, taskbar.tickets.last())
        assertTrue(taskbar.cycle(1))
        assertEquals("b", taskbar.active)
        taskbar.dismiss(a)
        assertEquals("b", taskbar.active)
        taskbar.moved("b", "id:b")
        assertEquals("id:b", taskbar.active)
        taskbar.dismiss(taskbar.current!!)
        assertTrue(taskbar.tickets.isEmpty())
        assertTrue(nav.parts.isEmpty())
        assertNull(taskbar.returning)
    }

    @Test fun reorderPreservesActiveTicketAndMinimizingKeepsItsSlot() {
        val taskbar = Taskbar(Nav())
        for (key in listOf("a", "b", "c")) taskbar.open(key, "deskTask")
        val active = taskbar.current!!
        taskbar.move(active, -2)
        assertSame(active, taskbar.current)
        taskbar.minimize()
        assertEquals(listOf("c", "a", "b"), taskbar.tickets.map { it.key })
        taskbar.returned(active)
        assertNull(taskbar.returning)
        taskbar.open("c", "deskTask")
        assertSame(active, taskbar.tickets.first())
    }

    @Test fun theListShowsTheNewestFirstAndStepsDownIt() {
        val taskbar = Taskbar(Nav())
        for (key in listOf("a", "b", "c")) taskbar.open(key, "deskTask")
        assertEquals(listOf("c", "b", "a"), taskbar.rows.map { it.key })
        assertTrue(taskbar.cycle(1))
        assertEquals("b", taskbar.active)
        assertEquals(1, taskbar.direction)
        taskbar.open("c", "deskTask")
        assertEquals("up the list, it comes from the other side", -1, taskbar.direction)
    }

    @Test fun aTaskInItsOwnWindowStaysOnTheListAndIsBroughtForward() {
        val sent = mutableListOf<org.json.JSONObject>()
        val fronted = mutableListOf<String>()
        val taskbar = Taskbar(Nav(), sendSync = { sent.add(it) })
        taskbar.front = { (it in taskbar.away).also { out -> if (out) fronted.add(it) } }
        for (key in listOf("a", "b", "c")) taskbar.open(key, "deskTask")
        taskbar.movedOut(taskbar.current!!)
        assertNull("its sheet makes way for its window", taskbar.active)
        assertNull(taskbar.returning)
        assertEquals(listOf("a", "b", "c"), taskbar.tickets.map { it.key })
        assertTrue("nothing is taken off any device's list", sent.none { it.optString("action") == "dismiss" || it.optString("action") == "remove" })
        taskbar.open("c", "floorTask")
        assertEquals(listOf("c"), fronted)
        assertNull("not in two places", taskbar.active)
        // The steps between sheets pass it by.
        taskbar.open("b", "deskTask")
        assertEquals("a", taskbar.neighbor(1)?.key)
        assertEquals("a", taskbar.neighbor(-1)?.key)
        // Back from its window, where it was.
        taskbar.comeBack("c", "task", "")
        assertEquals("c", taskbar.active)
        assertEquals("task", taskbar.current!!.view)
        assertTrue(taskbar.away.isEmpty())
        assertEquals(listOf("a", "b", "c"), taskbar.tickets.map { it.key })
    }

    @Test fun lookedAtFilesAreNamedAsTheDaemonKeepsThem() {
        val sent = mutableListOf<org.json.JSONObject>()
        val taskbar = Taskbar(Nav(), sendSync = { sent.add(it) })
        val pic = Previewing("picture", "media/bot/%2Ftmp%2Ftwo%20words.png", "two words.png")
        taskbar.look(pic, "Paint the shed")
        val look = sent.single()
        assertEquals("look", look.getString("action"))
        assertEquals("Paint the shed", look.getString("from"))
        assertEquals("media:bot:/tmp/two words.png", look.getJSONObject("item").getString("key"))
        // Recall's evidence and what has no place on the daemon are not listed.
        taskbar.look(Previewing("evidence", "evidence/42/%2Ftmp%2Flog", "Recall"), "June")
        taskbar.look(Previewing("picture", "", "pasted"), "June")
        assertEquals(1, sent.size)
        // And back from its list, the same file.
        val seen = seenFiles(org.json.JSONObject("""{"files":[{"key":"media:bot:/tmp/two words.png","kind":"picture","host":"bot","path":"/tmp/two words.png","name":"two words.png","at":5,"from":"x"}]}""")).single()
        assertEquals(pic, seen.item)
        assertEquals(mediaIdentity(taskbar.canonicalMediaKey(pic)), seen.window)
        taskbar.forget(seen.key)
        assertEquals("forget", sent.last().getString("action"))
        assertEquals(seen.key, sent.last().getString("key"))
    }

    @Test fun recentFilesAreFoundByWordsAndListedByDay() {
        assertTrue(hasWords("  shed  PNG", "shed-after.png", "Paint the fence"))
        assertTrue(hasWords("", "anything"))
        assertFalse(hasWords("shed pdf", "shed-after.png", "Paint the fence"))
        val zone = java.time.ZoneId.of("America/Edmonton")
        val today = java.time.LocalDate.of(2027, 1, 1)
        fun at(text: String) = java.time.LocalDateTime.parse(text).atZone(zone).toInstant().toEpochMilli()
        assertEquals("today", seenDay(at("2027-01-01T00:01:00"), today, zone))
        assertEquals("yesterday", seenDay(at("2026-12-31T23:59:00"), today, zone))
        assertEquals("wednesday", seenDay(at("2026-12-30T12:00:00"), today, zone))
    }

    @Test fun floatedMediaKeepsItsPageAndMomentUntilSteppedOn() {
        val clip = Previewing("video", "media/bot/%2Ftmp%2Fclip.mp4", "clip.mp4")
        val pdf = Previewing("pdf", "media/bot/%2Ftmp%2Fdoc.pdf", "doc.pdf")
        val window = MediaWindow(listOf(pdf, clip), 0).also { it.page = 3; it.playing = Playing(12_500, on = false) }
        val shown = window.moved()
        assertEquals(3, shown.page)
        // To a window of its own and back out of the intent: the same item, page and moment, still paused.
        val there = mediaWindow(shown.pack())!!
        assertEquals(listOf(pdf, clip), there.set)
        assertEquals(0, there.at)
        assertEquals(3, there.page)
        assertEquals(12_500, there.playing.at)
        assertEquals(false, there.playing.on)
        there.step(1)
        assertEquals(clip, there.current)
        assertEquals(1, there.page)
        assertEquals(0, there.playing.at)
        assertTrue(there.playing.on)
        // Nothing to show, nothing opens.
        assertNull(mediaWindow(null))
        assertNull(mediaWindow("""{"at":0,"set":[]}"""))
        assertNull(mediaWindow("not json"))
    }

    @Test fun aMediaDocumentDoesNotTellAndroidWhatItIsCalled() {
        val name = mediaIdentity("media:bot:/tmp/private plan.pdf")
        assertTrue(name.matches(Regex("media:[0-9a-f]{32}")))
        assertEquals(name, mediaIdentity("media:bot:/tmp/private plan.pdf"))
        assertTrue(name != mediaIdentity("media:kit:/tmp/private plan.pdf"))
    }

    @Test fun theSyncedListBringsItsTasksAndNoFiles() {
        val sent = mutableListOf<org.json.JSONObject>()
        val taskbar = Taskbar(Nav(), sendSync = { sent.add(it) })
        taskbar.open("a", "deskTask")
        assertEquals("add", sent.last().optString("action"))
        val beforeCount = sent.size
        // An older June elsewhere may still float a file.
        taskbar.applySynced(org.json.JSONObject(
            """{"revision":3,"items":[
                {"kind":"task","key":"b","source":"floor"},
                {"kind":"media","key":"media:kit:/tmp/a.png","mediaKind":"picture","host":"kit","path":"/tmp/a.png","name":"a.png"},
                {"kind":"task","key":"a","source":"desk"}
            ]}"""
        ))
        // Reconciling never echoes edits back and keeps current focus untouched.
        assertEquals(beforeCount, sent.size)
        assertEquals("a", taskbar.active)
        assertEquals(listOf("b", "a"), taskbar.tickets.map { it.key })
        taskbar.applySynced(org.json.JSONObject("""{"revision":4,"items":[{"kind":"task","key":"a","source":"desk"}]}"""))
        assertEquals(listOf("a"), taskbar.tickets.map { it.key })
    }
}
