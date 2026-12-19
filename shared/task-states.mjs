// Generated from task-states.json by sync-adapters.mjs.
export const TASK_STATES = {
  "open": ["TODO", "AUTO", "PROG", "LOOK", "HOLD"],
  "closed": ["DONE"],
  "aliases": {"EVAL": "LOOK"},
  "queued": "AUTO",
  "reportable": ["LOOK", "DONE", "HOLD"],
  "resumable": ["TODO", "LOOK", "HOLD"],
  "protected": ["TODO", "DONE"],
  "plain": ["TODO", "HOLD", "DONE"],
  "boardFlow": {
    "TODO": ["AUTO", "PROG", "HOLD", "DONE"],
    "PROG": ["TODO", "LOOK", "HOLD", "DONE"],
    "LOOK": ["TODO", "PROG", "AUTO", "HOLD", "DONE"],
    "AUTO": ["TODO", "HOLD", "DONE"],
    "HOLD": ["TODO", "PROG", "AUTO", "DONE"],
    "DONE": ["TODO"]
  }
};
// End of generated table.
