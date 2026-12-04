// The daemon and desktop launcher accept the same configured listener origins.
import { readFileSync } from "node:fs";

type DaemonAddress = { daemonHost?: string; daemonUrl?: string };

// Qt rejects malformed DNS labels that the WHATWG parser tolerates.
const hostLabel = /^[a-z0-9_](?:[a-z0-9_-]{0,61}[a-z0-9_])?$/;

/** The host in an SSH destination such as jon@kit, as the daemon's listener is named for it: june.kit. */
export const hostOfDestination = (destination: string) => destination.replace(/^[^@]*@/, "");

export function daemonAddressOf(raw: unknown): DaemonAddress {
	if (raw === undefined) return {};
	if (raw === null || typeof raw !== "object" || Array.isArray(raw)) throw new Error("topology must be an object");
	const { daemonHost, daemonUrl } = raw as Record<string, unknown>;
	if (daemonHost !== undefined && (typeof daemonHost !== "string" || !/^[a-z0-9][a-z0-9-]*$/.test(daemonHost)))
		throw new Error("topology.daemonHost must be a plain host name");
	if (daemonUrl !== undefined) {
		const url = typeof daemonUrl === "string" ? URL.parse(daemonUrl) : null;
		if (!url || !["ws:", "wss:"].includes(url.protocol) || !url.hostname || url.username || url.password ||
			url.pathname !== "/" || url.search || url.hash ||
			(!url.hostname.startsWith("[") && !url.hostname.replace(/\.$/, "").split(".").every((label) => hostLabel.test(label))))
			throw new Error("topology.daemonUrl must be a ws:// or wss:// origin");
		return { ...raw, daemonUrl: url.origin + "/" };
	}
	return raw as DaemonAddress;
}

if (import.meta.main) {
	try {
		const address = daemonAddressOf(JSON.parse(readFileSync(process.argv[2]!, "utf8")).topology);
		const destination = process.env.JUNE_DAEMON_HOST || address.daemonHost;
		const host = destination && hostOfDestination(destination);
		console.log(address.daemonUrl ?? (host ? `wss://june.${host}/` : ""));
	} catch (error) {
		console.error("june-desktop:", error instanceof SyntaxError ? "config.json is not valid JSON" : (error as Error).message);
		process.exitCode = 1;
	}
}
