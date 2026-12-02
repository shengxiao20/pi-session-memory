import type { ContextEvent } from "@earendil-works/pi-coding-agent";
import { OKF_MEMORY_NOTICE } from "../../prompts/guidance.ts";
import { listMeetingLocations, readKnowledgeText } from "./knowledge-layout.ts";
import { resolveKnowledgePath } from "./knowledge-storage.ts";
import { readConceptMetadata } from "./okf-frontmatter.ts";

const CONTEXT_TYPE = "pi-session-memory/okf-catalogue";

/** Refresh all meeting metadata for this request without changing session entries. */
export function injectOkfContext(
  messages: ContextEvent["messages"],
): ContextEvent["messages"] {
  const root = resolveKnowledgePath();
  const meetings = listMeetingLocations(root).map(location => ({
    meeting_id: location.meeting_id,
    relative_path: location.relative_path,
    frontmatter: readConceptMetadata(
      readKnowledgeText(location.path), location.path,
    ),
  }));
  const projected = messages.filter(message =>
    message.role !== "custom" || message.customType !== CONTEXT_TYPE,
  );
  if (!meetings.length) return projected;
  return [...projected, {
    role: "custom",
    customType: CONTEXT_TYPE,
    display: false,
    timestamp: Date.now(),
    content: JSON.stringify({
      notice: OKF_MEMORY_NOTICE,
      knowledge_root: root,
      meetings,
    }),
  }];
}
