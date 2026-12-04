// The serialized names are also used by older clients and transcripts.
export const SOURCES = ["cli", "tui", "gui", "app", "tgm", "web"] as const;
const ALIASES = { kitty: "tui", apk: "app", telegram: "tgm" } as const;
export type Source = (typeof SOURCES)[number] | keyof typeof ALIASES;
export const sourceName = (source: string) => Object.hasOwn(ALIASES, source) ? ALIASES[source as keyof typeof ALIASES] : source;
export const sourceNames = (source: string): string[] => {
	const canonical = sourceName(source);
	return [canonical, ...Object.entries(ALIASES).filter(([, target]) => target === canonical).map(([alias]) => alias)];
};
const clients = new Set<string>(SOURCES);
export const isClientSource = (source: string) => clients.has(source);

const SURFACES = ["gui", "app", "tgm"] as const;
export type Surface = (typeof SURFACES)[number];
const surfaces = new Set<unknown>(SURFACES);
export const isSurface = (value: unknown): value is Surface => surfaces.has(value);
export const surfaceName = (value: unknown): Surface | undefined => {
	if (typeof value !== "string") return undefined;
	const name = sourceName(value);
	return isSurface(name) ? name : undefined;
};

// A notice can be visible without being user input. Old reminders are visible and route their replies.
const NOTICE_SOURCES = {
	work: { private: true, legacyLabel: true },
	follow: { private: true, legacyLabel: true },
	watch: { private: true, legacyLabel: false },
	reminder: { private: false, legacyLabel: true },
	heartbeat: { private: true, legacyLabel: false },
};
const notices = new Map<string, { private: boolean; legacyLabel: boolean }>(Object.entries(NOTICE_SOURCES));
export const isPrivateSource = (source: string) => notices.get(source)?.private === true;
export const isNoticeSource = (source: string) => notices.has(source);

const noticeTag = new RegExp(`^\\[(${[...notices.keys()].join("|")})\\b`);
const legacyLabel = new RegExp(`^\\[(${[...notices].filter(([, n]) => n.legacyLabel).map(([name]) => name).join("|")})[\\] ]\\s*`);
export const matchLegacyNotice = (text: string) => legacyLabel.exec(text);
export const isNoticeText = (text: string) => noticeTag.test(text);
// [/stop] is a conversation boundary, not a notice. Keep the historic prefix checks.
export const isJuneInputText = (text: string) => /^\[\/stop\b/.test(text) || isNoticeText(text);
