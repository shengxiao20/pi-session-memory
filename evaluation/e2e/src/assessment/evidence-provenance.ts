import { dirname, join } from "node:path";
import { readFrontmatter, type SavedArtifact } from "./checks.ts";
import type { IndexedTurn } from "../observation/indexed-evidence.ts";

export interface EvidenceSource { id: string; resource: string; }
export interface PrivateAnswer { source_id: string; sessionId: string; question: string; answer: string; }

function _document(artifact: SavedArtifact, source: EvidenceSource) {
  return artifact.evidence.find(document => document.path === join(dirname(artifact.path), source.resource));
}

function _references(markdown: string, copiedText: string[]): string[] {
  const metadata = readFrontmatter(markdown);
  const declared = (metadata.sources ?? []) as { id?: string }[];
  const references = copiedText.reduce((text, value) => text.replaceAll(value, ""), markdown);
  return [...new Set([...declared.flatMap(source => source.id ? [source.id] : []), ...references.matchAll(/\bpi:[a-zA-Z0-9_-]+:[a-zA-Z0-9_-]+\b/g)].map(item => typeof item === "string" ? item : item[0]))];
}

/** Verify copied turn content and source identity, independently of headings. */
export function transcriptProvenance(artifact: SavedArtifact | undefined, sources: EvidenceSource[] | undefined, turns: IndexedTurn[], oldCount: number): boolean {
  if (!artifact || !sources || sources.length < 2) return false;
  const sessions = [...new Set(turns.map(turn => turn.session_id))];
  const matchedSessions = new Set<string>();
  return sources.every(source => {
    const document = _document(artifact, source);
    if (!document || readFrontmatter(document.markdown).type !== "Transcript Evidence") return false;
    const ids = _references(document.markdown, turns.flatMap(turn => [turn.user_text, turn.reply_text]));
    if (!ids.length) return false;
    const matched = ids.map(id => turns.find(turn => turn.turn_id === id));
    if (!matched.every(turn => !!turn && document.markdown.includes(turn.user_text) && document.markdown.includes(turn.reply_text))) return false;
    const sessionId = matched[0]!.session_id;
    if (!matched.every(turn => turn!.session_id === sessionId)) return false;
    matchedSessions.add(sessionId);
    return turns.filter(turn => turn.session_id === sessionId).every(turn => ids.includes(turn.turn_id)) && source.id === `transcript-${oldCount + sessions.indexOf(sessionId) + 1}`;
  }) && matchedSessions.size >= 2;
}

/** Bind source IDs to returned private answers and preserve their exact text. */
export function consultationProvenance(artifact: SavedArtifact | undefined, sources: EvidenceSource[] | undefined, answers: PrivateAnswer[], visibleAnswers: PrivateAnswer[], turns: IndexedTurn[], oldCount: number): boolean {
  if (!artifact || !sources || sources.length < 2 || !answers.length) return false;
  const matchedSessions = new Set<string>();
  const matched = new Set<string>();
  return sources.every(source => {
    const document = _document(artifact, source);
    const answer = answers.find(item => source.id === `consultation-${oldCount + Number(item.source_id.slice("consultation-".length))}`);
    if (!document || !answer || matched.has(answer.source_id) || readFrontmatter(document.markdown).type !== "Consultation Evidence") return false;
    matched.add(answer.source_id);
    matchedSessions.add(answer.sessionId);
    const visible = visibleAnswers.filter(item => item.source_id === answer.source_id && item.sessionId === answer.sessionId && item.answer === answer.answer);
    return visible.some(item => document.markdown.includes(item.question)) && document.markdown.includes(answer.answer) && _references(document.markdown, visible.flatMap(item => [item.question, item.answer])).every(id => {
      const turn = turns.find(item => item.turn_id === id && item.session_id === answer.sessionId);
      return !!turn && document.markdown.includes(turn.user_text) && document.markdown.includes(turn.reply_text);
    });
  }) && matchedSessions.size >= 2 && answers.every(answer => matched.has(answer.source_id));
}
