import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { registerTaskLifecycle } from "./task-lifecycle.ts";
import { TaskStore } from "./task-state.ts";
import { registerTaskTools } from "./task-tools.ts";
import { registerTaskUi } from "./task-ui.ts";

/**
 * Self-contained in-session multi-task management feature.
 * Uses pure in-memory state synchronized with Pi's active session branch
 * entries (zero SQLite or external config dependency).
 */
export function registerTaskFeature(pi: ExtensionAPI): TaskStore {
  const store = new TaskStore();
  registerTaskLifecycle(pi, store);
  registerTaskTools((tool) => pi.registerTool(tool), store);
  registerTaskUi(pi, store);
  return store;
}
