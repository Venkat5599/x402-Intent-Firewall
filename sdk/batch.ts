/** Several payments or intents through one firewall, one after another so nonces and daily caps stay in order. */
import { formatEther, parseEther } from 'ethers';
import type { PaymentResult, SimulationResult, X402Firewall } from './index';
import { parseFirewallError } from './errors';

export interface BatchPaymentRequest { recipient: string; amount: string }

export interface BatchPaymentResult {
  success: boolean;
  /** One per payment attempted, in order. Shorter than the input when stopOnError stopped early. */
  results: PaymentResult[];
  successCount: number;
  failureCount: number;
  /** CRO that actually moved */
  totalAmount: string;
}

export async function batchPay(firewall: X402Firewall, payments: BatchPaymentRequest[], options: { stopOnError?: boolean; delayMs?: number } = {}): Promise<BatchPaymentResult> {
  const amounts = payments.map((p) => parseEther(p.amount)); // a bad amount fails here, before anything is sent
  const results: PaymentResult[] = [];
  let total = 0n;
  for (const [i, payment] of payments.entries()) {
    if (i > 0 && options.delayMs) await new Promise((resolve) => setTimeout(resolve, options.delayMs));
    const result = await firewall.pay(payment.recipient, payment.amount);
    results.push(result);
    if (result.success) total += amounts[i];
    else if (options.stopOnError) break;
  }
  const successCount = results.filter((r) => r.success).length;
  return { success: successCount === payments.length, results, successCount, failureCount: results.length - successCount, totalAmount: formatEther(total) };
}

export async function batchRegisterIntents(firewall: X402Firewall, intents: (BatchPaymentRequest & { validForSeconds?: number })[]): Promise<({ success: true; hash: string } | { success: false; error: string })[]> {
  const results: ({ success: true; hash: string } | { success: false; error: string })[] = [];
  for (const i of intents) {
    try {
      results.push({ success: true, hash: (await firewall.registerIntent(i.recipient, i.amount, i.validForSeconds)).hash });
    } catch (error) {
      results.push({ success: false, error: parseFirewallError(error).reason });
    }
  }
  return results;
}

/** Each payment is checked on its own: this does not add them up against the daily cap. */
export function batchSimulate(firewall: X402Firewall, sender: string, payments: BatchPaymentRequest[]): Promise<(BatchPaymentRequest & SimulationResult)[]> {
  return Promise.all(payments.map(async (p) => ({ ...p, ...(await firewall.simulate(sender, p.recipient, p.amount)) })));
}
