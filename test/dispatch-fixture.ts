// What the dispatch tests share. They are in several files because one file's tests run one after another.
import { execFileSync } from "node:child_process";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { Dispatch, taskBody } from "../src/tools/dispatch.ts";
import { Herdr } from "../src/tools/herdr.ts";
import { Org } from "../src/tools/org.ts";
import { orgFixture, tempDir, testConfig } from "./helpers.ts";

export const PROJECT = `#+TITLE: Portal
#+CATEGORY: portal

Repositories:
- portal: [[file:~/src/studio/portal/][local]]

* WORK Existing thread
Body.
`;

export async function fixture() {
	const tmp = await tempDir();
	const root = join(tmp.dir, "org");
	const project = join(root, "projects/portal/portal.org");
	await mkdir(join(root, "projects/portal"), { recursive: true });
	await writeFile(project, PROJECT);
	await mkdir(join(root, "feeds"), { recursive: true });
	await writeFile(join(root, "feeds/asana.org"), "* TODO mirrored\n");
	await writeFile(join(root, "other.org"), "* TODO not on the agenda\n");
	const agenda = join(tmp.dir, "agenda");
	await writeFile(agenda, `${project}\n${join(root, "feeds/asana.org")}\n`);
	const config = { ...testConfig(tmp.dir), org: { root, agendaFiles: agenda, people: join(root, "areas/people.org") }, dispatch: { hosts: ["kit", "cog"], agents: ["pi", "claude"] } };
	const init = join(tmp.dir, "init.el");
	await writeFile(init, `(require 'org)\n(setq org-agenda-files (directory-files-recursively ${JSON.stringify(join(root, "projects"))} "\\\\.org\\\\'"))\n`);
	const edit = await orgFixture(config, tmp.dir, [`ORG_DISPATCH_EMACS_INIT=${init}`]);
	const runs: string[][] = [];
	const dispatch = new Dispatch(new Org(root), config, async (argv, ms) => {
		runs.push([...argv]);
		if (argv[0] === "org-edit" && ["queue-task", "create-project"].includes(argv[1]!)) {
			const out = await edit(argv, ms);
			if (argv[1] === "create-project")
				await writeFile(agenda, await readFile(join(tmp.dir, "org-state/org-dispatch/agenda-files")));
			return out;
		}
		if (argv[0] === "org-edit" && argv[1] === "stop-task") return JSON.stringify({ id: "resume123", title: "Existing thread", state: "HOLD", stopped: true, replay: false });
		if (argv[0] === "org-edit" && argv[1] === "receipt") return JSON.stringify({ written: false });
		if (argv[0] === "org-edit" && argv[1] === "remove-dependencies") return JSON.stringify({ id: "resume123", title: "Existing thread", state: "HOLD", depends: ["id:keep"], written: true });
		if (argv[0] === "org-edit") return JSON.stringify({ id: "resume123", title: "Existing thread", host: "kit", written: true });
		if (argv[0] === "org-dispatch") {
			const { projects } = await new Org(root).projects();
			await writeFile(agenda, projects.map(({ file }) => join(root, file)).join("\n"));
		}
		return "Queued task\t~/src/studio/portal\tsettling\n";
	});
	return { ...tmp, root, project, dispatch, runs, config, edit };
}

export const request = { file: "projects/portal/portal.org", title: "Investigate the flaky login test", host: "kit", review: true, key: "inst:7" };

export const body = "June queued this because Alex asked for it.\n\n** Scope\nFind why login fails one run in ten.";

export const hasDispatcher = (() => {
	try {
		execFileSync("sh", ["-c", "command -v org-dispatch"]);
		return true;
	} catch {
		return false;
	}
})();

export const planTask = (key: string, extra: object = {}) => ({ key, file: request.file, title: `Task ${key}`, body: taskBody({ reason: "Alex asked for a plan.", scope: `Do ${key}.`, checklist: ["Do it"] }), ...extra });

export const removableTask = (state = "AUTO", depends = "id:drop id:keep") => `* ${state} Existing thread
SCHEDULED: <2026-11-10 Tue>
:PROPERTIES:
:ID: resume123
:HOST: kit
:AGENT: pi
:DEPENDS: ${depends}
:END:
:SESSIONS:
- [[herdr:kit/pi:01a1176c-3aa6-7717-a4c6-eaa0aa0a0833@w9:p1][old run]]
:END:
Keep this scope. Wait for Drop before making art.

** Dialog
- Jon [2026-11-07 Sat 22:00] Wait for Drop.
- Agent [2026-11-07 Sat 22:01] Paused for Drop.

* TODO Keep
:PROPERTIES:
:ID: keep
:END:
* TODO Drop
:PROPERTIES:
:ID: drop
:END:
`;

export const removal = { file: request.file, heading: "id:resume123", expected: "AUTO" as const, remove: ["id:drop"], note: "Jon asked to remove Drop and lift the earlier Dialog wait for Drop; keep the remaining scope.", key: "inst:remove1" };

export const idleHerdr = { agents: async () => [] } as unknown as Herdr;

export const stopping = { file: request.file, heading: "id:resume123", revision: "a".repeat(64), note: "Jon asked to stop this run and use pi.", key: "inst:stop1" };

export let hasEmacs = false;

try { execFileSync("emacs", ["--version"], { stdio: "ignore" }); hasEmacs = true; } catch { /* Real-org tests need Emacs; the tool-contract tests above do not. */ }

// Always use this checkout and private state. No service, live Org file or real hc call is involved.
export async function removalFixture() {
	const f = await fixture();
	const init = join(f.dir, "init.el");
	await writeFile(init, `(require 'org)\n(setq org-agenda-files (list ${JSON.stringify(f.project)}))\n`);
	const bin = join(f.dir, "bin");
	await mkdir(bin);
	await writeFile(join(bin, "hc"), '#!/bin/sh\nprintf \'%s\\n\' \'{"terminals":[]}\'\n', { mode: 0o755 });
	const runtime = join(f.dir, "runtime");
	await mkdir(runtime);
	const options = { encoding: "utf8" as const, stdio: ["ignore", "pipe", "pipe"] as ["ignore", "pipe", "pipe"], env: {
		...process.env, HC_TERMINAL_ID: undefined, HOME: f.dir, PATH: `${bin}:${process.env.PATH}`, ORG_DISPATCH_HOST: "kit", ORG_DISPATCH_ROOT: f.root,
		ORG_DISPATCH_EMACS_INIT: init, ORG_EDIT_EL: fileURLToPath(new URL("../org/edit/org-edit.el", import.meta.url)),
		ORG_DISPATCH_EL: fileURLToPath(new URL("../org/dispatch/org-dispatch.el", import.meta.url)),
		XDG_STATE_HOME: join(f.dir, "state"), XDG_CONFIG_HOME: join(f.dir, "config"), XDG_RUNTIME_DIR: runtime,
		JUNE_CONFIG_DIR: join(f.dir, "config", "june"),
	} };
	const edit = fileURLToPath(new URL("../org/edit/org-edit", import.meta.url));
	const run = (argv: readonly string[]) => execFileSync("bash", [edit, ...argv.slice(1)], options);
	const dispatch = new Dispatch(new Org(f.root), f.config, async (argv) => run(argv));
	const revision = async () => (await new Org(f.root).read(request.file, removal.heading)).revision;
	const remove = async (extra: Partial<Parameters<Dispatch["removeDependencies"]>[0]> = {}) => dispatch.removeDependencies({ ...removal, revision: await revision(), ...extra }, idleHerdr);
	return { ...f, dispatch, options, run, remove, revision, init, runtime, bin };
}

export const liveContent = {
	target: "https://example.invalid/records/ and six new Elementor section templates",
	actions: "Back up, reconcile current content, split the three tables into English/Français tabs, publish and verify; regenerate affected CSS/cache",
	limits: "Preserve records, downloads and surrounding content; targeted rollback only; no staging, theme/plugin deploy, database push or client mail",
};

export const deployment = {
	target: "The test host's June user daemon and the test handset's APK",
	actions: "Update the pinned revision, restart the named idle user service, install the signed APK in place, and verify the pair",
	limits: "Keep both prior revisions for rollback and wait for both targets to be idle. Preserve app data and system configuration.",
};

export const reschedule = { file: request.file, heading: "id:resume123", scheduled: "2036-11-20 11:38", note: "Jon meant 11:38 a.m., not 11:38 p.m.", key: "inst:reschedule1" };

export const scheduledTask = () => removableTask().replace("SCHEDULED: <2026-11-10 Tue>", "DEADLINE: <2036-11-21 Fri> SCHEDULED: <2036-11-20 Thu 23:38>").replace(":AGENT: pi\n", ":AGENT: pi\n:JUNE_REQUEST: original:1\n:RETRY: 2\n:REVIEW: no\n:DEPLOY: yes\n");

export const reassign = { file: request.file, heading: "id:resume123", agents: ["pax"], note: "Jon asked for pax, the named clanker, instead of pi.", key: "inst:reassign1" };

/** A removal fixture with clanker cards both org-edit and June read: pax on kit, cid on cog. */
export async function reassignFixture() {
	const f = await removalFixture();
	const data = join(f.root, "june-data");
	for (const [slug, host] of [["pax", "kit"], ["cid", "cog"]] as const) {
		await mkdir(join(data, "clankers", slug), { recursive: true });
		await writeFile(join(data, "clankers", slug, "CARD.org"), `* ${slug}\n:PROPERTIES:\n:HOST: ${host}\n:HARNESS: claude\n:END:\nWrites code.\n`);
	}
	// Stands in for June's pick: the dispatcher asks it which roster agent takes the task.
	const picks = join(f.dir, "picks.log");
	await writeFile(join(f.bin, "june"), `#!/bin/sh
[ "$1 $2" = "agents pick" ] || exit 0
printf '%s\\n' "$*" >> ${picks}
echo '{"chosen":"pax","why":"named","card":{"slug":"pax","name":"pax","host":"kit","harness":"claude"}}'
`, { mode: 0o755 });
	const options = { ...f.options, env: { ...f.options.env, JUNE_DATA_DIR: data } };
	const edit = fileURLToPath(new URL("../org/edit/org-edit", import.meta.url));
	const run = (argv: readonly string[]) => execFileSync("bash", [edit, ...argv.slice(1)], options);
	const config = { ...f.config, soulFile: join(data, "SOUL.org"), herdr: { ...f.config.herdr, host: "kit" } };
	const dispatch = new Dispatch(new Org(f.root), config, async (argv) => run(argv));
	const move = async (extra: Partial<Parameters<Dispatch["reassign"]>[0]> = {}) => dispatch.reassign({ ...reassign, revision: await f.revision(), ...extra });
	return { ...f, options, run, config, dispatch, move, picks };
}
