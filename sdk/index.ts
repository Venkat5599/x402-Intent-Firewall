/**
 * x402 Payment Firewall SDK: on-chain spending limits for agents paying in native CRO.
 *
 *   const firewall = new X402Firewall(signer);
 *   const result = await firewall.pay(recipient, '0.5');
 *   if (!result.success) console.log(result.code, result.reason);
 */
import {
  BrowserProvider, Contract, JsonRpcProvider, formatEther, parseEther,
  type ContractTransactionReceipt, type ContractTransactionResponse, type Eip1193Provider, type Provider, type Signer,
} from 'ethers';
import { FirewallError, parseFirewallError, type FirewallErrorCode } from './errors';

export { FirewallError, parseFirewallError, type FirewallErrorCode } from './errors';

export const CRONOS_TESTNET = { chainId: 338, name: 'Cronos Testnet', rpc: 'https://evm-t3.cronos.org', explorer: 'https://explorer.cronos.com/testnet' };
export const CRONOS_MAINNET = { chainId: 25, name: 'Cronos Mainnet', rpc: 'https://evm.cronos.org', explorer: 'https://explorer.cronos.com' };

export type Network = 'testnet' | 'mainnet';

export const DEPLOYED_CONTRACTS: Record<Network, { firewall: string; policyEngine: string; version: number }> = {
  testnet: {
    firewall: '0xc0EaD0971Df17641a533650aae301Cc8b78A05A2',
    policyEngine: '0x2E291aa76297929652eE2B621b8EC8F9c39593e7',
    version: 2,
  },
  mainnet: { firewall: '', policyEngine: '', version: 0 },
};

export const FIREWALL_ABI = [
  'function executePayment(address recipient) payable',
  'function tryPayment(address recipient) payable returns (bool executed)',
  'function simulatePayment(address sender, address recipient, uint256 amount) view returns (bool allowed, string reason)',
  'function registerIntent(address recipient, uint256 amount, uint256 validFor) returns (bytes32)',
  'function approveIntent(bytes32 intentHash, uint256 riskScore, string reason)',
  'function rejectIntent(bytes32 intentHash, uint256 riskScore, string reason)',
  'function cancelIntent(bytes32 intentHash)',
  'function executeIntent(bytes32 intentHash) payable',
  'function getIntent(bytes32 intentHash) view returns (tuple(bytes32 intentHash, address sender, address recipient, uint256 amount, uint256 expiry, uint8 status, uint256 riskScore, string reason, uint256 createdAt))',
  'function getSenderIntents(address sender) view returns (bytes32[])',
  'function getStats() view returns (uint256, uint256, uint256, uint256, uint256, uint256)',
  'function paused() view returns (bool)',
  'function owner() view returns (address)',
  'function authorizedAgents(address) view returns (bool)',
  'function minPaymentInterval() view returns (uint256)',
  'function intentThreshold() view returns (uint256)',
  'function pause()',
  'function unpause()',
  'function addAgent(address agent)',
  'function removeAgent(address agent)',
  'function setMinPaymentInterval(uint256 interval)',
  'function setIntentThreshold(uint256 threshold)',
  'event IntentRegistered(bytes32 indexed intentHash, address indexed sender, address indexed recipient, uint256 amount, uint256 expiry)',
  'event IntentApproved(bytes32 indexed intentHash, address indexed agent, uint256 riskScore, string reason)',
  'event IntentRejected(bytes32 indexed intentHash, address indexed agent, uint256 riskScore, string reason)',
  'event IntentCancelled(bytes32 indexed intentHash, address indexed sender)',
  'event PaymentExecuted(bytes32 indexed intentHash, address indexed sender, address indexed recipient, uint256 amount, uint256 timestamp)',
  'event PaymentBlocked(bytes32 indexed intentHash, address indexed sender, address indexed recipient, uint256 amount, string reason)',
] as const;

export const POLICY_ENGINE_ABI = [
  'function evaluateView(address sender, address recipient, uint256 amount) view returns (bool allowed, string reason)',
  'function globalMaxPayment() view returns (uint256)',
  'function globalDailyLimit() view returns (uint256)',
  'function globalWhitelistEnabled() view returns (bool)',
  'function senderBlocked(address) view returns (bool)',
  'function recipientBlacklist(address) view returns (bool)',
  'function recipientWhitelist(address) view returns (bool)',
  'function getDailySpent(address sender) view returns (uint256)',
  'function getDailyRemaining(address sender) view returns (uint256)',
  'function owner() view returns (address)',
  'function setGlobalMaxPayment(uint256 max)',
  'function setGlobalDailyLimit(uint256 limit)',
  'function setGlobalWhitelistEnabled(bool enabled)',
  'function setSenderMaxPayment(address sender, uint256 max)',
  'function setSenderDailyLimit(address sender, uint256 limit)',
  'function blockSender(address sender, bool blocked)',
  'function blacklistRecipient(address recipient, bool blacklisted)',
  'function whitelistRecipient(address recipient, bool whitelisted)',
] as const;

export enum IntentStatus { PENDING, APPROVED, REJECTED, EXECUTED, EXPIRED, CANCELLED }

/** Amounts everywhere in this SDK are strings in CRO, e.g. "0.5". */
export interface PaymentIntent {
  intentHash: string;
  sender: string;
  recipient: string;
  amount: string;
  expiry: number;
  status: IntentStatus;
  riskScore: number;
  reason: string;
  createdAt: number;
}

export interface FirewallStats {
  totalIntents: number;
  totalApproved: number;
  totalRejected: number;
  totalExecuted: number;
  /** Refusals recorded by tryPay. A reverted payment cannot be counted on-chain. */
  totalBlocked: number;
  totalVolume: string;
}

export interface PolicyState { maxPayment: string; dailyLimit: string; whitelistEnabled: boolean }
export interface SimulationResult { allowed: boolean; reason: string }

export type PaymentResult =
  | { success: true; txHash: string; blockNumber: number; gasUsed: string }
  /** `txHash` is set only when a transaction was mined, so gas was spent. */
  | { success: false; code: FirewallErrorCode; reason: string; txHash?: string };

export interface PaymentExecutedEvent { intentHash: string; sender: string; recipient: string; amount: string; timestamp: number; txHash: string }
export interface PaymentBlockedEvent { intentHash: string; sender: string; recipient: string; amount: string; reason: string; txHash: string }
export interface IntentRegisteredEvent { intentHash: string; sender: string; recipient: string; amount: string; expiry: number; txHash: string }
export interface IntentDecidedEvent { intentHash: string; agent: string; riskScore: number; reason: string; txHash: string }

export interface FirewallOptions { network?: Network; firewallAddress?: string; policyEngineAddress?: string }

export class X402Firewall {
  readonly address: string;
  readonly policyEngineAddress: string;
  readonly provider: Provider;
  readonly signer: Signer | null;
  /** The underlying ethers contracts, for anything this class does not wrap. */
  readonly contract: Contract;
  readonly policyEngine: Contract;

  constructor(signerOrProvider: Signer | Provider, options: FirewallOptions = {}) {
    const network = options.network ?? 'testnet';
    this.address = options.firewallAddress ?? DEPLOYED_CONTRACTS[network].firewall;
    this.policyEngineAddress = options.policyEngineAddress ?? DEPLOYED_CONTRACTS[network].policyEngine;
    if (!this.address || !this.policyEngineAddress) throw new Error(`No contracts deployed on ${network}`);

    if ('getAddress' in signerOrProvider) {
      if (!signerOrProvider.provider) throw new Error('The signer must be connected to a provider');
      this.signer = signerOrProvider;
      this.provider = signerOrProvider.provider;
    } else {
      this.signer = null;
      this.provider = signerOrProvider;
    }
    const runner = this.signer ?? this.provider;
    this.contract = new Contract(this.address, FIREWALL_ABI, runner);
    this.policyEngine = new Contract(this.policyEngineAddress, POLICY_ENGINE_ABI, runner);
  }

  /** Connect to the browser's injected wallet. */
  static async fromBrowserWallet(options?: FirewallOptions): Promise<X402Firewall> {
    const injected = (globalThis as { ethereum?: Eip1193Provider }).ethereum;
    if (!injected) throw new Error('No browser wallet found');
    return new X402Firewall(await new BrowserProvider(injected).getSigner(), options);
  }

  /** Read and simulate without a key. */
  static readOnly(options: FirewallOptions & { rpcUrl?: string } = {}): X402Firewall {
    const chain = options.network === 'mainnet' ? CRONOS_MAINNET : CRONOS_TESTNET;
    // the public RPC drops large JSON-RPC batches, and sits behind a balancer that loses log filters
    return new X402Firewall(new JsonRpcProvider(options.rpcUrl ?? chain.rpc, undefined, { batchMaxCount: 1, polling: true }), options);
  }

  // ---- paying ----

  /** Pay through the firewall. A refusal is normally caught before sending, so it costs no gas. */
  async pay(recipient: string, amount: string): Promise<PaymentResult> {
    return this.named(await this.result(() => this.contract.executePayment(recipient, { value: parseEther(amount) })), recipient, amount);
  }

  /** Like pay, but a refusal is sent, refunded and recorded on-chain as PaymentBlocked. Costs gas either way. */
  async tryPay(recipient: string, amount: string): Promise<PaymentResult> {
    let blocked = '';
    const result = await this.result(() => this.contract.tryPayment(recipient, { value: parseEther(amount) }), (receipt) => {
      blocked = this.log(receipt, 'PaymentBlocked')?.reason ?? '';
    });
    if (!result.success) return this.named(result, recipient, amount);
    if (!blocked) return result;
    const { code, reason } = parseFirewallError(blocked);
    return { success: false, code, reason, txHash: result.txHash };
  }

  async simulate(sender: string, recipient: string, amount: string): Promise<SimulationResult> {
    const [allowed, reason] = await this.contract.simulatePayment(sender, recipient, parseEther(amount));
    return { allowed, reason };
  }

  async estimatePaymentCost(recipient: string, amount: string): Promise<{ gasLimit: bigint; gasPrice: bigint; gasCost: string; total: string }> {
    const value = parseEther(amount);
    const [gasLimit, fees] = await Promise.all([this.contract.executePayment.estimateGas(recipient, { value }), this.provider.getFeeData()]);
    const gasPrice = fees.gasPrice ?? fees.maxFeePerGas ?? 0n;
    return { gasLimit, gasPrice, gasCost: formatEther(gasLimit * gasPrice), total: formatEther(gasLimit * gasPrice + value) };
  }

  // ---- intents ----

  /** Announce a payment for review. Resolves to the intent hash. */
  async registerIntent(recipient: string, amount: string, validForSeconds = 3600): Promise<{ hash: string; receipt: ContractTransactionReceipt }> {
    const receipt = await this.send(() => this.contract.registerIntent(recipient, parseEther(amount), validForSeconds));
    const hash = this.log(receipt, 'IntentRegistered')?.intentHash;
    if (!hash) throw new Error('The receipt has no IntentRegistered log');
    return { hash, receipt };
  }

  /** Pay an intent an agent has approved. */
  async executeIntent(intentHash: string): Promise<PaymentResult> {
    const intent = await this.getIntent(intentHash);
    if (!intent) return { success: false, code: 'INTENT_NOT_FOUND', reason: 'intent not found' };
    return this.result(() => this.contract.executeIntent(intentHash, { value: parseEther(intent.amount) }));
  }

  approveIntent(intentHash: string, riskScore: number, reason: string) { return this.send(() => this.contract.approveIntent(intentHash, riskScore, reason)); }
  rejectIntent(intentHash: string, riskScore: number, reason: string) { return this.send(() => this.contract.rejectIntent(intentHash, riskScore, reason)); }
  cancelIntent(intentHash: string) { return this.send(() => this.contract.cancelIntent(intentHash)); }

  /** Null when no such intent exists. Network errors are thrown, not hidden. */
  async getIntent(intentHash: string): Promise<PaymentIntent | null> {
    const i = await this.contract.getIntent(intentHash);
    if (i.createdAt === 0n) return null;
    const expiry = Number(i.expiry);
    const status = Number(i.status) as IntentStatus;
    return { intentHash: i.intentHash, sender: i.sender, recipient: i.recipient, amount: formatEther(i.amount), expiry, status, riskScore: Number(i.riskScore), reason: i.reason, createdAt: Number(i.createdAt) };
  }

  async getSenderIntents(sender: string): Promise<string[]> { return [...(await this.contract.getSenderIntents(sender))]; }

  // ---- reading ----

  async getStats(): Promise<FirewallStats> {
    const s = await this.contract.getStats();
    return { totalIntents: Number(s[0]), totalApproved: Number(s[1]), totalRejected: Number(s[2]), totalExecuted: Number(s[3]), totalBlocked: Number(s[4]), totalVolume: formatEther(s[5]) };
  }

  async getPolicyState(): Promise<PolicyState> {
    const [max, daily, whitelistEnabled] = await Promise.all([this.policyEngine.globalMaxPayment(), this.policyEngine.globalDailyLimit(), this.policyEngine.globalWhitelistEnabled()]);
    return { maxPayment: formatEther(max), dailyLimit: formatEther(daily), whitelistEnabled };
  }

  async getDailyRemaining(sender: string): Promise<string> { return formatEther(await this.policyEngine.getDailyRemaining(sender)); }
  isPaused(): Promise<boolean> { return this.contract.paused(); }
  isAgent(address: string): Promise<boolean> { return this.contract.authorizedAgents(address); }
  isSenderBlocked(sender: string): Promise<boolean> { return this.policyEngine.senderBlocked(sender); }
  isRecipientBlacklisted(recipient: string): Promise<boolean> { return this.policyEngine.recipientBlacklist(recipient); }

  // ---- owner ----

  pause() { return this.send(() => this.contract.pause()); }
  unpause() { return this.send(() => this.contract.unpause()); }
  addAgent(agent: string) { return this.send(() => this.contract.addAgent(agent)); }
  removeAgent(agent: string) { return this.send(() => this.contract.removeAgent(agent)); }
  setRateLimit(seconds: number) { return this.send(() => this.contract.setMinPaymentInterval(seconds)); }
  setIntentThreshold(amount: string) { return this.send(() => this.contract.setIntentThreshold(parseEther(amount))); }
  setMaxPayment(amount: string) { return this.send(() => this.policyEngine.setGlobalMaxPayment(parseEther(amount))); }
  setDailyLimit(amount: string) { return this.send(() => this.policyEngine.setGlobalDailyLimit(parseEther(amount))); }
  blockSender(sender: string, blocked: boolean) { return this.send(() => this.policyEngine.blockSender(sender, blocked)); }
  blacklistRecipient(recipient: string, blacklisted: boolean) { return this.send(() => this.policyEngine.blacklistRecipient(recipient, blacklisted)); }

  // ---- events: each returns a function that unsubscribes ----

  onPaymentExecuted(callback: (event: PaymentExecutedEvent) => void): () => void {
    return this.listen('PaymentExecuted', ([intentHash, sender, recipient, amount, timestamp], txHash) => callback({ intentHash, sender, recipient, amount: formatEther(amount), timestamp: Number(timestamp), txHash }));
  }

  /** Fires for refusals made through tryPay. A payment that reverts leaves no event. */
  onPaymentBlocked(callback: (event: PaymentBlockedEvent) => void): () => void {
    return this.listen('PaymentBlocked', ([intentHash, sender, recipient, amount, reason], txHash) => callback({ intentHash, sender, recipient, amount: formatEther(amount), reason, txHash }));
  }

  onIntentRegistered(callback: (event: IntentRegisteredEvent) => void): () => void {
    return this.listen('IntentRegistered', ([intentHash, sender, recipient, amount, expiry], txHash) => callback({ intentHash, sender, recipient, amount: formatEther(amount), expiry: Number(expiry), txHash }));
  }

  onIntentApproved(callback: (event: IntentDecidedEvent) => void): () => void {
    return this.listen('IntentApproved', ([intentHash, agent, riskScore, reason], txHash) => callback({ intentHash, agent, riskScore: Number(riskScore), reason, txHash }));
  }

  onIntentRejected(callback: (event: IntentDecidedEvent) => void): () => void {
    return this.listen('IntentRejected', ([intentHash, agent, riskScore, reason], txHash) => callback({ intentHash, agent, riskScore: Number(riskScore), reason, txHash }));
  }

  private listen(name: string, handler: (args: any[], txHash: string) => void): () => void {
    const listener = (...args: any[]) => handler(args, args[args.length - 1].log.transactionHash);
    void this.contract.on(name, listener);
    return () => void this.contract.off(name, listener);
  }

  // ---- internals ----

  /**
   * Nodes drop the reason when the sender cannot cover the amount, and mined reverts never carry one.
   * The simulation and the balance can still say what was wrong.
   */
  private async named(result: PaymentResult, recipient: string, amount: string): Promise<PaymentResult> {
    if (result.success || result.code !== 'UNKNOWN') return result;
    const sender = await this.signer!.getAddress();
    const [check, balance] = await Promise.all([this.simulate(sender, recipient, amount), this.provider.getBalance(sender)]);
    if (!check.allowed) return { ...result, code: parseFirewallError(check.reason).code, reason: check.reason };
    if (balance < parseEther(amount)) return { ...result, code: 'INSUFFICIENT_FUNDS', reason: 'Not enough CRO for the payment and gas' };
    return result;
  }

  private log(receipt: ContractTransactionReceipt, name: string): Record<string, any> | undefined {
    for (const log of receipt.logs) {
      if (log.address.toLowerCase() !== this.address.toLowerCase()) continue;
      const parsed = this.contract.interface.parseLog(log);
      if (parsed?.name === name) return parsed.args.toObject();
    }
  }

  private async send(call: () => Promise<ContractTransactionResponse>): Promise<ContractTransactionReceipt> {
    if (!this.signer) throw new Error('A signer is required to send transactions');
    try {
      const receipt = await (await call()).wait();
      if (!receipt) throw new Error('The transaction was not mined');
      return receipt;
    } catch (error) {
      throw parseFirewallError(error);
    }
  }

  private async result(call: () => Promise<ContractTransactionResponse>, inspect?: (receipt: ContractTransactionReceipt) => void): Promise<PaymentResult> {
    try {
      const receipt = await this.send(call);
      inspect?.(receipt);
      return { success: true, txHash: receipt.hash, blockNumber: receipt.blockNumber, gasUsed: receipt.gasUsed.toString() };
    } catch (error) {
      if (!(error instanceof FirewallError)) throw error;
      const mined = (error as { cause?: { receipt?: { hash: string } } }).cause?.receipt?.hash;
      return { success: false, code: error.code, reason: error.reason, ...(mined && { txHash: mined }) };
    }
  }
}

export default X402Firewall;
