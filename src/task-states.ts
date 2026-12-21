import states from "../shared/task-states.json" with { type: "json" };

export { states };
export type TaskState = keyof typeof states.boardFlow;
export const STATES = [...states.open, ...states.closed] as TaskState[];
export const SETTABLE = STATES.filter((state): state is Exclude<TaskState, "AUTO"> => state !== states.queued);
export const STATE_PATTERN = STATES.join("|");
export const startsWithTaskState = new RegExp(`^(${STATE_PATTERN})\\b`);
