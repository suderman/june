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

    @Test fun sheetCanCoverAndRevealTheGripWithoutChangingTabs() {
        val bar = Taskbar(Nav())
        bar.open("a", "deskTask")
        bar.settleSheet(10f, 900f, 48f, false)
        assertTrue(bar.flush)
        assertEquals(0f, bar.top)
        bar.settleSheet(40f, 900f, 48f, false)
        assertFalse(bar.flush)
        assertEquals(0f, bar.top)
        bar.settleSheet(270f, 900f, 48f, false)
        assertEquals(0.3f, bar.top)
        bar.retracted = true
        bar.settleSheet(0f, 420f, 48f, true)
        assertFalse(bar.flush)
        assertEquals(0.3f, bar.top)
        assertEquals("a", bar.current?.key)
    }

    @Test fun hidingTheStripDoesNotCloseTabsOrChangeSelection() {
        val bar = Taskbar(Nav())
        bar.open("a", "deskTask")
        bar.open("b", "floorTask")
        bar.retracted = true
        assertEquals("b", bar.current?.key)
        bar.dismiss(bar.current!!)
        assertTrue(bar.retracted)
        assertEquals("a", bar.tickets.single().key)
        bar.dismiss(bar.tickets.single())
        assertFalse(bar.retracted)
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

    @Test fun mediaWindowsLiveBesideTasksAndAreNotPersisted() {
        var saved = ""
        val taskbar = Taskbar(Nav()) { saved = it }
        taskbar.open("a", "deskTask")
        val pic = Previewing("picture", "media/bot/%2Ftmp%2Fshot.png", "shot.png")
        val pdf = Previewing("pdf", "media/bot/%2Ftmp%2Fdoc.pdf", "doc.pdf")
        val t1 = taskbar.openMedia(MediaWindow(listOf(pic)))
        assertTrue(t1.isMedia)
        assertEquals("media:bot:/tmp/shot.png", taskbar.active)
        assertEquals("mediaTask", taskbar.source)
        val t2 = taskbar.openMedia(MediaWindow(listOf(pic, pdf), 1))
        assertEquals(listOf("a", t1.key, t2.key), taskbar.tickets.map { it.key })
        assertSame(t2, taskbar.current)
        // Reopening the same media focuses its existing chip instead of duplicating.
        assertSame(t1, taskbar.openMedia(MediaWindow(listOf(pic))))
        assertEquals(3, taskbar.tickets.size)
        // Cycling visits both tasks and media windows.
        assertTrue(taskbar.cycle(-1))
        assertEquals("a", taskbar.active)
        // Saved taskbar persists only task tickets.
        val restored = Taskbar(Nav(), saved)
        assertEquals(listOf("a"), restored.tickets.map { it.key })
    }

    @Test fun floatedMediaKeepsItsPageAndMomentUntilSteppedOn() {
        val clip = Previewing("video", "media/bot/%2Ftmp%2Fclip.mp4", "clip.mp4")
        val pdf = Previewing("pdf", "media/bot/%2Ftmp%2Fdoc.pdf", "doc.pdf")
        val window = MediaWindow(listOf(pdf, clip), 0).also { it.page = 3; it.playing = Playing(12_500, on = false) }
        val shown = Taskbar(Nav()).openMedia(window).media!!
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

    @Test fun reopeningAfterAGallerySwipeKeepsTheOriginalTabKey() {
        val sent = mutableListOf<org.json.JSONObject>()
        val bar = Taskbar(Nav(), sendSync = { sent.add(it) })
        val files = listOf(Previewing("picture", "11/file/2", "bench.png"), Previewing("video", "11/file/3", "lamp.mp4"))
        val ticket = bar.openMedia(MediaWindow(files))
        ticket.media!!.step(1)
        bar.minimize()
        bar.open(ticket.key, ticket.source)
        val entry = sent.last().getJSONObject("item")
        assertEquals(ticket.key, entry.getString("key"))
        assertEquals(1, entry.getInt("at"))
        assertEquals("lamp.mp4", entry.getString("name"))
        bar.dismiss(ticket)
        assertEquals(ticket.key, sent.last().getString("key"))
        assertTrue(bar.tickets.isEmpty())
    }

    @Test fun syncedTaskbarReconcilesTasksMediaAndEvidenceMinimized() {
        val sent = mutableListOf<org.json.JSONObject>()
        val taskbar = Taskbar(Nav(), sendSync = { sent.add(it) })
        taskbar.open("a", "deskTask")
        assertEquals("add", sent.last().optString("action"))
        val snapshot = org.json.JSONObject(
            """{"revision":3,"items":[
                {"kind":"media","key":"media:kit:/tmp/a.png","mediaKind":"picture","host":"kit","path":"/tmp/a.png","name":"a.png"},
                {"kind":"task","key":"a","source":"desk"},
                {"kind":"evidence","key":"evidence:42:/home/jon/.local/share/recall/tg/2026-12-18.jsonl","line":42,"path":"/home/jon/.local/share/recall/tg/2026-12-18.jsonl","name":"Janessa"}
            ]}"""
        )
        val beforeCount = sent.size
        taskbar.applySynced(snapshot)
        // Reconciling never echoes edits back and keeps current focus untouched.
        assertEquals(beforeCount, sent.size)
        assertEquals("a", taskbar.active)
        assertEquals(
            listOf("media:kit:/tmp/a.png", "a", "evidence:42:/home/jon/.local/share/recall/tg/2026-12-18.jsonl"),
            taskbar.tickets.map { it.key },
        )
        assertEquals("media/kit/%2Ftmp%2Fa.png", taskbar.tickets[0].media!!.current.path)
        assertEquals("evidence/42/%2Fhome%2Fjon%2F.local%2Fshare%2Frecall%2Ftg%2F2026-12-18.jsonl", taskbar.tickets[2].media!!.current.path)
        // Remote dismiss removes item cleanly.
        taskbar.applySynced(org.json.JSONObject("""{"revision":4,"items":[{"kind":"task","key":"a","source":"desk"}]}"""))
        assertEquals(listOf("a"), taskbar.tickets.map { it.key })
    }
}
