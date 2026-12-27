/**
 * Paid HTTP endpoints: answer 402, get paid through the firewall, serve the request.
 *
 *   server: app.get('/report', requirePayment({ provider, payTo, price: '0.1' }), handler)
 *   client: const paidFetch = payingFetch(firewall, { maxAmount: '0.5' }); await paidFetch(url)
 *
 * The proof is the payment's transaction hash plus the payer's signature over the exact request, so a hash
 * copied off the public chain is useless to anyone else, and each payment buys one response.
 *
 * This uses its own scheme, "x402-firewall": the client pays on-chain first. It does not speak the
 * signed-transfer "exact" scheme that other x402 clients and facilitators use.
 */
import { Interface, formatEther, getAddress, parseEther, verifyMessage, type Provider } from 'ethers';
import { DEPLOYED_CONTRACTS, FIREWALL_ABI, type X402Firewall } from './index';

export const SCHEME = 'x402-firewall';

export interface PaymentRequirements {
  scheme: typeof SCHEME;
  /** CAIP-2 chain id, e.g. "eip155:338" */
  network: string;
  /** The firewall contract the payment must go through */
  firewall: string;
  payTo: string;
  /** Price in wei */
  amount: string;
  /** Method and path being bought, e.g. "GET /report?id=1" */
  resource: string;
  description?: string;
}

interface Proof { txHash: string; signature: string }

const events = new Interface(FIREWALL_ABI);
const message = (r: PaymentRequirements, txHash: string) => `x402-firewall payment\nnetwork: ${r.network}\npay to: ${getAddress(r.payTo)}\nresource: ${r.resource}\ntransaction: ${txHash.toLowerCase()}`;
const encode = (value: unknown) => btoa(JSON.stringify(value));

// ---- client ----

export class PaidRequestError extends Error {
  /** `txHash` is set when money moved, so a caller can chase it instead of paying twice. */
  constructor(text: string, readonly txHash?: string) { super(text); this.name = 'PaidRequestError'; }
}

export interface PayingFetchOptions {
  /** The most one request may cost, in CRO. The server names the price, so this is required. */
  maxAmount: string;
  fetch?: typeof fetch;
}

/** A fetch that pays a 402 through the firewall and retries once with the proof. */
export function payingFetch(firewall: X402Firewall, options: PayingFetchOptions) {
  const send = options.fetch ?? fetch;
  return async (input: string | URL, init?: RequestInit): Promise<Response> => {
    const first = await send(input, init);
    if (first.status !== 402) return first;

    const signer = firewall.signer;
    if (!signer) throw new PaidRequestError('A signer is required to pay');
    const body = (await first.json().catch(() => null)) as { accepts?: PaymentRequirements[] } | null;
    const network = `eip155:${(await firewall.provider.getNetwork()).chainId}`;
    const offer = body?.accepts?.find((a) => a.scheme === SCHEME && a.network === network && a.firewall?.toLowerCase() === firewall.address.toLowerCase());
    if (!offer) throw new PaidRequestError('The server offers no payment this firewall can make');

    const url = new URL(input);
    const resource = `${(init?.method ?? 'GET').toUpperCase()} ${url.pathname}${url.search}`;
    if (offer.resource !== resource) throw new PaidRequestError(`The server asked payment for "${offer.resource}", not "${resource}"`);
    if (BigInt(offer.amount) > parseEther(options.maxAmount)) throw new PaidRequestError(`The price, ${formatEther(offer.amount)} CRO, is over the ${options.maxAmount} CRO maximum`);

    const paid = await firewall.pay(offer.payTo, formatEther(offer.amount));
    if (!paid.success) throw new PaidRequestError(`Payment refused: ${paid.reason}`, paid.txHash);
    try {
      const proof: Proof = { txHash: paid.txHash, signature: await signer.signMessage(message(offer, paid.txHash)) };
      const headers = new Headers(init?.headers);
      headers.set('X-PAYMENT', encode(proof));
      return await send(input, { ...init, headers });
    } catch (error) {
      throw new PaidRequestError(`Paid, but the request failed: ${(error as Error).message}`, paid.txHash);
    }
  };
}

// ---- server ----

/** Remembers spent payments. Use a shared store (a unique database key) when running more than one process. */
export interface PaymentStore {
  /** Atomically mark a transaction as spent. False if it already was. */
  claim(txHash: string): boolean | Promise<boolean>;
}

export function memoryStore(): PaymentStore {
  const spent = new Set<string>();
  return { claim: (txHash) => !spent.has(txHash) && !!spent.add(txHash) };
}

export interface VerifyOptions {
  provider: Provider;
  store: PaymentStore;
  /** How old a payment may be, in seconds. With memoryStore, this also bounds reuse across a restart. */
  maxAge?: number;
}

/** Check an X-PAYMENT header against the chain and spend it. */
export async function verifyPayment(header: string, required: PaymentRequirements, { provider, store, maxAge = 300 }: VerifyOptions): Promise<{ ok: true; payer: string; txHash: string } | { ok: false; error: string }> {
  const no = (error: string) => ({ ok: false as const, error });
  let proof: Proof;
  let signer: string;
  try {
    proof = JSON.parse(atob(header));
    if (!/^0x[0-9a-f]{64}$/i.test(proof.txHash)) return no('Malformed payment header');
    signer = verifyMessage(message(required, proof.txHash), proof.signature);
  } catch {
    return no('Malformed payment header');
  }
  const txHash = proof.txHash.toLowerCase();
  const receipt = await provider.getTransactionReceipt(txHash);
  if (!receipt || receipt.status !== 1) return no('Payment not found on-chain');

  const paid = receipt.logs.some((log) => {
    if (log.address.toLowerCase() !== required.firewall.toLowerCase()) return false;
    const e = events.parseLog(log);
    return e?.name === 'PaymentExecuted' && e.args.sender === signer && e.args.recipient === getAddress(required.payTo) && e.args.amount >= BigInt(required.amount);
  });
  if (!paid) return no('That transaction does not pay for this request');

  const block = await provider.getBlock(receipt.blockNumber);
  if (!block || Date.now() / 1000 - block.timestamp > maxAge) return no('Payment is too old');
  if (!(await store.claim(txHash))) return no('Payment already used');
  return { ok: true, payer: signer, txHash };
}

export interface RequirePaymentOptions {
  provider: Provider;
  payTo: string;
  /** Price in CRO */
  price: string;
  firewallAddress?: string;
  description?: string;
  store?: PaymentStore;
  maxAge?: number;
}

interface Req { method?: string; url?: string; originalUrl?: string; headers: Record<string, string | string[] | undefined>; payment?: { payer: string; txHash: string } }
interface Res { statusCode: number; setHeader(name: string, value: string): unknown; end(body?: string): unknown }

/** Express or plain Node middleware that serves a request only once it is paid for. Sets `req.payment`. */
export function requirePayment(options: RequirePaymentOptions) {
  const store = options.store ?? memoryStore();
  const firewall = options.firewallAddress ?? DEPLOYED_CONTRACTS.testnet.firewall;
  const base = { scheme: SCHEME, firewall: getAddress(firewall), payTo: getAddress(options.payTo), amount: parseEther(options.price).toString() } as const;
  return async (req: Req, res: Res, next: (error?: unknown) => void): Promise<void> => {
    try {
      const network = `eip155:${(await options.provider.getNetwork()).chainId}`;
      const required: PaymentRequirements = { ...base, network, resource: `${req.method} ${req.originalUrl ?? req.url}`, ...(options.description && { description: options.description }) };
      const header = req.headers['x-payment'];
      let error = 'Payment required';
      if (typeof header === 'string') {
        const result = await verifyPayment(header, required, { provider: options.provider, store, maxAge: options.maxAge });
        if (result.ok) {
          req.payment = { payer: result.payer, txHash: result.txHash };
          res.setHeader('X-PAYMENT-RESPONSE', encode({ success: true, txHash: result.txHash }));
          return next();
        }
        error = result.error;
      }
      res.statusCode = 402;
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify({ x402Version: 1, error, accepts: [required] }));
    } catch (error) {
      next(error);
    }
  };
}
