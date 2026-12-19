// Pictures and files the user attaches on the desktop, as the phone's Outbox.kt does: what they paste (a screenshot, or
// files copied in a file manager), drop, or pick. QML reads neither the Wayland clipboard's pictures nor binary files,
// so attach.sh does (wl-paste, file, ImageMagick, base64, all on the desktop's PATH) and prints one line per thing; this
// module reads those lines and holds them to the daemon's limits (src/images.ts, src/inbox.ts), so nothing it would
// refuse is sent. Pictures shrink to at most 2000 px as JPEG, the most the model sees, under the daemon's 4.5 MiB.

export const MAX_PICTURES = 10;
export const MAX_FILES = 10;
export const MAX_FILE_BYTES = 20 * 1024 * 1024;
export const MAX_PICTURE_BASE64 = 4.5 * 1024 * 1024;
export const MAX_BASE64 = 30 * 1024 * 1024;

/** The command that reads `paths` into lines for `parse`; `script` is attach.sh's path. */
export function readCommand(script, paths) {
	return ["bash", script, "read", ...paths];
}

/** The command that reads the clipboard into lines for `parse`, or exits 1 for words to paste. */
export function pasteCommand(script) {
	return ["bash", script, "paste"];
}

/** A picture's original checksum as kept and sent (submit's `imageSources`): 40 lowercase hex digits, else "". */
export function sha1Of(value) {
	return typeof value === "string" && /^[0-9a-f]{40}$/.test(value) ? value : "";
}

/**
 * The lines a command printed, as attachments ({ kind, name, mimeType, size, data }, and `sha1` for a picture read from
 * its original file) and refusals in words.
 */
export function parse(output) {
	const items = [];
	const refused = [];
	for (const line of String(output).split("\n")) {
		const [kind, ...rest] = line.split("\t");
		if (kind === "picture" || kind === "file") {
			const [name, mimeType, size, data, source] = rest;
			const sha1 = kind === "picture" ? sha1Of(source) : "";
			const item = { kind, name, mimeType, size: Number(size) || Math.floor((data ? data.length * 3 : 0) / 4), data };
			if (sha1) item.sha1 = sha1;
			if (data) items.push(item);
		} else if (kind === "big") refused.push(`${rest[0]}: over 20 MiB`);
		else if (kind === "gone") refused.push(`${rest[0]}: not found`);
	}
	return { items, refused };
}

/** `adding` let into `outbox` within the daemon's limits: the new outbox, and why any were left out. */
export function admit(outbox, adding) {
	const next = outbox.slice();
	const refused = [];
	const count = (kind) => next.filter((a) => a.kind === kind).length;
	const base64 = () => next.reduce((sum, a) => sum + a.data.length, 0);
	for (const item of adding) {
		if (item.kind === "picture" && count("picture") >= MAX_PICTURES) refused.push(`${item.name}: at most ${MAX_PICTURES} pictures a message`);
		else if (item.kind === "file" && count("file") >= MAX_FILES) refused.push(`${item.name}: at most ${MAX_FILES} files a message`);
		else if (item.kind === "picture" && item.data.length > MAX_PICTURE_BASE64) refused.push(`${item.name}: too large a picture even shrunk`);
		else if (base64() + item.data.length > MAX_BASE64) refused.push(`${item.name}: one message carries at most 30 MiB of attachments`);
		else next.push(item);
	}
	return { outbox: next, refused };
}

/** The submit's `images` and `files` for what the outbox holds. */
export function payload(outbox) {
	return {
		images: outbox.filter((a) => a.kind === "picture").map((a) => ({ type: "image", data: a.data, mimeType: a.mimeType })),
		files: outbox.filter((a) => a.kind === "file").map((a) => ({ name: a.name, mimeType: a.mimeType || "application/octet-stream", data: a.data })),
	};
}

/** The most files one task reply carries: org-edit takes ten, pictures and files together. */
export const MAX_REPLY_FILES = 10;

/** `adding` let into a task reply's `files`, within `admit`'s limits and ten together: the files, and why any were left out. */
export function admitReply(files, adding) {
	const { outbox, refused } = admit(files, adding);
	const over = outbox.slice(MAX_REPLY_FILES).map((a) => `${a.name}: at most ${MAX_REPLY_FILES} files a reply`);
	return { outbox: outbox.slice(0, MAX_REPLY_FILES), refused: refused.concat(over) };
}

/**
 * What a reply with COUNT files says while it has more than one reply carries, as a refused reply put back with a newer
 * draft's files can: how many to remove before it can go. Empty when it can go (TaskSheet.kt tooManyFiles on the phone).
 */
export function tooManyReplyFiles(count) {
	const over = count - MAX_REPLY_FILES;
	return over <= 0 ? "" : `${count} files: remove ${over} to send, at most ${MAX_REPLY_FILES} a reply`;
}

/** A task reply's files as board-edit takes them (src/board-edit.ts): name, type and base64, pictures as their JPEG. */
export function replyPayload(files) {
	return files.map((a) => ({ name: a.name, mimeType: a.mimeType || "application/octet-stream", data: a.data }));
}
