// Model access through pi-ai. The provider comes from Pi's own models.json, so codex-lb is configured once.
import { readFileSync } from "node:fs";
import { createModels, createProvider, envApiKeyAuth, type Api, type AssistantMessageEvent, type Model, type MutableModels, type Provider } from "@earendil-works/pi-ai";
import { AssistantMessageEventStream } from "@earendil-works/pi-ai/utils/event-stream";
import { openaiCodexProvider } from "@earendil-works/pi-ai/providers/openai-codex";
import { openAIResponsesApi } from "@earendil-works/pi-ai/api/openai-responses.lazy";
import { openAICompletionsApi } from "@earendil-works/pi-ai/api/openai-completions.lazy";

type PiProvider = {
	name?: string;
	baseUrl: string;
	api: string;
	apiKey?: string;
	headers?: Record<string, string>;
	models: Array<Record<string, unknown> & { id: string }>;
};

const APIS = { "openai-responses": openAIResponsesApi, "openai-completions": openAICompletionsApi } as const;

/** Build `id` from a Pi models.json. Its `apiKey` must name an environment variable (`$NAME`), never hold a key. */
export function providerFromPiModels(file: string, id: string): Provider {
	const json = JSON.parse(readFileSync(file, "utf8")) as { providers?: Record<string, PiProvider> };
	const entry = json.providers?.[id];
	if (entry === undefined) throw new Error(`${file} defines no provider ${JSON.stringify(id)}`);
	const api = APIS[entry.api as keyof typeof APIS];
	if (api === undefined) throw new Error(`provider ${id}: unsupported api ${entry.api}`);
	const keyVar = /^\$\{?([A-Za-z_][A-Za-z0-9_]*)\}?$/.exec(entry.apiKey ?? "")?.[1];
	if (entry.apiKey !== undefined && keyVar === undefined)
		throw new Error(`provider ${id}: apiKey must reference an environment variable`);
	return createProvider({
		id,
		name: entry.name ?? id,
		baseUrl: entry.baseUrl,
		...(entry.headers ? { headers: entry.headers } : {}),
		auth: { apiKey: envApiKeyAuth(`${id} API key`, keyVar ? [keyVar] : []) },
		models: entry.models.map((model) => ({
			name: model.id,
			reasoning: false,
			input: ["text"],
			cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
			contextWindow: 128_000,
			maxTokens: 32_000,
			...model,
			api: entry.api,
			provider: id,
			baseUrl: entry.baseUrl,
			type: "chat",
		})) as never,
		api: api(),
	});
}

/** The ChatGPT subscription provider: June signs in through one of Pi's account logins rather than a proxy. */
export const DIRECT_PROVIDER = "openai-codex";

/** A provider by id: ChatGPT's own for openai-codex, else from Pi's models.json. */
export function juneProvider(providersFile: string, id: string): Provider {
	return id === DIRECT_PROVIDER ? (openaiCodexProvider() as unknown as Provider) : providerFromPiModels(providersFile, id);
}

/** Models whose keys come from `secrets` first, then the process environment, and OAuth sign-ins from `credentials`. */
export function createJuneModels(secrets: Readonly<Record<string, string>>, credentials?: NonNullable<Parameters<typeof createModels>[0]>["credentials"]): MutableModels {
	return createModels({
		...(credentials ? { credentials } : {}),
		authContext: {
			env: async (name) => secrets[name] ?? process.env[name],
			fileExists: async () => false,
		},
	});
}

/** The ChatGPT logins June's direct requests sign in with: the one in use, and a way to set one aside. */
export type Logins = { slot(): Promise<{ name: string }>; exhausted(name: string, until: number): void };

const USAGE_LIMIT = /usage limit|usage_limit_reached/i;
const ATTEMPTS = 3;

/** When a login that ran out may be tried again: when ChatGPT says, else in a quarter hour, when its quota is read afresh. */
export function retryAt(message: string, now: number): number {
	const minutes = /try again in ~?(\d+)\s*min/i.exec(message)?.[1];
	return now + (minutes !== undefined ? Number(minutes) + 1 : 15) * 60_000;
}

/**
 * Make LOGINS' quota a reason to switch, not to fail: a direct ChatGPT request answered with a usage limit before any
 * output sets that login aside and goes again on the next, up to three logins. Anything already streamed, or any other
 * error, passes through as it came.
 */
export function failOver(models: MutableModels, logins: Logins, log: (message: string) => void = console.error, now = Date.now): void {
	const login = () => logins.slot().then((s) => s.name, () => undefined);
	for (const method of ["stream", "streamSimple"] as const) {
		const send = (models[method] as (model: Model<Api>, context: unknown, options?: unknown) => AssistantMessageEventStream).bind(models);
		(models as unknown as Record<string, unknown>)[method] = (model: Model<Api>, context: unknown, options?: unknown) => {
			if (model.provider !== DIRECT_PROVIDER) return send(model, context, options);
			const out = new AssistantMessageEventStream();
			void (async () => {
				for (let attempt = 1; ; attempt++) {
					const used = await login();
					const held: AssistantMessageEvent[] = [];
					let passing = false;
					let next: string | undefined;
					for await (const event of send(model, context, options)) {
						if (!passing && event.type === "start") {
							held.push(event);
							continue;
						}
						if (!passing && used && attempt < ATTEMPTS && event.type === "error" && event.reason === "error" && USAGE_LIMIT.test(event.error.errorMessage ?? "")) {
							logins.exhausted(used, retryAt(event.error.errorMessage!, now()));
							const other = await login();
							if (other && other !== used) {
								log(`${used} hit its usage limit; going again on ${other}`);
								next = other;
								break;
							}
						}
						if (!passing) for (const e of held.splice(0)) out.push(e);
						passing = true;
						out.push(event);
					}
					if (next) continue;
					for (const e of held) out.push(e);
					out.end();
					return;
				}
			})();
			return out;
		};
	}
}
