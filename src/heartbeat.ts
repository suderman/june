// June's heartbeat: every so often between the user's wake and quiet hours, she takes a private check on the moment in the
// main conversation, with her standing instructions from HEARTBEAT.org and what changed since her last check, and
// either says something to the user or stays quiet. The user never sees the heartbeat itself: the folded view hides it
// and its quiet answers, showing only a real message. Like patter and the reflection, it is an in-memory loop
// with a receipt in the state directory, so a restart neither skips a beat for long nor repeats one.
import { isJuneInputText } from "../shared/sources.ts";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { BACKGROUND_CONTEXT as BG } from "@earendil-works/chord/context";
import type { Message } from "@earendil-works/pi-ai";
import { type Conversation, type Harness, LiveDoc } from "@earendil-works/pi-durable";
import type { Config, PromptFiles } from "./config.ts";
import { writeAtomic } from "./harness/files.ts";
import { RadioReview } from "./radio-followup.ts";
import type { Radio } from "./radio.ts";
import { admitNotice } from "./notify.ts";
import type { Logger } from "./runtime.ts";
import { isQuiet, QUIET } from "./transcript.ts";
import { User, user } from "./user.ts";
import { cutSlides } from "./slides.ts";

/** Own inputs June's tasks write; they say nothing about where the user is or whether they are chatting. */

type Receipt = { at: number; lines: string[] };

export function createHeartbeat(options: {
	config: Config["heartbeat"];
	/** From the rhythm's wake until its quiet. */
	window: { start: string; end: string };
	situation: { render(now?: Date): Promise<string> };
	/** New mail since the last check, sorted; omitted, the heartbeat knows nothing of mail. */
	mail?: { render(from: Date, to: Date): Promise<string> };
	/** Conversations waiting on the user, from Recall; omitted, the heartbeat knows nothing of them. */
	recall?: { render(at: Date): Promise<string> };
	/** Sign-ins the agent browser lost, until she has been told of each; omitted, the heartbeat knows nothing of them. */
	signIns?: { pending(): { text: string; told(): void } | undefined };
	/** Her promises and what she closed since `since`, for the first check of the day; omitted, it has none. */
	open?: { render(since: number, at: Date): string; canAskRadio?: () => boolean };
	radio?: Radio["followUp"];
	files: () => PromptFiles;
	state: string;
	log: Logger;
	/** Tests run the clock and the loop faster. */
	now?: () => Date;
	tickMs?: number;
}): { start(harness: Harness, root: Conversation): () => void; due(at: Date): boolean } {
	const { config, log } = options;
	const now = options.now ?? (() => new Date());
	const receiptFile = join(options.state, "heartbeat.json");
	const last = (): Receipt => {
		try {
			return JSON.parse(readFileSync(receiptFile, "utf8")) as Receipt;
		} catch {
			return { at: 0, lines: [] };
		}
	};
	let busy = false;

	const start = (harness: Harness, root: Conversation) => {
		const tick = async () => {
			const at = now();
			if (busy || !within(at, options.window)) return;
			const before = last();
			if (at.getTime() - before.at < config.everyMinutes * 60_000) return;
			// Never queue behind a reply or a message waiting its turn; the next minute will do.
			if ((await harness.snapshot(LiveDoc, root.id, BG))?.run !== undefined) return;
			busy = true;
			try {
				const { messages } = await root.context(BG);
				const said = messages.findLast((m) => m.role === "user" && !isJuneInputText(userText(m)));
				const chatting = said !== undefined && at.getTime() - said.timestamp < config.chattingMinutes * 60_000;
				const lines = (await options.situation.render(at)).split("\n").slice(2);
				// The receipt first: a crash after it costs one beat; one before it would repeat the beat.
				writeAtomic(receiptFile, `${JSON.stringify({ at: at.getTime(), lines })}\n`);
				// Mail since the last check, or the last cadence on a first check, so a restart does not replay the morning.
				const mail = options.mail ? await options.mail.render(new Date(before.at || at.getTime() - config.everyMinutes * 60_000), at) : "";
				const recall = options.recall ? await options.recall.render(at) : "";
				const first = before.at === 0 || new Date(before.at).toDateString() !== at.toDateString();
				const open = first && options.open ? options.open.render(before.at || at.getTime() - 12 * 3_600_000, at) : "";
				const signIns = options.signIns?.pending();
				const content = prompt({ chatting, since: before, lines, mail, recall, signIns: signIns?.text, open, instructions: instructions(options.files().heartbeatFile), at });
				// Routed like any notice, so a message that is not quiet alerts where the user last spoke.
				const notice = { requestId: `heartbeat:${at.getTime()}`, content, source: "heartbeat", label: "heartbeat" };
				const id = await root.commit(async (tx) => {
					if (!options.radio || chatting || (await tx.doc(LiveDoc, root.id)).run) return admitNotice(tx, root, root.id, notice);
					// A repeated beat may already exist without this story. Never attach a receipt to that input.
					const existing = await tx.submissionByRequest(root.id, notice.requestId);
					if (existing) return existing.id;
					const receipt = await tx.doc(RadioReview, root.id);
					const previous = receipt.input === undefined ? undefined : await tx.submission(receipt.input);
					const retry = previous?.status === "unanswered" && previous.reason !== "aborted";
					const lead = options.radio(receipt, at, options.open?.canAskRadio, retry);
					if (!lead) return admitNotice(tx, root, root.id, notice);
					const input = await admitNotice(tx, root, root.id, { ...notice, content: content + "\n\n" + lead.text });
					receipt.lead = lead.lead;
					receipt.sent = lead.day;
					receipt.input = input;
					return input;
				}, BG);
				const settled = await (await harness.submission(id, BG))!.wait(BG);
				if (settled.status !== "done") return log.warn("heartbeat_unanswered", { status: settled.status });
				// Only now: a check that never got an answer brings them again.
				signIns?.told();
				const answer = answerText((await root.commit((tx) => tx.entry(settled.answer!), BG))?.model?.[0]);
				if (isQuiet(answer) || answer.trim() === "") return log.info("heartbeat_quiet", {});
				log.info("heartbeat_spoke", { chars: answer.length });
			} finally {
				busy = false;
			}
		};
		const timer = setInterval(() => void tick().catch((error) => log.warn("heartbeat_failed", { error: (error as Error).message })), options.tickMs ?? 60_000);
		return () => clearInterval(timer);
	};
	/** Whether a check is due now, so the open-items pass lets the heartbeat go first. */
	const due = (at: Date) => !busy && within(at, options.window) && at.getTime() - last().at >= config.everyMinutes * 60_000;
	return { start, due };
}

function prompt({ chatting, since, lines, mail, recall = "", signIns = "", open = "", instructions, at }: { chatting: boolean; since: Receipt; lines: string[]; mail: string; recall?: string; signIns?: string; open?: string; instructions: string; at: Date }): string {
	const earlier = new Set(since.lines);
	const changed = lines.filter((line) => !earlier.has(line));
	const first = since.at === 0 || new Date(since.at).toDateString() !== at.toDateString();
	return [
		`[heartbeat] A private heartbeat: ${User()} does not see this or anything you do for it, only a message you choose to send them. Look at the moment, in your now section and the conversation, against your standing instructions below, and decide whether anything is worth their attention now.`,
		chatting
			? `${User()} is chatting with you right now, so raising something is simply your next line in the conversation, even if it changes the subject.`
			: `${User()} is not chatting with you right now, so a message interrupts them wherever they are. Send one only when it is worth that, and only once: you can see what you already raised.`,
		first ? "This is your first check today." : changed.length > 0 ? `Since your last check:\n${changed.map((l) => `- ${l}`).join("\n")}` : "Nothing in your now section changed since your last check.",
		...(mail ? [mail] : []),
		...(recall ? [recall] : []),
		...(signIns ? [signIns] : []),
		...(open
			? [
					`Your promises, as your first check today finds them:\n${open}\nIn this first check, tell ${user()} in one short morning note what you moved or closed overnight, and ask the questions on your items that are waiting for them and not asked yet, together; then mark each one asked with update_promise. Leave out what they already know, and leave the note out entirely when nothing moved and nothing waits for them.`,
				]
			: []),
		instructions ? `Your standing instructions, from HEARTBEAT.org:\n${instructions}` : "You have no HEARTBEAT.org yet; use your judgment.",
		`If nothing is worth raising, answer with exactly ${QUIET} and nothing else. Otherwise answer with only your message to ${user()}, in the markup of where they last spoke, as you would write it to them unprompted.`,
	].join("\n\n");
}

function instructions(file: string | undefined): string {
	if (file === undefined) return "";
	try {
		return readFileSync(file, "utf8").trim();
	} catch {
		return "";
	}
}

/** Whether `at` falls in [start, end) local time; a window may cross midnight. */
export function within(at: Date, { start, end }: { start: string; end: string }): boolean {
	const minutes = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3));
	const [from, to, now] = [minutes(start), minutes(end), at.getHours() * 60 + at.getMinutes()];
	return from <= to ? now >= from && now < to : now >= from || now < to;
}

/** The words of a user message, "" for any other. */
export function userText(m: Message): string {
	if (m.role !== "user") return "";
	return typeof m.content === "string" ? m.content : m.content.flatMap((b) => (b.type === "text" ? [b.text] : [])).join(" ");
}

/** The words of a settled answer, as the model wrote them. */
export function answerText(message: unknown): string {
	const content = (message as { content?: unknown })?.content;
	if (!Array.isArray(content)) return "";
	return cutSlides(content.filter((block) => block.type === "text").map((block) => block.text).join("")).text.trim();
}
