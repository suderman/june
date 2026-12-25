import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:net";
import { join } from "node:path";
import { test } from "node:test";
import { Client, readLines, writeLine } from "../src/protocol.ts";
import { tempDir } from "./helpers.ts";

test("in-flight requests share their ID's reply and a disconnect rejects only outstanding requests", async (t) => {
	const tmp = await tempDir();
	t.after(tmp.cleanup);
	const path = join(tmp.dir, "client.sock");
	let count = 0;
	const server = createServer((socket) => {
		readLines(socket, (request) => {
			const { requestId } = request as { requestId: string };
			if (requestId === "disconnect") socket.end();
			else if (requestId === "answer") writeLine(socket, { requestId, type: "reply", text: String(++count) });
		});
	});
	server.listen(path);
	t.after(() => { server.close(); });
	await once(server, "listening");
	const client = await Client.open(path);
	t.after(() => client.close());
	const ask = (requestId: string) => client.request({ op: "command", name: "help", args: "", requestId });
	const replies = await Promise.allSettled([ask("answer"), ask("answer"), ask("pending"), ask("disconnect")]);
	assert.equal(count, 1);
	assert.deepEqual(replies.slice(0, 2), Array(2).fill({ status: "fulfilled", value: { type: "reply", requestId: "answer", text: "1" } }));
	for (const reply of replies.slice(2)) {
		assert.equal(reply.status, "rejected");
		assert.match(reply.reason.message, /closed/);
	}
	await client.closed;
	await assert.rejects(ask("late"), /closed/);
});
