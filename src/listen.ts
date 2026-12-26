import { spawn, type ChildProcess } from "node:child_process";
import { randomUUID } from "node:crypto";
import type { Client, Reply } from "./protocol.ts";

export function speaker(client: Pick<Client, "on" | "request">, changed: (status: string) => void) {
	let mode: "manual" | "auto" | "quiet" = "quiet";
	let generation = "";
	let playing: ChildProcess | undefined;
	function stop() {
		generation = "";
		playing?.kill();
		playing = undefined;
	}
	async function choose(next: typeof mode, item?: string) {
		stop();
		mode = next;
		generation = randomUUID();
		changed(mode);
		const reply = await client.request({ op: "speech", requestId: generation, mode, item });
		if (reply.type === "error") { stop(); mode = "quiet"; changed("unavailable"); }
	}
	client.on((reply: Reply) => {
		if (!generation || reply.type !== "speech" || reply.generation !== generation || reply.state === "ack") return;
		if (reply.state === "quiet") { stop(); mode = "quiet"; }
		if (reply.state === "unavailable" || reply.state === "idle") {
			playing?.kill();
			playing = undefined;
		}
		changed(reply.state === "idle" ? mode : reply.state);
		if (reply.state !== "audio" || !reply.pcm || !reply.ticket || mode === "quiet") return;
		const child = playing = spawn("pw-play", ["--raw", "--rate", "24000", "--channels", "1", "--format", "s16", "--media-role", "Communication", "-"],
			{ stdio: ["pipe", "ignore", "ignore"], timeout: 33000 });
		child.on("error", () => {});
		child.stdin!.on("error", () => {});
		child.stdin!.end(Buffer.from(reply.pcm, "base64"));
		child.once("close", (code) => {
			if (playing !== child) return;
			playing = undefined;
			if (code !== 0) {
				void choose("quiet").catch(stop);
				changed("unavailable");
			} else void client.request({ op: "speech", requestId: randomUUID(), mode: "ended", ticket: reply.ticket }).catch(stop);
		});
	});
	return { choose, stop, mode: () => mode };
}
