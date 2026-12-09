// F-049: one wording for "that session is not running", shared by handoff and
// Terminal notes. The agent-facing twin is `not_running` in hub/messaging.rs.

export const CLOSE_ONE = "Close a running session first.";

/** `full`: a saved session could not start because every live slot is taken. */
export function notRunning(full: boolean): string {
  return full
    ? `Session not running: all live slots are in use. ${CLOSE_ONE}`
    : "Session not running. Open it in Terminal to see why.";
}
