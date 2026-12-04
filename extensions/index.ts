import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { ConsultationRuntime } from "../src/consultation/consultation-runtime.ts";
import { registerMemoryExtension } from "../src/extension/register.ts";

// Preserve the public registration API used by consumers and integration tests.
export { registerMemoryExtension } from "../src/extension/register.ts";

/** Pi loads this entry point once and passes its extension API. */
export default function (pi: ExtensionAPI): void {
  registerMemoryExtension(pi, new ConsultationRuntime());
}
