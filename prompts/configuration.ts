/** Shared help text for editable configuration fields and env inputs. */
export const CONFIG_FIELD_HELP = {
  recallLimit: {
    label: "Recall limit",
    requirement: "Required; positive integer",
    description:
      "Maximum candidate turns kept per global or project retrieval stage " +
      "before deduplication.",
    defaultLabel: "none (editor proposes 20)",
  },
  jevEnable: {
    label: "Enable Jev filtering",
    requirement: "Optional; boolean",
    description:
      "Filter retrieved transcript segments with a System One decision " +
      "model.",
    defaultLabel: "false",
  },
  subagentEnable: (envName: string) => ({
    label: "Enable async subagents",
    requirement: "Optional; boolean",
    description:
      "Register asynchronous background subagent tools (subagent_spawn, " +
      "subagent_status, subagent_cancel, subagent_cleanup) at startup. " +
      `Restart Pi after changing. Overridden by ${envName}.`,
    defaultLabel: "false",
  }),
  model: {
    label: "Jev model",
    requirement:
      "Optional for managed Ollama; required when manageOllama is false",
    description:
      "System One decision model name, such as nimble, tev1:4b or tev1:0.8b.",
    defaultLabel: "nimble",
  },
  "jevConnection.baseURL": {
    label: "Jev API root URL",
    requirement:
      "Optional; required if jevConnection is configured; local HTTP root " +
      "for managed Ollama",
    description:
      "HTTP(S) API root without credentials, query, fragment or a full " +
      "/systemone path.",
  },
  "jevConnection.manageOllama": {
    label: "Manage local Ollama",
    requirement: "Optional; required if jevConnection is configured",
    description:
      "Allow starting, inspecting and pulling models on a local Ollama " +
      "service. Set false for an external service.",
    defaultLabel: "true",
  },
  "jevConnection.apiKeyEnv": {
    label: "Jev API key env var",
    requirement: "Required when manageOllama is false; optional otherwise",
    description:
      "Environment variable name containing the API key; never store the " +
      "secret itself.",
    defaultLabel: "unset",
  },
  "jevConnection.contextWindow": {
    label: "Jev context window",
    requirement:
      "Required positive integer when manageOllama is false; optional cap " +
      "otherwise",
    description:
      "Effective input-token budget for an unmanaged service, or an " +
      "optional cap for managed Ollama.",
    defaultLabel: "unset",
  },
} as const;

export const ENVIRONMENT_HELP = {
  subagentEnable: {
    description:
      "Overrides subagentEnable when set to true or false before starting " +
      "Pi.",
    defaultLabel: "unset (uses subagentEnable)",
  },
  databasePath: {
    description:
      "Overrides the SQLite transcript index path without moving existing " +
      "files.",
    defaultLabel: "~/.pi/agent/memory.db",
  },
  ollamaHost: {
    description:
      "Overridden for a managed Ollama child process by " +
      "jevConnection.baseURL.",
    defaultLabel: "inherited from environment",
  },
  apiKey: {
    description:
      "Read from the environment variable named by jevConnection.apiKeyEnv " +
      "at runtime.",
    defaultLabel: "unset",
  },
} as const;
