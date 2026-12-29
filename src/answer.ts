// The user's answer to a blocked session's dialog from the floor (Jon, 2026-12-11: Claude Code's permission prompt
// first). Each harness draws its dialogs with its own keys, so only the ones known here are answered: Claude Code's
// "Do you want to proceed?" takes 1 for its first choice, Yes (allow once), and Esc to cancel (deny, after which Claude
// asks what to do instead). The prompt is checked just before any key, through hc's status and the screen, so a key
// never lands in a dialog the user did not see.
import { createHash } from "node:crypto";
import type { Herdr } from "./tools/herdr.ts";

export type Answer = "allow" | "deny";

/** Whether a blocked session's DIALOG (hc's status) is one the floor can answer. */
export function answerable(dialog: { app?: string; kind?: string } | undefined): boolean {
	return dialog?.app === "claude-code" && dialog.kind === "permission";
}

/**
 * Whether SCREEN's last lines show Claude Code's permission prompt: its question, then a choice list whose first is Yes
 * and one of which is No. Returns the question's line, or undefined.
 */
export function permissionPrompt(screen: string): string | undefined {
	const lines = screen.split("\n").map((l) => l.replace(/\s+$/, "")).filter((l) => l.trim() !== "").slice(-30);
	const at = lines.findLastIndex((l) => /^\s*Do you want to .+\?\s*$/.test(l));
	if (at < 0) return undefined;
	const after = lines.slice(at + 1, at + 9);
	const yes = /^\s*(?:❯\s*)?1\.\s+Yes\s*$/.test(after[0] ?? "");
	const no = after.some((l) => /^\s*(?:❯\s*)?\d\.\s+No\b/.test(l));
	return yes && no ? lines[at]!.trim() : undefined;
}

/** What a permission prompt asks: TEXT, all of it, and ID, which another prompt does not share. */
export type Ask = { id: string; text: string };

/**
 * What the permission prompt on SCREEN asks to do, whole, or undefined when it is not all there. hc's own words for a
 * prompt are only "permission prompt" once a command is long, so they neither show it nor tell it from the next one.
 * Claude Code rules it off from the first column, above its title (─) and around the command or change (╌), and indents
 * everything inside, so nothing asked can pass for the rule. ID leaves the spaces out: a resized terminal wraps the same
 * prompt elsewhere.
 */
export function permissionAsk(screen: string): Ask | undefined {
	const question = permissionPrompt(screen);
	if (question === undefined) return undefined;
	const lines = screen.split("\n").map((l) => l.replace(/\s+$/, ""));
	const end = lines.findLastIndex((l) => l.trim() === question);
	const top = lines.slice(0, end).findLastIndex((l) => /^─{20,}$/.test(l));
	if (top < 0) return undefined;
	const parts: string[][] = [[]];
	for (const line of lines.slice(top + 1, end)) {
		if (/^╌{20,}$/.test(line)) parts.push([]);
		else if (line !== "") parts.at(-1)!.push(line.replace(/^ (?:│ ?)?/, ""));
	}
	const [head = [], ...rest] = parts;
	const body = rest.flat().join("\n");
	const [title = "", ...about] = head.map((l) => l.trim());
	if (title === "") return undefined;
	// A command comes before what the agent says of it; a file's change after the file's name.
	const text = (title === "Bash command" ? [body, about.join("\n")] : [[title, ...about].join(" "), body]).filter((x) => x !== "").join("\n\n");
	if (text === "") return undefined;
	return { id: createHash("sha256").update([...head, body, question].join("\n").replace(/\s+/g, "")).digest("hex").slice(0, 16), text };
}

/** Whether hc's words for a prompt, MSG, do not say which prompt it is: too long for it to name, or for the floor to be sent. */
const vague = (msg: string) => msg === "permission prompt" || msg.length > 300;

/**
 * Answer the dialog of TERMINAL on HOST with ANSWER, if it still asks EXPECT (the dialog's msg the floor showed) and is
 * PROMPT (its Ask's id), which one whose words do not name it needs. Throws, pressing nothing, when it is not.
 */
export async function answerDialog(herdr: Pick<Herdr, "terminal" | "read" | "keys">, host: string, terminal: string, answer: Answer, expect: string, prompt?: string): Promise<void> {
	if (answer !== "allow" && answer !== "deny") throw new Error("An answer is allow or deny");
	if (typeof expect !== "string" || expect === "") throw new Error("An answer needs the prompt the floor showed");
	const t = await herdr.terminal(host, terminal);
	const status = t?.state === "live" ? t.status : undefined;
	if (status?.state !== "blocked") throw new Error("It is no longer waiting on a prompt");
	if (!answerable(status ?? undefined)) throw new Error(`June cannot answer ${status?.app || "this agent"}'s ${status?.kind || "dialog"} from the floor yet; open it`);
	const msg = String(status?.msg ?? "");
	if (msg.slice(0, 300) !== expect) throw new Error("The prompt has changed; look again");
	if (prompt === undefined && vague(msg)) throw new Error("The prompt is too long to answer from here; open it");
	const screen = await herdr.read(host, terminal, 0);
	if (permissionPrompt(screen) === undefined) throw new Error("The prompt on its screen is not the one June knows; open it");
	if (prompt !== undefined && permissionAsk(screen)?.id !== prompt) throw new Error("The prompt has changed; look again");
	await herdr.keys(host, terminal, answer === "allow" ? ["1"] : ["esc"]);
}
