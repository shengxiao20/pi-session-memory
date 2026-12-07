import type { ConsultationAnswer } from "../domain/consultation.ts";
import type { RecallTurnResult } from "../domain/history.ts";

/** Raw consultation answer retained for TUI rendering and saved evidence. */
export type ConsultationToolAnswer = ConsultationAnswer & {
  source_id: string;
  follow_up_args: { consultation_id: string; session_id: string };
};

/** Main-agent payload omits opaque Pi message IDs. */
export type AgentConsultationAnswer = Omit<ConsultationToolAnswer, "messageIds">;

export interface ActiveConsultationResult {
  consultation_id: string;
  answers: ConsultationToolAnswer[];
}

export interface FinishedConsultationResult {
  status: "finished";
  consultation_id: string;
  question: string;
  answers: ConsultationToolAnswer[];
  evidence: RecallTurnResult[];
}

/** The main agent needs source and follow-up identifiers, not local message IDs. */
export function toAgentConsultationAnswer(
  answer: ConsultationToolAnswer,
): AgentConsultationAnswer {
  const { messageIds: _messageIds, ...result } = answer;
  return result;
}

export function toAgentConsultationStart(
  result: ActiveConsultationResult,
): Omit<ActiveConsultationResult, "answers"> & {
  answers: AgentConsultationAnswer[];
} {
  return {
    consultation_id: result.consultation_id,
    answers: result.answers.map(toAgentConsultationAnswer),
  };
}

/** Ranking scores guide retrieval and do not describe transcript evidence. */
export function toAgentConsultationFinish(
  result: FinishedConsultationResult,
): Omit<FinishedConsultationResult, "answers" | "evidence"> & {
  answers: AgentConsultationAnswer[];
  evidence: Omit<RecallTurnResult, "score">[];
} {
  return {
    status: result.status,
    consultation_id: result.consultation_id,
    question: result.question,
    answers: result.answers.map(toAgentConsultationAnswer),
    evidence: result.evidence.map(({ score: _score, ...turn }) => turn),
  };
}
