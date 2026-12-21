package net.suderman.june

import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.text.font.FontWeight
import org.junit.Assert.*
import org.junit.Test

class OrgTextTest {
    @Test fun `an agent's Markdown reply reads without its markup`() {
        val reply = """
            # Done
            The app is **installed**, with `nix run .#android-install`.

            - **Install:** fine
            * second, *quietly*
              - nested
            A path /home/jon/ and a = b ~ c + d stay as written.
        """.trimIndent()
        val shown = orgText(reply, code = Color.Red, markdown = true)
        assertEquals(
            "Done\nThe app is installed, with nix run .#android-install.\n\n• Install: fine\n• second, quietly\n  • nested\nA path /home/jon/ and a = b ~ c + d stay as written.",
            shown.text,
        )
        fun styled(style: (androidx.compose.ui.text.SpanStyle) -> Boolean) =
            shown.spanStyles.filter { style(it.item) }.map { shown.text.substring(it.start, it.end) }
        assertEquals(listOf("Done", "installed", "Install:"), styled { it.fontWeight == FontWeight.Bold })
        assertEquals(listOf("quietly"), styled { it.fontStyle == FontStyle.Italic })
        assertEquals(listOf("nix run .#android-install"), styled { it.color == Color.Red })
    }

    @Test fun `Org text keeps its own reading`() {
        val shown = orgText("* Heading\nSome =code= and /italic/.", code = Color.Red)
        assertEquals("Heading\nSome code and italic.", shown.text)
    }

    @Test fun `notmuch links are recognized as openable`() {
        assertTrue(Links.opens("notmuch:id:abc@mail.gmail.com"))
        assertTrue(Links.opens("""notmuch-search:subject:"Viking Sale""""))
        assertFalse(Links.opens("notmuch:"))
        assertFalse(Links.opens("notmuch:   "))
        assertFalse(Links.opens("notmuch:id:<bad>"))
    }
}
