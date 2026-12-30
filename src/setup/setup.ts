import { Value } from "typebox/value";
import { setupConfigurationSchema } from "./setup-schema.ts";
import { CONFIG_FIELDS, ENVIRONMENT_INPUTS } from "./config-fields.ts";
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import { dirname, join } from "node:path";
import { getMemoryConfigPath, validateMemoryConfig } from "../settings/config.ts";

/** Load raw current settings and editable field metadata. Only an explicitly missing file is a new setup. */
export function readMemorySetup() {
  const config_path = getMemoryConfigPath();
  return { config_path, configuration: _readConfiguration(config_path), fields: CONFIG_FIELDS, environment_inputs: ENVIRONMENT_INPUTS };
}

/** Validate and atomically save approved settings without starting services or touching the transcript index. */
export function configureMemory(configuration: Record<string, unknown>) {
  if (!Value.Check(setupConfigurationSchema, configuration)) throw new Error("Invalid setup configuration: supply supported JSON settings only, including a positive recallLimit; credentials and environment-only inputs are not configuration keys.");
  const config_path = getMemoryConfigPath();
  const current = _readConfiguration(config_path);
  // Complete supported settings replace the old settings; unrelated top-level keys remain.
  const proposed: Record<string, unknown> = { ...current };
  for (const key of Object.keys(setupConfigurationSchema.properties)) delete proposed[key];
  // Remove retired top-level keys only during an explicitly approved save.
  delete proposed.enableDiscussion;
  delete proposed.recallMode;
  delete proposed.consultation;
  delete proposed.knowledgePath;
  delete proposed.ontologyPath;
  delete proposed.obsidianExportEnabled;
  delete proposed.obsidianVaultPath;
  Object.assign(proposed, configuration);
  validateMemoryConfig(proposed, config_path);
  fs.mkdirSync(dirname(config_path), { recursive: true });
  const pending = join(dirname(config_path), `.config-${randomUUID()}.pending`);
  try {
    fs.writeFileSync(pending, `${JSON.stringify(proposed, null, 2)}\n`, { flag: "wx" });
    fs.renameSync(pending, config_path);
  } finally { fs.rmSync(pending, { force: true }); }
  return { config_path, configuration: proposed };
}

function _readConfiguration(path: string): Record<string, unknown> | null {
  let contents: string;
  try { contents = fs.readFileSync(path, "utf8"); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
  const value: unknown = JSON.parse(contents);
  if (typeof value !== "object" || value === null || Array.isArray(value)) throw new Error(`Configuration must be a JSON object: ${path}`);
  return value as Record<string, unknown>;
}
