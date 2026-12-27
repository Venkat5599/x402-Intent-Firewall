import cors from 'cors';
import { rateLimit } from 'express-rate-limit';
import express, { type NextFunction, type Request, type Response } from 'express';
import { isAddress, isHexString, parseEther } from 'ethers';
import { IntentStatus, type X402Firewall } from '@venkat5599/x402-firewall-sdk';
import { requirePayment } from '@venkat5599/x402-firewall-sdk/http';
import type { ReviewAgent } from './agent';

export interface AppOptions {
  firewall: X402Firewall;
  agent: ReviewAgent;
  /** True when the agent holds a key and is deciding intents */
  deciding: boolean;
  origins: string[];
  /** Requests allowed per client address per minute */
  perMinute?: number;
  /** Turns on the paid endpoint */
  paid?: { payTo: string; price: string };
}

class BadRequest extends Error {}

function amountOf(value: unknown): string {
  try {
    if (typeof value === 'string' && parseEther(value) > 0n) return value;
  } catch { /* falls through */ }
  throw new BadRequest('amount must be a CRO amount above zero, sent as a string like "0.5"');
}

function addressOf(name: string, value: unknown): string {
  if (typeof value === 'string' && isAddress(value)) return value;
  throw new BadRequest(`${name} must be an address`);
}

export function createApp({ firewall, agent, deciding, origins, perMinute = 60, paid }: AppOptions) {
  const app = express();
  app.disable('x-powered-by');
  // the reverse proxy on this machine is the only one whose client address is believed
  app.set('trust proxy', 'loopback');
  app.use(cors({ origin: origins, exposedHeaders: ['X-PAYMENT-RESPONSE'] }));
  app.use(rateLimit({ windowMs: 60_000, limit: perMinute, standardHeaders: true, legacyHeaders: false, message: { error: 'Too many requests' } }));
  app.use(express.json({ limit: '10kb' }));
  const route = (handler: (req: Request, res: Response) => Promise<unknown>) => (req: Request, res: Response, next: NextFunction) => { handler(req, res).catch(next); };

  app.get('/api/health', route(async (_req, res) => {
    const [network, block, paused] = await Promise.all([firewall.provider.getNetwork(), firewall.provider.getBlockNumber(), firewall.isPaused()]);
    res.json({ ok: true, chainId: Number(network.chainId), block, firewall: firewall.address, paused, agent: { deciding, lastRun: agent.lastRun, ...agent.reviewed } });
  }));

  app.get('/api/stats', route(async (_req, res) => res.json(await firewall.getStats())));
  app.get('/api/policy', route(async (_req, res) => res.json(await firewall.getPolicyState())));

  app.post('/api/simulate', route(async (req, res) => {
    const { sender, recipient, amount } = req.body ?? {};
    res.json(await firewall.simulate(addressOf('sender', sender), addressOf('recipient', recipient), amountOf(amount)));
  }));

  app.get('/api/intents/:hash', route(async (req, res) => {
    if (!isHexString(req.params.hash, 32)) throw new BadRequest('hash must be 32 bytes of hex');
    const intent = await firewall.getIntent(req.params.hash);
    if (!intent) return res.status(404).json({ error: 'Intent not found' });
    const open = intent.status === IntentStatus.PENDING;
    res.json({ ...intent, status: IntentStatus[intent.status], ...(open && { assessment: await agent.assessIntent(intent) }) });
  }));

  if (paid) {
    const gate = requirePayment({ provider: firewall.provider, firewallAddress: firewall.address, payTo: paid.payTo, price: paid.price, description: 'What the chain says about one address' });
    const valid = (req: Request, _res: Response, next: NextFunction) => { try { addressOf('address', req.params.address); next(); } catch (e) { next(e); } };
    // validated before the paywall, so nobody pays for an error
    app.get('/api/paid/address/:address', valid, gate, route(async (req, res) => {
      const { address } = req.params;
      const [transactions, code, blocked, blacklisted, dailyRemaining] = await Promise.all([
        firewall.provider.getTransactionCount(address), firewall.provider.getCode(address), firewall.isSenderBlocked(address), firewall.isRecipientBlacklisted(address), firewall.getDailyRemaining(address),
      ]);
      res.json({ address, isContract: code !== '0x', transactions, blocked, blacklisted, dailyRemaining });
    }));
  }

  app.use((_req, res) => { res.status(404).json({ error: 'Not found' }); });
  app.use((error: Error & { status?: number }, _req: Request, res: Response, _next: NextFunction) => {
    if (error instanceof BadRequest) return void res.status(400).json({ error: error.message });
    if (error.status && error.status < 500) return void res.status(error.status).json({ error: 'Invalid request body' });
    console.error(error);
    res.status(502).json({ error: 'Could not read the chain' });
  });
  return app;
}
