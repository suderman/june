export type Provider = "openai" | "anthropic" | "google";
export type HarnessName = "claude" | "codex" | "pi" | "opencode" | "agy";

export type EffortCli =
	| { readonly kind: "flag"; readonly flag: string }
	| { readonly kind: "config"; readonly flag: string; readonly key: string; readonly maxAs?: string };

export type InstructionsCli =
	| { readonly kind: "flag"; readonly flag: string }
	| { readonly kind: "config"; readonly flag: string; readonly key: string }
	| { readonly kind: "prepend-prompt" };

export type ResumeSpec =
	| { readonly kind: "flag"; readonly flag: string }
	| { readonly kind: "subcommand"; readonly subcommand: string }
	| { readonly kind: "session-file"; readonly flag: string };

export type HarnessSpec = {
	readonly provider: Provider;
	readonly aliases?: readonly string[];
	readonly colours: { readonly eye: string; readonly band: string; readonly paper: string; readonly neon: string };
	readonly account: {
		/** The variable that points the harness at an account folder. */
		readonly env?: string;
		/** Or a flag that does, given the folder relative to `relativeTo` under $HOME (the harness refuses absolute paths). */
		readonly folderFlag?: { readonly flag: string; readonly relativeTo: string };
		/** A file in the account folder the wrapper dates into the future at each launch, as for Antigravity's
		 * "keyring unavailable" marker, which keeps the login in the folder instead of the shared keyring item. */
		readonly marker?: string;
		readonly base: string;
		readonly subdir?: string;
		readonly own: readonly string[];
		/** Folders of `base` holding its sessions, made before the harness first runs so that no account starts its own. */
		readonly stores?: readonly string[];
		readonly extraEnv?: Readonly<Record<string, string>>;
		readonly command: string;
		/**
		 * Arguments every launch through an account's wrapper puts first. Codex takes --no-daemon: its shared background
		 * server keeps the environment of the terminal that first started it, so every later session's commands saw that
		 * terminal's HC_TERMINAL_ID, and the dispatcher refused their finish (Jon, 2026-12-19).
		 */
		readonly args?: readonly string[];
	};
	readonly cli: {
		readonly modelFlag: string;
		readonly modelPrefix?: string;
		readonly effort?: EffortCli;
		readonly instructions?: InstructionsCli;
		readonly nameFlag?: string;
		readonly promptFlag?: string;
	};
	readonly dispatch:
		| {
			readonly launchable: true;
			readonly flags: readonly string[];
			readonly defaultModelEnv?: boolean;
			readonly sessionIdFlag?: string;
			readonly resume: ResumeSpec;
			readonly sessionLookup: string;
		}
		| { readonly launchable: false };
};

export const HARNESSES: Record<HarnessName, HarnessSpec>;
export const OTHER_HARNESS_COLOURS: { readonly eye: string; readonly band: string; readonly paper: string; readonly neon: string };
export const HARNESS_NAMES: readonly HarnessName[];
export const LAUNCHABLE_HARNESSES: readonly HarnessName[];
export const HARNESS_ALIASES: Readonly<Record<string, HarnessName>>;
export const HARNESS_TONES: {
	readonly paper: Readonly<Record<HarnessName | "other", string>>;
	readonly neon: Readonly<Record<HarnessName | "other", string>>;
};
