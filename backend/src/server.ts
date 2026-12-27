import { config } from 'dotenv';
import { resolve } from 'path';
import { JsonRpcProvider, Wallet, isAddress } from 'ethers';
import { X402Firewall } from '@venkat5599/x402-firewall-sdk';
import { ReviewAgent } from './agent';
import { createApp } from './app';

// the repository's .env, wherever this is started from
config({ path: resolve(__dirname, '../../.env') });
const env = process.env;
const number = (name: string, fallback: number) => {
  const value = env[name] ? Number(env[name]) : fallback;
  if (!Number.isFinite(value) || value < 0) throw new Error(`${name} must be a number`);
  return value;
};

async function main() {
  const provider = new JsonRpcProvider(env.CRONOS_TESTNET_RPC || 'https://evm-t3.cronos.org', undefined, { batchMaxCount: 1 });
  const key = env.AGENT_PRIVATE_KEY;
  const firewall = new X402Firewall(key ? new Wallet(key, provider) : provider, {
    firewallAddress: env.FIREWALL_ADDRESS || undefined,
    policyEngineAddress: env.POLICY_ENGINE_ADDRESS || undefined,
  });
  if (key) {
    const address = await firewall.signer!.getAddress();
    if (!(await firewall.isAgent(address))) throw new Error(`${address} is not an agent on ${firewall.address}. The owner must call addAgent first.`);
  }
  if (env.PAY_TO && !isAddress(env.PAY_TO)) throw new Error('PAY_TO must be an address');

  const thresholds = { approveBelow: number('APPROVE_BELOW', 40), rejectFrom: number('REJECT_FROM', 70) };
  if (thresholds.approveBelow > thresholds.rejectFrom) throw new Error('APPROVE_BELOW cannot be above REJECT_FROM');
  const agent = new ReviewAgent(firewall, { thresholds, lookback: number('LOOKBACK_BLOCKS', 2000), log: console.log });

  const app = createApp({
    firewall, agent, deciding: !!key,
    origins: (env.ALLOWED_ORIGINS || 'http://localhost:5173').split(',').map((o) => o.trim()),
    perMinute: number('REQUESTS_PER_MINUTE', 60),
    paid: env.PAY_TO ? { payTo: env.PAY_TO, price: env.PRICE_CRO || '0.01' } : undefined,
  });
  const port = number('PORT', 3000);
  const host = env.HOST || '127.0.0.1';
  const server = app.listen(port, host, () => console.log(`Listening on ${host}:${port}. Firewall ${firewall.address}. Agent ${key ? 'deciding intents' : 'off, no AGENT_PRIVATE_KEY'}.`));

  let timer: NodeJS.Timeout | undefined;
  const loop = async () => {
    await agent.runOnce().catch((error) => console.error('Review pass failed:', error.message));
    timer = setTimeout(loop, number('POLL_SECONDS', 10) * 1000);
  };
  if (key) void loop();
  for (const signal of ['SIGINT', 'SIGTERM'] as const) process.once(signal, () => { clearTimeout(timer); server.close(() => process.exit(0)); });
}

main().catch((error) => { console.error(error.message); process.exit(1); });
