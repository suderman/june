// Media a task or a session names (Jon, 2026-12-14: a picture, a video, a recording or a PDF linked from Org or written
// in a reply should preview on the sheet, wherever it was made). The clients ask the daemon's listener for
// /media/<key>/<host>/<path> (src/remote.ts); the daemon reads a file on its own host, or asks the runner on HOST for it
// (read-media, src/runner-link.ts), which checks it again against its own home. Only media types are served, and only
// from the folders that hold Org, June's runtime work, checkouts, the user's media and the temporary folder agents build
// results in; nothing else on a host can be read this way.
import { readFileSync, realpathSync, statSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { basename, extname, isAbsolute, join, normalize, sep } from "node:path";

/** The media types served, by extension. */
export const MEDIA_TYPES: Readonly<Record<string, string>> = {
	".png": "image/png",
	".jpg": "image/jpeg",
	".jpeg": "image/jpeg",
	".gif": "image/gif",
	".webp": "image/webp",
	".svg": "image/svg+xml",
	".mp4": "video/mp4",
	".m4v": "video/mp4",
	".webm": "video/webm",
	".mov": "video/quicktime",
	".mkv": "video/x-matroska",
	".mp3": "audio/mpeg",
	".m4a": "audio/mp4",
	".ogg": "audio/ogg",
	".opus": "audio/ogg",
	".wav": "audio/wav",
	".flac": "audio/flac",
	".pdf": "application/pdf",
};

/** The folders under the home folder media may come from; the temporary folder is one too. */
export const MEDIA_ROOTS: readonly string[] = ["org", ".local/state/org-work", "src", "Pictures", "Videos", "Music", "media", "Downloads"];

/** The largest file a runner sends over its channel (base64 adds a third; the channel takes 32 MiB). */
export const REMOTE_MEDIA_MAX = 20 * 1024 * 1024;

export type MediaFile = { file: string; name: string; mimeType: string; size: number };

/** The media file PATH names under HOME's media folders (servedFile). */
export function mediaFile(path: string, home: string = homedir(), tmp: string = tmpdir()): MediaFile | undefined {
	return servedFile(path, MEDIA_TYPES, MEDIA_ROOTS, home, tmp);
}

/**
 * The file PATH names, absolute or ~/: one of TYPES, a regular file that resolves (links followed) inside one of HOME's
 * ROOTS or TMP. Undefined for anything else, a missing file included.
 */
export function servedFile(path: string, types: Readonly<Record<string, string>>, roots: readonly string[], home: string, tmp: string): MediaFile | undefined {
	if (typeof path !== "string" || path.length === 0 || path.length > 4096 || path.includes("\0")) return undefined;
	const expanded = path.startsWith("~/") ? join(home, path.slice(2)) : path;
	if (!isAbsolute(expanded)) return undefined;
	const mimeType = types[extname(expanded).toLowerCase()];
	if (mimeType === undefined) return undefined;
	let file: string;
	let size: number;
	try {
		file = realpathSync(normalize(expanded));
		const stat = statSync(file);
		if (!stat.isFile()) return undefined;
		size = stat.size;
	} catch {
		return undefined;
	}
	// The resolved file's own type too: a link named .png to something else is refused.
	if (types[extname(file).toLowerCase()] !== mimeType) return undefined;
	const inside = [...roots.map((root) => join(home, root)), tmp].some((root) => {
		try {
			const base = realpathSync(root);
			return file.startsWith(base + sep);
		} catch {
			return false;
		}
	});
	return inside ? { file, name: basename(file), mimeType, size } : undefined;
}

/** A runner's answer to read-media: the file's bytes, or why not. */
export type MediaRead = { name: string; mimeType: string; size: number; data: string };

/** The runner's side of read-media: REQUEST names one path, checked as mediaFile checks it, up to REMOTE_MEDIA_MAX. */
export function readMedia(request: Record<string, unknown>, home: string = homedir(), tmp: string = tmpdir()): MediaRead {
	for (const key of Object.keys(request)) if (key !== "path") throw new Error(`read-media takes no field ${key}`);
	const found = mediaFile(String(request.path ?? ""), home, tmp);
	if (found === undefined) throw new Error("no such media file here");
	if (found.size > REMOTE_MEDIA_MAX) throw new Error(`too large to send (${Math.round(found.size / 1024 / 1024)} MB); open it on its host`);
	return { name: found.name, mimeType: found.mimeType, size: found.size, data: readFileSync(found.file).toString("base64") };
}
