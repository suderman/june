package net.suderman.june

import java.security.MessageDigest
import java.security.SecureRandom

/**
 * What a tap on a secret property's "show" grants: the value then on screen, for that task and property, in this
 * process. The row keeps a mark of it rather than the value, salted per process, so a reveal restored after the
 * activity is recreated counts only while the value is unchanged, and none survives the process.
 */
internal class RevealMarks(private val salt: ByteArray = ByteArray(16).also { SecureRandom().nextBytes(it) }) {
    fun mark(owner: String, name: String, value: String): String {
        val d = MessageDigest.getInstance("SHA-256")
        d.update(salt)
        // Each part with its length first, so no two (owner, name, value) run together into the same bytes.
        for (part in listOf(owner, name, value)) part.toByteArray().let { d.update("${it.size}:".toByteArray()); d.update(it) }
        return d.digest().joinToString("") { "%02x".format(it) }
    }

    /** Whether MARK, from an earlier reveal, still grants showing and copying VALUE. */
    fun shows(mark: String?, owner: String, name: String, value: String) = mark != null && mark == mark(owner, name, value)
}

internal val Reveals = RevealMarks()
