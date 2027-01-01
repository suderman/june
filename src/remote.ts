// The WebSocket listener for graphical clients: the socket's JSON objects, one per text frame, on 127.0.0.1 only, behind
// Traefik as wss://june.kit/. The first frame must be a hello with a device token (see "Client protocol for graphical
// clients" in docs/architecture.org). The same port serves the user's avatar set, and the pictures their messages brought, over HTTP under paths the hello gives
// each device, so a client loads June's art from the daemon rather than a synced folder.
import { randomBytes } from "node:crypto";
import { createReadStream, readFileSync, realpathSync, statSync } from "node:fs";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { extname, sep } from "node:path";
import { WebSocket, WebSocketServer } from "ws";
import type { Devices } from "./devices.ts";
import { highlight } from "./highlight.ts";
import { PAGE_HEADERS, pageOf } from "./page.ts";
import { pdfPage, pdfPages } from "./inbox.ts";
import { OrgEditError } from "./org-worker.ts";
import { FEATURES, type Reply } from "./protocol.ts";
import type { RunnerConnection, RunnerSocket } from "./runners.ts";
import { type TerminalSocket, type TerminalStream, TOO_MANY } from "./terminal.ts";
import type { Logger } from "./runtime.ts";

export const PROTOCOL = 1;
/**
 * A wrong, revoked, or missing token, or no hello: the client stops reconnecting and asks to be paired. Only a token the
 * device file refused, or a revocation, also sends an `unauthorized` error frame first (UNAUTHORIZED_FRAME): the desktop's
 * QtWebSockets exposes no close code, and a client deletes what it cached only on that frame, never on a 4401 alone.
 */
export const UNAUTHORIZED = 4401;
const UNAUTHORIZED_FRAME = (requestId?: string): Reply => ({ type: "error", ...(requestId !== undefined ? { requestId } : {}), code: "unauthorized", message: "This device is not paired with June" });
export const UNSUPPORTED = 4400;

/** What a connection does once it has said hello: the same requests as the Unix socket. */
export type Session = { handle(value: unknown): void; close(): void };

export type RemoteOptions = {
	readonly port: number;
	readonly devices: Devices;
	readonly log: Logger;
	readonly session: (send: (reply: Reply) => void, device: string) => Session;
	/** The user's avatar set, served read-only to paired devices; none without it. */
	readonly avatar?: string;
	/** The `n`th picture the user's message `id` brought, for a client to show with it; none without the callback. */
	readonly attachment?: (id: string, n: number) => Promise<{ data: string; mimeType: string } | undefined>;
	/** A media file a task or session names, on HOST ("any" for wherever it is), as a file on this host to serve
	 * (src/media.ts); none without the callback. */
	readonly media?: (host: string, path: string) => Promise<{ path: string; name: string; mimeType: string } | undefined>;
	/** A Recall export's line (src/evidence.ts), the message June cited among its neighbours, as JSON for a preview; none
	 * without the callback. */
	readonly evidence?: (path: string, line: number) => unknown;
	/** The `n`th file the user's message `id` brought, while June's inbox keeps it; none without the callback. */
	readonly file?: (id: string, n: number) => Promise<{ path: string; name: string; mimeType: string; language?: string } | undefined>;
	/** Every account's quota as the daemon keeps it (accounts.ts sharedQuotas), for a paired device's GET /quota with
	 * its token as a bearer: how worker hosts get quota without reading providers. REFRESH asks for a new read. */
	readonly quota?: (refresh: boolean) => Promise<unknown[]>;
	/** Single-writer Org authority on bot, for a paired host's POST /org with its device token as a bearer. */
	readonly org?: (request: unknown, device: string, caller?: unknown) => Promise<unknown>;
	/** A terminal stream at /terminal (src/terminal.ts), after its hello; none without it. */
	readonly terminal?: (hello: Record<string, unknown>, device: string, socket: TerminalSocket) => TerminalStream;
	/** A runner host's connection at /runner (src/runners.ts), after its hello; undefined when it was refused. None without it. */
	readonly runner?: (hello: Record<string, unknown>, device: string, socket: RunnerSocket) => RunnerConnection | undefined;
	/** Tests shorten these. */
	readonly helloMs?: number;
	readonly pingMs?: number;
	readonly maxBuffered?: number;
};

export type Remote = {
	readonly port: number;
	/** Live connections per device. */
	connections(): Map<string, number>;
	/** Close a device's connections with 4401, after an unauthorized frame; how many there were. */
	revoke(name: string): number;
	close(): Promise<void>;
};

type Entry = { device?: string; terminal?: boolean; runner?: boolean; alive: boolean; shut(code: number, reason: string, frame?: Reply): void };

/** Terminal streams one device may hold at once. */
const MAX_TERMINALS = 4;

const MAX_PAYLOAD = 32 * 1024 * 1024;

/** What the avatar route serves: the manifest, the index of June's moving drawings, the chime and her wordless sounds beside them, and the art; nothing else in the set's directory. */
const TYPES: Record<string, string> = { ".png": "image/png", ".webp": "image/webp", ".svg": "image/svg+xml" };

/** The file an avatar path names inside `root`, with its type; undefined for anything else. */
export function avatarFile(root: string, path: string): { file: string; type: string } | undefined {
	if (!/^[\w.\/-]+$/.test(path) || path.split("/").some((part) => part === "" || part === "." || part === "..")) return undefined;
	const type = path === "manifest.json" || path === "cels/cels.json" ? "application/json" : path === "cels/chime.wav" || /^cels\/voice\/[\w-]+\.wav$/.test(path) ? "audio/wav" : TYPES[extname(path).toLowerCase()];
	if (type === undefined) return undefined;
	let base: string;
	let file: string;
	try {
		base = realpathSync(root);
		file = realpathSync(`${base}/${path}`);
	} catch {
		return undefined;
	}
	// A link inside the set must not lead out of it.
	if (!file.startsWith(base + sep)) return undefined;
	return { file, type };
}

/** Answers with FILE's bytes under HEADERS: all of its SIZE, or the one byte range asked for, so a player can seek. */
function sendFile(request: IncomingMessage, response: ServerResponse, file: string, size: number, headers: Record<string, string>): void {
	const all = { ...headers, "accept-ranges": "bytes" };
	const range = /^bytes=(\d*)-(\d*)$/.exec(String(request.headers.range ?? ""));
	let start = 0;
	let end = size - 1;
	if (range && (range[1] !== "" || range[2] !== "")) {
		start = range[1] === "" ? Math.max(0, size - Number(range[2])) : Number(range[1]);
		end = range[1] !== "" && range[2] !== "" ? Math.min(Number(range[2]), size - 1) : size - 1;
		if (start > end || start >= size) {
			response.writeHead(416, { "content-range": `bytes */${size}` });
			response.end();
			return;
		}
		response.writeHead(206, { ...all, "content-range": `bytes ${start}-${end}/${size}`, "content-length": String(end - start + 1) });
	} else response.writeHead(200, { ...all, "content-length": String(size) });
	if (request.method === "HEAD" || size === 0) {
		response.end();
		return;
	}
	createReadStream(file, { start, end }).on("error", () => response.destroy()).pipe(response);
}

export async function startRemote(options: RemoteOptions): Promise<Remote> {
	const { devices, log } = options;
	const helloMs = options.helloMs ?? 10_000;
	const pingMs = options.pingMs ?? 30_000;
	const maxBuffered = options.maxBuffered ?? 8 * 1024 * 1024;
	// A key per device for the avatar route, made at its first hello and good until the daemon stops or the device is
	// revoked. A path rather than a header, because an image element cannot send one.
	const keys = new Map<string, string>();
	const keyFor = (device: string) => {
		for (const [key, name] of keys) if (name === device) return key;
		const key = randomBytes(18).toString("base64url");
		keys.set(key, device);
		return key;
	};
	const listed = (device: string) => {
		try {
			return devices.list().some((d) => d.name === device);
		} catch {
			return false;
		}
	};
	const http = createServer((request: IncomingMessage, response: ServerResponse) => {
		const notFound = () => {
			response.writeHead(404, { "content-type": "text/plain" });
			response.end("not found\n");
		};
		// Nothing above catches what an answer throws, and an unhandled rejection would end the daemon.
		const failed = (error: Error) => {
			log.warn("remote_answer_failed", { error: error.message.slice(0, 200) });
			if (response.headersSent) response.destroy();
			else notFound();
		};
		const [url, query] = (request.url ?? "").split("?") as [string, string | undefined];
		// The daemon's quota for a paired device, its token as a bearer, so worker hosts never read providers themselves.
		if (url === "/quota" && request.method === "GET" && options.quota !== undefined) {
			const bearer = /^Bearer (.+)$/.exec(String(request.headers.authorization ?? ""))?.[1];
			const device = bearer === undefined ? undefined : devices.verify(bearer);
			if (device === undefined) {
				response.writeHead(401, { "content-type": "text/plain" });
				return response.end("unauthorized\n");
			}
			void options.quota(/(?:^|&)refresh=1(?:&|$)/.test(query ?? "")).then(
				(quotas) => {
					response.writeHead(200, { "content-type": "application/json", "cache-control": "private, no-cache" });
					response.end(JSON.stringify({ quotas }));
				},
				(error) => {
					log.warn("remote_quota_failed", { device, error: (error as Error).message.slice(0, 200) });
					response.writeHead(503, { "content-type": "text/plain" });
					response.end("quota unavailable\n");
				},
			);
			return;
		}
		// Single-writer Org authority on bot for paired hosts (when host.sock is unavailable).
		if (url === "/org" && request.method === "POST" && options.org !== undefined) {
			const bearer = /^Bearer (.+)$/.exec(String(request.headers.authorization ?? ""))?.[1];
			const device = bearer === undefined ? undefined : devices.verify(bearer);
			if (device === undefined) {
				response.writeHead(401, { "content-type": "application/json" });
				return response.end(JSON.stringify({ ok: false, error: "unauthorized" }));
			}
			const chunks: Buffer[] = [];
			let total = 0;
			let aborted = false;
			request.on("data", (chunk: Buffer) => {
				total += chunk.length;
				if (total > 4 * 1024 * 1024) {
					aborted = true;
					response.writeHead(413, { "content-type": "application/json" });
					response.end(JSON.stringify({ ok: false, error: "Org request body too large" }));
					request.destroy();
					return;
				}
				chunks.push(chunk);
			});
			request.on("end", () => {
				if (aborted) return;
				let body: { request?: unknown; caller?: unknown };
				try {
					body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
				} catch {
					response.writeHead(400, { "content-type": "application/json" });
					return response.end(JSON.stringify({ ok: false, error: "invalid JSON body" }));
				}
				void options.org!(body.request, device, body.caller).then(
					(result) => {
						response.writeHead(200, { "content-type": "application/json", "cache-control": "private, no-cache" });
						response.end(JSON.stringify({ ok: true, result }));
					},
					(error) => {
						const message = error instanceof Error ? error.message : String(error);
						const code = error instanceof OrgEditError ? error.exitCode : undefined;
						log.warn("remote_org_failed", { device, error: message.slice(0, 200) });
						response.writeHead(code === 75 ? 503 : 400, { "content-type": "application/json", "cache-control": "private, no-cache" });
						response.end(JSON.stringify({ ok: false, error: message.slice(0, 4000), ...(code !== undefined ? { code } : {}) }));
					},
				);
			});
			return;
		}
		const picture = /^\/attached\/([\w-]+)\/(\d{1,12})\/(\d)$/.exec(url);
		if (picture && (request.method === "GET" || request.method === "HEAD") && options.attachment !== undefined) {
			const owner = keys.get(picture[1]);
			if (owner === undefined || !listed(owner)) return notFound();
			// A message never changes, so a client keeps its picture for good.
			void options.attachment(picture[2]!, Number(picture[3])).then(
				(found) => {
					if (found === undefined) return notFound();
					const bytes = Buffer.from(found.data, "base64");
					response.writeHead(200, { "content-type": found.mimeType, "cache-control": "private, max-age=31536000, immutable", "content-length": String(bytes.length) });
					response.end(request.method === "HEAD" ? undefined : bytes);
				},
			).catch(failed);
			return;
		}
		// Recall evidence June cited: /evidence/<key>/<line>/<path, URI-encoded as one segment>, as JSON (src/evidence.ts).
		const evidence = /^\/evidence\/([\w-]+)\/(\d{1,9})\/([^/]{1,6000})$/.exec(url);
		if (evidence && (request.method === "GET" || request.method === "HEAD") && options.evidence !== undefined) {
			const owner = keys.get(evidence[1]!);
			if (owner === undefined || !listed(owner)) return notFound();
			let path: string;
			try {
				path = decodeURIComponent(evidence[3]!);
			} catch {
				return notFound();
			}
			const found = options.evidence(path, Number(evidence[2]));
			if (found === undefined) return notFound();
			const body = JSON.stringify(found);
			response.writeHead(200, { "content-type": "application/json", "cache-control": "private, no-cache" });
			return response.end(request.method === "HEAD" ? undefined : body);
		}
		// A media file a task or session names: /media/<key>/<host>/<path, URI-encoded as one segment>, or for a PDF its
		// page count (`/pages`) or one page as a picture (`/page/<p>`). One byte range is served, for a video to seek.
		const media = /^\/media\/([\w-]+)\/([\w.-]{1,64})\/([^/]{1,6000})(?:\/(pages|page\/(\d{1,5})))?$/.exec(url);
		if (media && (request.method === "GET" || request.method === "HEAD") && options.media !== undefined) {
			const owner = keys.get(media[1]);
			if (owner === undefined || !listed(owner)) return notFound();
			let path: string;
			try {
				path = decodeURIComponent(media[3]!);
			} catch {
				return notFound();
			}
			void options.media(media[2]!, path).then(
				async (found) => {
					if (found === undefined) return notFound();
					if (media[4] !== undefined) {
						if (found.mimeType !== "application/pdf") return notFound();
						if (media[4] === "pages") {
							const body = JSON.stringify({ pages: await pdfPages(found.path) });
							response.writeHead(200, { "content-type": "application/json", "cache-control": "private, no-cache" });
							return response.end(request.method === "HEAD" ? undefined : body);
						}
						const page = await pdfPage(found.path, Number(media[5]));
						if (page === undefined) return notFound();
						response.writeHead(200, { "content-type": "image/png", "content-length": String(page.length), "cache-control": "private, max-age=60" });
						return response.end(request.method === "HEAD" ? undefined : page);
					}
					let size: number;
					try {
						size = statSync(found.path).size;
					} catch {
						return notFound();
					}
					sendFile(request, response, found.path, size, {
						"content-type": found.mimeType,
						"content-disposition": `inline; filename*=UTF-8''${encodeURIComponent(found.name)}`,
						"content-security-policy": "sandbox",
						"x-content-type-options": "nosniff",
						"cache-control": "private, max-age=60",
					});
				},
			).catch(failed);
			return;
		}
		// A file, or for a PDF its page count (`/pages`) or one page as a picture (`/page/<p>`, from 1), or for code its
		// highlighted lines (`/highlight`, src/highlight.ts), or for HTML its page (`/html`, src/page.ts), for a preview.
		const document = /^\/attached\/([\w-]+)\/(\d{1,12})\/file\/(\d)(?:\/(pages|page\/(\d{1,5})|highlight|html))?$/.exec(url);
		if (document && (request.method === "GET" || request.method === "HEAD") && options.file !== undefined) {
			const owner = keys.get(document[1]);
			if (owner === undefined || !listed(owner)) return notFound();
			void options.file(document[2]!, Number(document[3])).then(
				async (found) => {
					if (document[4] === "highlight") {
						// The preview's limit on words: a larger file shows its start, and so is coloured only there.
						const text = found && /^text\/|^application\/json$/.test(found.mimeType) ? readFileSync(found.path).subarray(0, 200_000).toString("utf8") : undefined;
						const lit = text === undefined ? undefined : highlight(text, found!.language ?? extname(found!.name));
						if (lit === undefined) return notFound();
						const body = JSON.stringify(lit);
						response.writeHead(200, { "content-type": "application/json", "cache-control": "private, no-cache" });
						return response.end(request.method === "HEAD" ? undefined : body);
					}
					if (document[4] === "html") {
						if (found?.mimeType !== "text/html") return notFound();
						const page = pageOf(readFileSync(found.path));
						response.writeHead(200, { ...PAGE_HEADERS, "content-length": String(page.length) });
						return response.end(request.method === "HEAD" ? undefined : page);
					}
					if (document[4] !== undefined) {
						if (found === undefined || found.mimeType !== "application/pdf") return notFound();
						if (document[4] === "pages") {
							const body = JSON.stringify({ pages: await pdfPages(found.path) });
							response.writeHead(200, { "content-type": "application/json", "cache-control": "private, no-cache" });
							return response.end(request.method === "HEAD" ? undefined : body);
						}
						const page = await pdfPage(found.path, Number(document[5]));
						if (page === undefined) return notFound();
						response.writeHead(200, { "content-type": "image/png", "content-length": String(page.length), "cache-control": "private, no-cache" });
						return response.end(request.method === "HEAD" ? undefined : page);
					}
					let size: number;
					try {
						size = found === undefined ? -1 : statSync(found.path).size;
					} catch {
						size = -1;
					}
					if (found === undefined || size < 0) return notFound();
					sendFile(request, response, found.path, size, {
						"content-type": found.mimeType,
						// Opened in place, under its own name. A sandbox keeps a sent HTML or SVG file from running script on
						// this origin, where the device's paths are.
						"content-disposition": `inline; filename*=UTF-8''${encodeURIComponent(found.name)}`,
						"content-security-policy": "sandbox",
						"x-content-type-options": "nosniff",
						// The inbox drops it after 30 days, so a client asks again rather than keeping it for good.
						"cache-control": "private, no-cache",
					});
				},
			).catch(failed);
			return;
		}
		const m = /^\/avatar\/([\w-]+)\/(.+)$/.exec(url);
		if (!m || (request.method !== "GET" && request.method !== "HEAD") || options.avatar === undefined) return notFound();
		const device = keys.get(m[1]);
		if (device === undefined || !listed(device)) return notFound();
		let path: string;
		try {
			path = decodeURIComponent(m[2]);
		} catch {
			return notFound();
		}
		const found = avatarFile(options.avatar, path);
		if (found === undefined) return notFound();
		let info: ReturnType<typeof statSync>;
		try {
			info = statSync(found.file);
		} catch {
			return notFound();
		}
		if (!info.isFile()) return notFound();
		const etag = `"${info.size.toString(36)}-${Math.floor(info.mtimeMs).toString(36)}"`;
		const headers = { "content-type": found.type, "cache-control": "private, no-cache", etag };
		if (request.headers["if-none-match"] === etag) {
			response.writeHead(304, headers);
			return response.end();
		}
		response.writeHead(200, { ...headers, "content-length": String(info.size) });
		if (request.method === "HEAD") return response.end();
		createReadStream(found.file).on("error", () => response.destroy()).pipe(response);
	});
	const server = new WebSocketServer({ noServer: true, maxPayload: MAX_PAYLOAD });
	http.on("upgrade", (request, socket, head) => server.handleUpgrade(request, socket, head, (ws) => server.emit("connection", ws, request)));
	await new Promise<void>((resolve, reject) => {
		http.once("listening", resolve);
		http.once("error", reject);
		http.listen(options.port, "127.0.0.1");
	});
	http.on("error", (error) => log.warn("remote_error", { error: error.message }));
	server.on("error", (error) => log.warn("remote_error", { error: error.message }));
	const address = http.address();
	const port = typeof address === "object" && address !== null ? address.port : options.port;

	/** Every open connection; `device` is set after hello. */
	const open = new Map<WebSocket, Entry>();
	const streams = new WeakMap<WebSocket, TerminalStream>();

	server.on("connection", (ws, request) => {
		let device: string | undefined;
		let session: Session | undefined;
		// A terminal stream (src/terminal.ts) says hello the same way, then carries binary frames.
		const path = (request?.url ?? "").split("?")[0];
		const terminal = path === "/terminal";
		// A runner host's channel says hello the same way, naming its host (src/runners.ts).
		const runner = path === "/runner";
		let shut = false;
		// A frame given goes before the close, which ws sends after it. Terminal streams get none: they cache nothing. They
		// get the close's code and reason as a text frame instead, since the desktop's QML WebSocket cannot read a close.
		const end = (code: number, reason: string, frame?: Reply) => {
			if (shut) return;
			shut = true;
			clearTimeout(hello);
			open.delete(ws);
			session?.close();
			if (frame !== undefined && !terminal && !runner && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(frame));
			if (terminal && code !== 1000 && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: "ended", code, reason }));
			ws.close(code, reason);
		};
		const entry: Entry = { alive: true, shut: end };
		open.set(ws, entry);
		const hello = setTimeout(() => end(UNAUTHORIZED, "no hello"), helloMs);
		const send = (reply: Reply) => {
			if (shut || ws.readyState !== WebSocket.OPEN) return;
			ws.send(JSON.stringify(reply));
			// A client this far behind is cheaper to drop: a reconnect costs only a reset.
			if (ws.bufferedAmount > maxBuffered) {
				log.warn("remote_backlog", { device, bytes: ws.bufferedAmount });
				shut = true;
				open.delete(ws);
				session?.close();
				ws.terminate();
			}
		};
		ws.on("pong", () => (entry.alive = true));
		ws.on("error", () => {});
		ws.on("close", () => {
			clearTimeout(hello);
			open.delete(ws);
			if (!shut) session?.close();
			shut = true;
			if (device) log.info("remote_closed", { device });
		});
		ws.on("message", (data, isBinary) => {
			if (shut) return;
			let value: unknown;
			if (!isBinary) {
				try {
					value = JSON.parse(data.toString("utf8"));
				} catch {}
			}
			if (session === undefined) {
				const request = value as { op?: unknown; requestId?: unknown; token?: unknown; protocol?: unknown } | undefined;
				if (request?.op !== "hello") return end(UNAUTHORIZED, "hello first");
				let name: string | undefined;
				// Only a token the device file read cleanly and refused is told so; a missing token or file is not.
				let refused = false;
				try {
					const checked = devices.check(request.token);
					if ("device" in checked) name = checked.device;
					else refused = checked.refused;
				} catch (error) {
					// An unreadable device file refuses everyone rather than taking the daemon down, and tells no one they are unpaired.
					log.error("remote_devices_unreadable", { file: devices.file, error: (error as Error).message });
				}
				if (name === undefined) {
					log.warn("remote_refused", {});
					return end(UNAUTHORIZED, "unknown device", refused ? UNAUTHORIZED_FRAME(typeof request.requestId === "string" ? request.requestId : undefined) : undefined);
				}
				if (request.protocol !== PROTOCOL) return end(UNSUPPORTED, `protocol ${PROTOCOL} only`);
				clearTimeout(hello);
				if (terminal) {
					if (options.terminal === undefined) return end(4404, "no terminal streams");
					if ([...open.values()].filter((e) => e.terminal && e.device === name).length >= MAX_TERMINALS) return end(TOO_MANY, "too many terminals");
					device = entry.device = name;
					entry.terminal = true;
					const stream = options.terminal(request as Record<string, unknown>, name, {
						text: (value) => {
							if (!shut && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(value));
						},
						binary: (data) => {
							if (!shut && ws.readyState === WebSocket.OPEN) ws.send(data);
						},
						end,
					});
					session = { handle: () => {}, close: () => stream.close() };
					streams.set(ws, stream);
					return;
				}
				if (runner) {
					if (options.runner === undefined) return end(4404, "no runner channel");
					device = entry.device = name;
					entry.runner = true;
					const pongs: (() => void)[] = [];
					ws.on("pong", () => pongs.splice(0).forEach((f) => f()));
					const link = options.runner(request as Record<string, unknown>, name, {
						send: (value) => send(value as Reply),
						end,
						ping: (ms) => new Promise<boolean>((resolve) => {
							if (shut || ws.readyState !== WebSocket.OPEN) return resolve(false);
							const timer = setTimeout(() => resolve(false), ms);
							pongs.push(() => {
								clearTimeout(timer);
								resolve(true);
							});
							ws.ping();
						}),
					});
					if (link === undefined) return;
					session = { handle: (value) => link.message(value), close: () => link.close() };
					return;
				}
				device = entry.device = name;
				log.info("remote_hello", { device });
				send({ type: "hello", requestId: String(request.requestId ?? ""), device, protocol: PROTOCOL, ...(options.avatar !== undefined ? { avatar: `/avatar/${keyFor(name)}/` } : {}), ...(options.attachment !== undefined ? { attached: `/attached/${keyFor(name)}/` } : {}), ...(options.media !== undefined ? { media: `/media/${keyFor(name)}/` } : {}), ...(options.evidence !== undefined ? { evidence: `/evidence/${keyFor(name)}/` } : {}), features: [...FEATURES] });
				session = options.session(send, device);
				return;
			}
			if (terminal) return streams.get(ws)?.message(data, isBinary);
			if (isBinary) return send({ type: "error", message: "Binary frames are not supported yet" });
			if (value === undefined || value === null || typeof value !== "object") return send({ type: "error", message: "Malformed request" });
			if ((value as { op?: unknown }).op === "hello") return send({ type: "error", requestId: (value as { requestId?: string }).requestId, message: "Already said hello" });
			session.handle(value);
		});
	});

	// One ping round for every connection: one that never answered the last ping is dropped.
	const pinger = setInterval(() => {
		for (const [ws, entry] of [...open]) {
			if (!entry.alive) {
				entry.shut(1001, "no pong");
				ws.terminate();
				continue;
			}
			entry.alive = false;
			ws.ping();
		}
	}, pingMs);

	log.info("remote_listening", { host: "127.0.0.1", port });
	return {
		port,
		connections() {
			const counts = new Map<string, number>();
			for (const { device } of open.values()) if (device !== undefined) counts.set(device, (counts.get(device) ?? 0) + 1);
			return counts;
		},
		revoke(name) {
			for (const [key, device] of keys) if (device === name) keys.delete(key);
			let closed = 0;
			for (const entry of [...open.values()]) {
				if (entry.device !== name) continue;
				entry.shut(UNAUTHORIZED, "revoked", UNAUTHORIZED_FRAME());
				closed++;
			}
			return closed;
		},
		close() {
			clearInterval(pinger);
			for (const ws of server.clients) ws.terminate();
			server.close();
			http.closeAllConnections();
			return new Promise((resolve) => http.close(() => resolve()));
		},
	};
}
