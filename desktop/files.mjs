// The files looked at lately (src/taskbar.ts keeps them, for every device), as the open page lists them, and the names
// the daemon and a file's own window know a previewed file by.
import { mediaUrl } from "./board.mjs";

function decoded(words) {
	try {
		return decodeURIComponent(words);
	} catch (e) {
		return words;
	}
}

/** What a preview's ITEM is to the daemon, { kind: "media" | "evidence", key, … }, or null for one it does not serve. */
export function fileRef(item) {
	if (!item || item.terminalKey) return null;
	const url = String(item.url ?? ""), kind = String(item.kind ?? "picture"), name = String(item.name ?? "");
	const cited = /\/evidence\/[^/]+\/(\d{1,9})\/([^/?#]+)/.exec(url);
	if (kind === "evidence" && cited) {
		const path = decoded(cited[2]), line = Number(cited[1]);
		return { kind: "evidence", key: "evidence:" + line + ":" + path, line, path, name: name || "Recall" };
	}
	const on = /\/media\/[^/]+\/([\w.-]{1,64})\/([^/?#]+)/.exec(url);
	if (on) {
		const path = decoded(on[2]);
		return { kind: "media", key: "media:" + on[1] + ":" + path, mediaKind: kind, host: on[1], path, name: name || path.slice(path.lastIndexOf("/") + 1) };
	}
	const sent = /\/attached\/[^/]+\/(\d+(?:\/file)?\/\d+)/.exec(url);
	return sent ? { kind: "media", key: "media:att:" + sent[1], mediaKind: kind, path: sent[1], name: name || sent[1] } : null;
}

/** The name ITEM's own window goes by. */
export function fileKey(item) {
	return item?.terminalKey ? "terminal:" + item.terminalKey : fileRef(item)?.key ?? "media:" + (item?.url || item?.name || "");
}

/** FILE, one of the daemon's, as the preview opens it from the roots of the media and attachment routes. */
export function fileItem(file, media, attached) {
	return { kind: file.kind, url: file.host ? mediaUrl(media, file.host, file.path) : attached ? attached + file.path : "", name: file.name, from: file.from ?? "" };
}

/** Those of FILES whose name, or the task or page they came from, has every one of WORDS. */
export function matchingFiles(files, words) {
	const wanted = String(words ?? "").trim().toLowerCase().split(/\s+/).filter(Boolean);
	return Array.from(files ?? []).filter((f) => wanted.every((w) => (f.name + " " + (f.from ?? "")).toLowerCase().includes(w)));
}

// By name here: Qt's dates do not take a locale's options.
const WEEKDAYS = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];

/** The day a file looked at AT is listed under. */
export function seenDay(at, now) {
	const day = (ms) => new Date(ms).setHours(0, 0, 0, 0), days = Math.round((day(now) - day(at)) / 86_400_000);
	return days <= 0 ? "today" : days === 1 ? "yesterday" : WEEKDAYS[new Date(at).getDay()];
}

/** The mark in place of a picture for a file of KIND. */
export const FILE_MARKS = { picture: "▣", pdf: "P", video: "▶", audio: "♪", text: "≡", html: "≡" };
