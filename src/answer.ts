// The user's answer to a blocked session's dialog from the floor (Jon, 2026-12-11: Claude Code's permission prompt
// first). Each harness draws its dialogs with its own keys, so only the ones known here are answered: Claude Code's
// "Do you want to proceed?" takes 1 for its first choice, Yes (allow once), and Esc to cancel (deny, after which Claude
// asks what to do instead). The prompt is checked just before any key, through hc's status and the screen, so a key
// never lands in a dialog the user did not see.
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

/**
 * Answer the dialog of TERMINAL on HOST with ANSWER, if it still asks EXPECT (the dialog's msg the floor showed).
 * Throws, pressing nothing, when it does not.
 */
export async function answerDialog(herdr: Pick<Herdr, "terminal" | "read" | "keys">, host: string, terminal: string, answer: Answer, expect: string): Promise<void> {
	if (answer !== "allow" && answer !== "deny") throw new Error("An answer is allow or deny");
	if (typeof expect !== "string" || expect === "") throw new Error("An answer needs the prompt the floor showed");
	const t = await herdr.terminal(host, terminal);
	const status = t?.state === "live" ? t.status : undefined;
	if (status?.state !== "blocked") throw new Error("It is no longer waiting on a prompt");
	if (!answerable(status ?? undefined)) throw new Error(`June cannot answer ${status?.app || "this agent"}'s ${status?.kind || "dialog"} from the floor yet; open it`);
	if (status?.msg !== expect) throw new Error("The prompt has changed; look again");
	if (permissionPrompt(await herdr.read(host, terminal, 0)) === undefined) throw new Error("The prompt on its screen is not the one June knows; open it");
	await herdr.keys(host, terminal, answer === "allow" ? ["1"] : ["esc"]);
}
