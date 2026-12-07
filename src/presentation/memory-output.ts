import { randomUUID } from "node:crypto";
import type { MessageEndEvent } from "@earendil-works/pi-coding-agent";
import type {
  ConsultationAnswer,
  ConsultationMinutesRecord,
} from "../contracts/domain/consultation.ts";
import type { RecallTurnResult } from "../contracts/domain/history.ts";
import { resolveKnowledgePath } from "../knowledge/publication/knowledge-storage.ts";
import {
  writeContextMinutes,
  writeMeetingMinutes,
  writeTranscriptMinutes,
  type MeetingConclusion,
} from "../knowledge/meetings/meeting-minutes.ts";

export type FinalAssistantMessage = Extract<
  MessageEndEvent["message"],
  { role: "assistant" }
>;

export { OKF_OUTPUT_NOTICE } from "../../prompts/guidance.ts";

interface FinishedConsultation {
  consultation_id: string;
  question: string;
  answers: ConsultationAnswer[];
  evidence: RecallTurnResult[];
}

const SOURCE_CITATION =
  /\[\^([^\]\n]+)\]|\[((?:transcript|consultation|context)-[^\]\n]*)\]|\(((?:transcript|consultation|context)-[^)\n]*)\)/g;

function _questionText(questions: string[]): string {
  return questions.length
    ? [...new Set(questions)].join("\n\n")
    : "Historical session evidence was retrieved.";
}

function _autoConclusion(
  question: string,
  answer: string,
  sourceIds: string[],
): MeetingConclusion {
  const validSources = new Set(sourceIds);
  const findings = answer.replace(
    SOURCE_CITATION,
    (citation, footnote: string | undefined, plain: string | undefined,
      parenthesized: string | undefined) => {
      const value = footnote ?? plain ?? parenthesized ?? "";
      const ids = footnote === undefined
        ? value.split(",").map((id) => id.trim())
        : [value];
      return ids.every((id) => validSources.has(id)) ? citation : "";
    },
  ).trim();
  const evidence = sourceIds.length
    ? `Retrieved evidence: ${sourceIds.map((id) => `[^${id}]`).join(" ")}`
    : "No matching indexed transcript evidence was returned.";
  const normalizedQuestion = question.replace(/\s+/g, " ").trim();
  const titleSuffix = normalizedQuestion.slice(0, 100) || "Completed search";

  return {
    title: `Historical recall: ${titleSuffix}`,
    topic_path: "historical-retrieval",
    topic_summaries: [{
      title: "Historical retrieval",
      description: "Automatically saved history searches and source evidence.",
    }],
    tags: ["historical-recall", "automatic-archive"],
    description: "Automatically archived a completed history retrieval and its evidence.",
    findings: findings ? `${findings}\n\n${evidence}` : evidence,
    decisions: "Automatic archiving did not separately extract decisions.",
    unverified_inferences:
      "Retrieved conversation content and this summary are not independently verified.",
    disagreements: "Automatic archiving did not separately assess disagreements.",
    open_questions: "Automatic archiving did not separately extract open questions.",
    actions: "Automatic archiving did not separately extract actions.",
  };
}

function _assistantText(message: FinalAssistantMessage): string {
  return message.content
    .filter((block) => block.type === "text")
    .map((block) => block.text)
    .join("\n\n");
}

function _appendNotice(
  message: FinalAssistantMessage,
  notice: string,
): FinalAssistantMessage {
  return {
    ...message,
    content: [
      ...message.content,
      { type: "text", text: `\n\n${notice}` },
    ],
  };
}

/** Track retrievals and publish an evidence-backed draft when the answer ends. */
export class MemoryOutput {
  private turns = new Map<string, RecallTurnResult>();
  private questions: string[] = [];
  private transcriptRequested = false;
  private transcriptKnowledgePath?: string;
  private contextRequested = false;
  private discussionRequested = false;
  private discussion = false;
  private discussionKnowledgePath?: string;
  private finishedConsultation?: ConsultationMinutesRecord;
  private autoSaved = false;

  addTranscript(turns: RecallTurnResult[], question?: string): void {
    if (!this.transcriptRequested) {
      this.transcriptKnowledgePath = resolveKnowledgePath();
    }
    this.transcriptRequested = true;
    if (question?.trim()) this.questions.push(question.trim());
    this.autoSaved = false;
    for (const turn of turns) this.turns.set(turn.turn_id, turn);
  }

  startDiscussion(question?: string): void {
    this.discussionRequested = true;
    this.discussion = true;
    this.discussionKnowledgePath = resolveKnowledgePath();
    if (question?.trim()) this.questions.push(question.trim());
    this.autoSaved = false;
  }

  completeDiscussion(result: FinishedConsultation): void {
    this.discussion = false;
    this.finishedConsultation = {
      id: result.consultation_id,
      question: result.question,
      knowledgePath: this.discussionKnowledgePath ?? resolveKnowledgePath(),
      answers: result.answers.map((answer) => ({
        sessionId: answer.sessionId,
        question: answer.question,
        answer: answer.answer,
        messageIds: [...answer.messageIds],
      })),
      evidence: result.evidence.map((turn) => ({ ...turn })),
    };
  }

  cancelDiscussion(): void {
    this.discussion = false;
    this.finishedConsultation = undefined;
  }

  reuse(): void {
    if (this.discussion || this.transcriptRequested || this.contextRequested) {
      throw new Error(
        "Read saved OKF knowledge before starting transcript recall or Discussion or current-context OKF writing",
      );
    }
  }

  complete(): void { this.discussion = false; }

  reset(): void {
    this.turns.clear();
    this.questions = [];
    this.transcriptRequested = false;
    this.transcriptKnowledgePath = undefined;
    this.contextRequested = false;
    this.discussionRequested = false;
    this.discussion = false;
    this.discussionKnowledgePath = undefined;
    this.finishedConsultation = undefined;
    this.autoSaved = false;
  }

  saveContext(
    question: string,
    context: string,
    conclusion: MeetingConclusion,
    meetingId?: string,
    knowledgeRoot?: string,
  ) {
    if (this.discussionRequested || this.transcriptRequested) {
      throw new Error(
        "Transcript retrievals are archived after the final response. " +
        "Finish or cancel Discussion before saving current-context notes.",
      );
    }
    this.contextRequested = true;
    return writeContextMinutes({
      id: randomUUID(),
      question,
      context,
      knowledgePath: knowledgeRoot ?? resolveKnowledgePath(),
    }, conclusion, meetingId);
  }

  save(
    question: string,
    conclusion: MeetingConclusion,
    meetingId?: string,
    knowledgeRoot?: string,
  ) {
    if (this.discussion) {
      throw new Error("Finish or cancel the active Discussion before saving transcript conclusions");
    }
    if (!this.transcriptRequested) {
      throw new Error("No recalled or fetched transcript request in this agent run");
    }
    return writeTranscriptMinutes({
      id: randomUUID(),
      question,
      knowledgePath: knowledgeRoot ?? this.transcriptKnowledgePath ?? resolveKnowledgePath(),
      evidence: [...this.turns.values()],
    }, conclusion, meetingId);
  }

  sourceIds(): Array<{ id: string; session_id: string }> {
    return [...new Set([...this.turns.values()].map((turn) => turn.session_id))]
      .map((session_id, index) => ({ id: `transcript-${index + 1}`, session_id }));
  }

  finalize(message: FinalAssistantMessage): FinalAssistantMessage {
    if (
      message.stopReason !== "stop" ||
      message.content.some((block) => block.type === "toolCall") ||
      this.autoSaved ||
      this.discussion
    ) {
      return message;
    }
    if (!this.transcriptRequested && !this.finishedConsultation) return message;

    this.autoSaved = true;
    const question = _questionText(this.questions);
    const answer = _assistantText(message);
    const notices: string[] = [];

    if (this.finishedConsultation) {
      try {
        const record = this.finishedConsultation;
        const ids = record.answers.map((_, index) => `consultation-${index + 1}`);
        const saved = writeMeetingMinutes(
          record,
          _autoConclusion(record.question || question, answer, ids),
        );
        notices.push(`Saved draft OKF minutes: ${saved.path}`);
      } catch (error) {
        notices.push(`Automatic OKF save failed: ${String(error)}`);
      }
    }
    if (this.transcriptRequested) {
      try {
        const saved = writeTranscriptMinutes({
          id: randomUUID(),
          question,
          knowledgePath: this.transcriptKnowledgePath ?? resolveKnowledgePath(),
          evidence: [...this.turns.values()],
        }, _autoConclusion(question, answer, this.sourceIds().map(({ id }) => id)));
        notices.push(`Saved draft OKF minutes: ${saved.path}`);
      } catch (error) {
        notices.push(`Automatic OKF save failed: ${String(error)}`);
      }
    }
    return notices.length
      ? _appendNotice(message, notices.join("\n"))
      : message;
  }
}
