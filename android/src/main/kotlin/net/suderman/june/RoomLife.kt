package net.suderman.june

import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.drawscope.rotate
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.IntSize
import org.json.JSONObject

/** One drawing of a sheet of COLUMNS, each CELL large. */
private fun DrawScope.drawing(sheet: ImageBitmap, columns: Int, cell: IntSize, n: Int, x: Float, y: Float, w: Float, h: Float, alpha: Float = 1f) =
    drawImage(sheet, IntOffset(n % columns * cell.width, n / columns * cell.height), cell, IntOffset(x.toInt(), y.toInt()), IntSize(w.toInt(), h.toInt()), alpha)

/**
 * What pokes have set going in the room behind June, by her stage's clock (desktop/rooms.mjs, asked through `touch` in
 * android/js/living.mjs): the things in it that move or stay moved, and who is at its window.
 */
internal class RoomLife(private val time: () -> Float) {
    private inner class Thing(spec: JSONObject, one: JSONObject, val sheet: ImageBitmap, val from: Float) {
        val columns = spec.getInt("columns"); val frames = spec.getInt("frames")
        val cell = spec.getJSONArray("size").let { IntSize(it.getInt(0), it.getInt(1)) }
        val at = one.getJSONArray("at").let { a -> FloatArray(4) { a.getDouble(it).toFloat() } }
        val each = one.getDouble("each").toFloat()
        val stays = one.getBoolean("stays"); val back = one.getBoolean("back"); val lit = one.getBoolean("lit")
        /** Which drawing is up, or -1 for the room as it is (rooms.mjs drawingOf). The room is painted again only as this changes. */
        val up by derivedStateOf { val n = ((time() - from) / each).toInt(); if (n >= frames) (if (stays && !back) frames - 1 else -1) else if (back) frames - 1 - n else n }
    }
    private class Visitor(spec: JSONObject, one: JSONObject, val sheet: ImageBitmap, val from: Float) {
        val columns = spec.getInt("columns")
        val cell = spec.getJSONArray("size").let { IntSize(it.getInt(0), it.getInt(1)) }
        val rate = one.getInt("rate"); val lit = one.optDouble("lit", 0.0).toFloat()
        val film = one.getJSONArray("film").let { f -> Array(f.length()) { i -> f.getJSONArray(i).let { a -> FloatArray(6) { a.getDouble(it).toFloat() } } } }
        fun at(t: Float) = film.getOrNull(((t - from) * rate).toInt())
    }
    private val things = mutableStateMapOf<String, Thing>()
    private var visitor by mutableStateOf<Visitor?>(null)
    /** Who came to the window, and what June made of the last few things, for neither to come round again soon. */
    val seen = mutableListOf<String>()
    val did = mutableListOf<String>()
    val visiting get() = visitor?.at(time()) != null
    /** Whether anything still moves, for a stage that would go to sleep. */
    val lively get() = visiting || things.values.any { time() < it.from + it.frames * it.each }

    /** The last poke on each thing, as rooms.mjs `poked` has it. */
    fun was(): JSONObject = JSONObject().also { all -> for ((id, t) in things) all.put(id, JSONObject().put("id", id).put("from", t.from.toDouble()).put("back", t.back)) }
    /** SPEC, what `touch` answered, begins now with its SHEET. */
    fun begin(spec: JSONObject, sheet: ImageBitmap) {
        spec.optJSONObject("thing")?.let { things[it.getString("id")] = Thing(spec, it, sheet, time()) }
        spec.optJSONObject("visitor")?.let { visitor = Visitor(spec, it, sheet, time()); seen.add(it.getString("id")); if (seen.size > 12) seen.removeAt(0) }
    }
    /** Another room, or something to say: it is all put straight. */
    fun clear() { things.clear(); visitor = null }

    /** Whoever is at the window whose glass begins at (X, Y); D pixels to a dp. GLOW is how much of them, of what shines by itself. */
    fun DrawScope.visitor(x: Float, y: Float, d: Float, glow: Float = -1f) {
        val who = visitor ?: return
        val at = who.at(time()) ?: return
        val box = Rect(Offset(x + at[1] * d, y + at[2] * d), androidx.compose.ui.geometry.Size(at[3] * d, at[4] * d))
        rotate(at[5], box.center) { drawing(who.sheet, who.columns, who.cell, at[0].toInt(), box.left, box.top, box.width, box.height, if (glow >= 0) glow * who.lit else 1f) }
    }
    /** The things that moved, over the room's picture in BOX, which is mirrored already where the room is. With GLOW, only the light of those that shine, that strongly: it follows their drawings in the sheet. */
    fun DrawScope.things(box: Rect, glow: Float = -1f) {
        for (t in things.values) {
            if (glow >= 0 && !t.lit) continue
            val n = t.up
            if (n >= 0) drawing(t.sheet, t.columns, t.cell, if (glow >= 0) n + t.frames else n, box.left + t.at[0] * box.width, box.top + t.at[1] * box.height, t.at[2] * box.width, t.at[3] * box.height, if (glow >= 0) glow else 1f)
        }
    }
    val shines get() = things.values.any { it.lit }
    val beams get() = visitor?.let { it.lit > 0 } == true && visiting
}
