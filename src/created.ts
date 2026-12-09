// The TODOs June created with org_add_task, by Org ID, in her own database (june.sqlite). Creating one is what lets
// her close it later with org_complete_task. That is June's to remember, so it is no longer kept in the task's drawer
// (the JUNE_CREATED property older tasks still carry).
import { mkdirSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { dirname } from "node:path";

export class CreatedTasks {
	readonly #file: string;

	constructor(file: string) {
		this.#file = file;
	}

	/** Remember that June created the task with this ID, in FILE (relative to the Org root). Recording it again is a no-op. */
	add(id: string, file: string, at = Date.now()): void {
		this.#with((db) => db.prepare("INSERT OR IGNORE INTO created_tasks (id, file, at) VALUES (?, ?, ?)").run(id, file, at));
	}

	/** Whether June created the task with this ID. */
	has(id: string): boolean {
		return this.#with((db) => db.prepare("SELECT 1 FROM created_tasks WHERE id = ?").get(id) !== undefined);
	}

	#with<T>(use: (db: DatabaseSync) => T): T {
		mkdirSync(dirname(this.#file), { recursive: true });
		const db = new DatabaseSync(this.#file);
		try {
			db.exec("PRAGMA busy_timeout = 5000;");
			db.exec("CREATE TABLE IF NOT EXISTS created_tasks (id TEXT PRIMARY KEY, file TEXT NOT NULL, at INTEGER NOT NULL)");
			return use(db);
		} finally {
			db.close();
		}
	}
}
