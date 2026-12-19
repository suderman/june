import states from "../shared/task-states.json" with { type: "json" };

export { states };
export type TaskState = keyof typeof states.boardFlow;
export const STATES = [...states.open, ...states.closed] as TaskState[];
export const SETTABLE = STATES.filter((state): state is Exclude<TaskState, "AUTO"> => state !== states.queued);
/** Other words for a state: read as it, and never written. */
const ALIASES: Record<string, string> = states.aliases;
/** The state WORD names: itself, or the one it is an alias of. */
export const taskState = <T extends string | undefined>(word: T): T => (word === undefined ? word : ALIASES[word] ?? word) as T;
/** STATES as they may stand in an Org file, aliases included. */
export const written = (list: readonly string[]): string[] => [...list, ...Object.keys(ALIASES).filter((word) => list.includes(ALIASES[word]!))];
export const STATE_PATTERN = written(STATES).join("|");
export const startsWithTaskState = new RegExp(`^(${STATE_PATTERN})\\b`);
