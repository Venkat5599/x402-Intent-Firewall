import { parseEther } from 'ethers';
import { IntentStatus, type PaymentIntent, type X402Firewall } from '@venkat5599/x402-firewall-sdk';
import { assess, type Assessment, type Thresholds } from './risk';

/** Cronos RPCs refuse log queries over 2,000 blocks. */
const MAX_RANGE = 2000;
/** Only the sender's latest intents are read, so a long history cannot slow a review down. */
const HISTORY = 25;

export interface AgentOptions {
  thresholds: Thresholds;
  /** Blocks to look back on start, to catch intents registered while the agent was down */
  lookback: number;
  log?: (line: string) => void;
}

/**
 * Reviews registered intents. Approves low scores, rejects high ones, and leaves the middle for a person.
 * It keeps no state of its own: an intent's status on-chain says whether it still needs a decision.
 */
export class ReviewAgent {
  private next: number | null = null;
  private waiting = new Set<string>();
  private busy = false;
  readonly reviewed = { approved: 0, rejected: 0, left: 0 };
  lastRun: { at: number; block: number } | null = null;

  constructor(private readonly firewall: X402Firewall, private readonly options: AgentOptions) {}

  async assessIntent(intent: PaymentIntent): Promise<Assessment> {
    const { firewall } = this;
    const [hashes, nonce, code, remaining] = await Promise.all([
      firewall.getSenderIntents(intent.sender),
      firewall.provider.getTransactionCount(intent.recipient),
      firewall.provider.getCode(intent.recipient),
      firewall.policyEngine.getDailyRemaining(intent.sender) as Promise<bigint>,
    ]);
    const earlier = await Promise.all(hashes.filter((h) => h !== intent.intentHash).slice(-HISTORY).map((h) => firewall.getIntent(h)));
    return assess({
      policy: await this.policyCheck(intent),
      amount: parseEther(intent.amount),
      dailyRemaining: remaining,
      history: earlier.filter((i): i is PaymentIntent => i?.status === IntentStatus.EXECUTED).map((i) => ({ recipient: i.recipient, amount: parseEther(i.amount) })),
      recipient: intent.recipient,
      recipientNonce: nonce,
      recipientIsContract: code !== '0x',
    }, this.options.thresholds);
  }

  /** Being over the intent threshold or briefly rate limited is no reason to refuse an intent. */
  private async policyCheck(intent: PaymentIntent) {
    const result = await this.firewall.simulate(intent.sender, intent.recipient, intent.amount);
    if (result.allowed || !/approved intent required|rate limited/i.test(result.reason)) return result;
    // those two come from the firewall and hide the policy engine's own answer, so ask it directly
    const [allowed, reason] = await this.firewall.policyEngine.getFunction('evaluateView')(intent.sender, intent.recipient, parseEther(intent.amount));
    return { allowed, reason };
  }

  /** Look at every new block once. Returns the intents decided in this pass. */
  async runOnce(): Promise<{ hash: string; assessment: Assessment }[]> {
    if (this.busy) return [];
    this.busy = true;
    try {
      const { firewall } = this;
      const head = await firewall.provider.getBlockNumber();
      this.next ??= Math.max(0, head - this.options.lookback);
      const done: { hash: string; assessment: Assessment }[] = [];

      while (this.next <= head) {
        const to = Math.min(this.next + MAX_RANGE - 1, head);
        for (const e of await firewall.contract.queryFilter('IntentRegistered', this.next, to)) this.waiting.add(e.topics[1]);
        this.next = to + 1;
      }
      for (const hash of [...this.waiting]) {
        try {
          const intent = await firewall.getIntent(hash);
          if (intent?.status === IntentStatus.PENDING) done.push({ hash, assessment: await this.decide(intent) });
          this.waiting.delete(hash);
        } catch (error) {
          // stays in the queue for the next pass
          this.options.log?.(`${hash} not reviewed: ${(error as Error).message}`);
        }
      }
      this.lastRun = { at: Date.now(), block: head };
      return done;
    } finally {
      this.busy = false;
    }
  }

  private async decide(intent: PaymentIntent): Promise<Assessment> {
    const assessment = await this.assessIntent(intent);
    const reason = assessment.reasons.join('; ');
    if (assessment.decision === 'approve') { await this.firewall.approveIntent(intent.intentHash, assessment.score, reason); this.reviewed.approved++; }
    else if (assessment.decision === 'reject') { await this.firewall.rejectIntent(intent.intentHash, assessment.score, reason); this.reviewed.rejected++; }
    else this.reviewed.left++;
    this.options.log?.(`${intent.intentHash} ${assessment.decision} (${assessment.score}): ${reason}`);
    return assessment;
  }
}
