import { useState, useCallback } from 'react';
import { getActiveProvider } from './useWallet';
import { BrowserProvider, Contract, formatEther, parseEther, JsonRpcProvider } from 'ethers';

// The recorded Cronos testnet deployment, unless the build points somewhere else
const env = import.meta.env;
export const CONTRACTS = {
  policyEngine: env.VITE_POLICY_ENGINE_ADDRESS || '0xD0CE6F16969d81997750afE018A34921DeDd04A0',
  firewall: env.VITE_FIREWALL_ADDRESS || '0xC3C4E069B294C8ED3841c87d527c942F873CFAA9',
};
/** Version 1 has no cancelIntent and no intent threshold. */
export const CONTRACT_VERSION = Number(env.VITE_CONTRACT_VERSION || 1);

export const EXPLORER_BASE = 'https://cronos.org/explorer/testnet3';
const CRONOS_TESTNET_RPC = env.VITE_RPC_URL || 'https://evm-t3.cronos.org';

// ABIs
const POLICY_ENGINE_ABI = [
  'function evaluateView(address sender, address recipient, uint256 amount) view returns (bool allowed, string reason)',
  'function globalMaxPayment() view returns (uint256)',
  'function globalDailyLimit() view returns (uint256)',
  'function globalWhitelistEnabled() view returns (bool)',
  'function senderBlocked(address) view returns (bool)',
  'function recipientBlacklist(address) view returns (bool)',
  'function getDailySpent(address sender) view returns (uint256)',
  'function getDailyRemaining(address sender) view returns (uint256)',
  'function owner() view returns (address)',
];

const FIREWALL_ABI = [
  // Intent functions
  'function registerIntent(address recipient, uint256 amount, uint256 validFor) returns (bytes32)',
  'function approveIntent(bytes32 intentHash, uint256 riskScore, string reason)',
  'function rejectIntent(bytes32 intentHash, uint256 riskScore, string reason)',
  'function executeIntent(bytes32 intentHash) payable',
  // Direct execution
  'function executePayment(address recipient) payable',
  // View functions
  'function getIntent(bytes32 intentHash) view returns (tuple(bytes32 intentHash, address sender, address recipient, uint256 amount, uint256 expiry, uint8 status, uint256 riskScore, string reason, uint256 createdAt))',
  'function getSenderIntents(address sender) view returns (bytes32[])',
  'function cancelIntent(bytes32 intentHash)',
  'function addAgent(address agent)',
  'function getStats() view returns (uint256,uint256,uint256,uint256,uint256,uint256)',
  'function simulatePayment(address sender, address recipient, uint256 amount) view returns (bool allowed, string reason)',
  'function paused() view returns (bool)',
  'function authorizedAgents(address) view returns (bool)',
  'function owner() view returns (address)',
  'function minPaymentInterval() view returns (uint256)',
  // Admin functions
  'function pause()',
  'function unpause()',
  'function setMinPaymentInterval(uint256 interval)',
  // Events
  'event IntentRegistered(bytes32 indexed intentHash, address indexed sender, address indexed recipient, uint256 amount, uint256 expiry)',
  'event PaymentExecuted(bytes32 indexed intentHash, address indexed sender, address indexed recipient, uint256 amount, uint256 timestamp)',
  'event PaymentBlocked(bytes32 indexed intentHash, address indexed sender, address indexed recipient, uint256 amount, string reason)',
];

const POLICY_ENGINE_ADMIN_ABI = [
  ...POLICY_ENGINE_ABI,
  'function setGlobalMaxPayment(uint256 max)',
  'function setGlobalDailyLimit(uint256 limit)',
  'function blockSender(address sender, bool blocked)',
  'function blacklistRecipient(address recipient, bool blacklisted)',
  'function whitelistRecipient(address recipient, bool whitelisted)',
  'function setGlobalWhitelistEnabled(bool enabled)',
];


export interface PolicyState {
  globalMaxPayment: string;
  globalDailyLimit: string;
  whitelistEnabled: boolean;
  ownerAddress: string;
  isPaused: boolean;
  rateLimit: number;
}

export interface FirewallStats {
  totalIntents: number;
  totalApproved: number;
  totalRejected: number;
  totalExecuted: number;
  totalBlocked: number;
  totalVolume: string;
}

export interface EvaluationResult {
  allowed: boolean;
  reason: string;
  senderBlocked: boolean;
  recipientBlacklisted: boolean;
  dailySpent: string;
  dailyRemaining: string;
  timestamp: number;
}

export interface ExecutionResult {
  success: boolean;
  txHash: string;
  blockNumber?: number;
  gasUsed?: string;
  error?: string;
  revertReason?: string;
  intentHash?: string;
  /** The user declined in their wallet, so nothing was sent. */
  cancelled?: boolean;
}

// One shared reader, one request per call: the public RPC drops large JSON-RPC batches.
export const readProvider = new JsonRpcProvider(CRONOS_TESTNET_RPC, 338, { staticNetwork: true, batchMaxCount: 1 });

function getReadOnlyProvider() {
  return readProvider;
}

/** The wallet the user connected, not just whichever one the page finds first. */
function getWalletProvider() {
  const provider = getActiveProvider();
  if (!provider) throw new Error('No wallet connected');
  return new BrowserProvider(provider);
}

/** The contract's own reason when there is one, otherwise the shortest thing ethers says. */
export function explain(err: unknown): string {
  const e = err as { code?: string | number; reason?: string; shortMessage?: string; message?: string };
  if (e.code === 'ACTION_REJECTED' || e.code === 4001) return 'Cancelled in the wallet. Nothing was sent.';
  const reason = (e.reason || e.message?.match(/X402[A-Za-z]*: ([^"']+)/)?.[1] || '').replace(/^X402[A-Za-z]*: /, '');
  return reason || e.shortMessage || e.message || 'Transaction failed';
}

/** Send one transaction from the connected wallet and wait for it. Throws an Error with a readable reason. */
export async function write(target: 'firewall' | 'policyEngine', method: string, args: unknown[], value?: bigint): Promise<string> {
  try {
    const signer = await getWalletProvider().getSigner();
    const contract = new Contract(CONTRACTS[target], target === 'firewall' ? FIREWALL_ABI : POLICY_ENGINE_ADMIN_ABI, signer);
    const tx = await contract[method](...args, value === undefined ? {} : { value });
    return (await tx.wait()).hash;
  } catch (err) {
    throw new Error(explain(err));
  }
}

export const STATUS = ['Waiting for review', 'Approved', 'Rejected', 'Paid', 'Expired', 'Cancelled'] as const;
export interface Intent { hash: string; sender: string; recipient: string; amount: bigint; expiry: number; status: number; riskScore: number; reason: string }

const reader = () => new Contract(CONTRACTS.firewall, FIREWALL_ABI, readProvider);

export async function readIntent(hash: string): Promise<Intent | null> {
  const i = await reader().getIntent(hash);
  if (i.createdAt === 0n) return null;
  const expiry = Number(i.expiry);
  const status = Number(i.status);
  return { hash: i.intentHash, sender: i.sender, recipient: i.recipient, amount: i.amount, expiry, status: status < 2 && Date.now() / 1000 >= expiry ? 4 : status, riskScore: Number(i.riskScore), reason: i.reason };
}

/** The sender's latest intents, newest first. */
export async function readIntents(sender: string, count = 20): Promise<Intent[]> {
  const hashes: string[] = [...(await reader().getSenderIntents(sender))].reverse().slice(0, count);
  return (await Promise.all(hashes.map(readIntent))).filter((i): i is Intent => i !== null);
}

export const isAgent = (address: string): Promise<boolean> => reader().authorizedAgents(address);

export function useContracts() {
  const [isLoading, setIsLoading] = useState(false);
  const [isExecuting, setIsExecuting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Fetch policy state
  const fetchPolicyState = useCallback(async (): Promise<PolicyState> => {
    const provider = getReadOnlyProvider();
    const policyEngine = new Contract(CONTRACTS.policyEngine, POLICY_ENGINE_ABI, provider);
    const firewall = new Contract(CONTRACTS.firewall, FIREWALL_ABI, provider);
    const [maxPayment, dailyLimit, whitelistEnabled, owner, isPaused, rateLimit] = await Promise.all([
      policyEngine.globalMaxPayment(),
      policyEngine.globalDailyLimit(),
      policyEngine.globalWhitelistEnabled(),
      policyEngine.owner(),
      firewall.paused(),
      firewall.minPaymentInterval(),
    ]);
    return {
      globalMaxPayment: formatEther(maxPayment),
      globalDailyLimit: formatEther(dailyLimit),
      whitelistEnabled,
      ownerAddress: owner,
      isPaused,
      rateLimit: Number(rateLimit),
    };
  }, []);

  // Fetch firewall stats
  const fetchFirewallStats = useCallback(async (): Promise<FirewallStats> => {
    const provider = getReadOnlyProvider();
    const firewall = new Contract(CONTRACTS.firewall, FIREWALL_ABI, provider);
    const stats = await firewall.getStats();
    return {
      totalIntents: Number(stats[0]),
      totalApproved: Number(stats[1]),
      totalRejected: Number(stats[2]),
      totalExecuted: Number(stats[3]),
      totalBlocked: Number(stats[4]),
      totalVolume: formatEther(stats[5]),
    };
  }, []);

  // Pre-check payment
  const evaluatePayment = useCallback(async (
    sender: string, recipient: string, amountInCRO: string
  ): Promise<EvaluationResult> => {
    setIsLoading(true);
    setError(null);
    try {
      const provider = getReadOnlyProvider();
      const policyEngine = new Contract(CONTRACTS.policyEngine, POLICY_ENGINE_ABI, provider);
      const firewall = new Contract(CONTRACTS.firewall, FIREWALL_ABI, provider);
      const amountWei = parseEther(amountInCRO);
      const [evaluateResult, senderBlocked, recipientBlacklisted, dailySpent, dailyRemaining] = await Promise.all([
        firewall.simulatePayment(sender, recipient, amountWei), // policy engine plus the pause switch
        policyEngine.senderBlocked(sender),
        policyEngine.recipientBlacklist(recipient),
        policyEngine.getDailySpent(sender),
        policyEngine.getDailyRemaining(sender),
      ]);
      setIsLoading(false);
      return {
        allowed: evaluateResult[0],
        reason: evaluateResult[1],
        senderBlocked,
        recipientBlacklisted,
        dailySpent: formatEther(dailySpent),
        dailyRemaining: formatEther(dailyRemaining),
        timestamp: Date.now(),
      };
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Evaluation failed');
      setIsLoading(false);
      throw err;
    }
  }, []);


  // Execute REAL payment through firewall
  const executeRealPayment = useCallback(async (
    recipient: string, amountInCRO: string
  ): Promise<ExecutionResult> => {
    setIsExecuting(true);
    setError(null);
    try {
      const provider = getWalletProvider();
      const signer = await provider.getSigner();
      const firewall = new Contract(CONTRACTS.firewall, FIREWALL_ABI, signer);
      const amountWei = parseEther(amountInCRO);


      const tx = await firewall.executePayment(recipient, { 
        value: amountWei,
        gasLimit: 300000,
      });
      
      const receipt = await tx.wait();

      setIsExecuting(false);
      return {
        success: true,
        txHash: receipt.hash,
        blockNumber: receipt.blockNumber,
        gasUsed: receipt.gasUsed.toString(),
      };
    } catch (err: unknown) {
      setIsExecuting(false);
      const e = err as { code?: string | number; shortMessage?: string; message?: string; reason?: string; receipt?: { hash: string; blockNumber: number; gasUsed: bigint } };
      if (e.code === 'ACTION_REJECTED' || e.code === 4001) {
        return { success: false, cancelled: true, txHash: '', error: 'Cancelled in the wallet. Nothing was sent.' };
      }
      const message = e.shortMessage || e.message || 'Transaction failed';
      let revertReason = e.reason || (e.message || '').match(/X402Firewall: ([^"]+)/)?.[1];
      // A mined revert carries no reason, so ask the contract which rule applies.
      if (!revertReason && e.receipt) {
        try {
          const sender = await (await getWalletProvider().getSigner()).getAddress();
          const reader = new Contract(CONTRACTS.firewall, FIREWALL_ABI, getReadOnlyProvider());
          const [allowed, reason] = await reader.simulatePayment(sender, recipient, parseEther(amountInCRO));
          if (!allowed) revertReason = reason;
        } catch { /* keep the plain message */ }
      }
      setError(message);
      return {
        success: false,
        txHash: e.receipt?.hash ?? '',
        blockNumber: e.receipt?.blockNumber,
        gasUsed: e.receipt?.gasUsed.toString(),
        error: message,
        revertReason: revertReason?.replace(/^X402Firewall: /, ''),
      };
    }
  }, []);

  // Get wallet balance
  const getWalletBalance = useCallback(async (address: string): Promise<string> => {
    const provider = getReadOnlyProvider();
    const balance = await provider.getBalance(address);
    return formatEther(balance);
  }, []);

  return { isLoading, isExecuting, error, fetchPolicyState, fetchFirewallStats, evaluatePayment, executeRealPayment, getWalletBalance };
}
