import assert from "node:assert/strict";
import { test } from "node:test";
import { answerDialog, answerable, permissionPrompt } from "../src/answer.ts";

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
