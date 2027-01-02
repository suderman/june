// Client/daemon protocol: one JSON object per line over a Unix socket, or per text frame over the WebSocket (remote.ts). After `attach` the daemon sends the folded view:
// a reset with every item, then the changes to it (see "Attaching to the folded view" in docs/architecture.org).
import type { ArchivedTask } from "./archived.ts";
import type { DocumentRead } from "./document.ts";
import type { Source } from "../shared/sources.ts";
import type { Act } from "./tools/phone.ts";
import type { Agenda, Agents } from "./board.ts";
import type { TaskCreate, TaskEdit } from "./board-edit.ts";
import type { ClankerEdit } from "./clankers.ts";
import type { JunePage } from "./june-page.ts";
import type { TaskbarEdit, TaskbarState } from "./taskbar.ts";
import type { Activity, ThreadItem } from "./thread.ts";
import { WebSocket } from "ws";
import { connect, type Socket } from "node:net";
import type { ImageContent } from "@earendil-works/pi-ai";
import type { EntryRecord } from "@earendil-works/pi-durable";
import type { FileAttachment } from "./inbox.ts";
import type { OrgCaller, OrgRequest } from "./org-authority.ts";
import type { RadioItem } from "./radio.ts";
import type { TimelineItem } from "./timeline.ts";
import type { Change, Offer, ViewItem, ViewState } from "./transcript.ts";
import type { Written } from "./written.ts";

/**
 * June's clients, in three letters: one-shot commands, the terminal client in any emulator, the desktop client, the
 * Android app, the Telegram bridge, and the web client. Stored aliases (`kitty` -> `tui`, `apk` -> `app`,
 * `telegram` -> `tgm`) are normalized on read and submit.
 */
export { SOURCES, type Source } from "../shared/sources.ts";

/** Terminal commands. All except /reload are also Telegram's. */
export const COMMANDS = [
	{ name: "new", description: "Start a fresh context (history is kept)" },
	{ name: "stop", description: "Stop the current run; queued messages continue" },
	{ name: "compact", description: "Compact the context, optionally with instructions" },
	{ name: "status", description: "Model, context, spend and queue" },
	{ name: "reload", description: "Reload prompt files and skills; keep the chat" },
	{ name: "help", description: "What this bot does" },
] as const;

/** `/name args` when `text` is one of the commands; undefined for ordinary text. */
export function parseCommand(text: string): { name: string; args: string } | undefined {
	const match = /^\/([a-z]+)(?:@\S+)?(?:\s+([\s\S]*))?$/.exec(text.trim());
	if (match === null || !COMMANDS.some((c) => c.name === match[1])) return undefined;
	return { name: match[1]!, args: (match[2] ?? "").trim() };
}

export type Request =
	| { op: "speech"; requestId: string; mode: "quiet" | "manual" | "auto" | "all" | "pause" | "resume" | "ended" | "own"; item?: string; restore?: boolean; ticket?: string; /** Send the words to speak on this device, not kit's audio. */ local?: boolean; /** With `item` and `cast`: ITEM is none of June's but these words, an agent's reply on its task or terminal, read in its clanker's voice. CLANKER is its slug. */ read?: { text: string; harness: string; clanker?: string }; /** ITEM arrived while the app was closed: MODE decides whether it is filtered, and nothing else is listened for. */ arrived?: boolean; /** False leaves patter out of automatic speech. Play still reads it. */ patter?: boolean; /** With `local`: this device can speak as someone other than June, so clankers read their own reports. */ cast?: boolean; /** With `local`: these lines in order, in place of ITEM, "ID#N" for one part of a reply in several. The acknowledgement has those that can be `said`, and each text the `next` one, to be made in time. */ items?: string[]; /** This listener asks for what arrives itself, with ITEMS and `arrived`; nothing is read to it unasked. */ own?: boolean }
	/** The phone app's screen closed (or came back) while she speaks there: she finishes, and new replies are notified again. */
	| { op: "away"; requestId: string; away: boolean }
	/**
	 * June's voice (src/voice.ts). `get` answers with the chosen one, and with every later change on this connection; a
	 * device that speaks for itself says which it holds in `have` ("" for one set up by hand). `recording` fetches it.
	 * `try` answers with a sample of a new one, `use` chooses it, and `back` returns to the one before. `pcm` is 24 kHz mono s16.
	 *
	 * The user and the clankers have voices too (the `cast` feature, src/cast.ts): `give` sets WHO's, which needs no words,
	 * and `take` takes it away again. `recording` with an `id` fetches one of those.
	 */
	| { op: "voice"; requestId: string; action: "get" | "recording" | "try" | "use" | "back" | "give" | "take"; have?: string; name?: string; words?: string; pcm?: string; who?: string; id?: string }
	| { op: "status"; requestId: string }
	/**
	 * Radio June (src/radio.ts), a programme apart from the chat. `get` answers with what was heard lately, and with
	 * every line as it is heard on this connection. `on` listens here, taking it over from another device where it was,
	 * and ITEM is the line under way here when the connection was lost. The listener says when each line begins with `at`,
	 * CUT when that broke into the one before, may `skip` the story, `pause`, `resume` and turn it `off`,
	 * and with `more` asks to be told more of the story that line ITEM was in (the `radio-more` feature).
	 */
	| { op: "radio"; requestId: string; action: "get" | "on" | "at" | "skip" | "more" | "pause" | "resume" | "off"; item?: string; cut?: boolean; back?: boolean }
	/** `detail` asks for the complete view; it is the connection's until a `detail` request changes it. */
	/** `client: "app"` (or legacy `"apk"`) marks the phone app's own view, so a reply it already shows is not also pushed to the phone. */
	| { op: "attach"; requestId: string; detail?: boolean; client?: string }
	/** Turn the complete view on or off; answered with a reset. */
	| { op: "detail"; requestId: string; on: boolean }
	/** Entries without a view: those since `since` (epoch ms), the newest `limit` of them. */
	| { op: "history"; requestId: string; since?: number; limit?: number }
	/**
	 * The timeline (see "Timeline" in docs/architecture.org): items matching `query`, newest first (oldest first with `oldest`), within `since` and
	 * `until` (epoch ms) and of `kinds`; or with `around`, the items around that entry id, oldest first.
	 */
	| { op: "timeline"; requestId: string; query?: string; since?: number; until?: number; kinds?: string[]; limit?: number; oldest?: boolean; around?: number; before?: number; after?: number }
	/** The days with conversation, for a calendar, and the day it is now. A day starts at June's wake, not midnight. */
	| { op: "days"; requestId: string }
	/**
	 * One past or present day's folded view, fixed, for browsing: the day named by `date` ("YYYY-MM-DD"), or the day of
	 * entry `at`, whose item the reply names so a client can scroll to it.
	 */
	| { op: "day"; requestId: string; date?: string; at?: number; detail?: boolean }
	/** What the user and June said that holds every word (a "quoted phrase" as it is), newest first. */
	| { op: "search"; requestId: string; query: string; limit?: number }
	/** Entry id ranges left out of the timeline, history, and views: Unix socket only. */
	| { op: "hide"; requestId: string; action: "add" | "remove" | "list"; from?: number; to?: number }
	/**
	 * `files` land in June's inbox on the daemon's host (see "Inbox" in docs/architecture.org); `data` is base64. `requestId`
	 * is the client's stable id for the message, kept on every retry; a known one is answered with its submission and
	 * nothing else. `kind: "capture"` is a TODO captured from a widget or the desk, without the old "Add a TODO for me:" prefix,
	 * and its `where` what the desk showed when it was captured (one line, at most 120 characters), a hint for filing it. The
	 * clock fields say when the user wrote it (see written.ts); a daemon whose hello lists "written" reads them.
	 * `imageSources`, sent only to a daemon whose hello lists "image-sources", has one entry per image, in order: the
	 * SHA-1 (40 lowercase hex digits) of the original file the client read before shrinking that picture, or null.
	 * The daemon uses it only for the read-only Immich lookup (src/immich.ts) and never shows it to the model.
	 */
	| { op: "submit"; voice?: boolean; requestId: string; text: string; images?: ImageContent[]; imageSources?: ({ sha1: string } | null)[]; files?: FileAttachment[]; source: Source; whenBusy?: "steer" | "followUp"; wait?: boolean; kind?: "chat" | "capture"; where?: string; writtenAt?: number; writtenZone?: string; age?: number; sendingAt?: number }
	| { op: "command"; requestId: string; name: string; args?: string }
	/** Display-only art changes, conditional on the revision shown by the client. */
	| { op: "retake" | "restore" | "advance"; requestId: string; reply: string; revision: string }
	/** The first frame on the WebSocket, and only there. */
	| { op: "hello"; requestId: string; token: string; protocol: number }
	/**
	 * The agenda and agents boards (see "Agents and projects" in docs/interfaces.org). Asking keeps both fresh for this
	 * connection, whose view state then carries their revisions; ask again when one changes.
	 */
	| { op: "agenda"; requestId: string }
	| { op: "agents"; requestId: string; announcements?: boolean }
	/** Mark tasks' reviews seen, by task key, on every device; answered with the agents board. */
	| { op: "seen"; requestId: string; keys: string[] }
	/** Snooze a task off needs you until UNTIL (a date the task's SCHEDULED takes, such as 2026-12-19 09:00), or wake it
	 * with UNTIL "none"; answered with the agents board. */
	| { op: "snooze"; requestId: string; key: string; until: string }
	/** Settle a resting session: close the terminal of an agent at rest; its saved session stays. Answered with the agents board. */
	| { op: "settle"; requestId: string; host: string; terminal: string; any?: boolean }
	/** A paired phone's UnifiedPush address on the ntfy server, pushed to when the agenda changes (src/push.ts). */
	/** FLOOR: the phone also takes floor pushes (its notification, android FloorNotice.kt); older apps leave it out. */
	/** REPLIES: it is also told the number of a reply it is notified of, to speak it with the app closed. */
	| { op: "push"; requestId: string; endpoint: string; floor?: boolean; replies?: boolean; notices?: boolean }
	/** What the user might say to June now (answers.ts): answers to the messages FLAGS marks, if any, and none of those in NOT. With HOST, to the live session in TERMINAL or the ended SESSION of AGENT (suggest.ts). */
	| { op: "suggest"; requestId: string; host?: string; terminal?: string; agent?: string; session?: string; flags?: { name: string; at: string; text: string }[]; not?: string[] }
	/** Reply ITEM's words for the phone's own notification, with the answers prepared for it, once they are (ntfy.ts, answers.ts). */
	| { op: "notice"; requestId: string; item: string }
	/** The user's edit of a task the boards show, by key (see board-edit.ts); answered with what org-edit printed. */
	| { op: "task"; requestId: string; key: string; edit: TaskEdit }
	/** The user's direct creation of a task heading in an agenda file (see board-edit.ts); answered with its key and refreshed agenda. */
	| { op: "create"; requestId: string; task: TaskCreate }
	/** One task's whole heading by key, for its page (desktop/heading.mjs reads the text); read-only. */
	| { op: "heading"; requestId: string; key: string }
	/** The Org or Markdown document a sheet's LINK names (file:PATH::SEARCH or id:UUID; src/document.ts), read-only. HOST is
	 * where to look first when it is not Org's: the task's host, or the one the document that links it was read on. */
	| { op: "document"; requestId: string; link: string; host?: string }
	/** Tasks whose heading or text holds QUERY, for the desk's search (Org.findTasks); LIMIT is 1 to 100, 30 by default. */
	| { op: "find"; requestId: string; query: string; limit?: number }
	/** The desk's archived tasks, or with SHELF "trash" its trashed ones, newest first (src/archived.ts); LIMIT is 1 to
	 * 200, 50 by default. */
	| { op: "archived"; requestId: string; limit?: number; shelf?: "archive" | "trash" }
	/** The user's restore of an archived or trashed task: HEADING (as `archived` named it) from FILE, back to its file. */
	| { op: "unarchive"; requestId: string; file: string; heading: string }
	/** The watch star on a task's sheet: June follows the task by KEY (it needs an ID), or with ON false stops. */
	| { op: "watch"; requestId: string; key: string; on: boolean }
	/** The user's answer to a blocked session's dialog (src/answer.ts), if it still asks EXPECT, the prompt the floor showed,
	 * and is PROMPT, the id of what it asked (the worker's `ask`). */
	| { op: "answer"; requestId: string; host: string; terminal: string; answer: "allow" | "deny"; expect: string; prompt?: string }
	/**
	 * An agent session's thread (src/thread.ts) for the task sheet: the live session in TERMINAL on HOST, or a past one
	 * its herdr: link names by AGENT and SESSION.
	 */
	| { op: "thread"; requestId: string; host: string; terminal?: string; agent?: string; session?: string }
	/** What the live session in TERMINAL on HOST is doing in its newest turn; asked every couple of seconds while watched. */
	| { op: "activity"; requestId: string; host: string; terminal: string }
	/** The user's words typed into the live agent session in TERMINAL on HOST, which must still run AGENT; FILES go beside
	 * the terminal first, their paths after the words. */
	| { op: "say"; requestId: string; host: string; terminal: string; agent: string; text: string; files?: FileAttachment[]; followUp?: { key: string; session: string } }
	/** June's page (src/june-page.ts): her briefs, promises, followed tasks, schedule and identity files. */
	| { op: "june"; requestId: string }
	/** One identity file by name; with `text`, the user's edit, saved only if the file is still at `revision`. */
	| { op: "identity"; requestId: string; name: string; text?: string; revision?: string }
	/** The user's edit of a clanker (create, update, or destroy one in clankers/). */
	| { op: "roster"; requestId: string; edit: ClankerEdit }
	/** Start a session from the boards (src/start.ts): a CLANKER, or HARNESS on HOST, in DIR; a working clanker is visited. */
	| { op: "deploy"; requestId: string; host?: string; harness?: string; account?: string; clanker?: string; dir?: string }
	/** Open a file: LINK (a task's, as Emacs links name it) in June's terminal Emacs on HOST (default daemon host, src/editor.ts). */
	| { op: "edit"; requestId: string; link: string; host?: string }
	/** The buffers of June's terminal Emacs frame on HOST (src/editor.ts buffers), first showing SWITCH or saving the one on show. */
	| { op: "buffers"; requestId: string; host?: string; switch?: string; save?: boolean; command?: string }
	/** Synced upper-taskbar edit (add, dismiss, reorder, move) or a file looked at (look, forget; src/taskbar.ts). */
	| { op: "taskbar"; requestId: string; edit: TaskbarEdit }
	/** Devices allowed on the WebSocket: Unix socket only. `add` answers with the new token, once. */
	| { op: "device"; requestId: string; action: "add" | "list" | "revoke"; name?: string }
	/** Single-writer Org authority on bot: Unix socket only (remote hosts use /runner or POST /org). */
	| { op: "org"; requestId: string; request: OrgRequest; caller?: Partial<OrgCaller> }
	/** A device's offer to act on itself for June's `phone` tool, until the connection closes: WebSocket only. */
	| { op: "hands"; requestId: string }
	/** A device's answer to an `act`: what it saw or did, or why it could not, and for `capture` the picture it took. */
	| { op: "acted"; requestId: string; ok: boolean; text?: string; image?: { data: string; mimeType: string } };

/**
 * A search result: the entry it is in, when, the day that time belongs to, who said it, and a line around the match;
 * for a user's message sent with its written time, that time, and the client's request id as `ref`.
 */
/**
 * A task the desk's search found: where its heading is, its state, title, tags and the headings above it, the first
 * line under it that holds the words (empty when its title does), its project, and its board key when the agenda has it.
 */
export type FoundTask = { key?: string; file: string; line: number; state?: string; title: string; tags: string[]; outline: string; match: string; project: string };

export type SearchHit = { id: number; at: number; date: string; kind: "user" | "june"; text: string; written?: Written; ref?: string };

/**
 * What this daemon does beyond protocol 1, listed in its hello so a client uses each only when present: `written`
 * (submit's clock fields), `capture` (submit's `kind`), `hidden` (the view state's hidden revision, and resets when it
 * moves), `unauthorized` (an error frame with that code before a 4401 close, only for a refused token or a revocation),
 * `june-page` (the june and identity requests), `heading` (one task's whole heading for its page, and the checkbox edit),
 * `find` (the desk's task search), `archive` (the archive edit, and the archived and unarchive requests), `trash` (the trash edit, and the archived
 * request's trash shelf), `answer` (a blocked session's
 * permission prompt answered from the floor), `image-sources` (submit's `imageSources`), `thread` (the thread and say
 * requests: an agent session's thread on the task sheet, and the user's words typed into it), `activity` (that request:
 * what a live session is doing now), `document` (that request: a linked Org or Markdown file, read on the sheet), `voice`
 * (that request: the recording June speaks with), `cast` (its `give` and `take`: the user's and the clankers' voices, and
 * the speech request's `cast`), `radio` (that request: Radio June), `radio-more` (its `more`), `read` (the speech request's
 * `read`), `suggest` (that request), `suggest-session` (that
 * request for an agent's session), `recent-files` (the taskbar edits `look` and `forget`, and its `files`).
 */
export const FEATURES = ["speech", "written", "capture", "hidden", "unauthorized", "june-page", "heading", "edit", "find", "buffers", "archive", "trash", "answer", "image-sources", "thread", "activity", "document", "settle", "snooze", "editor-hosts", "taskbar", "create", "voice", "away", "cast", "lines", "notice", "radio", "radio-more", "read", "suggest", "suggest-session", "recent-files"] as const;

export type ChosenVoice = { id: string; name: string; at: number; seconds: number };

export type DeviceInfo = { name: string; createdAt: string; connections: number };

export type Status = {
	ok: true;
	pid: number;
	startedAt: string;
	version: string;
	conversation: number;
	model: string;
	thinkingLevel: string;
	busy: boolean;
	/** Briefs running in June's working context in the background. */
	background: number;
	queued: number;
	entries: number;
	/** The database and its write-ahead log, in bytes. */
	databaseBytes?: number;
	tools: string[];
	/** The directory the daemon's code runs from: a checkout or the Nix store. */
	source: string;
	/** The WebSocket listener, when a port is configured; `error` when it could not listen. */
	remote?: { port: number; connections: number; error?: string };
	/** Runner hosts connected over the runner channel (src/runners.ts), with what each supports and how far its run log has come. */
	runners?: { host: string; since: string; capabilities: string[]; version?: string; runLog?: { log?: string; seq: number } }[];
};

export type Reply =
	/**
	 * Radio June's state, and in ITEMS the lines that began since the last reply, oldest first (with `reset`, all that
	 * are kept to show). AT is the newest, and GONE those said again from the beginning. The listener (`mine`) also has NEXT,
	 * all that is ready to be said, which is nobody's history until it is, and as MORE the line it last asked about.
	 */
	| { type: "radio"; requestId?: string; on: boolean; mine: boolean; paused: boolean; device?: string; at?: string; more?: string; reset?: true; items: RadioItem[]; gone?: string[]; next?: RadioItem[]; /** What runs along the top of the picture. */ headlines?: { tag: string; text: string }[]; /** All there was to tell has been told. */ dry?: true }
	| { type: "speech"; requestId?: string; generation: string; state: "ack" | "quiet" | "loading" | "audio" | "text" | "idle" | "unavailable"; item?: string; ticket?: string; pausable?: boolean; pcm?: string; text?: string; /** Not June: the recordings to speak TEXT with, first choice first. */ voices?: string[]; /** TEXT as it is spelled on screen, where it is said from another spelling. */ shown?: string; /** More of the same line follows. */ more?: boolean; /** What will be asked for after TEXT. */ next?: { text: string; voices?: string[] }; /** Those of the lines asked for that will be said. */ said?: string[] }
	/**
	 * `current` is absent until one is chosen here. `devices` are those that speak for themselves, and whether each has it.
	 * `cast` names everyone else with a voice of their own: "user", "clanker" (the default), "harness:NAME" and "clanker:SLUG".
	 */
	| { type: "voice"; requestId?: string; current?: ChosenVoice; previous?: ChosenVoice; devices: { name: string; has: boolean }[]; cast?: Record<string, ChosenVoice>; id?: string; pcm?: string; sample?: string }
	| { type: "status"; requestId: string; status: Status }
	/** The whole view, at attach and whenever the daemon starts it over; `earlier` says older entries are not in it. */
	| { type: "view"; requestId?: string; reset: true; items: ViewItem[]; state: ViewState; earlier: boolean }
	| { type: "view"; changes: Change[]; state?: ViewState }
	/** `earlier` says older entries were left out. */
	| { type: "history"; requestId: string; entries: EntryRecord[]; earlier: boolean }
	/** `more` says the limit or window left items out. */
	| { type: "timeline"; requestId: string; items: TimelineItem[]; more: boolean }
	| { type: "days"; requestId: string; days: { date: string; count: number }[]; today: string }
	/** `at` is the id of the item for the entry asked about; `today` says the day is the one the live view shows. */
	| { type: "day"; requestId: string; date: string; items: ViewItem[]; at?: string; today: boolean }
	/** `more` says the limit left older hits out. */
	| { type: "search"; requestId: string; hits: SearchHit[]; more: boolean }
	| { type: "hidden"; requestId: string; ranges: [number, number][] }
	| { type: "agenda"; requestId: string; revision: string; agenda: Agenda }
	| { type: "agents"; requestId: string; revision: string; agents: Agents; announcements?: Announcement[] }
	/** An edit made: what org-edit printed, and the task's key afterwards, with `from` when a rename or a new ID changed
	 * it; `warning` when a reply was saved but did not go on to resume or close the task. */
	| { type: "task"; requestId: string; key: string; from?: string; text: string; warning?: string }
	/** A task created by hand: its new key and the refreshed agenda holding it. */
	| { type: "create"; requestId: string; key: string; id: string; file: string; title: string; state: string; written: boolean; revision: string; agenda: Agenda }
	/** The heading's text and revision; `stale` when it no longer matches the revision the boards last read. `dir` is
	 * its Org file's folder, from ~ where it can be, which the heading's relative file: links start from. */
	| { type: "heading"; requestId: string; key: string; line: number; revision: string; text: string; dir: string; stale?: true }
	/** The document (DocumentRead), the host it was read on, `edit`, the link that opens it in the Editor (its own
	 * host's copy; "" when it has none), and `task`, a link to the boards' task when the heading read is one. */
	| ({ type: "document"; requestId: string; link: string; host: string; edit: string; task?: string } & DocumentRead)
	/** `more` says the limit left some out. */
	| { type: "find"; requestId: string; query: string; results: FoundTask[]; more: boolean }
	/** Archived tasks, each with its project's title where the boards know its file. */
	| { type: "archived"; requestId: string; shelf?: "archive" | "trash"; tasks: (ArchivedTask & { project: string })[] }
	/** A restore made: what org-edit printed. */
	| { type: "unarchive"; requestId: string; file: string; heading: string; text: string }
	/** June follows the task now, or no longer; the view state's follows catch up at once. */
	| { type: "watch"; requestId: string; key: string; on: boolean }
	/** The answer's keys pressed. */
	| { type: "answer"; requestId: string; host: string; terminal: string; answer: "allow" | "deny" }
	/** A session's thread: SESSION as its file names it, its items oldest first, and whether earlier turns were left out. */
	| { type: "thread"; requestId: string; host: string; terminal?: string; agent: string; session?: string; items: ThreadItem[]; earlier: boolean; missing?: "file" | "words" }
	| ({ type: "activity"; requestId: string; host: string; terminal: string; status: string } & Activity)
	/** The user's words typed into the session. */
	| { type: "say"; requestId: string; host: string; terminal: string }
	| { type: "june"; requestId: string; page: JunePage }
	/** A file's text (its end, with `truncated`, when long) and revision; `saved` after an edit. */
	| { type: "identity"; requestId: string; name: string; text: string; revision: string; truncated?: true; saved?: true }
	/** A clanker edit saved in clankers/; `slug` is the saved clanker's slug for saves. */
	| { type: "roster"; requestId: string; slug?: string }
	/** Where a started session runs: its host and terminal, whether it was already running, and whether hc lists it yet. */
	| { type: "deploy"; requestId: string; host: string; terminal: string; existing?: boolean; listed: boolean }
	/** The editor terminal showing the link, for the client to attach to. */
	| { type: "edit"; requestId: string; host: string; terminal: string }
	| { type: "buffers"; requestId: string; host?: string; buffers: { name: string; file: string; modified: boolean; current: boolean }[] }
	| { type: "taskbar"; requestId: string; taskbar: TaskbarState }
	| { type: "push"; requestId: string }
	/** Without `text` when the reply is gone or already went to ntfy: nothing to show. */
	| { type: "suggest"; requestId: string; answers: Offer[] }
	| { type: "notice"; requestId: string; item: string; text?: string; at?: number; answers?: Offer[] }
	| { type: "accepted"; requestId: string; submissionId: number }
	| { type: "settled"; requestId: string; status: "done" | "unanswered"; text?: string; reason?: string }
	| { type: "reply"; requestId: string; text: string }
	/** `code: "unauthorized"` comes only before a 4401 close for a token the device file refused, or a revocation. */
	| { type: "error"; requestId?: string; message: string; code?: "unauthorized" }
	/** `avatar` is this device's path to the user's avatar set on the same host, when the daemon serves one; `attached`, to the pictures and files the user's messages brought (`<message id>/<n>`, `<message id>/file/<n>`). */
	| { type: "hello"; requestId: string; device: string; protocol: number; avatar?: string; attached?: string; media?: string; evidence?: string; features?: string[] }
	/** `token` after add; `closed` after revoke, the connections it closed. */
	| { type: "devices"; requestId: string; devices: DeviceInfo[]; token?: string; closed?: number }
	| { type: "org"; requestId: string; result: unknown }
	/** One action for a device that offered its hands; answered with `acted` and the same requestId. */
	| ({ type: "act"; requestId: string } & Act);

/** Split a stream into JSON lines; malformed lines go to `onBad`. */
export function readLines(socket: Socket, onMessage: (value: unknown) => void, onBad?: (line: string) => void): void {
	let buffer = "";
	socket.setEncoding("utf8");
	socket.on("data", (chunk: string) => {
		buffer += chunk;
		let newline: number;
		while ((newline = buffer.indexOf("\n")) >= 0) {
			const line = buffer.slice(0, newline);
			buffer = buffer.slice(newline + 1);
			if (line.trim() === "") continue;
			try {
				onMessage(JSON.parse(line));
			} catch {
				onBad?.(line);
			}
		}
	});
}

export function writeLine(socket: Socket, value: unknown): void {
	if (!socket.destroyed) socket.write(`${JSON.stringify(value)}\n`);
}

export class DaemonUnavailable extends Error {
	constructor(socketPath: string, cause: unknown) {
		super(`June is not running (no daemon at ${socketPath}): ${(cause as Error).message}`);
		this.name = "DaemonUnavailable";
	}
}

/** Requests with the same ID on this connection share one send and the first non-settled reply. */
export class Client {
	readonly #socket: Socket | WebSocket;
	readonly #pending = new Map<string, ((reply?: Reply) => void)[]>();
	readonly #listeners = new Set<(reply: Reply) => void>();
	readonly closed: Promise<void>;

	private constructor(socket: Socket | WebSocket) {
		this.#socket = socket;
		const receive = (value: unknown) => {
			const reply = value as Reply;
			const id = "requestId" in reply ? reply.requestId : undefined;
			if (id !== undefined && reply.type !== "settled") {
				const waiting = this.#pending.get(id);
				this.#pending.delete(id);
				for (const finish of waiting ?? []) finish(reply);
			}
			for (const listener of this.#listeners) listener(reply);
		};
		if (socket instanceof WebSocket) socket.on("message", (data) => {
			try { receive(JSON.parse(data.toString())); } catch { socket.terminate(); }
		});
		else readLines(socket, receive);
		// One close handler for the connection. A callback on closed per request would
		// retain every completed request until the TUI or Telegram disconnected.
		this.closed = new Promise((resolve) => {
			const closed = () => {
				resolve();
				for (const waiting of this.#pending.values()) for (const finish of waiting) finish();
				this.#pending.clear();
				this.#listeners.clear();
			};
			(socket as import("node:events").EventEmitter).once("close", closed);
		});
	}

	static async paired(url: string, token: string): Promise<Client> {
		if (new URL(url).protocol !== "wss:") throw new Error("Voice requires a secure connection");
		const socket = new WebSocket(url, { handshakeTimeout: 10000 });
		const timer = setTimeout(() => socket.terminate(), 15000);
		try {
			await new Promise<void>((resolve, reject) => {
				socket.once("error", reject);
				socket.once("open", resolve);
			});
			const client = new Client(socket);
			socket.send(JSON.stringify({ op: "hello", requestId: "listen", protocol: 1, token }));
			await new Promise<void>((resolve, reject) => {
				socket.once("close", () => reject(new Error("Pairing failed")));
				const off = client.on(reply => {
					off();
					if (reply.type === "hello") resolve();
					else reject(new Error("Pairing failed"));
				});
			});
			return client;
		} catch (error) {
			socket.terminate();
			throw error;
		} finally { clearTimeout(timer); }
	}

	static open(socketPath: string, timeoutMs = 3000): Promise<Client> {
		return new Promise((resolve, reject) => {
			const socket = connect(socketPath);
			const timer = setTimeout(() => socket.destroy(new Error("connection timed out")), timeoutMs);
			socket.once("connect", () => {
				clearTimeout(timer);
				resolve(new Client(socket));
			});
			socket.once("error", (error) => {
				clearTimeout(timer);
				reject(new DaemonUnavailable(socketPath, error));
			});
		});
	}

	on(listener: (reply: Reply) => void): () => void {
		this.#listeners.add(listener);
		return () => this.#listeners.delete(listener);
	}

	request(request: Request): Promise<Reply> {
		return new Promise((resolve, reject) => {
			const finish = (reply?: Reply) => reply ? resolve(reply) : reject(new Error("June closed the connection"));
			if (this.#socket instanceof WebSocket ? this.#socket.readyState !== WebSocket.OPEN : !this.#socket.writable) return finish();
			const waiting = this.#pending.get(request.requestId);
			if (waiting) {
				waiting.push(finish);
				return;
			}
			if (this.#socket instanceof WebSocket) this.#socket.send(JSON.stringify(request));
			else writeLine(this.#socket, request);
			this.#pending.set(request.requestId, [finish]);
		});
	}

	close(): void {
		if (this.#socket instanceof WebSocket) this.#socket.close();
		else this.#socket.end();
	}
}

/** A short-lived indication only. The phone supplies fixed words and never reads a task or a prompt aloud. */
export type Announcement = { id: string; kind: "blocked" | "asks" | "review"; at: number };
