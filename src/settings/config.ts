import { readFileSync } from "node:fs";
import { join } from "node:path";
import { getUserHomeDirectory } from "./user-home.ts";

/** Examples of local decision models; System One model names are not restricted to this list. */
export const JEV_MODELS = ["nimble", "tev1:4b", "tev1:0.8b"] as const;
export type JevModel = string;

export interface JevConnectionConfig {
  /** API root; the SDK appends /v1/systemone. */
  baseURL: string;
  /** Environment variable containing the API key; required for unmanaged connections. */
  apiKeyEnv?: string;
  /** Effective input budget; required for unmanaged connections, a cap on num_ctx for managed Ollama. */
  contextWindow?: number;
  /** Explicitly opt into starting/pulling/inspecting a local Ollama service. */
  manageOllama: boolean;
}

export const DEFAULT_RECALL_LIMIT = 20;

export const DEFAULT_JEV_CONNECTION: Readonly<JevConnectionConfig> = Object.freeze({
  baseURL: "http://127.0.0.1:11434",
  manageOllama: true,
});

export interface SessionMemoryConfig {
  recallLimit: number;
  /** Optional System One relevance filtering; omitted legacy configuration means false. */
  jevEnable: boolean;
  /** Optional asynchronous isomorphic subagent tools; omitted configuration means false. */
  subagentEnable: boolean;
  /** Decision model name; omitted local configuration means nimble. */
  model: JevModel;
  /** Missing connection configuration retains the original managed local Ollama behavior. */
  jevConnection: JevConnectionConfig;
}

export interface LoadedSessionMemoryConfig {
  config: SessionMemoryConfig;
  usingDefaults: boolean;
  path: string;
}

/** Return a fresh copy of the safe in-memory default configuration. */
export function getDefaultSessionMemoryConfig(): SessionMemoryConfig {
  return {
    recallLimit: DEFAULT_RECALL_LIMIT,
    jevEnable: false,
    subagentEnable: false,
    model: "nimble",
    jevConnection: { ...DEFAULT_JEV_CONNECTION },
  };
}

type StoredConfig = Pick<SessionMemoryConfig, "recallLimit"> & Partial<Omit<SessionMemoryConfig, "recallLimit">>;

/** Return the global configuration path without reading or creating the file. */
export function getMemoryConfigPath(): string { return join(getUserHomeDirectory(), ".pi", "agent", "pi-session-memory", "config.json"); }

/** Read and validate global configuration, falling back to in-memory defaults only when the file does not exist. */
export function loadSessionMemoryConfig(): LoadedSessionMemoryConfig {
  const path = getMemoryConfigPath();
  let raw: string;
  try {
    raw = readFileSync(path, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      return { config: getDefaultSessionMemoryConfig(), usingDefaults: true, path };
    }
    throw error;
  }
  return { config: validateMemoryConfig(JSON.parse(raw), path), usingDefaults: false, path };
}

/** Read and validate global configuration; returns in-memory defaults when config.json does not exist. */
export function getSessionMemoryConfig(): SessionMemoryConfig {
  return loadSessionMemoryConfig().config;
}

/** Validate proposed setup settings with the same rules used by every runtime reader. */
export function validateMemoryConfig(value: unknown, path = getMemoryConfigPath()): SessionMemoryConfig {
  if (!_isConfig(value)) throw new Error(`Invalid pi-session-memory configuration at ${path}: recallLimit must be a positive integer; jevEnable and subagentEnable must be booleans when provided; model must be a non-empty string when provided; jevConnection requires an HTTP(S) baseURL without credentials, query, hash or a full systemone endpoint, and boolean manageOllama; apiKeyEnv must be an environment variable name and contextWindow a positive integer when provided; unmanaged connections require explicit model, apiKeyEnv and contextWindow; managed Ollama requires a local HTTP root URL.`);
  return {
    recallLimit: value.recallLimit,
    jevEnable: value.jevEnable ?? false,
    subagentEnable: value.subagentEnable ?? false,
    model: value.model ?? "nimble",
    jevConnection: value.jevConnection ?? { ...DEFAULT_JEV_CONNECTION },
  };
}

/** Read the required global recall result limit from Pi's extension configuration directory. */
export function getRecallLimit(): number { return getSessionMemoryConfig().recallLimit; }

function _isConfig(value: unknown): value is StoredConfig {
  if (!_isObject(value)) return false;
  return _isPositiveInteger(value.recallLimit)
    && (value.jevEnable === undefined || typeof value.jevEnable === "boolean")
    && (value.subagentEnable === undefined || typeof value.subagentEnable === "boolean")
    && (value.model === undefined || _isNonEmptyString(value.model))
    && (value.jevConnection === undefined || (_isConnection(value.jevConnection) && (value.jevConnection.manageOllama || _isNonEmptyString(value.model))));
}

export const SUBAGENT_ENABLE_ENV = "PI_SESSION_MEMORY_SUBAGENT_ENABLE";

/** Read whether asynchronous subagent tools are enabled, honoring the env override first. */
export function isSubagentEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  const raw = env[SUBAGENT_ENABLE_ENV];
  if (raw !== undefined) {
    if (raw === "true") return true;
    if (raw === "false") return false;
    throw new Error(`${SUBAGENT_ENABLE_ENV} must be "true" or "false"`);
  }
  try {
    return getSessionMemoryConfig().subagentEnable;
  } catch {
    return false;
  }
}

function _isConnection(value: unknown): value is JevConnectionConfig {
  if (!_isObject(value) || !_isNonEmptyString(value.baseURL) || typeof value.manageOllama !== "boolean") return false;
  if (value.apiKeyEnv !== undefined && (typeof value.apiKeyEnv !== "string" || !/^[A-Za-z_][A-Za-z0-9_]*$/.test(value.apiKeyEnv))) return false;
  if (value.contextWindow !== undefined && !_isPositiveInteger(value.contextWindow)) return false;
  if (!value.manageOllama && (value.apiKeyEnv === undefined || value.contextWindow === undefined)) return false;
  try {
    const url = new URL(value.baseURL);
    if (!["http:", "https:"].includes(url.protocol) || url.username || url.password || url.search || url.hash || /\/systemone\/?$/.test(url.pathname)) return false;
    return !value.manageOllama || (url.protocol === "http:" && ["127.0.0.1", "localhost", "[::1]"].includes(url.hostname) && url.pathname === "/");
  } catch { return false; }
}

function _isObject(value: unknown): value is Record<string, unknown> { return typeof value === "object" && value !== null && !Array.isArray(value); }
function _isNonEmptyString(value: unknown): value is string { return typeof value === "string" && value.trim().length > 0; }
function _isPositiveInteger(value: unknown): value is number { return typeof value === "number" && Number.isSafeInteger(value) && value > 0; }
