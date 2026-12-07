import fs, { type Stats } from "node:fs";
import { isAbsolute, join } from "node:path";
import { getSessionMemoryConfig, type SessionMemoryConfig } from "../../settings/config.ts";
import { getUserHomeDirectory } from "../../settings/user-home.ts";

/** Select the complete OKF root for both routes. Resolution never creates directories or falls back from an invalid path. */
export function resolveKnowledgePath(config: SessionMemoryConfig = getSessionMemoryConfig()): string {
  const path = config.knowledgePath ?? join(getUserHomeDirectory(), ".pi", "agent", "pi-session-memory", "knowledge");
  if (!path.trim() || !isAbsolute(path)) throw new Error("knowledgePath must be an absolute knowledge directory, not an existing file");
  let entry: Stats | undefined;
  try { entry = fs.statSync(path); }
  catch (error) {
    // Only a missing directory is valid before the first publication. Other storage errors must remain visible.
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
  if (entry && !entry.isDirectory()) throw new Error("knowledgePath must be an absolute knowledge directory, not an existing file");
  return path;
}
