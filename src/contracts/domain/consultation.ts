import type { EvidenceRecord } from "./knowledge.ts";

/** Shared evidence shapes. Knowledge storage does not depend on the consultation runtime. */
export interface ConsultationAnswer { sessionId: string; question: string; answer: string; messageIds: string[]; }
export interface ConsultationMinutesRecord extends EvidenceRecord {
  answers: ConsultationAnswer[];
  owner?: string;
  timeoutMs?: number;
}
export interface ConsultationRecord extends ConsultationMinutesRecord {
  owner: string;
  timeoutMs: number;
}
