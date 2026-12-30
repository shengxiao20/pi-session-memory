import { Type } from "typebox";

/** Only supported JSON settings can be supplied by setup; unknown existing top-level keys are retained on disk. */
export const setupConfigurationSchema = Type.Object({
  recallLimit: Type.Integer({ minimum: 1 }),
  jevEnable: Type.Optional(Type.Boolean()),
  subagentEnable: Type.Optional(Type.Boolean()),
  model: Type.Optional(Type.String({ minLength: 1 })),
  jevConnection: Type.Optional(Type.Object({ baseURL: Type.String({ minLength: 1 }), manageOllama: Type.Boolean(), apiKeyEnv: Type.Optional(Type.String({ minLength: 1 })), contextWindow: Type.Optional(Type.Integer({ minimum: 1 })) }, { additionalProperties: false })),
}, { additionalProperties: false });
