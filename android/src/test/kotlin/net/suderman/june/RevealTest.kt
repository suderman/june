package net.suderman.june

import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertTrue
import org.junit.Test

// Dummy values only: the row's reveal grants showing and copying the value it was given for, and nothing else.
class RevealTest {
    private val r = RevealMarks()

    @Test fun aFreshRevealShowsTheValueThatWasOnScreen() {
        val m = r.mark("id:a", "TOKEN", "dummy-one")
        assertTrue(r.shows(m, "id:a", "TOKEN", "dummy-one"))
        assertFalse(r.shows(null, "id:a", "TOKEN", "dummy-one"))
    }

    @Test fun aReplacementValueUnderTheSameNameStaysHidden() {
        val m = r.mark("id:a", "TOKEN", "dummy-one")
        assertFalse(r.shows(m, "id:a", "TOKEN", "dummy-two"))
        assertFalse(r.shows(m, "id:a", "TOKEN", ""))
    }

    @Test fun anotherTaskOrPropertyStaysHidden() {
        val m = r.mark("id:a", "TOKEN", "dummy-one")
        assertFalse(r.shows(m, "id:b", "TOKEN", "dummy-one"))
        assertFalse(r.shows(m, "id:a", "SECRET", "dummy-one"))
        // Parts cannot run together: ("ab", "c") is not ("a", "bc").
        assertNotEquals(r.mark("id:ab", "C", "v"), r.mark("id:a", "bC", "v"))
        assertNotEquals(r.mark("id:a", "TOKEN", "x:y"), r.mark("id:a", "TOKEN:x", "y"))
    }

    @Test fun aMarkFromAnotherProcessGrantsNothing() {
        val m = r.mark("id:a", "TOKEN", "dummy-one")
        assertFalse(RevealMarks().shows(m, "id:a", "TOKEN", "dummy-one"))
        assertFalse(m.contains("dummy"))
    }
}
