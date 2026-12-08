import type { Affinity } from './affinity.js';

/**
 * Pure blended scorer for the inbox "Top pick". Ranks unread candidate issues
 * by a weighted blend of:
 *   - CF similarity: cosine(user interaction vector, sender embedding), 0..1
 *   - realtime sender affinity (normalized) from recent reading
 *   - category affinity (normalized)
 *   - recency (exponential decay)
 * minus a penalty for senders the user keeps archiving/snoozing/down-voting.
 *
 * No DB or randomness — the taste-service feeds it loaded data, so ordering
 * and the generated "why" are deterministic and unit-testable.
 */
export interface CandidateIssue {
  issueId: string;
  senderId: string;
  senderName: string;
  category: string | null;
  receivedAtMs: number;
}

export interface ScoringInputs {
  affinity: Affinity;
  /** cosine(userVector, senderEmbedding) per sender in [0,1]. */
  cfBySender?: Map<string, number>;
  dismissedIssueIds?: Set<string>;
  now?: number;
}

export interface ScoredPick {
  issueId: string;
  senderId: string;
  score: number;
  reason: string;
  /** True when some taste signal (affinity or CF) backed the pick. */
  hasSignal: boolean;
}

const W_CF = 1.0;
const W_SENDER = 1.2;
const W_CATEGORY = 0.5;
const W_RECENCY = 0.6;
const RECENCY_HALF_LIFE_MS = 1000 * 60 * 60 * 24 * 3; // 3 days
const NEGATIVE_PENALTY = 0.8;
const NEGATIVE_CAP = 4;

function normalized(map: Map<string, number>): Map<string, number> {
  let max = 0;
  for (const v of map.values()) if (v > max) max = v;
  const out = new Map<string, number>();
  if (max > 0) for (const [k, v] of map) out.set(k, v / max);
  return out;
}

interface Scored {
  candidate: CandidateIssue;
  cf: number;
  sender: number;
  category: number;
  recency: number;
  score: number;
}

function reasonFor(s: Scored): string {
  const parts = [
    { key: 'sender', value: W_SENDER * s.sender },
    { key: 'cf', value: W_CF * s.cf },
    { key: 'category', value: W_CATEGORY * s.category },
    { key: 'recency', value: W_RECENCY * s.recency },
  ].sort((a, b) => b.value - a.value);

  switch (parts[0]!.key) {
    case 'sender':
      return `Because you keep reading ${s.candidate.senderName}`;
    case 'cf':
      return 'Matches what you usually read';
    case 'category':
      return s.candidate.category
        ? `More ${s.candidate.category}, which you tend to read`
        : 'Matches your taste';
    default:
      return `Fresh from ${s.candidate.senderName}`;
  }
}

export function rankInbox(candidates: CandidateIssue[], inputs: ScoringInputs): ScoredPick[] {
  const now = inputs.now ?? Date.now();
  const senderNorm = normalized(inputs.affinity.bySender);
  const categoryNorm = normalized(inputs.affinity.byCategory);
  const dismissed = inputs.dismissedIssueIds ?? new Set<string>();

  return candidates
    .filter((c) => !dismissed.has(c.issueId))
    .map((candidate): Scored => {
      const cf = inputs.cfBySender?.get(candidate.senderId) ?? 0;
      const sender = senderNorm.get(candidate.senderId) ?? 0;
      const category = candidate.category ? (categoryNorm.get(candidate.category) ?? 0) : 0;
      const ageMs = Math.max(0, now - candidate.receivedAtMs);
      const recency = Math.exp(-ageMs / RECENCY_HALF_LIFE_MS);
      const negative = Math.min(
        1,
        (inputs.affinity.negativeSenderWeight.get(candidate.senderId) ?? 0) / NEGATIVE_CAP,
      );
      const score =
        W_CF * cf +
        W_SENDER * sender +
        W_CATEGORY * category +
        W_RECENCY * recency -
        NEGATIVE_PENALTY * negative;
      return { candidate, cf, sender, category, recency, score };
    })
    .sort((a, b) => b.score - a.score)
    .map((s) => ({
      issueId: s.candidate.issueId,
      senderId: s.candidate.senderId,
      score: s.score,
      reason: reasonFor(s),
      hasSignal: s.sender > 0 || s.cf > 0,
    }));
}
