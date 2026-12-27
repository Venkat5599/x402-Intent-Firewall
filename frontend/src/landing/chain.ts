import { Contract, formatEther, parseEther } from 'ethers';
import { CONTRACTS, readProvider as provider } from '../hooks/useContracts';

/** Read-only calls the landing page makes against the live contracts. No wallet, nothing is sent. */

const firewall = new Contract(CONTRACTS.firewall, [
  'function getStats() view returns (uint256,uint256,uint256,uint256,uint256,uint256)',
  'function simulatePayment(address sender, address recipient, uint256 amount) view returns (bool allowed, string reason)',
  'function paused() view returns (bool)',
  'function minPaymentInterval() view returns (uint256)',
], provider);

const policy = new Contract(CONTRACTS.policyEngine, [
  'function globalMaxPayment() view returns (uint256)',
  'function globalDailyLimit() view returns (uint256)',
  'function globalWhitelistEnabled() view returns (bool)',
], provider);

/** The address the dashboard's quick tests use, so both pages ask the same question. */
export const SAMPLE = '0x71C7656EC7ab88b098defB751B7401B5f6d8976F';

export interface Check { amount: string; allowed: boolean; reason: string; ms: number }

export async function check(amount: string): Promise<Check> {
  const t = performance.now();
  const [allowed, reason] = await firewall.simulatePayment(SAMPLE, SAMPLE, parseEther(amount));
  return { amount, allowed, reason, ms: Math.round(performance.now() - t) };
}

export interface Snapshot {
  executed: number;
  volume: string;
  maxPayment: string;
  dailyLimit: string;
  whitelist: boolean;
  paused: boolean;
  interval: number;
  block: number;
}

export async function snapshot(): Promise<Snapshot> {
  const [stats, max, daily, wl, paused, interval, block] = await Promise.all([
    firewall.getStats(), policy.globalMaxPayment(), policy.globalDailyLimit(), policy.globalWhitelistEnabled(),
    firewall.paused(), firewall.minPaymentInterval(), provider.getBlockNumber(),
  ]);
  return {
    executed: Number(stats[3]),
    volume: formatEther(stats[5]),
    maxPayment: formatEther(max),
    dailyLimit: formatEther(daily),
    whitelist: wl,
    paused,
    interval: Number(interval),
    block,
  };
}

/** Times four real round trips from this browser. */
export async function timings(): Promise<{ what: string; ms: number }[]> {
  const time = async (what: string, f: () => Promise<unknown>) => {
    const t = performance.now();
    await f();
    return { what, ms: Math.round(performance.now() - t) };
  };
  const out = [];
  out.push(await time('Policy check, 15,000 CRO', () => firewall.simulatePayment(SAMPLE, SAMPLE, parseEther('15000'))));
  out.push(await time('Policy check, 100 CRO', () => firewall.simulatePayment(SAMPLE, SAMPLE, parseEther('100'))));
  out.push(await time('Reading the limits', () => policy.globalMaxPayment()));
  out.push(await time('Latest block', () => provider.send('eth_blockNumber', [])));
  return out;
}

export const cro = (v: string) => Number(v).toLocaleString('en-US', { maximumFractionDigits: 2 });
