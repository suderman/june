package net.suderman.june

import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import org.junit.Assert.*
import org.junit.Test

class ThreadTextTest {
    private val mono = SpanStyle(fontFamily = FontFamily.Monospace)
    private fun pieces(text: String) = threadPieces(text, mono, Color.Blue)

    // The desktop screenshot of 2026-12-13: a Claude reply's pipe table showed as raw | rows.
    @Test fun `a Markdown reply's pipe table becomes a grid with a header row`() {
        val reply = "Agreed. Here's every character sorted by what it would cost to build and what it adds to\nthe game.\n\n" +
            "**Build fully: model, rig, voice and acting**\n\n| Character | Why it's worth the cost |\n|---|---|\n| Rainbow Bear | He's the game |\n" +
            "| Percy Pengelli | Only if he gets a real set piece. A `tightrope` entrance \\| a pipe |\n\n- **The reindeer:** one model\n- **The geese.**"
        assertFalse(looksOrg(reply))
        val shown = pieces(reply)
        assertEquals(
            listOf(
                "Agreed. Here's every character sorted by what it would cost to build and what it adds to the game.",
                "Build fully: model, rig, voice and acting",
                "Character | Why it's worth the cost\nRainbow Bear | He's the game\nPercy Pengelli | Only if he gets a real set piece. A tightrope entrance | a pipe",
                "• The reindeer: one model",
                "• The geese.",
            ),
            shown.map { it.plain() },
        )
        val grid = shown[2] as ThreadPiece.Grid
        assertEquals(1, grid.head.size)
        assertEquals(2, grid.rows.size)
        assertEquals(listOf("tightrope"), grid.rows[1][1].let { c -> c.spanStyles.filter { it.item.fontFamily == FontFamily.Monospace }.map { c.text.substring(it.start, it.end) } })
        assertEquals(listOf(0, 2, 2, 2, 1), shown.map { when (it) { is ThreadPiece.Words -> it.lead; is ThreadPiece.Bullet -> it.lead; is ThreadPiece.Grid -> it.lead } })
    }

    @Test fun `a table wider than the phone's grid comes as a card a row`() {
        val shown = pieces("| a | b | c | d |\n|---|---|---|---|\n| 1 | 2 |  | 4 |\n| 5 | 6 | 7 | 8 |")
        assertEquals(listOf("a: 1\nb: 2\nd: 4", "a: 5\nb: 6\nc: 7\nd: 8"), shown.map { it.plain() })
        val card = (shown[0] as ThreadPiece.Words).text
        assertEquals(listOf("a", "b", "d"), card.spanStyles.filter { it.item.fontWeight == FontWeight.Bold }.map { card.text.substring(it.start, it.end) })
    }

    // The phone screenshot of 2026-12-13: a dispatch prompt in Org kept its stars and = marks, and broke at each wrapped line.
    @Test fun `an Org dispatch prompt reads as Org with its lines joined`() {
        val prompt = "* Autonomous task\n\nYou are working unattended for Jon on the Org task below. Keep working until it\nis finished or you need Jon.\n\n" +
            "- Task: Check Trinity school mail\n- Org file: ~/org/areas/trinity.org\n\n\n\n** Rules\n\n" +
            "- Load and follow =project-org-tasks= for the task record. These rules take\n  precedence where they differ.\n" +
            "- The dispatcher already set the heading to WORK and linked this session. Do\n  not change the TODO state by editing the file; use the commands below.\n" +
            "  - [X] a /path/name/ and *bold* /it/ [[https://e.com][site]]\n\n" +
            "#+begin_src sh\n  org-dispatch finish ID LOOK\n#+end_src\n\n|---+---|\n| a | b |\n|---+---|\n| 1 | =2= |\n|---+---|\n| 3 | 4 |"
        assertTrue(looksOrg(prompt))
        val shown = pieces(prompt)
        assertEquals(
            listOf(
                "Autonomous task",
                "You are working unattended for Jon on the Org task below. Keep working until it is finished or you need Jon.",
                "• Task: Check Trinity school mail",
                "• Org file: ~/org/areas/trinity.org",
                "Rules",
                "• Load and follow project-org-tasks for the task record. These rules take precedence where they differ.",
                "• The dispatcher already set the heading to WORK and linked this session. Do not change the TODO state by editing the file; use the commands below.",
                "  • ☑ a /path/name/ and bold it site",
                "org-dispatch finish ID LOOK",
                "a | b\n1 | 2\n3 | 4",
            ),
            shown.map { it.plain() },
        )
        val heading = (shown[0] as ThreadPiece.Words).text
        assertEquals(FontWeight.Bold, heading.spanStyles.single().item.fontWeight)
        assertEquals(1, (shown[9] as ThreadPiece.Grid).head.size)
        assertFalse(shown.joinToString { it.plain() }.contains(Regex("""[*=]""")))
    }

    @Test fun `a reply with no telling signs reads as Markdown and keeps Org's marks as punctuation`() {
        assertFalse(looksOrg("Run `npm test` and see **this**, a = b and c = d."))
        assertEquals(listOf("a /path/ and +x+ =y= in z"), pieces("a /path/ and +x+ =y= in `z`").map { it.plain() })
        assertEquals(listOf("<b>not markup</b>"), pieces("<b>not markup</b>").map { it.plain() })
    }
}
