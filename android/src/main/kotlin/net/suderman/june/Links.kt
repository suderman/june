package net.suderman.june

import android.content.Context
import android.content.Intent
import android.net.Uri
import android.util.Log
import android.widget.Toast
import androidx.compose.ui.platform.UriHandler

/**
 * The links in June's words that a tap opens: web pages in the browser, `herdr:` links to an agent's session, which
 * Termux attaches to over ssh as Jon's Emacs does (suderman/org-herdr-follow-android), and `file:` links, which Emacs
 * opens at their heading or line through org-protocol (june-open in org/links/june-links.el). ~/org opens the phone's
 * synced copy; other files open through TRAMP on June's host. Links come from the model, so nothing here runs what
 * a link says: a herdr link must have the form herdr-link stamps, and every kind only opens or focuses.
 */
object Links {
    /** HOST/AGENT:SESSION[@WHERE], as org/bin/herdr-link stamps it and src/tools/org.ts reads it. WHERE is an hc terminal or an old Herdr pane. */
    private val HERDR = Regex("""^herdr:([a-z0-9-]+)/([a-z]+):((?:[0-9a-f-]{36}|ses_[0-9A-Za-z]{20,40}))(?:@([A-Za-z0-9:]+))?$""")

    /** file:PATH or file:PATH::SEARCH, PATH from ~ or /, as desktop/strip.mjs linkKind reads it. */
    private val FILE = Regex("""^file:(~/|/)[^\n<>"]*$""")

    /** id:UUID, an Org heading by its ID, as desktop/strip.mjs linkKind and src/editor.ts idLink read it. */
    private val ID = Regex("""^id:[0-9A-Za-z][0-9A-Za-z-]{7,63}$""")

    /** notmuch:QUERY or notmuch-search:QUERY, as desktop/strip.mjs linkKind and src/editor.ts notmuchLink read it. */
    private val NOTMUCH = Regex("""^notmuch(?:-search)?:\S[^\u0000-\u001f<>]*$""")

    fun opens(url: String): Boolean = url.startsWith("https://") || url.startsWith("http://") || HERDR.matches(url) || FILE.matches(url) || ID.matches(url) || NOTMUCH.matches(url) || momentOf(url) != null

    /** Open an app at its launcher entry; returns why it could not be, or null. */
    fun launch(context: Context, pkg: String): String? {
        val intent = context.packageManager.getLaunchIntentForPackage(pkg) ?: return "$pkg is not installed"
        return runCatching {
            context.startActivity(intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_RESET_TASK_IF_NEEDED))
        }.exceptionOrNull()?.let { "Could not open $pkg: ${it.message}" }
    }

    /** Open `url`; returns why it could not be, or null. */
    fun open(context: Context, url: String): String? = when {
        HERDR.matches(url) -> embedded(context, url)
        FILE.matches(url) -> emacs(context, url.removePrefix("file:"))
        url.startsWith("https://") || url.startsWith("http://") -> runCatching {
            context.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url)).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
        }.exceptionOrNull()?.let { "No app on this phone opens it" }
        ID.matches(url) || NOTMUCH.matches(url) -> "June's terminal Emacs opens these, in the full screen"
        else -> "June cannot open that kind of link"
    }

    /**
     * A new Termux session, shown, attached to the agent's hc terminal on its host: ssh-unlock unlocks the ssh key with
     * a fingerprint, then herdr-link attach finds the terminal by its session or resumes the session. Needs Termux's RUN_COMMAND, which
     * the install app grants, and allow-external-apps in ~/.termux/termux.properties.
     */
    /** The agent's terminal inside June (TerminalPage.kt), through the full screen's june://terminal, which takes it in place when it shows. */
    private fun embedded(context: Context, url: String): String? = runCatching {
        context.startActivity(
            Intent(Intent.ACTION_VIEW, Uri.parse("june://terminal?link=${Uri.encode(url)}")).setClass(context, ConversationActivity::class.java)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP),
        )
    }.exceptionOrNull()?.let { "June could not open it: ${it.message}" }

    fun termux(context: Context, url: String): String? {
        val path = url.removePrefix("herdr:")
        val host = path.substringBefore('/')
        val intent = Intent("com.termux.RUN_COMMAND").setClassName("com.termux", "com.termux.app.RunCommandService")
            .putExtra("com.termux.RUN_COMMAND_PATH", "/data/data/com.termux/files/home/bin/ssh-unlock")
            .putExtra("com.termux.RUN_COMMAND_ARGUMENTS", arrayOf("ssh", "-t", host, "herdr-link", "attach", path))
            .putExtra("com.termux.RUN_COMMAND_BACKGROUND", false)
            // 0 switches to the new session and shows Termux.
            .putExtra("com.termux.RUN_COMMAND_SESSION_ACTION", "0")
        return runCatching { context.startService(intent) }.fold(
            { if (it == null) "Termux is not installed" else null },
            { Log.w(TAG, "herdr link: $it"); "Termux refused it: ${it.message}" },
        )
    }

    /**
     * Open a file at its search through org-protocol://june-open. Emacs owns local versus TRAMP routing.
     */
    private fun emacs(context: Context, link: String): String? {
        val path = link.substringBefore("::")
        val search = if ("::" in link) link.substringAfter("::") else ""
        val uri = Uri.parse("org-protocol://june-open?path=${Uri.encode(path)}&search=${Uri.encode(search)}")
        return runCatching {
            context.startActivity(Intent(Intent.ACTION_VIEW, uri).setPackage("org.gnu.emacs").addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
        }.exceptionOrNull()?.let { "Emacs is not installed" }
    }

    /**
     * What a tap on a link in June's words does, in place of Compose's default; `leave` hides the assistant sheet. A
     * moment in June's history (june:at/ID) opens in the conversation itself, through `moment`.
     */
    class Handler(
        private val context: Context,
        private val leave: () -> Unit,
        private val moment: (Long) -> Unit = {},
        private val file: ((String) -> Unit)? = null,
    ) : UriHandler {
        override fun openUri(uri: String) {
            momentOf(uri)?.let { moment(it); return }
            // A file, ID, or notmuch link goes to June first (a task's sheet, else her terminal Emacs), as on the desktop.
            if (file != null && (FILE.matches(uri) || ID.matches(uri) || NOTMUCH.matches(uri))) { file.invoke(uri); return }
            val why = open(context, uri)
            if (why == null) leave() else Toast.makeText(context, why, Toast.LENGTH_LONG).show()
        }
    }
}
