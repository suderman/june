package net.suderman.june

import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.withStyle

// A session thread's messages, read as the desktop reads them (desktop/board.mjs looksOrg and threadBlocks; Jon,
// 2026-12-13): each message is Org or Markdown by its telling signs, hard-wrapped lines join into their paragraph or
// list item, and tables are tables. Keep the two readings in step.

/** One block of a thread message. */
sealed interface ThreadBlock {
    data class Heading(val level: Int, val text: String) : ThreadBlock
    data class Para(val text: String) : ThreadBlock
    data class Quote(val text: String) : ThreadBlock
    data class Code(val text: String) : ThreadBlock
    data object Rule : ThreadBlock
    /** A list item: DEPTH from 1, MARKER "•" or its own number ("2."), CHECK "", "todo", "part" or "done". */
    data class Item(val depth: Int, val marker: String, val check: String, val text: String)
    data class Items(val items: List<Item>) : ThreadBlock
    data class Table(val head: List<List<String>>, val rows: List<List<String>>) : ThreadBlock
}

private val STARRED = Regex("""^\*\s+\S""")
private val TABLE_RULE = Regex("""^\s*\|[-+:|\s]*-[-+:|\s]*$""")
private val ORG_VERBATIM_SIGN = Regex("""(^|[\s('"{])[=~][^\s=~](?:[^\n]*?[^\s])?[=~](?=[\s\-.,:;!?'")}\[]|$)""", RegexOption.MULTILINE)

/**
 * Whether TEXT reads as Org rather than Markdown. Each telling sign scores for its side: Org's starred headings, #+
 * lines, =verbatim=, [[links]] and |---+---| rules; Markdown's # headings, ``` fences, **bold**, `code`, [words](url),
 * > quotes and |---|---| rules. A tie reads as Markdown.
 */
fun looksOrg(text: String): Boolean {
    val lines = text.split("\n")
    var org = 0
    var md = 0
    fun starred(i: Int) = lines.getOrNull(i)?.let { STARRED.containsMatchIn(it) } ?: false
    lines.forEachIndexed { i, line ->
        // One star opens a heading in Org and an item in Markdown; a lone one, not among others, is a heading.
        if (Regex("""^\*{2,}\s+\S""").containsMatchIn(line)) org += 2
        else if (starred(i) && !starred(i - 1) && !starred(i + 1)) org += 1
        if (Regex("""^\s*#\+(begin|end)_\w""", RegexOption.IGNORE_CASE).containsMatchIn(line)) org += 2
        else if (Regex("""^\s*#\+\w+:""").containsMatchIn(line)) org += 1
        if (TABLE_RULE.matches(line)) { if ('+' in line) org += 2 else md += 2 }
        if (Regex("""^#{1,6}\s+\S""").containsMatchIn(line)) md += 2
        if (Regex("""^\s*(```|~~~)""").containsMatchIn(line)) md += 2
        if (Regex("""^\s{0,3}>\s""").containsMatchIn(line)) md += 1
    }
    org += ORG_VERBATIM_SIGN.findAll(text).count() + Regex("""\[\[[^\]\n]+]""").findAll(text).count()
    md += Regex("`[^`\n]+`").findAll(text).count() + Regex("""\*\*[^*\n]+\*\*""").findAll(text).count() + Regex("""]\([^)\s]+\)""").findAll(text).count()
    return org > md
}

/** A table's | lines as head and rows of cells; rules (|---|, |---+---|) only split the head off. */
private fun tableOf(lines: List<String>): ThreadBlock.Table {
    fun cells(l: String): List<String> {
        val body = l.trim().replace("\\|", "\u0003").removePrefix("|").removeSuffix("|")
        return body.split("|").map { it.replace("\u0003", "|").trim() }
    }
    var i = 0
    while (i < lines.size && TABLE_RULE.matches(lines[i])) i++
    val groups = mutableListOf(mutableListOf<List<String>>())
    while (i < lines.size) {
        if (TABLE_RULE.matches(lines[i])) { if (groups.last().isNotEmpty()) groups.add(mutableListOf()) } else groups.last().add(cells(lines[i]))
        i++
    }
    if (groups.last().isEmpty()) groups.removeAt(groups.size - 1)
    val head = if (groups.size > 1) groups[0] else emptyList()
    val rows = groups.drop(if (head.isNotEmpty()) 1 else 0).flatten()
    val width = (head + rows).maxOfOrNull { it.size }?.coerceAtLeast(1) ?: 1
    fun pad(r: List<String>) = r + List(width - r.size) { "" }
    return ThreadBlock.Table(head.map(::pad), rows.map(::pad))
}

private val ITEM = Regex("""^(\s*)([-+*]|\d+[.)])\s+(.*)$""")
private val CHECK = Regex("""^\[([ xX-])]\s+(.*)$""")

/**
 * A thread message as blocks, read as Org (ORG) or Markdown: headings, paragraphs and quotes with their hard-wrapped
 * lines joined, list items with their continuation lines joined, code (``` or #+begin_src and other #+begin blocks),
 * tables and rules. Org's other #+ lines, comments and drawers are left out. Texts keep their inline markup.
 */
fun threadBlocks(text: String, org: Boolean): List<ThreadBlock> {
    val lines = text.replace(Regex("\r\n?"), "\n").split("\n")
    val blocks = mutableListOf<ThreadBlock>()
    var paraKind = ""
    val para = mutableListOf<String>()
    var items: MutableList<ThreadBlock.Item>? = null
    var itemIndent = 0
    val indents = mutableListOf<Int>()
    fun indentOf(l: String) = l.takeWhile { it == ' ' || it == '\t' }.sumOf { if (it == '\t') 2L else 1L }.toInt()
    fun itemOf(l: String): MatchResult? {
        val m = ITEM.find(l) ?: return null
        // In Org a star at the margin opens a heading, not an item.
        return if (org && m.groupValues[2] == "*" && m.groupValues[1].isEmpty()) null else m
    }
    fun endPara() {
        if (para.isEmpty()) return
        // A quote keeps its own lines: agents quote drafts to paste, lists and all.
        blocks.add(if (paraKind == "quote") ThreadBlock.Quote(para.joinToString("\n")) else ThreadBlock.Para(para.joinToString(" ")))
        para.clear()
    }
    fun endList() { items?.let { blocks.add(ThreadBlock.Items(it.toList())) }; items = null; indents.clear() }
    fun end() { endPara(); endList() }
    var blank = true
    var i = 0
    while (i < lines.size) {
        val raw = lines[i]
        val wasBlank = blank
        blank = raw.isBlank()
        val begin = if (org) Regex("""^\s*#\+begin_(\w+)""", RegexOption.IGNORE_CASE).find(raw) else null
        val fence = Regex("""^\s*(```|~~~)""").find(raw)
        if (begin != null || fence != null) {
            end()
            val close = if (begin != null) Regex("""^\s*#\+end_${begin.groupValues[1]}\b""", RegexOption.IGNORE_CASE) else Regex("""^\s*${Regex.escape(fence!!.groupValues[1])}""")
            val body = mutableListOf<String>()
            while (++i < lines.size && !close.containsMatchIn(lines[i])) body.add(lines[i])
            if (begin != null && begin.groupValues[1].equals("quote", ignoreCase = true)) blocks.add(ThreadBlock.Quote(body.joinToString("\n") { it.trim() }.trim()))
            else {
                val cut = body.filter { it.isNotBlank() }.minOfOrNull { indentOf(it) } ?: 0
                blocks.add(ThreadBlock.Code(body.joinToString("\n") { it.drop(minOf(cut, it.takeWhile { c -> c == ' ' || c == '\t' }.length)) }))
            }
            blank = true
            i++
            continue
        }
        if (blank) {
            endPara()
            if (items != null) {
                var j = i + 1
                while (j < lines.size && lines[j].isBlank()) j++
                val next = lines.getOrElse(j) { "" }
                if (!(itemOf(next) != null || (next.isNotBlank() && indentOf(next) > indents.first()))) endList()
            }
            i++
            continue
        }
        if (org && Regex("""^\s*:[\w-]+:\s*$""").matches(raw) && !Regex("""^\s*:END:\s*$""", RegexOption.IGNORE_CASE).matches(raw)) {
            var j = i + 1
            while (j < lines.size && !Regex("""^\s*:END:\s*$""", RegexOption.IGNORE_CASE).matches(lines[j])) j++
            if (j < lines.size) { end(); i = j + 1; blank = true; continue }
        }
        if (org && (Regex("""^\s*#\+\w+(:|\s|$)""").containsMatchIn(raw) || Regex("""^\s*#(\s|$)""").containsMatchIn(raw))) { endPara(); i++; continue }
        if (Regex("""^\s*\|""").containsMatchIn(raw)) {
            end()
            val rows = mutableListOf(raw)
            while (i + 1 < lines.size && Regex("""^\s*\|""").containsMatchIn(lines[i + 1])) rows.add(lines[++i])
            blocks.add(tableOf(rows))
            i++
            continue
        }
        val heading = (if (org) Regex("""^(\*+)\s+(.*?)(\s+:[\w@#%:]+:)?\s*$""") else Regex("""^(#{1,6})\s+(.*?)(\s+#+)?\s*$""")).find(raw)
        if (heading != null) { end(); blocks.add(ThreadBlock.Heading(heading.groupValues[1].length, heading.groupValues[2])); i++; continue }
        if (Regex("""^\s*([-*_])(\s*\1){2,}\s*$""").matches(raw) && itemOf(raw) == null) { end(); blocks.add(ThreadBlock.Rule); i++; continue }
        val item = itemOf(raw)
        if (item != null) {
            endPara()
            val indent = indentOf(raw)
            val list = items ?: mutableListOf<ThreadBlock.Item>().also { items = it }
            while (indents.isNotEmpty() && indent < indents.last()) indents.removeAt(indents.size - 1)
            if (indents.isEmpty() || indent > indents.last()) indents.add(indent)
            val check = CHECK.find(item.groupValues[3])
            val marker = item.groupValues[2].let { if (it[0].isDigit()) it else "•" }
            list.add(ThreadBlock.Item(indents.size, marker, when (check?.groupValues?.get(1)) { null -> ""; " " -> "todo"; "-" -> "part"; else -> "done" }, check?.groupValues?.get(2) ?: item.groupValues[3]))
            itemIndent = indent
            i++
            continue
        }
        val list = items
        if (list != null) {
            // A line indented past its item's bullet continues it; Markdown also lets an unindented line run on.
            if (indentOf(raw) > itemIndent || (!org && !wasBlank && !Regex("""^\s{0,3}>""").containsMatchIn(raw))) {
                list[list.size - 1] = list.last().let { it.copy(text = it.text + " " + raw.trim()) }
                i++
                continue
            }
            endList()
        }
        val quote = if (org) null else Regex("""^\s{0,3}>\s?(.*)$""").find(raw)
        val kind = if (quote != null) "quote" else "para"
        if (para.isNotEmpty() && paraKind != kind) endPara()
        paraKind = kind
        para.add((quote?.groupValues?.get(1) ?: raw).trim())
        i++
    }
    end()
    return blocks
}

/** A piece of a thread bubble to lay out: words, a list item with its marker, or a table's cells. */
sealed interface ThreadPiece {
    /** A block's words; LEAD is the space above it: 0 first, 1 between list items, 2 between blocks. */
    data class Words(val text: AnnotatedString, val lead: Int, val code: Boolean = false) : ThreadPiece
    data class Bullet(val depth: Int, val marker: String, val text: AnnotatedString, val lead: Int) : ThreadPiece
    data class Grid(val head: List<List<AnnotatedString>>, val rows: List<List<AnnotatedString>>, val lead: Int) : ThreadPiece
}

/** How many columns a table on the phone may have before its rows show as cards (Jon, 2026-12-13: readable when narrow). */
const val GRID_COLUMNS = 3

/**
 * A thread message as pieces to lay out in its bubble, Org or Markdown as looksOrg reads it: headings in STRESS,
 * quotes in italics, code blocks and inline code in MONO (with PAD each side), links in LINK. A table keeps its grid up
 * to GRID_COLUMNS columns; a wider one becomes one card a row, each value under its column's name.
 */
fun threadPieces(text: String, mono: SpanStyle, link: Color, stress: SpanStyle = SpanStyle(fontWeight = FontWeight.Bold), pad: String = ""): List<ThreadPiece> {
    val org = looksOrg(text)
    val face = mapOf(
        'b' to stress,
        'i' to SpanStyle(fontStyle = FontStyle.Italic),
        'u' to SpanStyle(textDecoration = TextDecoration.Underline),
        's' to SpanStyle(textDecoration = TextDecoration.LineThrough),
    )
    fun words(line: String) = buildAnnotatedString { orgWords(line, !org, face, mono, pad, link) }
    val out = mutableListOf<ThreadPiece>()
    fun lead() = if (out.isEmpty()) 0 else 2
    for (b in threadBlocks(text, org)) when (b) {
        is ThreadBlock.Heading -> out.add(ThreadPiece.Words(buildAnnotatedString { withStyle(stress) { orgWords(b.text, !org, face, mono, pad, link) } }, lead()))
        is ThreadBlock.Para -> out.add(ThreadPiece.Words(words(b.text), lead()))
        is ThreadBlock.Quote -> out.add(ThreadPiece.Words(buildAnnotatedString { withStyle(face.getValue('i')) { orgWords(b.text, !org, face, mono, pad, link) } }, lead()))
        is ThreadBlock.Code -> out.add(ThreadPiece.Words(buildAnnotatedString { withStyle(mono) { append(b.text) } }, lead(), code = true))
        ThreadBlock.Rule -> {}
        is ThreadBlock.Items -> b.items.forEachIndexed { n, it ->
            val box = when (it.check) { "todo" -> "☐ "; "part" -> "◩ "; "done" -> "☑ "; else -> "" }
            out.add(ThreadPiece.Bullet(it.depth, it.marker, words(box + it.text), if (n == 0) lead() else 1))
        }
        is ThreadBlock.Table -> {
            val columns = (b.head.firstOrNull() ?: b.rows.firstOrNull())?.size ?: 0
            val head = b.head.lastOrNull()
            if (columns <= GRID_COLUMNS) out.add(ThreadPiece.Grid(b.head.map { r -> r.map(::words) }, b.rows.map { r -> r.map(::words) }, lead()))
            else b.rows.forEach { r ->
                out.add(ThreadPiece.Words(buildAnnotatedString {
                    var first = true
                    r.forEachIndexed { c, cell ->
                        if (cell.isEmpty()) return@forEachIndexed
                        if (!first) append('\n')
                        first = false
                        val name = head?.getOrNull(c).orEmpty()
                        if (name.isNotEmpty()) { withStyle(stress) { orgWords(name, !org, face, mono, pad, link) }; append(": ") }
                        orgWords(cell, !org, face, mono, pad, link)
                    }
                }, lead()))
            }
        }
    }
    return out
}

/** A bubble's plain words, for tests and copying: pieces' text, table cells joined by " | ". */
fun ThreadPiece.plain(): String = when (this) {
    is ThreadPiece.Words -> text.text
    is ThreadPiece.Bullet -> "  ".repeat(depth - 1) + "$marker ${text.text}"
    is ThreadPiece.Grid -> (head + rows).joinToString("\n") { r -> r.joinToString(" | ") { it.text } }
}
