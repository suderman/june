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
 * The way in for the voice on this phone (PocketService.kt): `nix run .#android-voice` streams its files over adb straight
 * into June's own storage, so the reference never lies in shared storage. Only the adb shell may use it, and only to
 * write: nothing here reads a file back.
 */
class VoiceFiles : ContentProvider() {
    companion object {
        /** Take the voice off this phone, and out of memory if it is loaded. */
        fun remove(context: Context) {
            Pocket.files(context).deleteRecursively()
            coming(context).deleteRecursively()
            Pocket.end(context)
        }

        private fun coming(context: Context) = File(context.noBackupFilesDir, "voice.new")
    }

    private val coming get() = coming(context!!)

    private fun shellOnly() {
        if (Binder.getCallingUid() !in listOf(Process.SHELL_UID, Process.ROOT_UID)) throw SecurityException("Only adb may set June's voice")
    }

    override fun onCreate() = true

    override fun openFile(uri: Uri, mode: String): ParcelFileDescriptor {
        shellOnly()
        val name = uri.lastPathSegment
        if (mode != "w" || name !in PocketVoice.FILES) throw FileNotFoundException()
        coming.mkdirs()
        return ParcelFileDescriptor.open(File(coming, name!!), ParcelFileDescriptor.parseMode("wt"))
    }

    /** `begin`, then the files, then `commit` with their SHA-256 digests in the order of PocketVoice.FILES. */
    override fun call(method: String, arg: String?, extras: Bundle?): Bundle {
        shellOnly()
        val done = when (method) {
            "begin" -> coming.deleteRecursively()
            "commit" -> commit(arg.orEmpty().split(","))
            "remove" -> { remove(context!!); true }
            else -> false
        }
        return Bundle().apply { putBoolean("done", done) }
    }

    private fun commit(digests: List<String>): Boolean {
        val whole = digests == PocketVoice.FILES.map { name ->
            val file = File(coming, name)
            if (!file.isFile) return false
            val digest = MessageDigest.getInstance("SHA-256")
            file.inputStream().use { input ->
                val buffer = ByteArray(65536)
                while (true) { val n = input.read(buffer); if (n < 0) break; digest.update(buffer, 0, n) }
            }
            digest.digest().joinToString("") { "%02x".format(it) }
        }
        if (!whole || runCatching { PocketVoice.reference(File(coming, "reference.wav").readBytes()) }.isFailure) return false
        val files = Pocket.files(context!!)
        files.deleteRecursively()
        return coming.renameTo(files).also { Pocket.end(context!!) }
    }

    override fun query(uri: Uri, projection: Array<String>?, selection: String?, args: Array<String>?, order: String?) = null
    override fun getType(uri: Uri) = null
    override fun insert(uri: Uri, values: ContentValues?) = null
    override fun delete(uri: Uri, selection: String?, args: Array<String>?) = 0
    override fun update(uri: Uri, values: ContentValues?, selection: String?, args: Array<String>?) = 0
}
