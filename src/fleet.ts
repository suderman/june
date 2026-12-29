// Inventory drives membership. Tailscale is only an observation source, never a source of runner names.
import { readdir } from "node:fs/promises";
import { runProcess, type Run } from "./tools/herdr.ts";

export type Fleet = {
	at: number;
	hosts: { host: string; online?: boolean; seenAt?: number; uptime?: number }[];
};

export async function inventory(dir = "/etc/nixos/hosts"): Promise<string[]> {
	return (await readdir(dir, { withFileTypes: true }))
		.filter(d => d.isDirectory() && d.name !== "iso" && d.name !== "sim" && /^[a-z0-9][a-z0-9-]{0,62}$/.test(d.name))
		.map(d => d.name).sort();
}

type Peer = { HostName?: string; Online?: boolean; LastSeen?: string };

export async function tailnet(run: Run = runProcess): Promise<Peer[]> {
	try {
		const status = JSON.parse(await run(["tailscale", "status", "--json"], 3000));
		if (status.BackendState === "Running" && status.Self?.Online === true)
			return [status.Self, ...Object.values(status.Peer ?? {})] as Peer[];
	} catch { /* Keep the inventory even when local status is unavailable. */ }
	return [];
}

export function fleet(names: string[], peers: Peer[], uptimes: Map<string, number | undefined>, at: number): Fleet {
	return { at, hosts: names.map(host => {
		const matches = peers.filter(p => p?.HostName === host);
		const peer = matches.length === 1 ? matches[0] : undefined;
		const online = typeof peer?.Online === "boolean" ? peer.Online : undefined;
		// Online peers can retain an older disconnect time. Never use handshake or key creation as boot time.
		const seen = online === false && typeof peer?.LastSeen === "string" ? Date.parse(peer.LastSeen) : 0;
		const uptime = uptimes.get(host);
		return {
			host, online, seenAt: seen > 0 && seen <= at ? seen : undefined,
			uptime: typeof uptime === "number" && Number.isFinite(uptime) && uptime >= 0 ? Math.floor(uptime) : undefined,
		};
	}) };
}
