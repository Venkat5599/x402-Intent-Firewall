/** Scores an intent from facts read off the chain. Deterministic: the same facts always give the same answer. */

export interface Facts {
  /** simulatePayment's answer: would the policy rules let this through? */
  policy: { allowed: boolean; reason: string };
  /** In wei */
  amount: bigint;
  /** What the sender can still spend today, in wei */
  dailyRemaining: bigint;
  /** The sender's earlier executed intents */
  history: { recipient: string; amount: bigint }[];
  recipient: string;
  /** Transactions sent by the recipient, and whether it is a contract */
  recipientNonce: number;
  recipientIsContract: boolean;
}

export interface Assessment {
  /** 0 (fine) to 100 (refuse) */
  score: number;
  decision: 'approve' | 'review' | 'reject';
  reasons: string[];
}

export interface Thresholds { approveBelow: number; rejectFrom: number }

const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

function median(values: bigint[]): bigint {
  const v = [...values].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  return v[Math.floor(v.length / 2)];
}

export function assess(f: Facts, t: Thresholds): Assessment {
  if (!f.policy.allowed) return { score: 100, decision: 'reject', reasons: [f.policy.reason] };

  let score = 0;
  const reasons: string[] = [];
  const add = (points: number, reason: string) => { score += points; reasons.push(reason); };

  if (!f.history.some((h) => same(h.recipient, f.recipient))) add(20, 'First intent to this recipient');
  if (f.recipientNonce === 0 && !f.recipientIsContract) add(25, 'Recipient has never sent a transaction');
  if (f.history.length === 0) add(10, 'Sender has no executed intents');
  else {
    const typical = median(f.history.map((h) => h.amount));
    if (f.amount > typical * 10n) add(35, 'More than 10x the usual amount');
    else if (f.amount > typical * 3n) add(15, 'More than 3x the usual amount');
  }
  if (f.amount * 2n > f.dailyRemaining) add(20, 'Uses over half of what is left today');

  score = Math.min(score, 99);
  return {
    score,
    decision: score < t.approveBelow ? 'approve' : score >= t.rejectFrom ? 'reject' : 'review',
    reasons: reasons.length ? reasons : ['Known recipient, usual amount'],
  };
}
