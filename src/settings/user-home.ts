import { homedir } from "node:os";

/** Resolve the current platform home environment before using the runtime fallback. */
export function getUserHomeDirectory(): string {
  const environmentKey = process.platform === "win32" ? "USERPROFILE" : "HOME";
  return process.env[environmentKey] || homedir();
}
