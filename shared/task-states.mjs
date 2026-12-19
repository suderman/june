// Generated from task-states.json by sync-adapters.mjs.
export const TASK_STATES = {
  "open": ["TODO", "AUTO", "PROG", "EVAL", "HOLD"],
  "closed": ["DONE"],
  "aliases": {"LOOK": "EVAL"},
  "queued": "AUTO",
  "reportable": ["EVAL", "DONE", "HOLD"],
  "resumable": ["TODO", "EVAL", "HOLD"],
  "protected": ["TODO", "DONE"],
  "plain": ["TODO", "HOLD", "DONE"],
  "boardFlow": {
    "TODO": ["AUTO", "PROG", "HOLD", "DONE"],
    "PROG": ["TODO", "EVAL", "HOLD", "DONE"],
    "EVAL": ["TODO", "PROG", "AUTO", "HOLD", "DONE"],
    "AUTO": ["TODO", "HOLD", "DONE"],
    "HOLD": ["TODO", "PROG", "AUTO", "DONE"],
    "DONE": ["TODO"]
  }
};
// End of generated table.
