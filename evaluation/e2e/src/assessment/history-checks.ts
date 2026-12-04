// Check history-specific evidence, participant lifecycle, and append continuity.
// Claims alone cannot satisfy these checks; captured runtime evidence is used.
import { join, dirname } from "node:path";
import { readFrontmatter, type CheckAdder, type SavedArtifact, type StorageState, type ToolTrace } from "./checks.ts";
import type { ScenarioStep } from "../scenarios/scenario.ts";
import type { ConsultationObservation } from "../observation/consultation-observer.ts";
import type { inspectHistoryFiles } from "../scenarios/fixtures.ts";
import type { IndexedTurn } from "../observation/indexed-evidence.ts";
import { transcriptProvenance, consultationProvenance, type PrivateAnswer } from "./evidence-provenance.ts";

type RetrievedTurn = Pick<IndexedTurn, "session_id" | "turn_id"> & Partial<Pick<IndexedTurn, "user_text" | "reply_text">>;

function _matchesIndexed(turn: RetrievedTurn, indexed: IndexedTurn): boolean {
  return turn.turn_id === indexed.turn_id && turn.session_id === indexed.session_id &&
    (!("user_text" in turn) || turn.user_text === indexed.user_text) &&
    (!("reply_text" in turn) || turn.reply_text === indexed.reply_text);
}

export interface HistoryRuntimeEvidence {
  historyFiles: ReturnType<typeof inspectHistoryFiles>;
  consultation: ConsultationObservation;
  indexedTurns: IndexedTurn[];
}

export function historyCheckIds(step: ScenarioStep): string[] {
  return step.expectations.operation && ["transcript", "consultation"].includes(step.expectations.route) ? ["historical-files-unchanged", "indexed-evidence"] : [];
}

export function checkHistorical(step: ScenarioStep, traces: ToolTrace[], artifact: SavedArtifact | undefined, fileWrite: ToolTrace | undefined, finish: ToolTrace | undefined, storage: StorageState | undefined, runtime: HistoryRuntimeEvidence | undefined, add: CheckAdder): void {
  const successful = (name: string) => traces.filter(trace => trace.name === name && trace.end !== undefined && trace.isError === false);
  const recall = successful("recall_memory").at(-1);
  add("literal-search-inputs", recall?.args.primary_entity === step.expectations.primaryEntity && Array.isArray(recall.args.entities) && recall.args.entities.includes(step.expectations.primaryEntity) && recall.args.question === step.prompt, recall?.args);
  const lastEvidence = traces.filter(trace => ["recall_memory", "fetch_session", "review_jev_filtered", "follow_up_session"].includes(trace.name)).at(-1);
  add("save-after-last-evidence", !!fileWrite && !!lastEvidence && lastEvidence.end !== undefined && fileWrite.start > lastEvidence.end, { write: fileWrite?.start, evidenceEnd: lastEvidence?.end });
  const oldCount = step.expectations.operation === "append" ? storage?.existing?.evidence.length ?? 0 : 0;
  const sources = artifact && (readFrontmatter(artifact.markdown).sources as { id: string; resource: string }[]).slice(oldCount);
  const documents = artifact?.evidence.slice(oldCount);
  const observed = runtime?.consultation;
  const details = recall?.restoredResult?.details as {
    mode?: string; recallMode?: string;
    global?: { results?: { session_id: string; turn_id: string }[] };
    project?: { results?: { session_id: string; turn_id: string }[] };
    consultation?: { status: string; consultation_id: string; answers: PrivateAnswer[] };
  } | undefined;
  let returned: RetrievedTurn[];
  if (step.expectations.route === "transcript") {
    returned = [];
    for (const trace of traces.filter(trace => trace.end !== undefined && trace.isError === false)) {
      if (trace.name === "recall_memory") {
        const result = trace.restoredResult?.details as typeof details;
        returned.push(...(result?.global?.results ?? []), ...(result?.project?.results ?? []));
      } else if (trace.name === "fetch_session") {
        const fetched = trace.restoredResult?.details as { session_id?: string; fetchedTurnIds?: string[] } | undefined;
        for (const turn_id of fetched?.fetchedTurnIds ?? []) returned.push({ session_id: fetched?.session_id!, turn_id });
      } else if (trace.name === "review_jev_filtered") {
        for (const item of (trace.restoredResult?.details as { results?: { turn: IndexedTurn }[] } | undefined)?.results ?? []) returned.push(item.turn);
      }
    }
    returned = [...new Map(returned.map(turn => [turn.turn_id, turn])).values()];
    add("real-cross-session-retrieval", details?.mode === "transcript" && details.recallMode === "normal" && new Set(returned.map(turn => turn.session_id)).size >= 2, details);
    const indexed = returned.flatMap(turn => runtime?.indexedTurns.filter(item => _matchesIndexed(turn, item)) ?? []);
    add("transcript-provenance", transcriptProvenance(artifact, sources, indexed, oldCount), { sources, returned, evidencePaths: documents?.map(document => document.path) });
  } else {
    const consultation = details?.consultation;
    const agents = observed?.agents ?? [];
    const selected = observed?.selected.flat() ?? [];
    returned = selected.flatMap(group => group.turnIds.map(turn_id => ({ session_id: group.sessionId, turn_id })));
    add("real-consultation", details?.mode === "consultation" && details.recallMode === "discussion" && consultation?.status === "active" && typeof consultation.consultation_id === "string" && consultation.answers.length >= 2, consultation);
    const followUps = successful("follow_up_session");
    add("consultation-target", !!consultation && !!finish && finish.args.consultation_id === consultation.consultation_id && followUps.every(trace => trace.args.consultation_id === consultation.consultation_id && consultation.answers.some(answer => answer.sessionId === trace.args.session_id)), { consultation, finish: finish?.args, followUps: followUps.map(trace => trace.args) });
    add("real-historical-agents", agents.length >= 2 && agents.length === selected.length && selected.every(group => agents.some(agent => agent.sessionId === group.sessionId && group.turnIds.length > 5 && JSON.stringify(agent.turnIds) === JSON.stringify(group.turnIds))) && agents.every(agent => agent.requests.length > 0 && agent.requests.every(request => !!request.answer && !!request.messageIds?.length)), { agents });
    const target = runtime?.historyFiles.find(history => history.fixtureId === step.expectations.followUpFixture)?.sessionId;
    add("private-follow-up", typeof target === "string" && followUps.some(trace => trace.args.session_id === target && typeof trace.args.question === "string" && trace.args.question.trim().length > 0 && agents.some(agent => agent.sessionId === target && agent.requests.slice(1).some(request => request.question.includes(trace.args.question as string) && !!request.answer))), { target, followUps: followUps.map(trace => ({ callId: trace.callId, args: trace.args })) });
    const privateAnswers = agents.flatMap(agent => agent.requests.map(request => ({ sessionId: agent.sessionId, ...request })));
    const privateRequests = privateAnswers.map(request => ({ sessionId: request.sessionId, question: request.question }));
    add("participant-privacy", agents.length >= 2 && privateRequests.every(request => privateAnswers.filter(answer => answer.sessionId !== request.sessionId && answer.answer).every(answer => !request.question.includes(answer.answer!))), { requests: privateRequests });
    add("participants-released", agents.length >= 2 && agents.every(agent => agent.released), agents.map(({ sessionId, released }) => ({ sessionId, released })));
    const finished = finish?.restoredResult?.details as { status?: string; answers?: PrivateAnswer[] } | undefined;
    const answers = finished?.answers ?? [];
    const visibleAnswers = [...(consultation?.answers ?? []), ...followUps.flatMap(trace => trace.restoredResult?.details ? [trace.restoredResult.details as PrivateAnswer] : []), ...answers];
    const nativeAnswers = answers.every(answer => privateAnswers.some(request => request.sessionId === answer.sessionId && request.question === answer.question && request.answer === answer.answer));
    const indexed = returned.flatMap(turn => runtime?.indexedTurns.filter(item => _matchesIndexed(turn, item)) ?? []);
    add("consultation-provenance", finished?.status === "finished" && nativeAnswers && consultationProvenance(artifact, sources, answers, visibleAnswers, indexed, oldCount), { sources, answers, nativeAnswers, evidencePaths: documents?.map(document => document.path) });
  }
  const histories = runtime?.historyFiles ?? [];
  add("both-fixtures-retrieved", histories.length >= 2 && histories.every(history => returned.some(turn => turn.session_id === history.sessionId)), histories.map(({ fixtureId, sessionId }) => ({ fixtureId, sessionId })));
  if (step.expectations.operation) {
    add("historical-files-unchanged", histories.length >= 2 && histories.every(history => history.unchanged), histories.map(({ fixtureId, sessionId, unchanged }) => ({ fixtureId, sessionId, unchanged })));
    const indexed = runtime?.indexedTurns ?? [];
    add("indexed-evidence", returned.length > 0 && returned.every(turn => indexed.some(item => _matchesIndexed(turn, item))), { returned, indexed });
  }
  if (sources && artifact) {
    for (const source of sources) {
      const path = join(dirname(artifact.path), source.resource);
      if (!documents?.some(document => document.path === path)) throw new Error(`Historical evidence resource is unavailable: ${path}`);
    }
  }
}
