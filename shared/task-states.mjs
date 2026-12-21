// Generated from task-states.json by sync-adapters.mjs.
export const TASK_STATES = {
  "open": ["TODO", "AUTO", "WORK", "LOOK", "HOLD"],
  "closed": ["DONE"],
  "aliases": {"EVAL": "LOOK"},
  "queued": "AUTO",
  "reportable": ["LOOK", "DONE", "HOLD"],
  "resumable": ["TODO", "LOOK", "HOLD"],
  "protected": ["TODO", "DONE"],
  "plain": ["TODO", "HOLD", "DONE"],
  "boardFlow": {
    "TODO": ["AUTO", "WORK", "HOLD", "DONE"],
    "WORK": ["TODO", "LOOK", "HOLD", "DONE"],
    "LOOK": ["TODO", "WORK", "AUTO", "HOLD", "DONE"],
    "AUTO": ["TODO", "HOLD", "DONE"],
    "HOLD": ["TODO", "WORK", "AUTO", "DONE"],
    "DONE": ["TODO"]
  }
};
// End of generated table.
