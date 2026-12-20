// Sign-ins the agent browser lost, for the heartbeat. A keep-alive outside June visits the sites open in that browser and
// writes the ones that kept failing, even on a fresh look, to a file: {"sites": {ORIGIN: {"incident": {"kind", "since"}}}}.
// June hears of each incident once. One that ends leaves the file, so the next one, with a new `since`, is news again.
// Only the host name, the kind and the time reach her, each checked here, whatever else the file holds.
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Config } from "./config.ts";
import { localStamp } from "./journal.ts";
import type { Logger } from "./runtime.ts";
import { User, user } from "./user.ts";

const KINDS: Record<string, string> = {
	"signed-out": "signed out; it needs a new sign-in",
	unverified: "could not be checked; it may or may not be signed out, so it needs a look",
};

type Incident = { key: string; host: string; kind: string; since: number };

export function createSignIns(options: { config: NonNullable<Config["signIns"]>; state: string; log: Logger }): { pending(): { text: string; told(): void } | undefined } {
	const { config, log } = options;
	const toldFile = join(options.state, "sign-ins.json");

	const open = (): Incident[] => {
		let text: string;
		try {
			text = readFileSync(config.file, "utf8");
		} catch {
			return [];
		}
		try {
			const { sites } = JSON.parse(text) as { sites?: Record<string, { incident?: { kind?: unknown; since?: unknown } }> };
			return Object.entries(sites ?? {}).flatMap(([origin, site]) => {
				const url = URL.canParse(origin) ? new URL(origin) : undefined;
				const kind = String(site?.incident?.kind);
				const since = Date.parse(String(site?.incident?.since));
				if (url?.origin !== origin || !/^https?:$/.test(url.protocol) || !Object.hasOwn(KINDS, kind) || Number.isNaN(since)) return [];
				return [{ key: `${origin} ${since}`, host: url.host, kind, since }];
			});
		} catch {
			// The error could quote the file.
			log.warn("sign_ins_unreadable", {});
			return [];
		}
	};

	const told = (): string[] => {
		try {
			const { told } = JSON.parse(readFileSync(toldFile, "utf8")) as { told?: unknown };
			return Array.isArray(told) ? told.map(String) : [];
		} catch {
			return [];
		}
	};

	const pending = () => {
		const incidents = open();
		const before = told();
		const fresh = incidents.filter((each) => !before.includes(each.key));
		if (fresh.length === 0) return undefined;
		return {
			text: [
				`Sign-ins in the agent browser that need ${user()}. Each site failed repeated visits and then a fresh look at its front page. You are told of each only this once, so tell ${user()} about them in this check, in one short message, unless they already know:`,
				...fresh.map((each) => `- ${each.host}, since ${Object.values(localStamp(new Date(each.since))).join(" ")}: ${KINDS[each.kind]}.`),
				`${User()} signs in there themselves. Do not open, reload or sign in to these sites for this.`,
			].join("\n"),
			told: () => {
				mkdirSync(options.state, { recursive: true });
				// What ended drops out with it.
				const keys = [...before.filter((key) => incidents.some((each) => each.key === key)), ...fresh.map((each) => each.key)];
				writeFileSync(`${toldFile}.tmp`, `${JSON.stringify({ told: keys })}\n`);
				renameSync(`${toldFile}.tmp`, toldFile);
				log.info("sign_ins_told", { count: fresh.length });
			},
		};
	};
	return { pending };
}
