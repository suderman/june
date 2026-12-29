import assert from "node:assert/strict";
import { test } from "node:test";
import { answerDialog, answerable, permissionAsk, permissionPrompt } from "../src/answer.ts";

// Claude Code v2.1's permission prompt as hc read it on kit, 2026-12-11 (the rules shortened).
const PROMPT = [
	"❯ Run the shell command: date > now.txt",
	"● Writing current date to now.txt",
	"  ⎿  $ date > now.txt",
	"─".repeat(60),
	" Bash command",
	" Write current date to now.txt",
	"╌".repeat(60),
	" date > now.txt",
	"╌".repeat(60),
	" Do you want to proceed?",
	" ❯ 1. Yes",
	"   2. Yes, and always allow access to /tmp/permprobe from this project",
	"   3. Yes, and switch to auto mode · auto mode handles these prompts for you",
	"   4. No",
	" Tab to amend · ctrl+x r to report unwanted prompt · Esc to cancel",
	"",
].join("\n");
// Its question dialog, which the floor does not answer yet.
const QUESTION = ["  Ask · Drink", "  Do you prefer tea or coffee?", "  ❯ 1. Tea", "       You prefer tea.", "    2. Coffee", "    3. Type something else", "  ↑/↓ to navigate · Enter to select · Esc to cancel"].join("\n");

test("Claude Code's permission prompt is told from its other dialogs by hc's status and its screen", () => {
	assert.equal(permissionPrompt(PROMPT), "Do you want to proceed?");
	assert.equal(permissionPrompt(QUESTION), undefined);
	assert.equal(permissionPrompt(PROMPT.replace(" ❯ 1. Yes", " ❯ 1. Sure")), undefined, "a first choice other than Yes is not the one June knows");
	assert.equal(permissionPrompt(PROMPT.replace("   4. No", "   4. Never")), undefined);
	assert.equal(answerable({ app: "claude-code", kind: "permission" }), true);
	assert.equal(answerable({ app: "claude-code", kind: "question" }), false);
	assert.equal(answerable({ app: "codex", kind: "permission" }), false);
});

test("an answer presses 1 to allow once or Esc to deny, only while the prompt the floor showed is on screen", async () => {
	const msg = "approve Bash: date > now.txt";
	let status: any = { state: "blocked", app: "claude-code", kind: "permission", msg };
	let screen = PROMPT;
	const pressed: string[][] = [];
	const herdr = {
		terminal: async () => ({ state: "live", status }) as any,
		read: async () => screen,
		keys: async (host: string, target: string, keys: readonly string[]) => { pressed.push([host, target, ...keys]); },
	};
	await answerDialog(herdr, "cog", "t7", "allow", msg);
	await answerDialog(herdr, "cog", "t7", "deny", msg);
	assert.deepEqual(pressed, [["cog", "t7", "1"], ["cog", "t7", "esc"]]);
	await assert.rejects(answerDialog(herdr, "cog", "t7", "allow", "approve Bash: rm -rf /"), /The prompt has changed/);
	await assert.rejects(answerDialog(herdr, "cog", "t7", "always" as never, msg), /allow or deny/);
	screen = QUESTION;
	await assert.rejects(answerDialog(herdr, "cog", "t7", "allow", msg), /not the one June knows/);
	status = { state: "blocked", app: "claude-code", kind: "question", msg: "answer: Tea or coffee?" };
	await assert.rejects(answerDialog(herdr, "cog", "t7", "allow", "answer: Tea or coffee?"), /cannot answer claude-code's question/);
	status = { state: "working", app: "claude-code" };
	await assert.rejects(answerDialog(herdr, "cog", "t7", "allow", msg), /no longer waiting/);
	assert.equal(pressed.length, 2, "a refused answer presses nothing");
});

// Claude Code v2.1.358's prompts as hc read them on kit, 2026-12-29: a bar beside a command, a file's lines numbered.
const framed = (head: string[], body: string[], question = "Do you want to proceed?") => ["● Working on it", "─".repeat(60), ...head.map((l) => ` ${l}`), "╌".repeat(60), ...body, "╌".repeat(60), ` ${question}`, " ❯ 1. Yes", "   2. Yes, and switch to auto mode", "   3. No", " tab to amend · esc to cancel"].join("\n");

test("a permission prompt is read whole from its screen, and told from another", () => {
	const bash = framed(["Bash command", "Make one, then tidy"], [" │ touch one.txt", " │ ────────────────────────────", " │ rm two.txt"]);
	assert.equal(permissionAsk(bash)?.text, "touch one.txt\n────────────────────────────\nrm two.txt\n\nMake one, then tidy", "a rule in the command is not the frame's");
	assert.equal(permissionAsk(framed(["Create file", "hello.txt"], ["  1 alpha", "  2 beta"], "Do you want to create hello.txt?"))?.text, "Create file hello.txt\n\n 1 alpha\n 2 beta");
	assert.equal(permissionAsk(PROMPT)?.text, "date > now.txt\n\nWrite current date to now.txt", "the older prompt, without the bar");
	const wide = framed(["Bash command"], [" │ rm one.txt two.txt"]);
	assert.equal(permissionAsk(wide)?.id, permissionAsk(framed(["Bash command"], [" │ rm one.txt", " │  two.txt"]))?.id, "wrapped elsewhere it is the same");
	assert.notEqual(permissionAsk(wide)?.id, permissionAsk(framed(["Bash command"], [" │ rm one.txt six.txt"]))?.id);
	assert.equal(permissionAsk(bash.split("\n").slice(2).join("\n")), undefined, "one whose top is off the screen is not all there");
	assert.equal(permissionAsk(QUESTION), undefined);
});

test("a prompt hc does not name is answered only by its id, and never in place of the next one", async () => {
	const first = framed(["Bash command"], [" │ touch a b c"]);
	let screen = first;
	const pressed: string[] = [];
	const herdr = { terminal: async () => ({ state: "live", status: { state: "blocked", app: "claude-code", kind: "permission", msg: "permission prompt" } }) as any, read: async () => screen, keys: async (_h: string, _t: string, keys: readonly string[]) => { pressed.push(...keys); } };
	const id = permissionAsk(first)!.id;
	await assert.rejects(answerDialog(herdr, "cog", "t7", "allow", "permission prompt"), /too long to answer/);
	await answerDialog(herdr, "cog", "t7", "allow", "permission prompt", id);
	screen = framed(["Bash command"], [" │ rm a b c"]);
	await assert.rejects(answerDialog(herdr, "cog", "t7", "allow", "permission prompt", id), /The prompt has changed/);
	assert.deepEqual(pressed, ["1"]);
});
