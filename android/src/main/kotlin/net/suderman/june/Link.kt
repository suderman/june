package net.suderman.june

import android.content.Context
import android.os.Handler
import android.os.Looper
import android.util.Log
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import org.json.JSONArray
import org.json.JSONObject
import java.util.UUID

/** The notice for a day the phone did not keep, shown while offline. */
private const val DAY_NEEDS_CONNECTION = "That day needs a connection"

/** A visible row and its distance from the top of Chat, in pixels. */
data class ChatPlace(val id: String, val offset: Int, val date: String)

/** A past day on show, fixed: its date, its folded items, and the id of the item for a moment opened, or "". */
data class PastDay(val date: String, val items: List<Item>, val at: String, val bookmark: ChatPlace? = null)

/** A search hit: the entry it is in, when, the day that belongs to, who said it ("user" or "june"), and a line around it. */
data class SearchHit(val id: Long, val at: Long, val date: String, val kind: String, val text: String)

/** A moment link, june:at/ID in June's words or june://at/ID from another app, as its entry id; null for anything else. */
fun momentOf(url: String): Long? = Regex("^june:(?://)?at/([1-9]\\d{0,15})$").find(url)?.groupValues?.get(1)?.toLongOrNull()

/** Where the link stands, as the session shows it. */
sealed interface LinkStatus {
    data object Unpaired : LinkStatus
    data object Connecting : LinkStatus
    data class Linked(val device: String) : LinkStatus
    /** The daemon explicitly refused the token, so the link stops retrying. */
    data object Refused : LinkStatus
    data class Offline(val reason: String) : LinkStatus
}

/**
 * The phone's connection to June: the WebSocket listener's protocol (see "Client protocol for graphical clients" in
 * docs/architecture.org). It says hello with the device token, attaches to the folded view, keeps the items and state
 * as Compose state, and reconnects after a drop until closed. The session opens one while it shows; nothing runs in
 * the background.
 */
class Link(private val context: Context) {
    var status: LinkStatus by mutableStateOf(LinkStatus.Unpaired)
        private set
    var items: List<Item> by mutableStateOf(emptyList())
        private set
    var state: ViewState by mutableStateOf(ViewState())
        private set
    /** The daemon's host as the address names it, `kit` for wss://june.kit/, as the desktop's masthead says it. */
    val host: String
        get() = Pairing.load(context)?.url?.let { Regex("^wss?://(?:june\\.)?([^/:.]+)").find(it)?.groupValues?.get(1) } ?: "June"
    /** Where the daemon serves June's art to this device (the hello's `avatar`), when it has a set. */
    var avatarPath: String? by mutableStateOf(null)
        private set
    /** Where the daemon serves the pictures the user's messages brought (the hello's `attached`). */
    var attachedPath: String? by mutableStateOf(null)
    /** Where the daemon serves the media a task or session names (the hello's `media`, src/media.ts). */
    var mediaPath: String? by mutableStateOf(null)
        private set
    /** Where the daemon serves Recall evidence June cites (the hello's `evidence`, src/evidence.ts; Evidence.kt). */
    var evidencePath: String? by mutableStateOf(null)
        private set
    internal var pictureStamp: ReadCache.Stamp? by mutableStateOf(null)
        private set
    internal var keepPictures: Boolean by mutableStateOf(false)
        private set
    /** Discard projected panels and open previews when their authorization changes. */
    var presentation: Int by mutableStateOf(0)
        private set
    var checking: Boolean by mutableStateOf(false)
        private set
    var chatFetchedAt: Long by mutableStateOf(0L)
        private set
    var lastActivity: String by mutableStateOf("")
        private set
    var agendaFetchedAt: Long by mutableStateOf(0L)
        private set
    var agentsFetchedAt: Long by mutableStateOf(0L)
        private set
    private var pastFetchedAt by mutableStateOf(0L)
    val shownFetchedAt: Long get() = if (past == null) chatFetchedAt else pastFetchedAt

    /** A command's reply or an error, shown briefly. */
    var notice: String by mutableStateOf("")
        private set

    // Browsing June's history (see "Browse June's history by day" in docs/interfaces.org): the days with conversation and
    // the day it is now, from the daemon; the past day on show, or null for today, live; and the latest search's hits.
    var days: List<Pair<String, Int>> by mutableStateOf(emptyList())
        private set
    var today: String by mutableStateOf("")
        private set
    var past: PastDay? by mutableStateOf(null)
        private set
    var hits: List<SearchHit> by mutableStateOf(emptyList())
        private set
    var hitsMore: Boolean by mutableStateOf(false)
        private set
    var searchDone: Boolean by mutableStateOf(true)
        private set
    /** Bumped each time a day opens or today returns, so the strip lands once on its newest panel or the moment. */
    var landing: Int by mutableStateOf(0)
        private set
    private var searchId = ""
    /** A moment asked for before the link was up, such as june://at/ID from another app, opened once it is. */
    private var pendingMoment: Long? = null

    // The agenda and agents boards (src/board.ts), as the daemon sends them; fetched once a board shows, again whenever
    // a revision in the view state moves, and after a reconnect (see "Agents and projects" in docs/interfaces.org).
    var agenda: JSONObject? by mutableStateOf(null)
        private set
    var agents: JSONObject? by mutableStateOf(null)
        private set
    /** Whether the agents board was read over the link that is up now, not kept from before it. */
    var agentsCurrent by mutableStateOf(false)
        private set
    private var boardsWanted = false
    private var agendaRevision = ""
    private var agentsRevision = ""

    /** What the last edit from a task's page said, for that task: "saved", or why it was refused. */
    var taskNotice: Pair<String, String> by mutableStateOf("" to "")
        private set
    /** The edit that puts back the last saved state change, while "saved" shows. */
    var taskUndo: JSONObject? by mutableStateOf(null)
        private set
    private var noticeAt = 0L
    /** Roster edit state: whether one is in flight, its last message, and (seq, slug) on completion ("" after delete). */
    var clankerBusy: Boolean by mutableStateOf(false)
        private set
    var clankerNotice: String by mutableStateOf("")
        private set
    var clankerDone: Pair<Int, String> by mutableStateOf(0 to "")
        private set
    private var clankerPendingId = ""
    /** Manual task creation state (`create` op): busy while in flight, notice on error, and (seq, key) on completion. */
    var createSupported: Boolean by mutableStateOf(false)
        private set
    var createBusy: Boolean by mutableStateOf(false)
        private set
    var createNotice: String by mutableStateOf("")
        private set
    var createDone: Pair<Int, String> by mutableStateOf(0 to "")
        private set
    private var createPendingId = ""
    /** A start on its way (Boards.kt): busy while it is, and why the last one failed, or "". */
    var startBusy: Boolean by mutableStateOf(false)
    var startNotice: String by mutableStateOf("")
    private var startPendingId = ""
    private var clankerDeleting = false
    private var clankerNoticeAt = 0L
    /** A board and task a link asked for (june://task?key=KEY, june://projects): the tab, and the task's key or "". */
    var requested: Pair<String, String>? by mutableStateOf(null)

    /** The agent terminal the Terminal page shows (TerminalPage.kt), or null for the last one shown, if it was not put away. */
    var terminal: TerminalTarget? by mutableStateOf(null)
    /** Nothing on show, so the Terminal page is its list (TerminalList.kt). The session runs on. */
    fun putTerminalAway() { terminal = null; Terminals.clearLast(context) }
    /** Set when something opens a terminal; the conversation turns to the Terminal page and clears it. */
    var terminalWanted by mutableStateOf(false)

    /** Bumped by q in June's terminal Emacs; the conversation goes back from the Terminal page to the board it came from. */
    var terminalLeft by mutableStateOf(0)
    fun leaveTerminal() { terminalLeft++ }

    /** The key of a session a person just opened, whose attach may start it again if it has closed (TerminalPage.kt). */
    var terminalAsked: String? by mutableStateOf(null)
        private set
    /** Whether TARGET was just asked for; answers yes once. */
    fun takeAsked(target: TerminalTarget): Boolean = (terminalAsked == target.key).also { if (it) terminalAsked = null }

    /** A terminal or the Editor page asked for while the link was (re)connecting: opened once it is linked. */
    private var terminalOnLink: Pair<TerminalTarget, Boolean>? = null
    private var editorOnLink = false

    /** Show TARGET's terminal. ASKED is false when the person did not pick this session: then a closed one stays closed. */
    fun openTerminal(target: TerminalTarget, asked: Boolean = true) {
        // June opened from the widget or a link reconnects first; the terminal waits for that, as the Editor does.
        if (active && status !is LinkStatus.Linked) {
            terminalOnLink = target to asked
            if (status !is LinkStatus.Connecting) notice = "Terminals need a connection"
            return
        }
        terminal = target
        terminalAsked = if (asked) target.key else null
        terminalWanted = true
        wantBoards()
    }

    fun openTask(key: String) {
        requested = "projects" to key
        wantBoards()
    }

    /** The Agents board's activity, Needs You first, or with KEY that task's page there (June's page, JunePage.kt). */
    fun openAgents(key: String = "") {
        requested = "agents" to key
        wantBoards()
    }

    /** A rename that moved a task without an ID to a new key: (old key, new key), so its page follows. */
    var taskMoved: Pair<String, String> by mutableStateOf("" to "")
        private set

    /**
     * Headings a reply's answer gave an ID, new key to old, until the boards read them under it (TaskSheet.kt
     * stillMoved): the page finds its task by the old key meanwhile (Boards.kt editedTask). Unlike the pending edit,
     * this does not lapse when "saved" settles or when the next edit goes, so a slow board refresh keeps the page.
     */
    var movedKeys: Map<String, String> by mutableStateOf(emptyMap())
        private set
    private fun settleMoves() {
        val a = agents ?: return
        val g = agenda ?: return
        if (movedKeys.isNotEmpty()) movedKeys = stillMoved(movedKeys) { k -> a.optJSONObject("tasks")?.has(k) == true || g.optJSONObject("tasks")?.has(k) == true }
    }

    /**
     * Each task's outbox, as shell.qml pendingEdits: { key: { applied, change, queue, id, done, at, undo } } and seen,
     * the reviews opened since the last agents board. board.mjs draws it all as made. One edit goes at a time and taps
     * meanwhile queue behind it, the same kind settling on the last (board.mjs enqueue); a refusal, a dropped link or
     * no answer drops the chain and the board's state shows again; a saved edit stops overlaying once the boards that
     * carry it arrive.
     */
    var pending: JSONObject by mutableStateOf(JSONObject())
        private set
    private var agentsFetching = false

    /**
     * A reply's files, by the reference its pending edit carries instead (FILESREF): the outbox is copied on each change
     * and handed to board.mjs on every board, so it holds only their names (FILENAMES). Dropped once no edit names them.
     */
    private val heldFiles = HashMap<String, JSONArray>()

    private fun changePending(change: (JSONObject) -> Unit) {
        val next = JSONObject(pending.toString())
        change(next)
        pending = next
        if (heldFiles.isNotEmpty()) {
            val text = next.toString()
            heldFiles.keys.retainAll { text.contains(it) }
        }
        if (next.length() > 0 && !ticking) {
            ticking = true
            main.postDelayed(::tick, 1_000)
        }
    }
    private var ticking = false
    private fun tick() {
        tickPending()
        if (pending.length() > 0 || taskNotice.second == "saved" || clankerNotice == "saved") main.postDelayed(::tick, 1_000) else ticking = false
    }

    private fun pendingById(id: String): String =
        pending.keys().asSequence().firstOrNull { it != "seen" && pending.optJSONObject(it)?.optString("id") == id } ?: ""

    private fun editKeys() = pending.keys().asSequence().filter { it != "seen" }.toList()

    private fun notice(key: String, text: String, undo: JSONObject? = null) {
        taskNotice = key to text
        taskUndo = undo
        noticeAt = System.currentTimeMillis()
        // "saved" fades on the same tick.
        if (text == "saved" && !ticking) {
            ticking = true
            main.postDelayed(::tick, 1_000)
        }
    }

    /** The user's edit of a task (src/board-edit.ts TaskEdit), by its key; UNDO is the edit that would put it back. */
    fun editTask(key: String, given: JSONObject, undo: JSONObject? = null): Boolean {
        if (status !is LinkStatus.Linked) { notice(key, "needs a connection"); return false }
        val edit = holdFiles(given)
        val held = pending.optJSONObject(key)
        if (held != null && !held.optBoolean("done")) {
            changePending { it.put(key, JSONObject(held.toString()).put("queue", enqueue(held.optJSONArray("queue"), edit))) }
            return true
        }
        // A saved edit the board has yet to show stays drawn under the new one.
        val applied = JSONArray(held?.optJSONArray("applied")?.toString() ?: "[]")
        held?.optJSONObject("change")?.let { applied.put(it) }
        return sendEdit(key, edit, applied, JSONArray(), undo)
    }

    /** Task KEY's edits are settled (Acts.kt): saved, under its key now, or LOST, refused or never sent. */
    var onEdited: ((key: String, now: String, lost: Boolean) -> Unit)? = null

    /** EDIT with any files kept aside in HELDFILES, named instead by a reference and their names. */
    private fun holdFiles(edit: JSONObject): JSONObject {
        val files = edit.optJSONArray("files") ?: return edit
        val ref = "files:" + java.util.UUID.randomUUID()
        heldFiles[ref] = files
        val names = JSONArray().apply { for (i in 0 until files.length()) put(files.optJSONObject(i)?.optString("name") ?: "") }
        return JSONObject(edit.toString()).apply { remove("files"); put("filesRef", ref); put("fileNames", names) }
    }

    /** The edit as the daemon takes it, its files put back; null when they are no longer held. */
    private fun wireEdit(edit: JSONObject): JSONObject? {
        val ref = edit.optString("filesRef").ifEmpty { return edit }
        val files = heldFiles[ref] ?: return null
        return JSONObject(edit.toString()).apply { remove("filesRef"); remove("fileNames"); put("files", files) }
    }

    private fun sendEdit(key: String, edit: JSONObject, applied: JSONArray, queue: JSONArray, undo: JSONObject?): Boolean {
        val id = requestId()
        val wire = wireEdit(edit)
        if (wire == null || !send(JSONObject().put("op", "task").put("key", key).put("edit", wire), id)) {
            changePending { it.remove(key) }
            notice(key, "not connected")
            onEdited?.invoke(key, key, true)
            return false
        }
        changePending { it.put(key, JSONObject().put("applied", applied).put("change", edit).put("queue", queue).put("id", id).put("done", false).put("at", System.currentTimeMillis()).put("undo", undo ?: JSONObject.NULL)) }
        notice(key, "")
        return true
    }

    /** board.mjs enqueue: the same kind of change replaces the last queued one, expecting what that one did; replies all go. */
    private fun enqueue(queue: JSONArray?, edit: JSONObject): JSONArray {
        val q = JSONArray(queue?.toString() ?: "[]")
        val last = if (q.length() > 0) q.optJSONObject(q.length() - 1) else null
        if (last != null && last.optString("action") == edit.optString("action") && edit.optString("action") != "reply")
            q.put(q.length() - 1, if (edit.has("expect") && last.has("expect")) JSONObject(edit.toString()).put("expect", last.getString("expect")) else edit)
        else q.put(edit)
        return q
    }

    /** board.mjs nextQueued: the queue after CHANGE lands, without state changes to where the task already is. */
    private fun nextQueued(change: JSONObject?, queue: JSONArray?): List<JSONObject> {
        var state: String? = if (change?.optString("action") == "state") change.optString("state") else null
        val rest = mutableListOf<JSONObject>()
        for (i in 0 until (queue?.length() ?: 0)) {
            val c = queue!!.optJSONObject(i) ?: continue
            if (c.optString("action") == "state" && c.optString("state") == state && rest.isEmpty()) continue
            rest.add(c)
            if (c.optString("action") == "state") state = c.optString("state")
        }
        return rest
    }

    /** Once a second while edits are on their way: give up on one unanswered for 30 s, settle a save after 6 s, and
     * let "saved" fade after 5. */
    private fun tickPending(now: Long = System.currentTimeMillis()) {
        // Files take longer to go and be saved: two minutes, not 30 s.
        val lost = editKeys().filter { pending.optJSONObject(it)?.let { e -> !e.optBoolean("done") && now - e.optLong("at") > (if (e.optJSONObject("change")?.has("filesRef") == true) 120_000 else 30_000) } == true }
        val settled = editKeys().filter { pending.optJSONObject(it)?.let { e -> e.optBoolean("done") && now - e.optLong("at") > 6_000 } == true }
        if (lost.isNotEmpty()) notice(lost.first(), "June didn't answer; this is what the board says")
        if (lost.isNotEmpty() || settled.isNotEmpty()) changePending { p -> (lost + settled).forEach { p.remove(it) } }
        if (taskNotice.second == "saved" && now - noticeAt > 5_000) notice(taskNotice.first, "")
        if (clankerNotice == "saved" && now - clankerNoticeAt > 4_000) clankerNotice = ""
    }

    /**
     * Start a session through the daemon's `deploy` op (src/start.ts): a CLANKER, or HARNESS on HOST (on ACCOUNT, such
     * as claude2, when given), in DIR; a clanker at work is visited. Its terminal then opens on the Terminal page.
     */
    fun startAgent(host: String, harness: String, clanker: String, dir: String, account: String = "") {
        val id = requestId()
        val op = JSONObject().put("op", "deploy").put("dir", dir)
        if (clanker.isNotEmpty()) op.put("clanker", clanker) else op.put("host", host).put("harness", harness)
        if (clanker.isEmpty() && account.isNotEmpty()) op.put("account", account)
        if (!send(op, id)) {
            startNotice = "not connected"
            return
        }
        startPendingId = id
        startBusy = true
        startNotice = ""
    }

    /**
     * June's page (desktop/june-page.mjs): what she does behind the scenes and her identity files, from the daemon's
     * `june` reply. The conversation asks for it while it shows (JunePage.kt); a daemon without it never answers.
     */
    var junePage: JSONObject? by mutableStateOf(null)
    private var pageSupported = false
    fun fetchPage() {
        if (pageSupported && status is LinkStatus.Linked) send(JSONObject().put("op", "june"))
    }

    /**
     * Task pages' whole headings by task key, as the daemon's heading request answers (src/daemon.ts): text, revision,
     * line and stale, or error when it could not read one. desktop/heading.mjs reads the text for the page's views.
     */
    var headings: Map<String, JSONObject> by mutableStateOf(emptyMap())
        private set
    /**
     * June's terminal Emacs (src/editor.ts) on the Terminal page, in a session's place: the
     * daemon keeps it on its own host, where the Org files she edits are. `editorTarget` is its terminal once the daemon
     * names it, and `editorLink` the task it last opened, for the page's step out to Android Emacs. Without it (agent
     * terminals open outside June, or an older daemon) the Editor tab and a ticket's Emacs link open Android Emacs.
     */
    var editorTarget: TerminalTarget? by mutableStateOf(null)
        private set
    var editorLink: String by mutableStateOf("")
        private set
    var editSupported: Boolean by mutableStateOf(false)
        private set
    /** Set when something shows Emacs; the conversation turns to it and clears it. */
    var editorWanted by mutableStateOf(false)
    private var editPendingId = ""
    private var editPendingLink = ""
    var editorHostsSupported: Boolean by mutableStateOf(false)
        private set
    var editorHost: String by mutableStateOf("")
        private set
    val editorHosts: List<String> get() {
        val out = ArrayList<String>()
        fun add(h: String) { if (h.isNotEmpty() && h !in out) out.add(h) }
        val hostsArr = agents?.optJSONArray("hosts")
        if (hostsArr != null) for (i in 0 until hostsArr.length()) add(hostsArr.optJSONObject(i)?.optString("host").orEmpty())
        val disp = agents?.optJSONObject("dispatch")?.optJSONArray("hosts")
        if (disp != null) for (i in 0 until disp.length()) add(disp.optString(i))
        editorTarget?.host?.let(::add)
        add(editorHost)
        return out
    }
    fun editorReady(): Boolean = editSupported
    /** Open FILELINK in June's terminal Emacs, or with "" only bring it up; false when it cannot, for Android Emacs. */
    fun editInTerminal(fileLink: String, host: String? = null): Boolean {
        if (!editorReady()) return false
        val id = requestId()
        val targetHost = host ?: if (fileLink.isEmpty()) editorHost else ""
        val req = JSONObject().put("op", "edit").put("link", fileLink)
        if (targetHost.isNotEmpty() && editorHostsSupported) req.put("host", targetHost)
        if (!send(req, id)) return false
        editPendingId = id
        editPendingLink = fileLink
        if (fileLink.isNotEmpty()) notice = "Opening it in Emacs…"
        else if (targetHost.isNotEmpty() && targetHost != editorTarget?.host) notice = "Switching Editor to $targetHost…"
        return true
    }
    fun switchEditorHost(host: String) {
        if (host.isEmpty() || host == (editorTarget?.host?.ifEmpty { editorHost } ?: editorHost)) return
        editorHost = host
        editorBuffers = JSONArray()
        editInTerminal("", host)
    }
    /** Emacs: on show at once when its terminal is known, and the daemon asked to bring it up (again). */
    fun openEditor(): Boolean {
        if (!editorReady()) return false
        if (editorTarget != null) editorWanted = true
        return editInTerminal("", editorHost.ifEmpty { null })
    }
    /**
     * The widget's Editor icon (june://editor): the Editor page as the tab opens it. June brought to the front is often
     * still reconnecting (her last socket may be closing yet still called linked), so unless she has already said she
     * has no terminal Emacs it waits for the link, and says so when she has none.
     */
    private val NO_EDITOR = "June's host offers no terminal Emacs"
    fun wantEditor() {
        if (openEditor()) return
        if (status is LinkStatus.Linked && !editSupported) notice = NO_EDITOR
        else editorOnLink = true
    }
    /**
     * The editor's buffers ({name, file, modified, current}, newest first; src/editor.ts buffers), checked while the
     * Editor page shows and after a switch to NAME or a SAVE of the one on show from its list.
     */
    var buffersSupported: Boolean by mutableStateOf(false)
        private set
    var editorBuffers: JSONArray by mutableStateOf(JSONArray())
        private set
    private val buffersAsks = mutableMapOf<String, Pair<Boolean, String>>()
    fun askBuffers(name: String = "", save: Boolean = false, command: String = "") {
        if (!buffersSupported) return
        val id = requestId()
        val host = editorTarget?.host?.ifEmpty { editorHost } ?: editorHost
        val request = JSONObject().put("op", "buffers")
        if (host.isNotEmpty() && editorHostsSupported) request.put("host", host)
        if (name.isNotEmpty()) request.put("switch", name)
        if (save) request.put("save", true)
        // The editor toolbar's buffer commands, by name (june-terminal-commands): previous, next, buffers, files.
        if (command.isNotEmpty()) request.put("command", command)
        if (send(request, id)) buffersAsks[id] = (name.isNotEmpty() || save || command.isNotEmpty()) to host
    }
    var taskbarSupported: Boolean by mutableStateOf(false)
        private set
    var syncedTaskbar: JSONObject? by mutableStateOf(null)
        private set
    /** The tab a separate window gave back while June's own link was still coming up: sent once it is, before her older list applies. */
    private var tabOnLink: JSONObject? = null
    fun sendTaskbar(edit: JSONObject, returning: Boolean = false) {
        if (returning && status !is LinkStatus.Linked) { tabOnLink = edit; return }
        if (!taskbarSupported || status !is LinkStatus.Linked) return
        send(JSONObject().put("op", "taskbar").put("edit", edit), requestId())
    }
    /** Its terminal was closed (Close pane): the next Editor tab starts another. */
    fun editorClosed() { editorTarget = null }

    /** Whether the daemon reads a whole heading for a page; an older one has only the boards' Dialog. */
    var headingSupported: Boolean by mutableStateOf(false)
        private set
    private val headingRequests = mutableMapOf<String, String>()
    /** Ask for the heading of the task KEY names, again whenever its page wants it fresh. */
    fun fetchHeading(key: String) {
        if (!headingSupported || status !is LinkStatus.Linked || key.isEmpty()) return
        val id = requestId()
        if (send(JSONObject().put("op", "heading").put("key", key), id)) { headingRequests[id] = key; latestHeading[key] = id }
    }
    // The newest request for each key: an older reply that lands after it (the file read before an edit) is dropped.
    private val latestHeading = mutableMapOf<String, String>()
    private fun headingAnswered(id: String, value: JSONObject) {
        val key = headingRequests.remove(id) ?: return
        if (latestHeading[key] == id) { latestHeading.remove(key); headings = headings + (key to value) }
    }

    /** Whether the daemon reads the Org and Markdown documents a task links (src/document.ts); an older one does not. */
    var documentSupported: Boolean by mutableStateOf(false)
        private set
    /** Each document read, by host and link ([documentSlot]): the daemon's reply, or { error }. */
    var documents: Map<String, JSONObject> by mutableStateOf(emptyMap())
        private set
    private val documentAsks = mutableMapOf<String, String>()
    fun documentSlot(link: String, host: String) = "$host\n$link"
    /** Read the document LINK names, looked for first on HOST; one ask at a time for each. */
    fun fetchDocument(link: String, host: String) {
        val slot = documentSlot(link, host)
        if (!documentSupported || status !is LinkStatus.Linked || slot in documentAsks.values) return
        val id = requestId()
        if (send(JSONObject().put("op", "document").put("link", link).put("host", host), id)) documentAsks[id] = slot
    }
    private fun documentAnswered(id: String, value: JSONObject) {
        val slot = documentAsks.remove(id) ?: return
        value.remove("requestId")
        // The same words again keep the page as it is; the last forty are kept.
        if (documents[slot]?.toString() != value.toString()) documents = (documents - slot + (slot to value)).entries.toList().takeLast(40).associate { it.key to it.value }
    }

    /** Whether the daemon finds tasks for the desk's field (src/protocol.ts find); an older one does not. */
    var findSupported: Boolean by mutableStateOf(false)
        private set
    /** The desk's last find: { query, results, more }, as the daemon answers it; null before any. */
    var found: JSONObject? by mutableStateOf(null)
    private var findPendingId = ""
    /** Whether the daemon archives and restores tasks (src/protocol.ts archive); an older one does not. */
    var archiveSupported: Boolean by mutableStateOf(false)
        private set
    /** Whether the daemon has a trash for deleted tasks (src/protocol.ts trash). */
    var trashSupported: Boolean by mutableStateOf(false)
        private set
    /** The desk's archived or deleted tasks, newest first, as the daemon last answered; null while asked or before. */
    var archived: JSONArray? by mutableStateOf(null)
    /** Which shelf [archived] holds: "archive" or "trash". */
    var archivedShelf: String by mutableStateOf("archive")
        private set
    private var archivedPendingId = ""
    private val restoreAsks = mutableSetOf<String>()
    /** Whether the daemon answers a blocked session's permission prompt (src/answer.ts). */
    var answerSupported: Boolean by mutableStateOf(false)
        private set
    private val answerAsks = mutableMapOf<String, String>()
    /** Answer the prompt a floor need shows: REQUEST is its { host, terminal, expect, prompt }, ANSWER allow or deny. */
    fun answerDialog(request: JSONObject, answer: String) {
        if (!answerSupported || status !is LinkStatus.Linked) { notice = "needs a connection"; return }
        val id = requestId()
        val op = JSONObject().put("op", "answer").put("host", request.optString("host")).put("terminal", request.optString("terminal"))
            .put("answer", answer).put("expect", request.optString("expect")).put("prompt", request.optString("prompt").ifEmpty { null })
        if (send(op, id)) answerAsks[id] = answer
    }

    /** Whether the daemon snoozes a task off needs you, and settles a resting session (Boards.snooze, Boards.settle). */
    var snoozeSupported: Boolean by mutableStateOf(false)
        private set
    var settleSupported: Boolean by mutableStateOf(false)
        private set
    /** What each snooze or settle asked says when its agents board comes back. */
    private val boardAsks = mutableMapOf<String, String>()
    /** Snooze task KEY until UNTIL ("YYYY-MM-DD HH:MM", its new SCHEDULED), or wake it with "none". */
    fun snoozeTask(key: String, until: String): Boolean {
        if (!snoozeSupported || status !is LinkStatus.Linked) { toast("needs a connection"); return false }
        val id = requestId()
        if (!send(JSONObject().put("op", "snooze").put("key", key).put("until", until), id)) return false
        boardAsks[id] = if (until == "none") "Woken" else "Snoozed"
        return true
    }
    /** The sessions being ended, until the daemon answers; the one on show then goes back to the list. */
    private val endingAsks = androidx.compose.runtime.mutableStateMapOf<String, TerminalTarget>()
    fun ending(t: TerminalTarget) = endingAsks.values.any { it.host == t.host && it.terminal == t.terminal }
    /**
     * Settle the resting session in HOST's TERMINAL: its terminal closes, and its saved session stays. ANY ends one at
     * work or waiting too, for a person who was told so.
     */
    fun settleSession(host: String, terminal: String, any: Boolean = false, link: String = "", done: String = "Settled") {
        if (!settleSupported || status !is LinkStatus.Linked) { toast("needs a connection"); return }
        val id = requestId()
        if (!send(JSONObject().put("op", "settle").put("host", host).put("terminal", terminal).put("any", any), id)) return
        boardAsks[id] = done
        endingAsks[id] = TerminalTarget(host, terminal, link)
    }

    /** Whether the daemon reads agent sessions' threads and types into them (src/thread.ts). */
    var threadSupported: Boolean by mutableStateOf(false)
        private set
    /** Each session's thread by the key board.mjs taskThreads gives it: the daemon's thread reply, or { error }. */
    var threads: Map<String, JSONObject> by mutableStateOf(emptyMap())
        private set
    /** What each live session's newest turn has done (src/thread.ts parseActivity), by the same key. */
    var activities: Map<String, JSONObject> by mutableStateOf(emptyMap())
        private set
    private var activitySupported = false
    private val activityAsks = mutableMapOf<String, String>()
    /** Ask what live session T is doing now; one ask at a time for each. */
    fun fetchActivity(t: JSONObject) {
        val key = t.optString("key")
        if (!activitySupported || status !is LinkStatus.Linked || !t.optBoolean("live") || key in activityAsks.values) return
        val id = requestId()
        if (send(JSONObject().put("op", "activity").put("host", t.optString("host")).put("terminal", t.optString("terminal")), id)) activityAsks[id] = key
    }
    private fun activityAnswered(id: String, value: JSONObject) { activityAsks.remove(id)?.let { activities = activities + (it to value) } }
    private val threadAsks = mutableMapOf<String, JSONObject>()
    private val threadAgain = mutableMapOf<String, JSONObject>()
    private val sayAsks = mutableMapOf<String, Pair<JSONObject, (Boolean, String) -> Unit>>()
    /** Read session T's thread (a taskThreads entry); asked again once the read already out for it answers. */
    fun fetchThread(t: JSONObject) {
        val key = t.optString("key")
        if (!threadSupported || status !is LinkStatus.Linked || key.isEmpty()) return
        if (threadAsks.values.any { it.optString("key") == key }) { threadAgain[key] = t; return }
        val id = requestId()
        val op = JSONObject().put("op", "thread").put("host", t.optString("host"))
        if (t.optBoolean("live")) op.put("terminal", t.optString("terminal")) else op.put("agent", t.optString("agent")).put("session", t.optString("session"))
        if (send(op, id)) threadAsks[id] = t
    }
    private fun threadAnswered(id: String, value: JSONObject) {
        val t = threadAsks.remove(id) ?: return
        val key = t.optString("key")
        threads = threads + (key to value)
        threadAgain.remove(key)?.let { fetchThread(it) }
    }
    /** Type TEXT into the live session T, FILES beside it; DONE(ok, why not) once the daemon has, or refused. */
    fun sayTo(t: JSONObject, text: String, files: JSONArray, done: (Boolean, String) -> Unit) {
        if (!threadSupported || status !is LinkStatus.Linked || !t.optBoolean("live")) { done(false, "needs a connection"); return }
        val id = requestId()
        val op = JSONObject().put("op", "say").put("host", t.optString("host")).put("terminal", t.optString("terminal")).put("agent", t.optString("agent")).put("text", text)
        if (files.length() > 0) op.put("files", files)
        if (t.optString("followUp").isNotEmpty()) op.put("followUp", JSONObject().put("key", t.getString("followUp")).put("session", t.optString("session")))
        if (send(op, id)) sayAsks[id] = t to done else done(false, "not connected")
    }

    /** Ask for the archived tasks (src/archived.ts), or with SHELF "trash" the deleted ones, for the desk's ARCHIVED or TRASH pick. */
    fun fetchArchived(shelf: String = archivedShelf) {
        archivedShelf = if (shelf == "trash") "trash" else "archive"
        if (!(if (archivedShelf == "trash") trashSupported else archiveSupported) || status !is LinkStatus.Linked) { archived = JSONArray(); return }
        archived = null
        val id = requestId()
        if (send(JSONObject().put("op", "archived").put("shelf", archivedShelf), id)) archivedPendingId = id
    }
    /**
     * The watch star on a task's sheet (op watch): June follows the task by KEY, or with ON false stops. Drawn as asked
     * (WATCHHELD) until the daemon answers, by which time the view state's follows say so; the answer is a notice.
     */
    val watchHeld = androidx.compose.runtime.mutableStateMapOf<String, Boolean>()
    /**
     * Done & next's last close (Jon, 2026-12-14): the task's KEY and TITLE and UNDO, the edit that puts its state back,
     * if there is one, and AT, when; DoneFlash shows it with undo for a few seconds, over the next task or the board.
     */
    var doneFlash: JSONObject? by mutableStateOf(null)
    internal fun toast(text: String) = android.os.Handler(android.os.Looper.getMainLooper()).post { android.widget.Toast.makeText(context, text, android.widget.Toast.LENGTH_SHORT).show() }
    private val watchAsks = mutableMapOf<String, String>()
    private val watchAsked = mutableMapOf<String, String>()
    /** The Org IDs of the tasks June follows, from the view state. */
    val watchedIds: Set<String> get() = state.raw.optJSONArray("follows").objects().map { it.optString("id") }.filter { it.isNotEmpty() }.toSet()
    fun watchTask(key: String, on: Boolean): Boolean {
        if (status !is LinkStatus.Linked) { toast("needs a connection"); return false }
        val id = requestId()
        if (!send(JSONObject().put("op", "watch").put("key", key).put("on", on), id)) return false
        run {
            watchHeld[key] = on
            watchAsks[id] = key
            // Held until the view state's follows agree, which can be a poll after the answer, or for a minute at most.
            val asked = id
            android.os.Handler(android.os.Looper.getMainLooper()).postDelayed({ if (watchAsked[key] == asked) { watchHeld.remove(key); watchAsked.remove(key) } }, 60_000)
            watchAsked[key] = asked
        }
        return true
    }
    /** Restore an archived task: HEADING from FILE, an archive.org, back to the file it came from. */
    fun restoreTask(file: String, heading: String): Boolean {
        if (!archiveSupported || status !is LinkStatus.Linked) { notice = "needs a connection"; return false }
        val id = requestId()
        return send(JSONObject().put("op", "unarchive").put("file", file).put("heading", heading), id).also { if (it) restoreAsks.add(id) }
    }

    /** Find tasks in every lens, DONE too, for the desk's field; without the daemon's find, nothing is found. */
    fun findTasks(query: String) {
        if (!findSupported || status !is LinkStatus.Linked) {
            found = JSONObject().put("query", query).put("results", JSONArray()).put("more", false)
            return
        }
        val id = requestId()
        if (send(JSONObject().put("op", "find").put("query", query), id)) findPendingId = id
    }

    /** One identity file open on the page: name, text, revision, truncated, and while busy or after a save, why. */
    var identity: JSONObject by mutableStateOf(JSONObject())
    private var identityPendingId = ""
    fun openIdentity(name: String) {
        val id = requestId()
        identity = JSONObject().put("name", name).put("busy", true)
        if (send(JSONObject().put("op", "identity").put("name", name), id)) identityPendingId = id
        else identity = JSONObject(identity.toString()).put("busy", false).put("notice", "not connected")
    }
    fun saveIdentity(text: String) {
        val id = requestId()
        val request = JSONObject().put("op", "identity").put("name", identity.optString("name")).put("text", text).put("revision", identity.optString("revision"))
        if (!send(request, id)) { identity = JSONObject(identity.toString()).put("notice", "not connected"); return }
        identityPendingId = id
        identity = JSONObject(identity.toString()).put("busy", true).put("notice", "")
    }
    fun closeIdentity() { identity = JSONObject(); identityPendingId = "" }

    /** Save or destroy a clanker in clankers/ through the daemon's `roster` op. */
    fun editClankerCard(edit: JSONObject) {
        val id = requestId()
        if (!send(JSONObject().put("op", "roster").put("edit", edit), id)) {
            clankerBusy = false
            clankerNotice = "not connected"
            return
        }
        clankerPendingId = id
        clankerDeleting = edit.optString("action") == "delete"
        clankerBusy = true
        clankerNotice = ""
    }

    /** Create a new task heading directly through the daemon's `create` op. */
    fun createTask(spec: JSONObject) {
        if (!createSupported || status !is LinkStatus.Linked) {
            createBusy = false
            createNotice = if (status !is LinkStatus.Linked) "not connected" else "creating tasks needs a newer June"
            return
        }
        val id = requestId()
        if (!send(JSONObject().put("op", "create").put("task", spec), id)) {
            createBusy = false
            createNotice = "not connected"
            return
        }
        createPendingId = id
        createBusy = true
        createNotice = ""
    }

    fun clearCreateNotice() {
        if (!createBusy) createNotice = ""
    }

    private fun settlePending() {
        if (agentsFetching || editKeys().isEmpty()) return
        changePending { p ->
            for (k in editKeys()) {
                val e = pending.optJSONObject(k) ?: continue
                if (e.optBoolean("done")) p.remove(k) else p.put(k, JSONObject(e.toString()).put("applied", JSONArray()))
            }
        }
    }

    /** A review or question the user opened is seen on every device at once; the daemon answers with the agents board. */
    fun markSeen(key: String) {
        if (send(JSONObject().put("op", "seen").put("keys", JSONArray().put(key)))) {
            changePending { it.put("seen", (it.optJSONArray("seen") ?: JSONArray()).put(key)) }
        }
    }

    fun wantBoards() {
        if (boardsWanted) return
        boardsWanted = true
        fetchBoards(agenda = true, agents = true)
    }

    private fun fetchBoards(agenda: Boolean, agents: Boolean) {
        if (agenda) send(JSONObject().put("op", "agenda"))
        if (agents && send(JSONObject().put("op", "agents"))) agentsFetching = true
    }

    /** The state's board revisions: ask for a board whose revision moved, once per revision. */
    private fun boardsMoved(state: JSONObject?) {
        val revisions = state?.optJSONObject("boards") ?: return
        if (!boardsWanted) return
        val a = revisions.optString("agenda")
        val g = revisions.optString("agents")
        val moveAgenda = a.isNotEmpty() && a != agendaRevision
        val moveAgents = g.isNotEmpty() && g != agentsRevision
        if (moveAgenda) agendaRevision = a
        if (moveAgents) agentsRevision = g
        fetchBoards(moveAgenda, moveAgents)
    }

    /** What the strip shows: the past day's items, or today's. */
    val shownItems: List<Item> get() = past?.items ?: items
    /** A past day is fixed: nothing runs in it. */
    val shownState: ViewState get() = if (past != null) ViewState() else state

    private var daysRequest = ""
    private var dayRequest = ""
    private var restoreRequest: Pair<String, ChatPlace>? = null
    private var refreshingDay = false
    var cachedDayDates: List<String> by mutableStateOf(emptyList())
        private set

    fun listDays() {
        val id = requestId()
        if (send(JSONObject().put("op", "days"), id)) daysRequest = id
    }

    /**
     * The living comic's days, today and the last one before it, whole: the live view holds only the newest items. Asked for
     * with each fresh list of days while a scroll shows them. They leave with the rest of the history when what is hidden moves.
     */
    var scrollDays: Map<String, JSONArray> by mutableStateOf(emptyMap())
        private set
    private val scrollAsks = mutableSetOf<String>()
    var scrollWanted = false
        set(on) {
            if (field == on) return
            field = on
            if (on) wantScrollDays() else scrollDays = emptyMap()
        }

    private fun wantScrollDays() {
        if (!scrollWanted || today.isEmpty() || status !is LinkStatus.Linked) return
        val before = days.filter { it.first < today && it.second > 0 }.maxOfOrNull { it.first }
        // A day that is over does not change.
        for (date in listOfNotNull(today, before?.takeIf { it !in scrollDays })) {
            val id = requestId()
            if (send(JSONObject().put("op", "day").put("date", date), id)) scrollAsks.add(id)
        }
    }

    fun openDay(date: String) = openDay(date, refresh = false)

    fun restoreDay(mark: ChatPlace) = openDay(mark.date, refresh = false, mark)

    private fun openDay(date: String, refresh: Boolean, bookmark: ChatPlace? = null) {
        if (date == today) return backToToday()
        val id = requestId()
        if (send(JSONObject().put("op", "day").put("date", date), id)) {
            dayRequest = id
            restoreRequest = bookmark?.let { id to it }
            refreshingDay = refresh
            return
        }
        val cached = if (checking) null else cacheSnapshot().optJSONObject("opened")?.optJSONObject(date)
        if (cached == null) {
            // The calendar offers only kept days offline; this covers the connection dropping as a day is tapped.
            notice = DAY_NEEDS_CONNECTION
            return
        }
        showDay(date, cached.getJSONArray("value"), "", cached.optLong("fetchedAt"), bookmark = bookmark)
    }

    fun openMoment(id: Long) {
        val request = requestId()
        if (send(JSONObject().put("op", "day").put("at", id), request)) {
            dayRequest = request
            refreshingDay = false
        }
        else if (!active) pendingMoment = id
        else notice = "Opening that moment needs a connection"
    }

    private fun showDay(date: String, items: JSONArray, at: String, fetchedAt: Long, land: Boolean = true, bookmark: ChatPlace? = null) {
        val lines = parseItems(items)
        if (bookmark != null && lines.none { it.id == bookmark.id.substringBefore('#').removeSuffix(":shown") }) return
        clearDayNotice()
        past = PastDay(date, lines, at, bookmark)
        pastFetchedAt = fetchedAt
        if (status !is LinkStatus.Linked) cacheDeadline = minOf(cacheDeadline, fetchedAt + ReadCacheFile.MAX_AGE)
        if (land) landing++
    }

    /** Any day that opens, today included, answers an earlier "needs a connection" for another. */
    private fun clearDayNotice() {
        if (notice == DAY_NEEDS_CONNECTION) notice = ""
    }

    fun backToToday() {
        dayRequest = ""
        clearDayNotice()
        if (past == null) return
        past = null
        pastFetchedAt = 0L
        landing++
    }

    fun search(words: String) {
        clearSearch()
        if (words.isBlank()) return
        searchId = requestId()
        searchDone = !send(JSONObject().put("op", "search").put("query", words).put("limit", 50), searchId)
    }

    private fun clearSearch() {
        searchId = ""
        hits = emptyList()
        hitsMore = false
        searchDone = true
    }

    val speech = Speech(context, send = { request, id -> send(request, id) })
    /** Suggestions of what to say to June, and whether the daemon writes them for her and for agents' sessions. */
    internal val prompts = Prompts(::suggest) { toast("no suggestions just now") }
    var suggestsJune by mutableStateOf(false)
        private set
    var suggestsSessions by mutableStateOf(false)
        private set
    private val suggestAsks = mutableMapOf<String, (JSONObject) -> Unit>()
    internal fun suggest(request: JSONObject, done: (JSONObject) -> Unit): Boolean {
        if (status !is LinkStatus.Linked) return false
        val id = requestId()
        return send(request.put("op", "suggest"), id).also { if (it) suggestAsks[id] = done }
    }
    /** Counts the times the link came up, so whoever listens starts again on each. */
    var links by mutableStateOf(0)
        private set
    /** Counts the views that came whole: what is new in one was there before this phone looked. */
    var resets by mutableStateOf(0)
        private set
    private var awaySupported = false
    internal val voice = VoiceSync(context) { request, id -> send(request, id) }

    private fun send(request: JSONObject, id: String = requestId()): Boolean {
        val ws = socket ?: return false
        if (status !is LinkStatus.Linked || ticket?.let(ReadCache::valid) != true || !watch.up(usableNetwork())) return false
        return ws.send(request.put("requestId", id).toString())
    }

    /** Pending art requests, by reply, so repeated long presses cannot queue duplicate model calls. */
    var taking: Map<String, String> by mutableStateOf(emptyMap())
        private set

    private val main = Handler(Looper.getMainLooper())
    // Its own ping, so a socket that outlived its network ends within about 30 s instead of staying "linked" with
    // frames piling up in a local buffer (a command is not sent until the daemon answers it: CommandGate).
    private val client = OkHttpClient.Builder().pingInterval(15, java.util.concurrent.TimeUnit.SECONDS).build()
    private val commands = CommandGate()
    private var socket: WebSocket? = null
    private var active = false
    private var ticket: ReadCache.Stamp? = null
    private var requestedPast: String? = null
    private var cacheDeadline = Long.MAX_VALUE

    private fun cacheSnapshot(): JSONObject =
        ticket?.let { ReadCache.snapshot(context, it) } ?: JSONObject()

    private fun readDays(list: JSONArray, date: String) {
        days = (0 until list.length()).mapNotNull { list.optJSONObject(it)?.let { d -> d.optString("date") to d.optInt("count") } }
        today = date
    }

    private fun restore() {
        val snapshot = cacheSnapshot()
        val chat = snapshot.optJSONObject("chat")
        val value = chat?.optJSONObject("value")
        items = parseItems(value?.optJSONArray("items") ?: JSONArray())
        state = value?.optJSONObject("state")?.let(ViewState::from) ?: ViewState()
        lastActivity = value?.optString("activity").orEmpty()
        chatFetchedAt = chat?.optLong("fetchedAt") ?: 0L
        val index = snapshot.optJSONObject("days")?.optJSONObject("value")
        val opened = snapshot.optJSONObject("opened")
        cachedDayDates = opened?.keys()?.asSequence()?.sorted()?.toList().orEmpty()
        readDays(index?.optJSONArray("days") ?: JSONArray(), index?.optString("today").orEmpty())
        val indexed = days.toMap()
        val extraDays = cachedDayDates.filterNot(indexed::containsKey).map { it to 0 }
        if (extraDays.isNotEmpty()) days = (days + extraDays).sortedBy { it.first }
        val date = past?.date ?: requestedPast
        val savedDay = date?.let { opened?.optJSONObject(it) }
        if (date != null && savedDay != null) {
            showDay(date, savedDay.getJSONArray("value"), past?.at.orEmpty(), savedDay.optLong("fetchedAt"), land = past?.date != date)
        }
        else backToToday()
        requestedPast = null
        val a = snapshot.optJSONObject("agenda")
        val g = snapshot.optJSONObject("agents")
        agenda = a?.optJSONObject("value")
        agents = g?.optJSONObject("value")
        agendaFetchedAt = a?.optLong("fetchedAt") ?: 0L
        agentsFetchedAt = g?.optLong("fetchedAt") ?: 0L
        val fetchedTimes = listOf(chatFetchedAt, agendaFetchedAt, agentsFetchedAt, snapshot.optJSONObject("days")?.optLong("fetchedAt") ?: 0L) +
            cachedDayDates.map { opened?.optJSONObject(it)?.optLong("fetchedAt") ?: 0L }
        cacheDeadline = fetchedTimes.filter { it > 0L }.minOrNull()?.plus(ReadCacheFile.MAX_AGE) ?: Long.MAX_VALUE
        pictureStamp = ticket?.takeIf { ReadCache.valid(it) && snapshot.optString("hidden").isNotEmpty() }
        keepPictures = pictureStamp != null
    }

    private fun clearHistory(discard: Boolean = true) {
        scrollDays = emptyMap()
        scrollAsks.clear()
        if (discard) presentation++
        items = emptyList()
        state = ViewState()
        lastActivity = ""
        chatFetchedAt = 0
        readDays(JSONArray(), "")
        cachedDayDates = emptyList()
        daysRequest = ""
        backToToday()
        clearSearch()
        pictureStamp = null
        keepPictures = false
        attachedPath = null
        mediaPath = null
        evidencePath = null
    }

    private val boundaryChanged: () -> Unit = {
        if (active) {
            val current = ReadCache.stamp(context)
            if (ticket != current || (status != LinkStatus.Refused && ReadCache.refused(current))) {
                disconnect()
                clearHistory()
                avatarPath = null
                resetPending()
                requestedPast = null
                ticket = current
                restore()
                if (ReadCache.refused(current)) status = LinkStatus.Refused else connect()
            }
        }
    }

    fun open() {
        if (active) return
        active = true
        ReadCache.listen(boundaryChanged)
        // Back from another app, the boards keep what they had open (a task's sheet, a half-written reply); only a
        // pairing or cache boundary crossed while away discards them, as boundaryChanged does while open.
        val current = ReadCache.stamp(context)
        if (current != ticket) presentation++
        ticket = current
        restore()
        watchNetwork()
        connect()
    }

    /**
     * The phone's own networks as Android's callback says them (NetworkWatch); a socket learns of a lost network only
     * when a write or ping fails, which can take 30 s. Its callbacks run on the main looper, as everything here does.
     */
    private val watch = NetworkWatch<android.net.Network>()
    private var watching: android.net.ConnectivityManager.NetworkCallback? = null

    private fun watchNetwork() {
        if (watching != null) return
        val cm = context.getSystemService(android.net.ConnectivityManager::class.java)
        if (cm == null) return watch.stop()
        val callback = object : android.net.ConnectivityManager.NetworkCallback() {
            override fun onAvailable(network: android.net.Network) = watch.available(this, network)

            override fun onLost(network: android.net.Network) {
                if (!active || !watch.lost(this, network)) return
                // A command waiting now will not be answered: say so at once, and drop the socket so the link shows
                // offline and reconnects when a network is back.
                commands.networkLost()
                socket?.cancel()
            }
        }
        // The phone's own internet networks; a request leaves out VPNs unless it asks for them.
        val own = android.net.NetworkRequest.Builder().addCapability(android.net.NetworkCapabilities.NET_CAPABILITY_INTERNET)
            .addCapability(android.net.NetworkCapabilities.NET_CAPABILITY_NOT_VPN).build()
        @Suppress("DEPRECATION")
        val seed = runCatching {
            cm.allNetworks.filter { n -> cm.getNetworkCapabilities(n)?.let { own.canBeSatisfiedBy(it) } == true }
        }.getOrDefault(emptyList())
        watch.start(callback, seed)
        if (runCatching { cm.registerNetworkCallback(own, callback, main) }.onFailure { Log.w(TAG, "no network callback: $it") }.isSuccess) watching = callback
        else watch.stop()
    }

    /** Ends the registration before anything it already queued on the main looper is cleared; its leftovers are ignored. */
    private fun unwatchNetwork() {
        watching?.let { cb -> runCatching { context.getSystemService(android.net.ConnectivityManager::class.java)?.unregisterNetworkCallback(cb) } }
        watching = null
        watch.stop()
    }

    fun close() {
        active = false
        ReadCache.unlisten(boundaryChanged)
        unwatchNetwork()
        requestedPast = past?.date ?: requestedPast
        disconnect()
        ReadCache.flush(context)
        clearHistory(discard = false)
        avatarPath = null
        agenda = null
        agents = null
        status = LinkStatus.Unpaired
    }

    /** The screen closed: true when she is speaking, and the link stays up until she is done (Speaking.kt). */
    fun leave(): Boolean = speech.busy && speech.state != "paused" && awaySupported && send(JSONObject().put("op", "away").put("away", true))

    /** The screen is back while she still speaks. */
    fun back() { send(JSONObject().put("op", "away").put("away", false)) }

    private fun disconnect() {
        taking = emptyMap()
        main.removeCallbacksAndMessages(null)
        ticking = false
        socket?.close(1000, "view ended")
        speech.reset()
        Workshop.unlinked(this)
        socket = null
        checking = false
        commands.ended()
    }

    /**
     * A command (/stop, /status and the like, ChatInput) on the live link, as the desktop sends it. It goes only while
     * linked with a usable network, never queues, and DONE hears on the main thread how it ended (CommandGate).
     * Messages go through the outbox instead (Delivery.kt).
     */
    fun command(name: String, args: String, done: (CommandResult) -> Unit): CommandGate.Start {
        val id = requestId()
        val frame = JSONObject().put("op", "command").put("requestId", id).put("name", name).apply { if (args.isNotEmpty()) put("args", args) }
        return commands.send(id, status is LinkStatus.Linked && socket != null, watch.up(usableNetwork()), { socket?.send(frame.toString()) == true }, done)
    }

    /** Whether the phone has a default network that can reach anything: none in airplane mode or with radios off. */
    private fun usableNetwork() = context.hasInternetRoute()

    /** Ask how Radio June stands (Workshop.kt). */
    internal fun radio(action: String) { send(JSONObject().put("op", "radio").put("action", action)) }

    fun stop() {
        send(JSONObject().put("op", "command").put("name", "stop"))
    }

    fun take(action: JSONObject) {
        val reply = action.optString("reply")
        val op = action.optString("op")
        if (status !is LinkStatus.Linked || reply in taking || op !in listOf("retake", "restore", "advance")) return
        val id = requestId()
        if (send(JSONObject().put("op", op).put("reply", reply).put("revision", action.optString("revision")), id)) {
            taking = taking + (reply to id)
            notice = when (op) {
                "retake" -> "choosing another take…"
                "restore" -> "restoring the previous take…"
                else -> "restoring the next take…"
            }
        }
    }

    private fun requestId() = "app-${UUID.randomUUID()}"

    private fun connect() {
        val start = ReadCache.stamp(context)
        if (start == null) {
            status = LinkStatus.Unpaired
            return
        }
        if (ticket != start || System.currentTimeMillis() >= cacheDeadline) {
            ticket = start
            restore()
        }
        if (status !is LinkStatus.Offline) status = LinkStatus.Connecting
        val pairing = start.session.pairing
        var hello: JSONObject? = null
        var hiddenSupported = false
        var hidden = ""
        var attachId = ""
        val helloId = requestId()
        socket = client.newWebSocket(Request.Builder().url(pairing.url).build(), object : WebSocketListener() {
            override fun onOpen(webSocket: WebSocket, response: Response) {
                webSocket.send(JSONObject().put("op", "hello").put("requestId", helloId).put("token", pairing.token).put("protocol", 1).toString())
            }

            override fun onMessage(webSocket: WebSocket, text: String) {
                val reply = try { JSONObject(text) } catch (e: Exception) { return }
                val cachedAgentsSnapshot = if (reply.optString("type") == "agents") reply.optJSONObject("agents")?.let(::cachedAgents) else null
                main.post {
                    if (webSocket !== socket) return@post
                    val type = reply.optString("type")
                    val id = reply.optString("requestId")
                    if (type == "error" && reply.optString("code") == "unauthorized") {
                        ReadCache.refuse(context, start.session)
                        boundaryChanged()
                        return@post
                    }
                    if (ticket != ReadCache.stamp(context)) {
                        boundaryChanged()
                        return@post
                    }
                    if (type in listOf("reply", "error")) taking = taking.filterValues { it != id }
                    // A command's refusal shows beside the compose bar, not again as the link's notice.
                    if (commands.receive(reply) && type == "error") return@post
                    if (status !is LinkStatus.Linked && type != "hello" && type != "view") return@post
                    when (type) {
                        "speech" -> speech.receive(reply)
                        "voice" -> voice.receive(reply)
                        "radio" -> Workshop.told(this@Link, reply)
                        "hello" -> {
                            if (id != helloId || hello != null || start != ticket) return@post
                            hello = reply
                            val features = reply.optJSONArray("features") ?: JSONArray()
                            speech.supported = (0 until features.length()).any { features.optString(it) == "speech" }
                            awaySupported = (0 until features.length()).any { features.optString(it) == "away" }
                            voice.supported = (0 until features.length()).any { features.optString(it) == "voice" }
                            speech.castSupported = (0 until features.length()).any { features.optString(it) == "cast" }
                            voice.castSupported = speech.castSupported
                            suggestsJune = (0 until features.length()).any { features.optString(it) == "suggest" }
                            suggestsSessions = (0 until features.length()).any { features.optString(it) == "suggest-session" }
                            // What the last link never answered is not coming.
                            suggestAsks.values.toList().also { suggestAsks.clear() }.forEach { it(JSONObject()) }
                            speech.readSupported = (0 until features.length()).any { features.optString(it) == "read" }
                            speech.linesSupported = (0 until features.length()).any { features.optString(it) == "lines" }
                            Workshop.linked(context, this@Link, (0 until features.length()).any { features.optString(it) == "radio" })
                            hiddenSupported = (0 until features.length()).any { features.optString(it) == "hidden" }
                            pageSupported = (0 until features.length()).any { features.optString(it) == "june-page" }
                            headingSupported = (0 until features.length()).any { features.optString(it) == "heading" }
                            documentSupported = (0 until features.length()).any { features.optString(it) == "document" }
                            editSupported = (0 until features.length()).any { features.optString(it) == "edit" }
                            findSupported = (0 until features.length()).any { features.optString(it) == "find" }
                            archiveSupported = (0 until features.length()).any { features.optString(it) == "archive" }
                            trashSupported = (0 until features.length()).any { features.optString(it) == "trash" }
                            answerSupported = (0 until features.length()).any { features.optString(it) == "answer" }
                            snoozeSupported = (0 until features.length()).any { features.optString(it) == "snooze" }
                            settleSupported = (0 until features.length()).any { features.optString(it) == "settle" }
                            buffersSupported = (0 until features.length()).any { features.optString(it) == "buffers" }
                            editorHostsSupported = (0 until features.length()).any { features.optString(it) == "editor-hosts" }
                            taskbarSupported = (0 until features.length()).any { features.optString(it) == "taskbar" }
                            createSupported = (0 until features.length()).any { features.optString(it) == "create" }
                            threadSupported = (0 until features.length()).any { features.optString(it) == "thread" }
                            activitySupported = (0 until features.length()).any { features.optString(it) == "activity" }
                            // Reads the last link never answered go out again when their page asks; words it never
                            // confirmed are not typed again, since they may have been.
                            threadAsks.clear()
                            threadAgain.clear()
                            sayAsks.values.forEach { it.second(false, "the link dropped; look at the session before sending again") }
                            sayAsks.clear()
                            headingRequests.clear()
                            documentAsks.clear()
                            activityAsks.clear()
                            latestHeading.clear()
                            ReadCache.accept(start)
                            checking = true
                            // Delivery still starts at hello. The read view waits for the hidden revision on attach.
                            Delivery.linked(context)
                            attachId = requestId()
                            webSocket.send(JSONObject().put("op", "attach").put("requestId", attachId).put("client", "app").toString())
                        }
                        "view" -> {
                            val greeting = hello ?: return@post
                            val first = status !is LinkStatus.Linked
                            val reset = reply.optBoolean("reset")
                            val rawState = reply.optJSONObject("state")
                            if (first && (!reset || id != attachId)) return@post
                            if (reset) {
                                val revision = if (hiddenSupported) rawState?.optString("hidden").orEmpty() else ""
                                val previous = ticket ?: return@post
                                val fresh = ReadCache.reconcile(context, previous, revision) ?: return@post
                                if (fresh != previous) {
                                    clearHistory()
                                    requestedPast = null
                                }
                                ticket = fresh
                                hidden = revision
                                pictureStamp = fresh
                                keepPictures = hidden.isNotEmpty()
                                attachedPath = greeting.optString("attached").takeIf { it.isNotEmpty() }
                                mediaPath = greeting.optString("media").takeIf { it.isNotEmpty() }
                                evidencePath = greeting.optString("evidence").takeIf { it.isNotEmpty() }
                            } else if (hiddenSupported && rawState != null && rawState.optString("hidden") != hidden) {
                                // A changed hidden revision is valid only on a reset.
                                webSocket.cancel()
                                return@post
                            }
                            val rows = if (reset) reply.optJSONArray("items") ?: return@post else null
                            items = if (rows != null) parseItems(rows) else applyChanges(items, reply.optJSONArray("changes") ?: JSONArray())
                            rawState?.let {
                                state = ViewState.from(it)
                                if (tabOnLink == null || !taskbarSupported) it.optJSONObject("taskbar")?.let { tb ->
                                    if (tb.optInt("revision", -1) != syncedTaskbar?.optInt("revision", -2)) syncedTaskbar = tb
                                }
                            }
                            if (reset) resets++
                            if (first) {
                                checking = false
                                status = LinkStatus.Linked(greeting.optString("device"))
                                links++
                                Workshop.ready(this@Link)
                                voice.linked()
                                tabOnLink?.let { tabOnLink = null; sendTaskbar(it) }
                                terminalOnLink?.let { (target, asked) -> terminalOnLink = null; openTerminal(target, asked) }
                                if (editorOnLink) {
                                    editorOnLink = false
                                    if (!openEditor() && !editSupported) notice = NO_EDITOR
                                }
                                avatarPath = greeting.optString("avatar").takeIf { it.isNotEmpty() }
                                resetPending()
                                pendingMoment?.let { pendingMoment = null; openMoment(it) }
                                    ?: (past?.date ?: requestedPast)?.let { openDay(it, refresh = past?.date == it) }
                                requestedPast = null
                                if (boardsWanted) fetchBoards(agenda = true, agents = true)
                            }
                            // Only a fresh live fold can acknowledge delivered entries.
                            Delivery.seen(context, items.mapNotNull { i -> i.raw.optString("ref").takeIf { i.kind == "user" && it.isNotEmpty() } }.toSet())
                            chatFetchedAt = System.currentTimeMillis()
                            if (hidden.isNotEmpty()) ticket?.let {
                                val snapItems = items
                                val snapState = state
                                ReadCache.keepAsync(context, it, "chat", hidden) {
                                    JSONObject().put("items", cachedItems(snapItems)).put("state", cachedState(snapState))
                                        .put("activity", snapState.activity.takeIf { !snapState.raw.optBoolean("looking") } ?: "")
                                }
                            }
                            if (!first) boardsMoved(rawState)
                            if (reset) listDays()
                        }
                        "days" -> if (id.isNotEmpty() && id == daysRequest) {
                            daysRequest = ""
                            val list = reply.optJSONArray("days") ?: JSONArray()
                            readDays(list, reply.optString("today"))
                            wantScrollDays()
                            if (hidden.isNotEmpty()) ticket?.let {
                                ReadCache.keep(context, it, "days", JSONObject().put("days", list).put("today", today), hidden)
                            }
                        }
                        "day" -> if (scrollAsks.remove(id)) {
                            val date = reply.optString("date").ifEmpty { today }
                            if (scrollWanted) scrollDays = (scrollDays + (date to (reply.optJSONArray("items") ?: JSONArray()))).toSortedMap().entries.toList().takeLast(2).associate { it.key to it.value }
                        } else if (id.isNotEmpty() && id == dayRequest) {
                            dayRequest = ""
                            notice = ""
                            if (reply.optBoolean("today") && !reply.has("at")) backToToday()
                            else {
                                val date = reply.optString("date")
                                val rows = reply.optJSONArray("items") ?: JSONArray()
                                val refresh = refreshingDay && past?.date == date
                                val at = if (refresh) past?.at.orEmpty() else reply.optString("at")
                                val mark = restoreRequest?.takeIf { it.first == id }?.second
                                showDay(date, rows, at, System.currentTimeMillis(), land = !refresh, bookmark = mark)
                                if (!reply.optBoolean("today") && hidden.isNotEmpty()) ticket?.let {
                                    val snapPast = past?.items ?: return@let
                                    ReadCache.keepAsync(context, it, "opened", hidden, day = date) { cachedItems(snapPast) }
                                }
                            }
                        }
                        "search" -> if (reply.optString("requestId") == searchId) {
                            val list = reply.optJSONArray("hits") ?: org.json.JSONArray()
                            hits = (0 until list.length()).map { list.getJSONObject(it).let { h -> SearchHit(h.optLong("id"), h.optLong("at"), h.optString("date"), h.optString("kind"), h.optString("text")) } }
                            hitsMore = reply.optBoolean("more")
                            searchDone = true
                        }
                        "task" -> pendingById(reply.optString("requestId")).takeIf { it.isNotEmpty() }?.let { key ->
                            val held = pending.optJSONObject(key)!!
                            val now = reply.optString("key")
                            reply.optString("from").takeIf { it.isNotEmpty() }?.let {
                                // The open page keeps its view, place, draft and files under the new key (PageSlots).
                                PageSlots.moved(it, now)
                                LastViews[it]?.let { v -> LastViews[now] = v }
                                movedKeys = movedKeys + (now to it)
                                settleMoves()
                                taskMoved = it to now
                            }
                            val rest = nextQueued(held.optJSONObject("change"), held.optJSONArray("queue"))
                            val from = reply.optString("from")
                            // A reply saved without the resume or close it asked for (board-edit.ts) says so, not "saved".
                            val warning = reply.optString("warning")
                            changePending { it.remove(key) }
                            // What was tapped meanwhile goes next, against what this one wrote.
                            if (rest.isNotEmpty()) {
                                val applied = JSONArray(held.optJSONArray("applied")?.toString() ?: "[]").put(held.optJSONObject("change"))
                                sendEdit(now, rest.first(), applied, JSONArray(rest.drop(1)), held.optJSONObject("undo"))
                                // Until the boards carry the new key, the task is found by the one it had (Boards.kt task).
                                if (from.isNotEmpty()) pending.optJSONObject(now)?.let { e -> changePending { it.put(now, JSONObject(e.toString()).put("from", from)) } }
                            } else {
                                changePending { p -> p.put(now, JSONObject(held.toString()).put("queue", JSONArray()).put("done", true).put("at", System.currentTimeMillis()).apply { if (from.isNotEmpty()) put("from", from) }) }
                                if (warning.isEmpty()) notice(now, "saved", held.optJSONObject("undo")) else notice(now, warning)
                            }
                            onEdited?.invoke(key, now, false)
                        }
                        "agenda" -> {
                            agenda = reply.optJSONObject("agenda")
                            agendaRevision = reply.optString("revision")
                            // The widget and reminders draw from the phone's copy while June is closed.
                            agendaFetchedAt = System.currentTimeMillis()
                            val current = ticket
                            if (current != null) agenda?.let { AgendaStore.save(context, current, it, agendaRevision) }
                            settlePending()
                            settleMoves()
                        }
                        "edit" -> if (reply.optString("requestId") == editPendingId && editPendingId.isNotEmpty()) {
                            editPendingId = ""
                            if (notice == "Opening it in Emacs…" || notice.startsWith("Switching Editor to ")) notice = ""
                            val host = reply.optString("host")
                            if (host.isNotEmpty()) editorHost = host
                            editorTarget = TerminalTarget(host, reply.optString("terminal"))
                            if (editPendingLink.isNotEmpty()) editorLink = editPendingLink
                            editorWanted = true
                            wantBoards()
                            askBuffers()
                        }
                        "deploy" -> if (reply.optString("requestId") == startPendingId && startPendingId.isNotEmpty()) {
                            startPendingId = ""
                            startBusy = false
                            fetchBoards(agenda = false, agents = true)
                            openTerminal(TerminalTarget(reply.optString("host"), reply.optString("terminal")))
                        }
                        "roster" -> if (reply.optString("requestId") == clankerPendingId && clankerPendingId.isNotEmpty()) {
                            clankerPendingId = ""
                            val del = clankerDeleting
                            clankerDeleting = false
                            clankerBusy = false
                            clankerNotice = if (del) "" else "saved"
                            clankerNoticeAt = System.currentTimeMillis()
                            clankerDone = (clankerDone.first + 1) to (if (del) "" else reply.optString("slug"))
                            if (!del && !ticking) {
                                ticking = true
                                main.postDelayed(::tick, 1_000)
                            }
                            fetchBoards(agenda = false, agents = true)
                        }
                        "create" -> if (reply.optString("requestId") == createPendingId && createPendingId.isNotEmpty()) {
                            createPendingId = ""
                            createBusy = false
                            createNotice = ""
                            reply.optJSONObject("agenda")?.let { ag ->
                                agenda = ag
                                agendaRevision = reply.optString("revision")
                                agendaFetchedAt = System.currentTimeMillis()
                                val current = ticket
                                if (current != null) AgendaStore.save(context, current, ag, agendaRevision)
                            }
                            val key = reply.optString("key")
                            if (key.isNotEmpty()) createDone = (createDone.first + 1) to key
                            if (reply.optString("state") == "AUTO") fetchBoards(agenda = false, agents = true)
                        }
                        "june" -> junePage = reply.optJSONObject("page")
                        "buffers" -> buffersAsks.remove(reply.optString("requestId"))?.let { (_, askHost) ->
                            val curHost = editorTarget?.host?.ifEmpty { editorHost } ?: editorHost
                            if (askHost.isEmpty() || curHost.isEmpty() || askHost == curHost) {
                                editorBuffers = reply.optJSONArray("buffers") ?: JSONArray()
                            }
                        }
                        "taskbar" -> reply.optJSONObject("taskbar")?.let { tb ->
                            if (tb.optInt("revision", -1) != syncedTaskbar?.optInt("revision", -2)) syncedTaskbar = tb
                        }
                        "heading" -> headingAnswered(reply.optString("requestId"), reply)
                        "document" -> documentAnswered(reply.optString("requestId"), reply)
                        "suggest" -> suggestAsks.remove(reply.optString("requestId"))?.invoke(reply)
                        "thread" -> threadAnswered(reply.optString("requestId"), reply)
                        "activity" -> activityAnswered(reply.optString("requestId"), reply)
                        "say" -> sayAsks.remove(reply.optString("requestId"))?.let { (t, done) -> done(true, ""); fetchThread(t) }
                        "answer" -> answerAsks.remove(reply.optString("requestId"))?.let { notice = if (it == "allow") "Allowed once" else "Denied" }
                        "archived" -> if (reply.optString("requestId") == archivedPendingId && archivedPendingId.isNotEmpty()) {
                            archivedPendingId = ""
                            archived = reply.optJSONArray("tasks") ?: JSONArray()
                        }
                        "watch" -> watchAsks.remove(reply.optString("requestId"))?.let { _ ->
                            toast(if (reply.optBoolean("on")) "June is watching this task." else "June stopped watching this task.")
                        }
                        "unarchive" -> if (restoreAsks.remove(reply.optString("requestId"))) {
                            notice = "Restored: " + reply.optString("text").replace(Regex("^\\*+\\s+(?:(?:TODO|AUTO|WORK|LOOK|HOLD|DONE)\\s+)?"), "").ifEmpty { "the task" }
                            fetchArchived()
                        }
                        "find" -> if (reply.optString("requestId") == findPendingId && findPendingId.isNotEmpty()) {
                            findPendingId = ""
                            found = JSONObject().put("query", reply.optString("query")).put("results", reply.optJSONArray("results") ?: JSONArray()).put("more", reply.optBoolean("more"))
                        }
                        "identity" -> if (reply.optString("requestId") == identityPendingId && identityPendingId.isNotEmpty()) {
                            identityPendingId = ""
                            identity = JSONObject().put("name", reply.optString("name")).put("text", reply.optString("text")).put("revision", reply.optString("revision"))
                                .put("truncated", reply.optBoolean("truncated")).put("notice", if (reply.optBoolean("saved")) "saved" else "")
                            if (reply.optBoolean("saved")) fetchPage()
                        }
                        "agents" -> {
                            boardAsks.remove(reply.optString("requestId"))?.let { toast(it) }
                            endingAsks.remove(reply.optString("requestId"))?.let { gone ->
                                val shown = terminal ?: Terminals.last(context)
                                if (shown != null && (shown.host == gone.host && shown.terminal == gone.terminal || shown.link.isNotEmpty() && shown.link == gone.link)) putTerminalAway()
                            }
                            agents = reply.optJSONObject("agents"); agentsCurrent = true
                            agents?.let { FloorNotice.update(context, it) }
                            agentsRevision = reply.optString("revision")
                            agentsFetchedAt = System.currentTimeMillis()
                            val current = ticket
                            if (current != null && cachedAgentsSnapshot != null && ReadCache.keep(context, current, "agents", cachedAgentsSnapshot, agentsRevision)) {
                                AgendaWidget.updateQuota(context)
                            }
                            agentsFetching = false
                            if (pending.has("seen")) changePending { it.remove("seen") }
                            settlePending()
                            settleMoves()
                        }
                        "reply" -> notice = reply.optString("text")
                        "error" -> suggestAsks.remove(reply.optString("requestId"))?.invoke(reply) ?: run {
                            val reqId = reply.optString("requestId")
                            val bufferAsk = if (reqId.isNotEmpty()) buffersAsks.remove(reqId) else null
                            if (bufferAsk != null) {
                                if (bufferAsk.first) notice = "Emacs: " + reply.optString("message")
                            } else if (reqId.isNotEmpty() && reqId == editPendingId) {
                                editPendingId = ""
                                notice = "Emacs: " + reply.optString("message")
                            } else if (reqId.isNotEmpty() && reqId == startPendingId) {
                                startPendingId = ""
                                startBusy = false
                                startNotice = reply.optString("message")
                            } else if (reqId.isNotEmpty() && reqId == findPendingId) {
                                findPendingId = ""
                                notice = reply.optString("message").ifEmpty { "find failed" }
                            } else if (reqId.isNotEmpty() && reqId == archivedPendingId) {
                                archivedPendingId = ""
                                archived = JSONArray()
                                notice = "Archive: " + reply.optString("message")
                            } else if (reqId.isNotEmpty() && boardAsks.containsKey(reqId)) {
                                val did = boardAsks.remove(reqId) ?: ""
                                endingAsks.remove(reqId)
                                toast(reply.optString("message").ifEmpty { "Not ${did.lowercase()}" })
                            } else if (reqId.isNotEmpty() && answerAsks.remove(reqId) != null) {
                                notice = reply.optString("message").ifEmpty { "not answered" }
                            } else if (reqId.isNotEmpty() && watchAsks.containsKey(reqId)) {
                                watchAsks.remove(reqId)?.let { watchHeld.remove(it) }
                                toast(reply.optString("message").ifEmpty { "watch failed" })
                            } else if (reqId.isNotEmpty() && restoreAsks.remove(reqId)) {
                                notice = "Emacs: " + reply.optString("message")
                            } else if (reqId.isNotEmpty() && reqId == identityPendingId) {
                                identityPendingId = ""
                                identity = JSONObject(identity.toString()).put("busy", false).put("notice", reply.optString("message"))
                            } else if (reqId.isNotEmpty() && reqId == clankerPendingId) {
                                clankerPendingId = ""
                                clankerDeleting = false
                                clankerBusy = false
                                clankerNotice = reply.optString("message")
                            } else if (reqId.isNotEmpty() && reqId == createPendingId) {
                                createPendingId = ""
                                createBusy = false
                                createNotice = reply.optString("message").ifEmpty { "could not create task" }
                            } else if (reqId.isNotEmpty() && reqId in threadAsks) {
                                threadAnswered(reqId, JSONObject().put("error", reply.optString("message").ifEmpty { "not read" }))
                            } else if (reqId.isNotEmpty() && reqId in sayAsks) {
                                sayAsks.remove(reqId)?.second?.invoke(false, reply.optString("message").ifEmpty { "not sent" })
                            } else if (reqId.isNotEmpty() && reqId in documentAsks) {
                                documentAnswered(reqId, JSONObject().put("error", reply.optString("message")))
                            } else if (reqId.isNotEmpty() && activityAsks.remove(reqId) != null) {
                                // Asked every two seconds while a session shows: the next ask tells, not a notice.
                            } else if (reqId.isNotEmpty() && reqId in headingRequests) {
                                headingAnswered(reqId, JSONObject().put("error", reply.optString("message")))
                            } else {
                                val key = pendingById(reqId)
                                if (reqId.isNotEmpty() && key.isNotEmpty()) {
                                    changePending { it.remove(key) }
                                    notice(key, reply.optString("message"))
                                    onEdited?.invoke(key, key, true)
                                } else notice = reply.optString("message")
                            }
                        }
                    }
                }
            }

            override fun onClosing(webSocket: WebSocket, code: Int, reason: String) {
                webSocket.close(code, null)
                ended(webSocket, code, reason)
            }

            override fun onClosed(webSocket: WebSocket, code: Int, reason: String) = ended(webSocket, code, reason)

            override fun onFailure(webSocket: WebSocket, t: Throwable, response: Response?) = ended(webSocket, null, t.message ?: t.toString())

            private fun ended(webSocket: WebSocket, code: Int?, reason: String) {
                main.post {
                    if (webSocket !== socket) return@post
                    Log.i(TAG, "link ended: ${code ?: "failure"} $reason")
                    speech.reset()
                    socket = null
                    taking = emptyMap()
                    commands.ended()
                    // A close code, failed upgrade, timeout or restart does not establish revocation.
                    if (ticket != ReadCache.stamp(context)) {
                        boundaryChanged()
                        return@post
                    }
                    val wasLinked = status is LinkStatus.Linked
                    checking = false
                    status = LinkStatus.Offline(reason); agentsCurrent = false
                    if (wasLinked) {
                        daysRequest = ""
                        dayRequest = ""
                        clearSearch()
                        attachedPath = null
                        mediaPath = null
                        evidencePath = null
                        avatarPath = null
                        resetPending()
                        ReadCache.flush(context)
                        restore()
                    }
                    if (active) main.postDelayed({ if (active) connect() }, 2000)
                }
            }
        })
        val attempt = socket
        main.postDelayed({ if (socket === attempt && status !is LinkStatus.Linked) attempt?.cancel() }, 15_000)
    }

    private fun resetPending() {
        val unanswered = editKeys().filter { pending.optJSONObject(it)?.optBoolean("done") == false }
        if (unanswered.isNotEmpty()) notice(unanswered.first(), "The connection dropped; this is what the board says")
        pending = JSONObject()
        if (clankerPendingId.isNotEmpty()) {
            clankerPendingId = ""
            clankerDeleting = false
            clankerBusy = false
            clankerNotice = "The connection dropped"
        }
        if (createPendingId.isNotEmpty()) {
            createPendingId = ""
            createBusy = false
            createNotice = "The connection dropped"
        }
        endingAsks.keys.forEach { boardAsks.remove(it) }
        endingAsks.clear()
        if (startPendingId.isNotEmpty()) {
            startPendingId = ""
            startBusy = false
            startNotice = "The connection dropped; look at the floor before starting it again"
        }
        if (identityPendingId.isNotEmpty()) {
            identityPendingId = ""
            identity = JSONObject(identity.toString()).put("busy", false).put("notice", "The connection dropped")
        }
        agentsFetching = false
    }
}

internal fun Context.hasInternetRoute(): Boolean = runCatching {
    val cm = getSystemService(android.net.ConnectivityManager::class.java)
    val net = cm?.activeNetwork
    net != null && cm.getNetworkCapabilities(net)?.hasCapability(android.net.NetworkCapabilities.NET_CAPABILITY_INTERNET) == true
}.getOrDefault(false)
