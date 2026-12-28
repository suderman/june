package net.suderman.june

import android.content.ContentProvider
import android.content.ContentValues
import android.content.Context
import android.net.Uri
import android.os.Binder
import android.os.Bundle
import android.os.ParcelFileDescriptor
import android.os.Process
import java.io.File
import java.io.FileNotFoundException
import java.security.MessageDigest

/**
 * The way in for the voice on this phone (PocketService.kt) and for its hearing (HearingService.kt): `nix run
 * .#android-voice` and `.#android-hearing` stream their files over adb straight into June's own storage, so the reference
 * never lies in shared storage. Only the adb shell may use it, and only to write: nothing here reads a file back.
 */
class VoiceFiles : ContentProvider() {
    companion object {
        /** Take the voice off this phone, and out of memory if it is loaded. */
        fun remove(context: Context) = VOICE.remove(context)

        /** Take the hearing off this phone, and the microphone button with it. */
        fun removeHearing(context: Context) = HEARING.remove(context)

        /** Files an installation that was cut off left behind, which nothing uses. */
        fun unfinished(context: Context) = listOf(VOICE, HEARING).map { it.coming(context.noBackupFilesDir) }.filter { it.isDirectory }

        private val VOICE = Files("voice", PocketVoice.FILES, null) { runCatching { PocketVoice.reference(File(it, "reference.wav").readBytes()) }.isSuccess }
        private val HEARING = Files("hearing", Parakeet.FILES, Parakeet.WEIGHTS) { Parakeet.lacks(it) == null }
    }

    /** One set of FILES in FOLDER, in the order their digests come. LACKING may be left out, its digest empty. */
    internal class Files(val folder: String, val files: List<String>, private val lacking: String?, private val fit: (File) -> Boolean) {
        fun coming(root: File) = File(root, "$folder.new")
        fun home(root: File) = File(root, folder)

        fun remove(context: Context) = synchronized(VoiceSync) {
            Pocket.end(context, ":encoder")
            home(context.noBackupFilesDir).deleteRecursively()
            coming(context.noBackupFilesDir).deleteRecursively()
            Pocket.end(context)
        }

        /** Put what came in its place, if it is whole and fit to use. Otherwise it goes, and what was there stays. */
        fun commit(root: File, digests: List<String>): Boolean {
            val coming = coming(root)
            val good = digests == files.map { digest(File(coming, it)) ?: if (it == lacking) "" else null } && fit(coming)
            if (!good) { coming.deleteRecursively(); return false }
            // Out of the way in one step: a voice may be made ready in it at this moment (EncoderService.kt).
            val old = File(root, "$folder.old").also { it.deleteRecursively() }
            return synchronized(VoiceSync) { home(root).renameTo(old); coming.renameTo(home(root)) }.also { old.deleteRecursively() }
        }

        private fun digest(file: File): String? {
            if (!file.isFile) return null
            val digest = MessageDigest.getInstance("SHA-256")
            file.inputStream().use { input ->
                val buffer = ByteArray(65536)
                while (true) { val n = input.read(buffer); if (n < 0) break; digest.update(buffer, 0, n) }
            }
            return digest.digest().joinToString("") { "%02x".format(it) }
        }
    }

    private fun shellOnly() {
        if (Binder.getCallingUid() !in listOf(Process.SHELL_UID, Process.ROOT_UID)) throw SecurityException("Only adb may set June's voice")
    }

    override fun onCreate() = true

    override fun openFile(uri: Uri, mode: String): ParcelFileDescriptor {
        shellOnly()
        val name = uri.lastPathSegment
        val set = if (uri.pathSegments.size == 2 && uri.pathSegments[0] == HEARING.folder) HEARING else VOICE
        if (mode != "w" || name !in set.files) throw FileNotFoundException()
        val coming = set.coming(context!!.noBackupFilesDir).also { it.mkdirs() }
        return ParcelFileDescriptor.open(File(coming, name!!), ParcelFileDescriptor.parseMode("wt"))
    }

    /** `begin`, then the files, then `commit` with their SHA-256 digests in order. The hearing's start with `hearing-`. */
    override fun call(method: String, arg: String?, extras: Bundle?): Bundle {
        shellOnly()
        val set = if (method.startsWith("hearing-")) HEARING else VOICE
        val done = when (method.removePrefix("hearing-")) {
            "begin" -> set.coming(context!!.noBackupFilesDir).deleteRecursively()
            "commit" -> set.commit(context!!.noBackupFilesDir, arg.orEmpty().split(",")).also { if (it) Pocket.end(context!!) }
            "remove" -> { set.remove(context!!); true }
            else -> false
        }
        return Bundle().apply { putBoolean("done", done) }
    }

    override fun query(uri: Uri, projection: Array<String>?, selection: String?, args: Array<String>?, order: String?) = null
    override fun getType(uri: Uri) = null
    override fun insert(uri: Uri, values: ContentValues?) = null
    override fun delete(uri: Uri, selection: String?, args: Array<String>?) = 0
    override fun update(uri: Uri, values: ContentValues?, selection: String?, args: Array<String>?) = 0
}
