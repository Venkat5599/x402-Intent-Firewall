/** 10000.0 -> "10,000 CRO". Zero means the contract has no limit set. */
export const cro = (v: string) => `${Number(v).toLocaleString('en-US', { maximumFractionDigits: 4 })} CRO`;
export const limit = (v?: string) => (v === undefined ? '…' : Number(v) === 0 || Number(v) > 1e30 ? 'No limit' : cro(v));
export const short = (a: string) => `${a.slice(0, 6)}…${a.slice(-4)}`;

export interface LogEntry {
  at: number;
  status: 'executed' | 'reverted' | 'cancelled' | 'failed';
  recipient: string;
  amount: string;
  reason: string;
  txHash: string;
  block?: number;
  gas?: string;
}
