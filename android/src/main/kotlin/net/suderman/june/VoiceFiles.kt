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

        /** One set of FILES in FOLDER, in the order their digests come. LACKING may be left out, its digest empty. */
        private class Files(val folder: String, val files: List<String>, val lacking: String?, val fit: (File) -> Boolean) {
            fun coming(context: Context) = File(context.noBackupFilesDir, "$folder.new")
            fun home(context: Context) = File(context.noBackupFilesDir, folder)

            fun remove(context: Context) {
                home(context).deleteRecursively()
                coming(context).deleteRecursively()
                Pocket.end(context)
            }
        }

        private val VOICE = Files("voice", PocketVoice.FILES, null) { runCatching { PocketVoice.reference(File(it, "reference.wav").readBytes()) }.isSuccess }
        private val HEARING = Files("hearing", Parakeet.FILES, Parakeet.WEIGHTS) { true }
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
        val coming = set.coming(context!!).also { it.mkdirs() }
        return ParcelFileDescriptor.open(File(coming, name!!), ParcelFileDescriptor.parseMode("wt"))
    }

    /** `begin`, then the files, then `commit` with their SHA-256 digests in order. The hearing's start with `hearing-`. */
    override fun call(method: String, arg: String?, extras: Bundle?): Bundle {
        shellOnly()
        val set = if (method.startsWith("hearing-")) HEARING else VOICE
        val done = when (method.removePrefix("hearing-")) {
            "begin" -> set.coming(context!!).deleteRecursively()
            "commit" -> commit(set, arg.orEmpty().split(","))
            "remove" -> { set.remove(context!!); true }
            else -> false
        }
        return Bundle().apply { putBoolean("done", done) }
    }

    private fun commit(set: Files, digests: List<String>): Boolean {
        val coming = set.coming(context!!)
        val whole = digests == set.files.map { name ->
            val file = File(coming, name)
            if (!file.isFile) return@map if (name == set.lacking) "" else return false
            val digest = MessageDigest.getInstance("SHA-256")
            file.inputStream().use { input ->
                val buffer = ByteArray(65536)
                while (true) { val n = input.read(buffer); if (n < 0) break; digest.update(buffer, 0, n) }
            }
            digest.digest().joinToString("") { "%02x".format(it) }
        }
        if (!whole || !set.fit(coming)) return false
        val files = set.home(context!!)
        files.deleteRecursively()
        return coming.renameTo(files).also { Pocket.end(context!!) }
    }

    override fun query(uri: Uri, projection: Array<String>?, selection: String?, args: Array<String>?, order: String?) = null
    override fun getType(uri: Uri) = null
    override fun insert(uri: Uri, values: ContentValues?) = null
    override fun delete(uri: Uri, selection: String?, args: Array<String>?) = 0
    override fun update(uri: Uri, values: ContentValues?, selection: String?, args: Array<String>?) = 0
}
