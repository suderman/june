package net.suderman.june

import ai.onnxruntime.OnnxTensor
import ai.onnxruntime.OrtEnvironment
import ai.onnxruntime.OrtLoggingLevel
import ai.onnxruntime.OrtSession
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.nio.FloatBuffer
import java.nio.LongBuffer
import java.security.MessageDigest
import java.util.Random
import kotlin.math.PI
import kotlin.math.ceil
import kotlin.math.cos
import kotlin.math.sqrt

// June's Pocket TTS voice on this phone: src/pocket.py's recipe in Kotlin, over the same model files. Plain JVM code, so
// it can be compared with the desktop's off the phone. PocketService.kt runs it and VoiceFiles.kt puts its files in place.
// Pocket TTS is by Kyutai, CC BY 4.0; its ONNX export is KevinAHM's.

/** SentencePiece's unigram encoding, for a model that keeps text as it is and spells unknown characters in bytes. */
internal class Pieces(model: ByteArray) {
    private val ids = HashMap<String, Int>()
    private val scores = ArrayList<Float>()
    private val bytes = HashMap<String, Int>()
    private var longest = 1
    private var unknown = 0f

    init {
        // ModelProto field 1 repeats the pieces: 1 the text, 2 the score, 3 the type (1, the default, is an ordinary one).
        fields(ByteBuffer.wrap(model).order(ByteOrder.LITTLE_ENDIAN)) { field, _, body ->
            if (field != 1 || body == null) return@fields
            var text = ""
            var score = 0f
            var type = 1L
            fields(body) { inner, number, value ->
                when (inner) {
                    1 -> text = Charsets.UTF_8.decode(value!!).toString()
                    2 -> score = Float.fromBits(number.toInt())
                    3 -> type = number
                }
            }
            if (type == 1L) { ids[text] = scores.size; longest = maxOf(longest, text.length) }
            if (type == 6L) bytes[text] = scores.size
            scores += score
        }
        require(ids.isNotEmpty() && bytes.size == 256) { "tokenizer" }
        unknown = ids.values.minOf { scores[it] } - 10
    }

    private fun fields(data: ByteBuffer, each: (Int, Long, ByteBuffer?) -> Unit) {
        fun varint(): Long {
            var value = 0L
            var shift = 0
            while (true) {
                val next = data.get().toLong()
                value = value or ((next and 127) shl shift)
                if (next >= 0) return value
                shift += 7
            }
        }
        while (data.hasRemaining()) {
            val tag = varint().toInt()
            when (tag and 7) {
                0 -> each(tag ushr 3, varint(), null)
                1 -> each(tag ushr 3, data.long, null)
                2 -> {
                    val end = varint().toInt() + data.position()
                    val body = data.duplicate().order(ByteOrder.LITTLE_ENDIAN).also { it.limit(end) }
                    data.position(end)
                    each(tag ushr 3, 0, body)
                }
                5 -> each(tag ushr 3, data.int.toLong(), null)
                else -> error("tokenizer")
            }
        }
    }

    fun encode(words: String): LongArray {
        val text = "▁" + words.replace(' ', '▁')
        // The best way to reach each position: its score, where its last piece starts, and that piece (-1 is unknown).
        val best = FloatArray(text.length + 1) { Float.NEGATIVE_INFINITY }
        val from = IntArray(text.length + 1)
        val piece = IntArray(text.length + 1)
        best[0] = 0f
        var at = 0
        while (at < text.length) {
            val width = Character.charCount(text.codePointAt(at))
            fun reach(end: Int, score: Float, id: Int) {
                if (best[at] + score > best[end]) { best[end] = best[at] + score; from[end] = at; piece[end] = id }
            }
            var whole = false
            for (end in at + width..minOf(text.length, at + longest)) {
                val id = ids[text.substring(at, end)] ?: continue
                if (end == at + width) whole = true
                reach(end, scores[id], id)
            }
            if (!whole) reach(at + width, unknown, -1)
            at += width
        }
        val out = ArrayList<Long>()
        var end = text.length
        while (end > 0) {
            if (piece[end] >= 0) out += piece[end].toLong()
            else for (byte in text.substring(from[end], end).toByteArray().reversed()) out += bytes.getValue("<0x%02X>".format(byte)).toLong()
            end = from[end]
        }
        return out.reversed().toLongArray()
    }
}

/**
 * The loaded model and June's voice, and at most one other: the user's or a clanker's, from the recordings in `held`
 * (VoiceSync.kt). One thread at a time. The words and each voice's conditioning stay in memory; what the encoder makes of a
 * recording is kept in `latents`, so that it runs once for each.
 */
internal class PocketVoice(private val dir: File) : AutoCloseable {
    companion object {
        /** What a voice needs, in the order VoiceFiles.kt takes their digests. */
        val FILES = listOf(
            "bundle.json", "tokenizer.model", "bos_before_voice.npy", "text_conditioner.onnx", "mimi_encoder.onnx",
            "flow_lm_main_int8.onnx", "flow_lm_flow_int8.onnx", "mimi_decoder_int8.onnx", "reference.wav",
        )

        // The approved recipe: five flow steps, temperature 0.7, 5 ms fades on sentence edges and 150 ms between sentences.
        const val STEPS = 5
        val SPREAD = sqrt(0.7)
        const val RATE = 24000
        private const val FPS = 12.5
        private val FADE = FloatArray(120) { (0.5 * (1 - cos(it * PI / 119))).toFloat() }
        private val PAUSE = ByteArray(RATE * 15 / 100 * 2)
        // Speech longer than June's 30-second limit for one part is a runaway.
        private const val LONGEST = 30 * RATE * 2

        /** The recordings of everyone but June, each ID.wav. */
        fun held(dir: File) = File(dir, "held")
        private fun ids(dir: File) = held(dir).list().orEmpty().filter { it.endsWith(".wav") }.map { it.removeSuffix(".wav") }

        /** Whether the voice ID can be spoken with as it is, or only once the model is loaded again: null if it is not here. */
        fun ready(dir: File, id: String): Boolean? =
            if (File(held(dir), "$id.wav").isFile) latents(dir, File(held(dir), "$id.wav")).isFile else null

        /** Named by the recording's own bytes, so another under the same name has its own. */
        private fun latents(dir: File, wav: File): File {
            val digest = MessageDigest.getInstance("SHA-256").digest(wav.readBytes())
            return File(File(dir, "latents"), digest.joinToString("") { "%02x".format(it) })
        }

        fun sentences(text: String) = text.trim().split(Regex("(?<=[.!?])\\s+")).filter { it.isNotEmpty() }

        /** The samples of a mono 16-bit 24 kHz WAV of up to 30 seconds. */
        fun reference(wav: ByteArray): FloatArray {
            val data = ByteBuffer.wrap(wav).order(ByteOrder.LITTLE_ENDIAN)
            fun name() = String(ByteArray(4).also(data::get), Charsets.ISO_8859_1)
            require(name() == "RIFF"); data.int
            require(name() == "WAVE")
            var fits = false
            while (data.remaining() >= 8) {
                val chunk = name()
                val size = data.int
                if (chunk == "data") {
                    require(fits && size in 2..minOf(data.remaining(), LONGEST)) { "reference" }
                    return FloatArray(size / 2) { data.short / 32768f }
                }
                require(size in 0..data.remaining()) { "reference" }
                if (chunk == "fmt ") data.position().let {
                    fits = size >= 16 && data.getShort(it).toInt() == 1 && data.getShort(it + 2).toInt() == 1 &&
                        data.getInt(it + 4) == RATE && data.getShort(it + 14).toInt() == 16
                }
                data.position(minOf(data.limit(), data.position() + size + size % 2))
            }
            error("reference")
        }
    }

    private val env = OrtEnvironment.getEnvironment()
    private val bundle = JSONObject(File(dir, "bundle.json").readText())
    private val size = bundle.getInt("latent_dim")
    private val pieces = Pieces(File(dir, "tokenizer.model").readBytes())

    // Before the rest is loaded: the encoder needs as much memory as everything after it.
    init { prepare() }

    private val text = session(dir, "text_conditioner")
    private val main = session(dir, "flow_lm_main_int8")
    private val flow = session(dir, "flow_lm_flow_int8")
    private val decoder = session(dir, "mimi_decoder_int8")
    private val silent = floats(FloatArray(0), 1, 0, bundle.getLong("conditioning_dim"))
    private val nothing = floats(FloatArray(0), 1, 0, size.toLong())
    private val decoding = fresh("mimi_state_manifest")
    /** The model's state after hearing June, which every sentence of hers starts from. */
    private val june = hear(File(dir, "reference.wav"))
    /** And after hearing whoever else spoke last. */
    private var other: Pair<String, Map<String, OnnxTensor>>? = null

    override fun close() {
        for (session in listOf(text, main, flow, decoder)) session.close()
        for (tensor in june.values + other?.second?.values.orEmpty() + decoding.values + silent + nothing) tensor.close()
    }

    /** Have the latents of every recording here, and no others. One that cannot be read costs only its own voice. */
    private fun prepare() {
        val june = File(dir, "reference.wav")
        val wanted = (listOf(june) + ids(dir).map { File(held(dir), "$it.wav") }).associateBy { latents(dir, it) }
        File(dir, "latents").listFiles().orEmpty().filter { it !in wanted }.forEach(File::delete)
        val missing = wanted.filterKeys { !it.isFile }.ifEmpty { return }
        for ((file, wav) in missing) runCatching {
            val audio = reference(wav.readBytes())
            // A session for each: one that hears several keeps the memory of them all.
            val made = session(dir, "mimi_encoder").use { encoder ->
                floats(audio, 1, 1, audio.size.toLong()).use { input -> encoder.run(mapOf("audio" to input)).use { values(it[0]) } }
            }
            val next = File(file.path + ".new")
            next.parentFile!!.mkdirs()
            next.writeBytes(ByteBuffer.allocate(made.size * 4).order(ByteOrder.LITTLE_ENDIAN).also { it.asFloatBuffer().put(made) }.array())
            check(next.renameTo(file))
        }.onFailure {
            if (wav == june) throw it
            // Left empty, so that asking for this voice fails at once from now on, and does not load the model each time.
            runCatching { file.parentFile!!.mkdirs(); file.writeBytes(ByteArray(0)) }
        }
    }

    private fun hear(wav: File): Map<String, OnnxTensor> {
        val kept = ByteBuffer.wrap(latents(dir, wav).readBytes()).order(ByteOrder.LITTLE_ENDIAN).asFloatBuffer()
        require(kept.hasRemaining()) { "recording" }
        val made = FloatArray(kept.remaining()).also(kept::get)
        val latents = if (bundle.optBoolean("insert_bos_before_voice")) start(File(dir, "bos_before_voice.npy")) + made else made
        val width = bundle.getLong("conditioning_dim")
        val empty = fresh("flow_lm_state_manifest")
        try {
            return floats(latents, 1, latents.size / width, width).use {
                val out = main.run(mapOf("sequence" to nothing, "text_embeddings" to it) + empty)
                out[0].close(); out[1].close()
                state(empty, out, 2)
            }
        } finally {
            empty.values.forEach(OnnxTensor::close)
        }
    }

    /** The state to speak from as ID, or as June. */
    private fun voice(id: String?): Map<String, OnnxTensor> {
        if (id == null) return june
        other?.let { if (it.first == id) return it.second }
        // Only one: each takes as much memory as June's.
        other?.second?.values?.forEach(OnnxTensor::close)
        other = null
        return hear(File(held(dir), "$id.wav")).also { other = id to it }
    }

    private fun session(dir: File, name: String) = OrtSession.SessionOptions().use {
        // More threads are slower on a phone, whose cores differ: on a Pixel 10 Pro one makes speech twice as fast as it plays, four barely keep up.
        it.setIntraOpNumThreads(1)
        it.setInterOpNumThreads(1)
        it.setSessionLogLevel(OrtLoggingLevel.ORT_LOGGING_LEVEL_FATAL)
        env.createSession(File(dir, "$name.onnx").path, it)
    }

    private fun floats(values: FloatArray, vararg shape: Long) = OnnxTensor.createTensor(env, FloatBuffer.wrap(values), shape)
    private fun values(value: Any) = (value as OnnxTensor).floatBuffer.let { buffer -> FloatArray(buffer.remaining()).also(buffer::get) }

    /** A little-endian float32 .npy file's values. */
    private fun start(file: File): FloatArray {
        val data = ByteBuffer.wrap(file.readBytes()).order(ByteOrder.LITTLE_ENDIAN)
        data.position(10 + data.getShort(8))
        require(String(file.readBytes(), 10, data.position() - 10, Charsets.ISO_8859_1).contains("'<f4'")) { "bos" }
        return FloatArray(data.remaining() / 4) { data.float }
    }

    private fun fresh(manifest: String): Map<String, OnnxTensor> {
        val entries: JSONArray = bundle.getJSONArray(manifest)
        return (0 until entries.length()).map(entries::getJSONObject).associate { entry ->
            val shape = entry.getJSONArray("shape").let { s -> LongArray(s.length(), s::getLong) }
            val count = shape.fold(1L, Long::times).toInt()
            val fill = when (entry.getString("fill")) { "nan" -> Float.NaN; "ones" -> 1f; else -> 0f }
            entry.getString("input_name") to when (entry.getString("dtype")) {
                "float32" -> floats(FloatArray(count) { fill }, *shape)
                "int64" -> OnnxTensor.createTensor(env, LongBuffer.wrap(LongArray(count) { fill.toLong() }), shape)
                "bool" -> OnnxTensor.createTensor(env, ByteBuffer.allocateDirect(count).also { b -> repeat(count) { i -> b.put(i, fill.toInt().toByte()) } }, shape, ai.onnxruntime.OnnxJavaType.BOOL)
                else -> error("bundle")
            }
        }
    }

    /** A run's outputs from FIRST on, under the names the next run takes them by. They are freed with `release`. */
    private fun state(names: Map<String, OnnxTensor>, out: OrtSession.Result, first: Int) =
        names.keys.withIndex().associate { (i, name) -> name to out[first + i] as OnnxTensor }

    private fun release(state: Map<String, OnnxTensor>) {
        if (state !== june && state !== other?.second && state !== decoding) state.values.forEach(OnnxTensor::close)
    }

    /**
     * Speak TEXT as 80 ms pieces of 24 kHz mono s16, handed to HEAR as each is made, until it answers false. AS is whose
     * recording to speak with, June's own without one. NOISE fills an array with normal values at the recipe's temperature.
     * Return whether the whole text was made.
     */
    fun speak(text: String, noise: (Int) -> (FloatArray) -> Unit = { varied() }, `as`: String? = null, hear: (ByteArray) -> Boolean): Boolean {
        val heard = voice(`as`)
        var made = 0
        for ((n, sentence) in sentences(text).withIndex()) {
            var first = n > 0
            val whole = sentence(sentence, heard, noise(n)) { pcm ->
                val piece = if (first) PAUSE + pcm else pcm
                first = false
                made += piece.size
                check(made <= LONGEST) { "too long" }
                hear(piece)
            }
            if (!whole) return false
        }
        return true
    }

    /** Nothing fixes the randomness: the same words come out a little differently each time, as a person's would. */
    private fun varied(): (FloatArray) -> Unit = Random().let { random -> { x -> for (i in x.indices) x[i] = (random.nextGaussian() * SPREAD).toFloat() } }

    private fun sentence(words: String, heard: Map<String, OnnxTensor>, noise: (FloatArray) -> Unit, hear: (ByteArray) -> Boolean): Boolean {
        val ids = pieces.encode(words)
        var state = heard
        var decoded = decoding
        try {
            OnnxTensor.createTensor(env, LongBuffer.wrap(ids), longArrayOf(1, ids.size.toLong())).use { tokens ->
                text.run(mapOf("token_ids" to tokens)).use { embedded ->
                    val out = main.run(mapOf("sequence" to nothing, "text_embeddings" to embedded[0] as OnnxTensor) + state)
                    state = state(heard, out, 2)
                    out[0].close(); out[1].close()
                }
            }
            var latent = FloatArray(size) { Float.NaN }
            // Kyutai's own limit for a sentence that never signals its end.
            var last = ceil((ids.size / 3.0 + 2) * FPS).toInt() - 1
            var ending = false
            var frame = 0
            while (true) {
                val mood = floats(latent, 1, 1, size.toLong()).use { input ->
                    val out = main.run(mapOf("sequence" to input, "text_embeddings" to silent) + state)
                    release(state)
                    state = state(heard, out, 2)
                    val ended = values(out[1])[0]
                    out[1].close()
                    if (!ending && ended > -4) { ending = true; last = minOf(last, frame + 3) }
                    out[0] as OnnxTensor
                }
                val x = FloatArray(size).also(noise)
                mood.use {
                    for (i in 0 until STEPS) {
                        val s = floats(floatArrayOf(i.toFloat() / STEPS), 1, 1)
                        val t = floats(floatArrayOf((i + 1f) / STEPS), 1, 1)
                        val at = floats(x, 1, size.toLong())
                        val toward = flow.run(mapOf("c" to mood, "s" to s, "t" to t, "x" to at)).use { values(it[0]) }
                        s.close(); t.close(); at.close()
                        for (j in x.indices) x[j] += toward[j] * (1f / STEPS)
                    }
                }
                latent = x
                val pcm = floats(latent, 1, 1, size.toLong()).use { input ->
                    val out = decoder.run(mapOf("latent" to input) + decoded)
                    release(decoded)
                    decoded = state(decoding, out, 1)
                    values(out[0]).also { _ -> out[0].close() }
                }
                if (frame == 0) for (i in FADE.indices) pcm[i] *= FADE[i]
                if (frame == last) for (i in FADE.indices) pcm[pcm.size - 1 - i] *= FADE[i]
                val piece = ByteBuffer.allocate(pcm.size * 2).order(ByteOrder.LITTLE_ENDIAN)
                for (v in pcm) piece.putShort((v.coerceIn(-1f, 1f) * 32767).toInt().toShort())
                if (!hear(piece.array())) return false
                if (frame++ == last) return true
            }
        } finally {
            release(state)
            release(decoded)
        }
    }
}
