/** Why a payment or call was refused, as a stable code. `reason` keeps the contract's own words. */
export type FirewallErrorCode =
  | 'PAUSED' | 'INVALID_RECIPIENT' | 'ZERO_AMOUNT' | 'INTENT_REQUIRED' | 'RATE_LIMITED'
  | 'SENDER_BLOCKED' | 'RECIPIENT_BLACKLISTED' | 'RECIPIENT_NOT_WHITELISTED' | 'RECIPIENT_NOT_ALLOWED'
  | 'EXCEEDS_MAX' | 'EXCEEDS_RECIPIENT_MAX' | 'DAILY_LIMIT'
  | 'INTENT_NOT_FOUND' | 'INTENT_NOT_APPROVED' | 'INTENT_EXPIRED' | 'UNAUTHORIZED'
  | 'INSUFFICIENT_FUNDS' | 'REJECTED_IN_WALLET' | 'UNKNOWN';

const REASONS: [RegExp, FirewallErrorCode][] = [
  [/paused/i, 'PAUSED'],
  [/invalid recipient/i, 'INVALID_RECIPIENT'],
  [/zero amount/i, 'ZERO_AMOUNT'],
  [/approved intent required/i, 'INTENT_REQUIRED'],
  [/rate limited/i, 'RATE_LIMITED'],
  [/sender is blocked/i, 'SENDER_BLOCKED'],
  [/blacklisted/i, 'RECIPIENT_BLACKLISTED'],
  [/not whitelisted/i, 'RECIPIENT_NOT_WHITELISTED'],
  [/not allowed for sender/i, 'RECIPIENT_NOT_ALLOWED'],
  [/exceeds maximum/i, 'EXCEEDS_MAX'],
  [/exceeds recipient limit/i, 'EXCEEDS_RECIPIENT_MAX'],
  [/daily limit exceeded/i, 'DAILY_LIMIT'],
  [/intent not found/i, 'INTENT_NOT_FOUND'],
  [/not approved/i, 'INTENT_NOT_APPROVED'],
  [/expired/i, 'INTENT_EXPIRED'],
  [/not (owner|agent|intent sender)/i, 'UNAUTHORIZED'],
];

export class FirewallError extends Error {
  constructor(public readonly code: FirewallErrorCode, public readonly reason: string, options?: { cause?: unknown }) {
    super(reason);
    this.name = 'FirewallError';
    if (options) (this as { cause?: unknown }).cause = options.cause;
  }
}

/** Turn anything ethers throws, or a bare contract reason, into a FirewallError. */
export function parseFirewallError(error: unknown): FirewallError {
  if (error instanceof FirewallError) return error;
  const e = (typeof error === 'string' ? { reason: error } : error ?? {}) as { code?: string | number; reason?: string | null; shortMessage?: string; message?: string };
  if (e.code === 'ACTION_REJECTED' || e.code === 4001) return new FirewallError('REJECTED_IN_WALLET', 'Rejected in the wallet', { cause: error });
  if (e.code === 'INSUFFICIENT_FUNDS') return new FirewallError('INSUFFICIENT_FUNDS', 'Not enough CRO for the payment and gas', { cause: error });
  const raw = e.reason || e.message?.match(/X402[A-Za-z]*: ([^"']+)/)?.[1] || '';
  const reason = raw.replace(/^X402[A-Za-z]*: /, '');
  const code = REASONS.find(([pattern]) => pattern.test(reason))?.[1] ?? 'UNKNOWN';
  return new FirewallError(code, reason || e.shortMessage || e.message || 'Unknown error', { cause: error });
}
