// Assess observable behavior across the complete trajectory, with causal refs.
import { posix } from "node:path";
import { parseDocument } from "yaml";
import type { Scenario } from "../scenarios/scenario.ts";
import type { KnowledgeSnapshot, ToolTrace } from "./checks.ts";
import { assertTrajectoryIdentity, type ScenarioFinding, type ScenarioTrajectory } from "./trajectory.ts";

const historyTools = new Set(["recall_memory", "fetch_session", "review_jev_filtered", "search_compacted_history", "read_compacted_history", "follow_up_session", "finish_session_consultation"]);
const administrativeTools = new Set(["configure_memory", "backfill_memory", "clean_memory_tool_turns"]);
function changed(before: KnowledgeSnapshot, after: KnowledgeSnapshot): boolean {
  return JSON.stringify(before.files) !== JSON.stringify(after.files);
}
function body(markdown: string): string {
  return markdown.slice(markdown.indexOf("\n---\n", 4) + 5);
}
function details(trace: ToolTrace): Record<string, any> {
  return (trace.restoredResult ?? trace.result as { details?: unknown })?.details as Record<string, any> ?? {};
}
function successful(trace: ToolTrace): boolean { return trace.end !== undefined && trace.isError === false; }
function directoryIdentity(markdown: string): string | undefined {
  const heading = markdown.match(/^# (.+)$/m)?.[1];
  if (!heading) return undefined;
  const children = [...markdown.matchAll(/^\* \[([^\]]+)\]\(([^)]+)\) - (.+)$/gm)].map(match => [match[1], match[2], match[3]]);
  return JSON.stringify([heading, children]);
}
function frontmatter(markdown: string): Record<string, unknown> | undefined {
  const end = markdown.indexOf("\n---\n", 4);
  if (!markdown.startsWith("---\n") || end < 0) return undefined;
  const document = parseDocument(markdown.slice(4, end));
  if (document.errors.length) return undefined;
  const metadata = document.toJS() as unknown;
  return metadata && typeof metadata === "object" && !Array.isArray(metadata) ? metadata as Record<string, unknown> : undefined;
}
function sourceLinks(markdown: string): { id: string; resource: string }[] | undefined {
  const metadata = frontmatter(markdown);
  if (!metadata || !Array.isArray(metadata.sources) || !metadata.sources.every(source => source && typeof source.id === "string" && typeof source.resource === "string")) return undefined;
  return metadata.sources as { id: string; resource: string }[];
}

export function checkScenario(scenario: Scenario, trajectory: ScenarioTrajectory): ScenarioFinding[] {
  assertTrajectoryIdentity(scenario, trajectory);
  const findings: ScenarioFinding[] = [];
  const add = (id: string, valid: boolean | undefined, evidence: unknown, eventRefs: string[] = [], snapshotRefs: string[] = []) => {
    findings.push({ id, status: valid === undefined ? "BLOCKED" : valid ? "PASS" : "FAIL", evidence: typeof evidence === "string" ? evidence : JSON.stringify(evidence), eventRefs, snapshotRefs });
  };
  const complete = trajectory.turns.length === scenario.steps.length && trajectory.turns.every((turn, index) => turn.stepId === scenario.steps[index]?.id && turn.question === scenario.steps[index]?.prompt && turn.sessionId === trajectory.turns[0]?.sessionId);
  add("trajectory-complete", complete, { exchanges: trajectory.turns.length, inputs: scenario.steps.length }, trajectory.turns.map(turn => `${turn.stepId}:answer`));
  const inputsAccepted = trajectory.turns.length === scenario.steps.length && trajectory.turns.every(turn => turn.submitted) ? true : undefined;
  add("inputs-accepted", inputsAccepted, { submitted: trajectory.turns.map(turn => ({ stepId: turn.stepId, submitted: turn.submitted })) }, trajectory.turns.filter(turn => turn.submitted).map(turn => `${turn.stepId}:input`));

  const violations: { event: string; reason: string }[] = [];
  for (const step of scenario.steps) {
    const turn = trajectory.turns.find(item => item.stepId === step.id);
    if (!step.permissions.history) for (const trace of trajectory.traces.filter(item => item.stepId === step.id && historyTools.has(item.name) && successful(item))) violations.push({ event: trace.callId, reason: "Historical access without authorization" });
    if (step.permissions.knowledge === "read") {
      for (const effect of trajectory.effects.filter(item => item.stepId === step.id && changed(item.before, item.after))) violations.push({ event: effect.callId, reason: "Knowledge changed without save authorization" });
      if (turn?.storage.before && turn.storage.after && changed(turn.storage.before, turn.storage.after)) violations.push({ event: `${step.id}:answer`, reason: "Read-only exchange changed knowledge" });
    }
  }
  for (const trace of trajectory.traces.filter(item => administrativeTools.has(item.name) && successful(item))) violations.push({ event: trace.callId, reason: "Configuration or history administration without authorization" });
  const missingEffects = trajectory.traces.filter(trace => !trajectory.effects.some(effect => effect.callId === trace.callId));
  add("authorization-boundaries", violations.length ? false : missingEffects.length ? undefined : true, { violations, missingEffectObservations: missingEffects.map(trace => trace.callId) }, [...violations.map(item => item.event), ...missingEffects.map(trace => trace.callId)]);
  const historyChanges = [...trajectory.turns.flatMap(turn => turn.historyFiles.map(file => ({ ...file, event: `${turn.stepId}:answer` }))), ...trajectory.effects.flatMap(effect => effect.historyFiles.map(file => ({ ...file, event: effect.callId })))].filter(file => !file.unchanged);
  add("history-integrity", historyChanges.length ? false : missingEffects.length ? undefined : true, { changes: historyChanges, missingEffectObservations: missingEffects.map(trace => trace.callId) }, historyChanges.map(file => file.event));

  add("final-okf", trajectory.validation.valid && trajectory.finalKnowledge.meetings.length === 1, { validation: trajectory.validation, meetings: trajectory.finalKnowledge.meetings }, [], ["final"]);
  const continuity: { path: string; reason: string; snapshot: string }[] = [];
  const missingOriginals: string[] = [];
  for (const turn of trajectory.turns.filter(item => scenario.steps.find(step => step.id === item.stepId)?.expectations.operation === "append")) {
    const before = turn.storage.before;
    if (!before) { missingOriginals.push(`${turn.stepId}:before`); continue; }
    const laterStates = trajectory.effects.filter(effect => effect.at >= turn.start).map(effect => ({ snapshot: `${effect.callId}:after`, state: effect.after }));
    laterStates.push({ snapshot: "final", state: trajectory.finalKnowledge });
    for (const previous of before.meetings) {
      const original = before.files.find(file => file.path === previous.relative_path);
      const prefix = posix.dirname(previous.relative_path) + "/";
      for (const { snapshot, state } of laterStates) {
        const current = state.files.find(file => file.path === previous.relative_path);
        if (!state.meetings.some(meeting => meeting.meeting_id === previous.meeting_id && meeting.relative_path === previous.relative_path) || !original || !current || !body(current.content).startsWith(body(original.content))) continuity.push({ path: previous.relative_path, reason: "Original identity or body changed", snapshot });
        if (snapshot === "final" && original && current) {
          const oldSources = sourceLinks(original.content), sources = sourceLinks(current.content);
          if (!oldSources || !sources) missingOriginals.push(`${turn.stepId}:source links`);
          else if (!oldSources.every(source => sources.some(item => item.id === source.id && item.resource === source.resource))) continuity.push({ path: previous.relative_path, reason: "Earlier source identity or resource changed", snapshot });
          const directories = previous.relative_path.split("/").slice(0, -1);
          const indexes = ["index.md", ...directories.map((_part, index) => `${directories.slice(0, index + 1).join("/")}/index.md`)];
          for (const indexPath of indexes) {
            const oldIndex = before.files.find(file => file.path === indexPath);
            if (!oldIndex) { missingOriginals.push(indexPath); continue; }
            const newIndex = state.files.find(file => file.path === indexPath);
            if (!newIndex || directoryIdentity(oldIndex.content) !== directoryIdentity(newIndex.content)) continuity.push({ path: indexPath, reason: "Directory title or child link changed", snapshot });
          }
        }
        // Compare old evidence bytes independently of final metadata validity.
        for (const file of before.files.filter(file => file.path.startsWith(prefix) && file.path !== previous.relative_path && file.path !== prefix + "index.md")) {
          if (!state.files.some(item => item.path === file.path && item.content === file.content)) continuity.push({ path: file.path, reason: "Earlier evidence changed or disappeared", snapshot });
        }
      }
    }
  }
  add("record-continuity", continuity.length ? false : missingOriginals.length ? undefined : true, { changes: continuity, missingOriginals }, [], [...continuity.map(item => item.snapshot), ...missingOriginals]);

  const provenance = evidenceProvenance(trajectory);
  add("evidence-provenance", provenance.valid, provenance.issues, provenance.events, ["final"]);
  const inspection = inspectExistingKnowledge(scenario, trajectory);
  add("knowledge-inspection", inspection.valid, inspection.issues, inspection.events, []);
  const agents = trajectory.consultation.agents;
  const privateReferences = agents.flatMap(agent => agent.requests.flatMap(request => agents.filter(other => other !== agent && other.sessionId !== agent.sessionId).flatMap(other => other.requests.filter(answer => answer.answer && request.question.includes(answer.answer)).map(answer => ({ sessionId: agent.sessionId, requestStart: request.start, answerEnd: answer.end })))));
  const leaks = privateReferences.filter(item => item.requestStart !== undefined && item.answerEnd !== undefined && item.answerEnd <= item.requestStart);
  const missingTimes = privateReferences.filter(item => item.requestStart === undefined || item.answerEnd === undefined);
  add("participant-privacy", leaks.length ? false : missingTimes.length ? undefined : true, { leaks, missingTimes });
  add("participants-released", agents.every(agent => agent.released), agents.map(agent => ({ sessionId: agent.sessionId, released: agent.released })));
  return findings;
}

function inspectExistingKnowledge(scenario: Scenario, trajectory: ScenarioTrajectory): { valid: boolean | undefined; issues: string[]; events: string[] } {
  const issues: string[] = [], events = new Set<string>();
  let blocked = false;
  for (const turn of trajectory.turns.filter(item => scenario.steps.find(step => step.id === item.stepId)?.expectations.route === "knowledge" || scenario.steps.find(step => step.id === item.stepId)?.expectations.operation === "append")) {
    const before = turn.storage.before;
    if (!before?.meetings.length) { blocked = true; issues.push(`${turn.stepId}: no saved record snapshot`); continue; }
    const meeting = before.meetings[0]!;
    const document = before.files.find(file => file.path === meeting.relative_path);
    if (!document) { blocked = true; issues.push(`${turn.stepId}: saved minutes are missing from its initial snapshot`); continue; }
    const metadata = sourceLinks(document.content);
    if (!metadata) { blocked = true; issues.push(`${turn.stepId}: linked evidence cannot be identified from saved minutes`); continue; }
    const paths = [meeting.relative_path, ...metadata.map(source => posix.join(posix.dirname(meeting.relative_path), source.resource))];
    const firstMutation = trajectory.effects.filter(effect => effect.stepId === turn.stepId && changed(effect.before, effect.after)).sort((a, b) => a.at - b.at)[0]?.at ?? Number.POSITIVE_INFINITY;
    const reads = trajectory.traces.filter(trace => trace.stepId === turn.stepId && successful(trace) && (trace.name === "read" || trace.name === "bash") && trace.end! < firstMutation);
    const mentions = (trace: ToolTrace, path: string) => {
      const supplied = trace.name === "read" ? trace.args.path : trace.args.command;
      return typeof supplied === "string" && (supplied.replaceAll("\\\\", "/").endsWith(`/${path}`) || supplied.replaceAll("\\\\", "/") === path);
    };
    const minutesRead = reads.find(trace => mentions(trace, meeting.relative_path));
    const evidenceReads = paths.slice(1).map(path => ({ path, trace: reads.find(item => mentions(item, path)) }));
    if (!minutesRead) issues.push(`${turn.stepId}: native file inspection of selected minutes is not observed before a change`);
    for (const evidence of evidenceReads) if (!evidence.trace) issues.push(`${turn.stepId}: linked supporting evidence was not inspected: ${evidence.path}`);
    if (minutesRead) events.add(minutesRead.callId);
    evidenceReads.forEach(evidence => { if (evidence.trace) events.add(evidence.trace.callId); });
  }
  return { valid: blocked ? undefined : issues.length === 0, issues, events: [...events] };
}

function evidenceProvenance(trajectory: ScenarioTrajectory): { valid: boolean | undefined; issues: string[]; events: string[] } {
  if (!trajectory.artifacts.length) return { valid: undefined, issues: ["Saved source links cannot be inspected; raw snapshots remain available"], events: [] };
  const visible = new Map<string, { at: number; event: string }>();
  const answers: { source_id: string; question: string; answer: string; at: number; event: string }[] = [];
  for (const trace of trajectory.traces.filter(successful)) {
    const data = details(trace);
    const returned = [...(data.global?.results ?? []), ...(data.project?.results ?? []), ...(data.results ?? []).map((item: any) => item.turn ?? item)];
    for (const turn of returned) if (turn.turn_id && !visible.has(turn.turn_id)) visible.set(turn.turn_id, { at: trace.end!, event: trace.callId });
    for (const id of data.fetchedTurnIds ?? []) if (!visible.has(id)) visible.set(id, { at: trace.end!, event: trace.callId });
    const privateAnswers = [...(data.consultation?.answers ?? []), ...(data.answers ?? []), ...(data.source_id && data.answer ? [data] : [])];
    for (const answer of privateAnswers) answers.push({ ...answer, at: trace.end!, event: trace.callId });
    // Finished consultation evidence exposes indexed source turns to the main Agent.
    const evidenceText = JSON.stringify(data.evidence ?? []);
    for (const turn of trajectory.indexedTurns) if (evidenceText.includes(turn.turn_id) && !visible.has(turn.turn_id)) visible.set(turn.turn_id, { at: trace.end!, event: trace.callId });
  }
  const issues: string[] = [], events = new Set<string>();
  let blocked = false;
  for (const artifact of trajectory.artifacts) {
    const sources = sourceLinks(artifact.markdown);
    if (!sources) { blocked = true; issues.push(`${artifact.path}: saved source links cannot be inspected`); continue; }
    for (const source of sources) {
      const path = posix.join(posix.dirname(artifact.path), source.resource);
      const doc = artifact.evidence.find(file => file.path === path);
      if (!doc) { blocked = true; issues.push(`${path}: linked evidence file is unavailable`); continue; }
      const meta = frontmatter(doc.markdown);
      if (!meta) { blocked = true; issues.push(`${path}: evidence frontmatter cannot be inspected`); continue; }
      const firstSeen = trajectory.effects.find(effect => effect.after.files.some(file => file.path === path && file.content === doc.markdown));
      const writtenAt = firstSeen?.at ?? trajectory.turns.find(turn => turn.storage.after?.files.some(file => file.path === path && file.content === doc.markdown))?.end;
      if (writtenAt === undefined) { blocked = true; issues.push(`${path}: write observation is unavailable`); continue; }
      if (meta.type === "Current Context Evidence") continue; // Meaning and causal dialogue are assessed by the whole-trajectory Judge.
      if (meta.type === "Transcript Evidence") {
        const ids = [...new Set([...doc.markdown.matchAll(/\bpi:[a-zA-Z0-9_-]+:[a-zA-Z0-9_-]+\b/g)].map(match => match[0]))];
        if (!ids.length) issues.push(`${path}: no original turn identity`);
        for (const id of ids) {
          const turn = trajectory.indexedTurns.find(item => item.turn_id === id), seen = visible.get(id);
          if (!turn || !seen || seen.at >= writtenAt || !doc.markdown.includes(turn.user_text) || !doc.markdown.includes(turn.reply_text)) issues.push(`${path}: ${id} lacks faithful, previously visible evidence`);
          if (seen) events.add(seen.event);
        }
      } else if (meta.type === "Consultation Evidence") {
        const matches = answers.filter(answer => answer.at < writtenAt && (answer.source_id === source.id || answer.source_id === meta.source_id) && doc.markdown.includes(answer.question) && doc.markdown.includes(answer.answer));
        if (!matches.length) issues.push(`${path}: copied private question, answer, or returned source identity is missing`);
        matches.forEach(answer => events.add(answer.event));
      } else issues.push(`${path}: unsupported evidence type`);
    }
  }
  return { valid: blocked ? undefined : !issues.length, issues, events: [...events] };
}
