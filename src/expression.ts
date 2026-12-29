// June's expression: after each reply settles, a short model call picks the face she shows for it, from the vocabulary
// in avatar.ts and, optionally, a pose from the avatar set. The pick is a display-only `june.expression` entry naming the
// reply, so no model context, compaction, or memory review ever sees it; the folded view carries it to clients on the
// reply's item and as `state.expression`. The trial behind this is "Test patter choosing June's expressions" in the
// project's Org record: a separate pass beat a tool in June's own turn, which would carry her whole context each reply.
import { existsSync, readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import type { Context as ModelContext, Message, Models } from "@earendil-works/pi-ai";
import { BACKGROUND_CONTEXT as BG } from "@earendil-works/chord/context";
import type { Conversation } from "@earendil-works/pi-durable";
import { EXPRESSIONS, type Manifest as AvatarManifest, parseManifest, type Pose } from "./avatar.ts";
import type { ModelChoice, PromptFiles } from "./config.ts";
import type { Reply } from "./protocol.ts";
import type { Logger } from "./runtime.ts";
import { applyArt, type ArtTake, type ArtContext, type ViewItem, type ViewState } from "./transcript.ts";
import { user } from "./user.ts";

export const EXPRESSION = "june.expression";

// Runtime provenance, not art metadata: the base set fills gaps, rather than competing with personal drawings.
type Manifest = AvatarManifest & { personal?: string[] };

export type FacePick = { expression: keyof typeof EXPRESSIONS; pose?: string };

/** The instructions for one pick: the vocabulary with how often each face should appear, the poses, and the rules. */
export function expressionRules(manifest: Manifest | undefined): string {
	const vocabulary = Object.entries(EXPRESSIONS)
		.map(([name, e]) => `- ${name} (${e.frequency}): ${e.meaning}`)
		.join("\n");
	const poses = Object.entries(manifest?.poses ?? {})
		.filter(([, p]) => p.activity === undefined)
		.map(([name, p]) => `- ${name} (${p.expression}${p.companion ? ", with a clanker only" : p.facing === "front" ? "" : ", looks to the side"}): ${p.description ?? ""}`)
		.join("\n");
	return `You choose June's face for one panel of a comic strip of her conversation with ${user()}. June is the character described above. Read ${user()}'s message and June's reply, and pick how she comes across in that reply.

Expressions, with how often each should appear:
${vocabulary}
${poses ? `\nPoses, each with its expression:\n${poses}\n` : ""}
Rules:
- Pick the expression that fits the whole panel: ${user()}'s message, what June did while answering, her asides, and her reply as a whole, not a single word in it.
- All of the common and occasional faces are her everyday range: an occasional face is right whenever the panel shows that feeling (she was proved right, something is genuinely funny, a surprise, a muddle), not only when it is unmistakable. Rare ones when the panel plainly earns it: a real win, a real compliment, a theatrical huff.
- Idle is for a panel with no feeling in it at all. When the panel shows any reaction, even a mild one (care, amusement, interest, concern, quiet satisfaction at a finished job, resolve), choose the common face that shows it instead.
- Faces of the earlier panels are shown, and how often she has shown each face lately. A strip that keeps the same few faces reads flat: when a face she has not shown lately fits the panel as well as a frequent one, choose it. Never trade the right face for variety.
${poses ? "- Never pick the pose the panel just before had when another pose of the face you chose fits; one picture twice in a row reads as a stuck strip.\n" : ""}- Pout is for when ${user()} wins a joke or an argument, not when June does.
- When her reply drops the teasing (bad news, worry, serious or family matters), choose serious or gentle, never wry, smug, or pout.
${poses ? "- Optionally pick one pose whose expression matches, when its action fits the panel (a mug, a pen, a pointing hand); null otherwise, and the strip rotates her poses itself.\n" : ""}${poses.includes("with a clanker only") ? "- A pose marked \"with a clanker only\" shows her with a worker's clanker beside her: pick one only for a panel a clanker joined, and there prefer one whose action fits her reaction to it.\n" : ""}Reply with JSON only: {"expression": "<name>"${poses ? ', "pose": "<name>" or null' : ""}}`;
}

/** The model's answer as a pick: a known expression, and a pose only when the set has it. Null for anything else. */
export function parsePick(text: string, manifest: Manifest | undefined): FacePick | null {
	const start = text.indexOf("{");
	const end = text.lastIndexOf("}");
	if (start < 0 || end < start) return null;
	let data: { expression?: unknown; pose?: unknown };
	try {
		data = JSON.parse(text.slice(start, end + 1));
	} catch {
		return null;
	}
	if (typeof data.expression !== "string" || !Object.hasOwn(EXPRESSIONS, data.expression)) return null;
	const pose = typeof data.pose === "string" && manifest?.poses?.[data.pose] && manifest.poses[data.pose]!.activity === undefined ? data.pose : undefined;
	return { expression: data.expression as FacePick["expression"], ...(pose ? { pose } : {}) };
}

type Assistant = Extract<ViewItem, { kind: "assistant" }>;
/** An earlier exchange the pass sees for context: what the user said, June's settled reply, and the face and pose it got. */
export type Exchange = { said: string; replied: string; face?: string; pose?: string };
/** What else is in the reply's panel: the tools June called while answering and her asides (patter), clipped. */
export type Doing = { tools: string[]; asides: string[] };

// How many earlier exchanges the pass sees, and how much of each, so a running joke or a mood carries over cheaply.
const EARLIER = 2;
const CLIP = 400;
const clip = (text: string) => (text.length <= CLIP ? text : `${text.slice(0, CLIP - 1).trimEnd()}…`);

/**
 * The reply that needs a face now: the newest visible reply, settled, with words and no error or face yet, once the run
 * has ended, with the user's message before it and up to two exchanges before that. Null while she is still working or
 * when there is nothing new.
 */
export function replyToPick(items: readonly ViewItem[], state: Pick<ViewState, "running" | "compacting">, done: ReadonlySet<string>): { reply: Assistant; said: string; earlier: Exchange[]; doing: Doing } | null {
	if (state.running || state.compacting) return null;
	for (let i = items.length - 1; i >= 0; i--) {
		const item = items[i]!;
		if (item.kind === "user" && !item.private) return null;
		if (item.kind !== "assistant" || item.private || item.streaming || item.error || !item.text.trim()) continue;
		if (item.expression !== undefined || done.has(item.id)) return null;
		const { said, j } = saidBefore(items, i);
		return { reply: item, said, earlier: exchangesBefore(items, j, EARLIER), doing: doingBetween(items, j, i) };
	}
	return null;
}

/** How a panel a worker's clanker opened reads to the pass, in place of what the user wrote (Jon, 2026-12-11). */
export const CLANKER_SAID = "A worker's clanker joined the panel";

/**
 * What came before the reply at `i`: the user's last message, or the clankers that spoke since it, which opened the
 * panel; and the index of that message (-1 when none).
 */
export function saidBefore(items: readonly ViewItem[], i: number): { said: string; j: number } {
	const workers: string[] = [];
	let j = i - 1;
	for (; j >= 0; j--) {
		const before = items[j]!;
		if (before.kind === "user" && !before.private) break;
		if (before.kind === "worker") workers.unshift(`${before.harness || "a"} clanker (task ${before.signal}): «${clip(before.text)}»`);
	}
	if (workers.length > 0) return { said: `${CLANKER_SAID} and said, in its own balloon beside June: ${workers.join("; ")}`, j };
	return { said: j >= 0 ? (items[j] as Extract<ViewItem, { kind: "user" }>).text : "", j };
}

/** Up to `count` exchanges before index `end`, oldest first: each user message with June's last settled reply to it. */
export function exchangesBefore(items: readonly ViewItem[], end: number, count: number): Exchange[] {
	const out: Exchange[] = [];
	let replied: Assistant | undefined;
	for (let k = end - 1; k >= 0 && out.length < count; k--) {
		const item = items[k]!;
		if (item.kind === "assistant" && !item.private && !item.error && item.text.trim() && !replied) replied = item;
		else if (item.kind === "user" && !item.private) {
			if (replied) out.unshift({ said: clip(item.text), replied: clip(replied.text), ...(replied.expression ? { face: replied.expression } : {}), ...(replied.pose ? { pose: replied.pose } : {}) });
			replied = undefined;
		}
	}
	return out;
}

const DOING = 12;
/** The tools and asides between the user's message at `from` and the reply at `to`, the most recent kept. */
function doingBetween(items: readonly ViewItem[], from: number, to: number): Doing {
	const between = items.slice(from + 1, to).filter((item) => !("private" in item && item.private));
	const tools = between.flatMap((item) => (item.kind === "tool" ? [`${item.name}${item.summary ? ` ${item.summary.slice(0, 80)}` : ""}${item.status === "error" ? " (failed)" : ""}`] : []));
	const asides = between.flatMap((item) => (item.kind === "patter" ? [clip(item.text)] : []));
	return { tools: tools.slice(-DOING), asides: asides.slice(-3) };
}

/** The faces and poses of up to `count` replies before index `end` that have one, oldest first. */
export function recentPicks(items: readonly ViewItem[], end: number, count = RECENT): { faces: string[]; poses: string[] } {
	const picked = items.slice(0, Math.max(0, end)).filter((item): item is Assistant => item.kind === "assistant" && !item.private && !!item.expression).slice(-count);
	return { faces: picked.map((item) => item.expression!), poses: picked.flatMap((item) => (item.pose ? [item.pose] : [])) };
}

/** How many recent panels the pass hears about, and how many of them make a pose too recent to name again. */
const RECENT = 20;
const TIRED = 6;

/** Her recent faces for the pass: each with how often, most first, then the faces of her range she has not shown. */
export function rangeNote(faces: readonly string[]): string {
	if (faces.length === 0) return "";
	const counts = new Map<string, number>();
	for (const face of faces) counts.set(face, (counts.get(face) ?? 0) + 1);
	const shown = [...counts].sort((a, b) => b[1] - a[1]).map(([face, n]) => `${face} ${n}`).join(", ");
	const unshown = Object.entries(EXPRESSIONS).filter(([face, e]) => e.frequency !== "rare" && !counts.has(face)).map(([face]) => face);
	return `\n\nHer faces over her last ${faces.length} panels: ${shown}.${unshown.length ? ` Not shown lately: ${unshown.join(", ")}.` : ""}`;
}

/** The words of one pick request: the earlier exchanges for context, then the panel to read: the message, what June did, her asides, and her reply. */
export function pickRequest(said: string, reply: string, earlier: readonly Exchange[], doing?: Doing, faces: readonly string[] = []): string {
	const before = earlier.map((e) => `${user()}: ${e.said}\nJune${e.face ? ` (face: ${e.face}${e.pose ? `, pose: ${e.pose}` : ""})` : ""}: ${e.replied}`).join("\n\n");
	const did = doing?.tools.length ? `\n\nWhile answering, June used: ${doing.tools.join("; ")}` : "";
	const asides = doing?.asides.length ? `\n\nHer asides meanwhile: ${doing.asides.join(" / ")}` : "";
	return `${before ? `Earlier, for context only:\n${before}${rangeNote(faces)}\n\nNow, the panel to choose for.\n` : rangeNote(faces) ? `${rangeNote(faces).trim()}\n\nNow, the panel to choose for.\n` : ""}${said.startsWith(CLANKER_SAID) ? `${said}\nJune is reacting to the clanker as much as to its news: choose the face of her reaction to it (amused, exasperated, proud of it, skeptical, concerned, fond), not a plain listening face, and prefer a pose of that face marked with a clanker, or failing that one that looks to the side, toward it.` : `${user()} wrote:\n${said || "(nothing: June spoke first)"}`}${did}${asides}\n\nJune replied:\n${reply}`;
}

/** The same merged inventory the clients see: the personal set wins names and the base fills the rest. */
export function loadManifest(paths: readonly string[], log: Logger): Manifest | undefined {
	const sets: Manifest[] = [];
	const personal: string[] = [];
	for (const [index, path] of paths.entries()) {
		if (!existsSync(path)) continue;
		try {
			const set = parseManifest(JSON.parse(readFileSync(path, "utf8")));
			sets.push(set);
			if (index < paths.length - 1) personal.push(...Object.keys(set.poses ?? {}));
		}
		catch (error) { log.warn("expression_manifest", { path, error: (error as Error).message }); }
	}
	if (!sets.length) return undefined;
	// Real art only, once there is any, as the clients merge it (mergePoses in desktop/compose.mjs): the base set's drawn
	// placeholders never become a pick. The last path is the base set; without other art it is all she has.
	const real = personal.length > 0 ? sets.slice(0, -1) : sets;
	return { ...sets[0]!, poses: Object.assign({}, ...real.toReversed().map((s) => s.poses ?? {})), personal };
}

/** A tall pose may look out of the panel without being mirrored; other poses face the words. */
function standsOn(pose: Pose, side: "left" | "right"): boolean {
	return pose.framings?.includes("full") === true || pose.mirror !== false || pose.facing === "front" || pose.facing === (side === "left" ? "right" : "left");
}

/**
 * Resolve variety once, when a choice is written, never while rendering. Her side comes first, because the panel has
 * shown it since it opened: `held` when given (a retake keeps the panel's), else the other side from `previous`, the
 * latest earlier reply with a pose, as the clients derive it for a panel still waiting for its face. Poses that can
 * stand on that side win; an explicit valid pose that cannot gives way to one of its expression that can, and only
 * when none can does the side follow the pose.
 */
export function resolvePick(pick: FacePick, manifest: Manifest | undefined, previous?: Assistant, selectedAt = Date.now(), random = Math.random, held?: "left" | "right", recent: readonly string[] = [], clanker = false): FacePick & { side: "left" | "right"; selectedAt: number } {
	let side: "left" | "right" = held ?? (previous?.side === "left" ? "right" : "left");
	// A pose with a clanker in it (`companion`) answers only a panel a clanker joined, and there comes first in its face.
	const poses = Object.entries(manifest?.poses ?? {}).filter(([, p]) => !p.activity && (clanker || !p.companion) && (p.added === undefined || Date.parse(p.added) <= selectedAt));
	const preferred = poses.filter(([id]) => manifest?.personal?.includes(id));
	const requested = poses.find(([id]) => id === pick.pose);
	const personal = preferred.filter(([, p]) => p.expression === (requested?.[1].expression ?? pick.expression));
	// A packaged tall request still asks for a standing performance. Try personal standing art before portraits.
	const standingArt = requested?.[1].framings?.includes("full") ? personal.filter(([, p]) => p.framings?.includes("full")) : [];
	const explicit = requested && (!personal.length || manifest?.personal?.includes(requested[0])) ? requested : undefined;
	// A pose the pass names that she has shown in her last few panels gives way to her other poses of that face: the
	// pass tends to name the same favourite, and one picture over and over reads as a stuck strip.
	const tired = explicit !== undefined && recent.slice(-TIRED).includes(explicit[0]) && personal.some(([id, p]) => id !== explicit[0] && standsOn(p, side));
	let named = explicit && !tired && standsOn(explicit[1], side) ? explicit : undefined;
	let expression: string | undefined = named ? undefined : requested?.[1].expression ?? pick.expression;
	while (!named && expression) {
		const own = preferred.filter(([, p]) => p.expression === expression);
		const fitting = standingArt.length && expression === requested?.[1].expression ? standingArt : own.length ? own : poses.filter(([, p]) => p.expression === expression);
		const standing = fitting.filter(([, p]) => standsOn(p, side));
		const withIt = clanker ? standing.filter(([, p]) => p.companion) : [];
		const choices = withIt.length ? withIt : standing.length ? standing : explicit ? [explicit] : fitting;
		const fresh = choices.filter(([id]) => id !== previous?.pose);
		const pool = fresh.length ? fresh : choices;
		// The pose she has gone longest without, at random among those tied: one never shown lately before all.
		const last = (id: string) => recent.lastIndexOf(id);
		const oldest = pool.length ? Math.min(...pool.map(([id]) => last(id))) : -1;
		const due = pool.filter(([id]) => last(id) === oldest);
		if (due.length) named = due[Math.min(due.length - 1, Math.floor(random() * due.length))];
		expression = (EXPRESSIONS[expression as keyof typeof EXPRESSIONS] as { fallback?: string }).fallback;
	}
	if (named && !standsOn(named[1], side)) side = side === "left" ? "right" : "left";
	return { expression: pick.expression, ...(named ? { pose: named[0] } : {}), side, selectedAt };
}

type Attach = (send: (reply: Reply) => void) => Promise<{ stop(): Promise<unknown> }>;

/**
 * Pick a face for each reply that settles from now on. `attach` opens a view of the root conversation, as a client's;
 * replies already there when it starts keep no face, so a restart never backfills.
 */
export function startExpressions(options: {
	root: Pick<Conversation, "submit">;
	models: Models;
	model: ModelChoice;
	files: () => PromptFiles;
	manifest: () => Manifest | undefined;
	attach: Attach;
	log: Logger;
	timeoutMs?: number;
}): { stop(): Promise<void>; change(op: "retake" | "restore" | "advance", reply: string, revision: string, requestId: string): Promise<void> } {
	const { models, log } = options;
	const done = new Set<string>();
	let items: ViewItem[] = [];
	let state: ViewState | undefined;
	let asking = false;
	let stopped = false;
	const busy = new Set<string>();
	const pending = new Map<string, Promise<void>>();
	const target = (id: string) => items.find((i): i is Assistant => i.kind === "assistant" && i.id === id && !i.private && !i.streaming && !i.error && Boolean(i.text.trim()));
	const contextFor = (reply: Assistant): ArtContext => {
		if (reply.artContext) return reply.artContext;
		const { said, j } = saidBefore(items, items.indexOf(reply));
		return { said, earlier: exchangesBefore(items, j, EARLIER) };
	};
	const write = async (reply: Assistant, choice: ArtTake, context: ArtContext, requestId?: string) => {
		const data = { for: reply.id, ...choice, context, revision: randomUUID(), ...(requestId ? { requestId } : {}) };
		await options.root.submit({ type: "write", ...(requestId ? { requestId: `art:${reply.id}:${requestId}` } : {}), entry: { kind: EXPRESSION, data } }, BG);
		applyArt(reply, data, data.revision);
	};

	const pick = async (said: string, reply: string, earlier: readonly Exchange[], prior: readonly ArtTake[] = [], doing?: Doing, faces: readonly string[] = []): Promise<FacePick | null> => {
		const model = models.getModel(options.model.provider, options.model.modelId);
		if (model === undefined) throw new Error(`Unknown expression model ${options.model.provider}/${options.model.modelId}`);
		const soul = options.files().soulFile;
		const manifest = options.manifest();
		const now = Date.now();
		const request: ModelContext = {
			messages: [
				{ role: "system", content: `${soul && existsSync(soul) ? readFileSync(soul, "utf8") : ""}\n\n${expressionRules(manifest)}`, timestamp: now } as Message,
				{ role: "user", content: pickRequest(said, reply, earlier, doing, faces) + (prior.length ? `\n\nEarlier takes were not right. Read the reply again and choose a better performance, rather than rerolling blindly:\n${JSON.stringify(prior.map(({ expression, pose }) => ({ expression, pose })))}` : ""), timestamp: now } as Message,
			],
		};
		const thinking = options.model.thinkingLevel === "off" ? {} : { reasoning: options.model.thinkingLevel as never };
		// The system prompt (her soul and the rules) is the same every time, so a short cache saves resending it.
		const answer = await models.completeSimple(model, request, { signal: AbortSignal.timeout(options.timeoutMs ?? 20_000), cacheRetention: "short", maxTokens: 2000, ...thinking });
		if (answer.stopReason === "error" || answer.stopReason === "aborted") throw new Error(answer.errorMessage ?? answer.stopReason);
		const text = answer.content.find((block) => block.type === "text")?.text ?? "";
		return parsePick(text, manifest);
	};

	const consider = async () => {
		if (asking || stopped || state === undefined) return;
		const next = replyToPick(items, state, done);
		if (next === null || busy.has(next.reply.id)) return;
		asking = true;
		busy.add(next.reply.id);
		done.add(next.reply.id);
		const started = Date.now();
		try {
			const recent = recentPicks(items, items.indexOf(next.reply));
			const chosen = await pick(next.said, next.reply.text, next.earlier, [], next.doing, recent.faces);
			if (chosen === null) log.warn("expression_unparsed", { reply: next.reply.id });
			else if (!stopped && target(next.reply.id)?.artVersion === next.reply.artVersion && target(next.reply.id)?.text === next.reply.text) {
				const previous = items.slice(0, items.indexOf(next.reply)).findLast((i): i is Assistant => i.kind === "assistant" && !!i.pose);
				await write(target(next.reply.id)!, { ...resolvePick(chosen, options.manifest(), previous, Date.now(), Math.random, undefined, recent.poses, next.said.startsWith(CLANKER_SAID)), take: 0 }, { said: next.said, earlier: next.earlier });
				log.info("expression", { reply: next.reply.id, expression: chosen.expression, ...(chosen.pose ? { pose: chosen.pose } : {}), ms: Date.now() - started });
			}
		} catch (error) {
			log.warn("expression_failed", { reply: next.reply.id, error: (error as Error).message });
		} finally {
			asking = false;
			busy.delete(next.reply.id);
			// Another reply may have settled while this one was picked.
			void consider();
		}
	};

	const view = options.attach((reply) => {
		if (reply.type !== "view") return;
		if ("reset" in reply && reply.reset) {
			items = [...reply.items];
			// What is already there when the watch starts keeps no face: a restart never backfills.
			if (state === undefined) for (const item of items) if (item.kind === "assistant") done.add(item.id);
			state = reply.state;
		} else if ("changes" in reply) {
			for (const change of reply.changes) {
				if (change.op === "drop") {
					items = items.filter((item) => item.id !== change.id);
					continue;
				}
				items = items.filter((item) => item.id !== change.item.id);
				const after = change.after === null ? -1 : items.findIndex((item) => item.id === change.after);
				items.splice(after + 1, 0, change.item);
			}
			if (reply.state) state = reply.state;
		}
		void consider();
	});

	return {
		change(op, id, revision, requestId) {
			const key = `${op}:${id}:${requestId}`;
			if (pending.has(key)) return pending.get(key)!;
			const reply = target(id);
			if (reply?.artRequests?.includes(requestId)) return Promise.resolve();
			if (!reply || stopped) return Promise.reject(new Error("That panel is no longer available"));
			if (typeof revision !== "string" || revision !== (reply.artVersion ?? "")) return Promise.reject(new Error("The panel changed; try again"));
			if (busy.has(id)) return Promise.reject(new Error("June is already choosing that face"));
			busy.add(id);
			const run = (async () => {
				const context = contextFor(reply);
				let original: ArtTake | undefined;
				if (!reply.takes?.length) {
					// Preserve an unpicked legacy reply as unpicked: Back restores the shared renderer's exact stand-in.
					original = { take: 0, ...(reply.expression ? { expression: reply.expression } : {}), ...(reply.pose ? { pose: reply.pose } : {}), ...(reply.side ? { side: reply.side } : {}), ...(reply.expressionAt !== undefined || reply.at !== undefined ? { selectedAt: reply.expressionAt ?? reply.at } : {}) };
				}
				const takes = reply.takes ?? [original!];
				const current = takes.find((t) => t.take === (reply.take ?? 0))!;
				let choice: ArtTake;
				if (op === "restore" || op === "advance") {
					const ordered = takes.toSorted((a, b) => a.take - b.take);
					const adjacent = op === "restore" ? ordered.findLast((t) => t.take < current.take) : ordered.find((t) => t.take > current.take);
					if (!adjacent) throw new Error(op === "restore" ? "No earlier take for this panel" : "No later take for this panel");
					choice = adjacent;
				} else {
					const recent = recentPicks(items, items.indexOf(reply));
					const picked = await pick(context.said, reply.text, context.earlier, takes, undefined, recent.faces);
					if (!picked) throw new Error("June could not choose another face");
					// Another take keeps the side the panel has shown: its own, or for an unpicked reply the one the clients derive.
					const before = items.slice(0, items.indexOf(reply)).findLast((i): i is Assistant => i.kind === "assistant" && !!i.pose);
					const side = reply.side ?? (before?.side === "left" ? "right" : "left");
					choice = { ...resolvePick(picked, options.manifest(), reply, Date.now(), Math.random, side, recent.poses, context.said.startsWith(CLANKER_SAID)), take: Math.max(...takes.map((t) => t.take)) + 1, previous: current.take };
				}
				const live = target(id);
				if (stopped || !live || (live.artVersion ?? "") !== revision || live.text !== reply.text) throw new Error("That panel changed while June chose its face");
				if (original) await write(live, original, context);
				await write(live, choice, context, requestId);
			})().finally(() => { busy.delete(id); pending.delete(key); void consider(); });
			pending.set(key, run);
			return run;
		},
		async stop() {
			stopped = true;
			await (await view).stop();
		},
	};
}
