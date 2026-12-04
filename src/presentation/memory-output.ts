import { randomUUID } from "node:crypto";
import type { MessageEndEvent } from "@earendil-works/pi-coding-agent";
import type { RecallTurnResult } from "../contracts/recall.ts";
import { resolveKnowledgePath } from "../knowledge/publication/knowledge-storage.ts";
import { writeContextMinutes, writeTranscriptMinutes, type MeetingConclusion } from "../knowledge/meetings/meeting-minutes.ts";

export type FinalAssistantMessage = Extract<MessageEndEvent["message"], { role: "assistant" }>;

export { OKF_OUTPUT_NOTICE } from "../../prompts/guidance.ts";

/** Track evidence workflow state while keeping chat output independent of OKF publication. */
export class MemoryOutput {
  private turns = new Map<string, RecallTurnResult>();
  private transcriptRequested = false;
  private contextRequested = false;
  private discussionRequested = false;
  private discussion = false;

  addTranscript(turns: RecallTurnResult[]): void {
    this.transcriptRequested = true;
    for (const turn of turns) this.turns.set(turn.turn_id, turn);
  }
  startDiscussion(): void { this.discussionRequested = true; this.discussion = true; }
  cancelDiscussion(): void { this.discussion = false; }
  reuse(): void {
    if (this.discussion || this.transcriptRequested || this.contextRequested) throw new Error("Read saved OKF knowledge before starting transcript recall or Discussion or current-context OKF writing");
  }
  complete(): void { this.discussion = false; }
  reset(): void { this.turns.clear(); this.transcriptRequested = false; this.contextRequested = false; this.discussionRequested = false; this.discussion = false; }

  saveContext(question: string, context: string, conclusion: MeetingConclusion, meetingId?: string, knowledgeRoot?: string) {
    if (this.discussionRequested || this.transcriptRequested) throw new Error("Use finish_session_consultation or finish_memory_recall for historical evidence in this agent run");
    this.contextRequested = true;
    return writeContextMinutes({ id: randomUUID(), question, context, knowledgePath: knowledgeRoot ?? resolveKnowledgePath() }, conclusion, meetingId);
  }

  save(question: string, conclusion: MeetingConclusion, meetingId?: string, knowledgeRoot?: string) {
    if (this.discussion) throw new Error("Finish or cancel the active Discussion before saving transcript conclusions");
    if (!this.transcriptRequested) throw new Error("No recalled or fetched transcript request in this agent run");
    return writeTranscriptMinutes({
      id: randomUUID(), question, knowledgePath: knowledgeRoot ?? resolveKnowledgePath(), evidence: [...this.turns.values()],
    }, conclusion, meetingId);
  }

  sourceIds(): Array<{ id: string; session_id: string }> {
    return [...new Set([...this.turns.values()].map(turn => turn.session_id))].map((session_id, index) => ({ id: `transcript-${index + 1}`, session_id }));
  }

  finalize(message: FinalAssistantMessage): FinalAssistantMessage { return message; }
}
