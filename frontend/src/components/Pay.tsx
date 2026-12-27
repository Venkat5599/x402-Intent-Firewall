import { useEffect, useState } from 'react';
import { isAddress, parseEther } from 'ethers';
import { ArrowUpRight, Check, LoaderCircle, Minus, X } from 'lucide-react';
import { EXPLORER_BASE, useContracts, type EvaluationResult, type ExecutionResult, type FirewallStats, type PolicyState } from '../hooks/useContracts';
import type { useWallet } from '../hooks/useWallet';
import { cro, limit, short, type LogEntry } from '../format';

const SAMPLE = '0x71C7656EC7ab88b098defB751B7401B5f6d8976F';
const PRESETS = ['0.01', '100', '15000'];

/** The order simulatePayment tests them in, with the reason each one gives. */
const RULES = ['Firewall paused', 'Sender is blocked', 'Recipient is blacklisted', 'Recipient not whitelisted', 'Amount exceeds maximum', 'Amount exceeds recipient limit', 'Daily limit exceeded'];

function problem(recipient: string, amount: string): string | null {
  if (!isAddress(recipient)) return 'Enter a valid 0x address.';
  try { return parseEther(amount) > 0n ? null : 'Enter an amount above zero.'; } catch { return 'Enter the amount as a number, like 0.01.'; }
}

interface Props {
  wallet: ReturnType<typeof useWallet>;
  policy: PolicyState | null;
  stats: FirewallStats | null;
  onDone: (entry: LogEntry) => void;
}

export default function Pay({ wallet, policy, stats, onDone }: Props) {
  const { evaluatePayment, executeRealPayment, getWalletBalance, isExecuting } = useContracts();
  const [recipient, setRecipient] = useState(SAMPLE);
  const [amount, setAmount] = useState('15000');
  const [answer, setAnswer] = useState<EvaluationResult | null>(null);
  const [failed, setFailed] = useState(false);
  const [result, setResult] = useState<ExecutionResult | null>(null);
  const [balance, setBalance] = useState<string | null>(null);
  const [retry, setRetry] = useState(0);
  const sender = wallet.address ?? SAMPLE;
  const invalid = problem(recipient, amount);

  // Ask the contract again shortly after anything changes. A late answer to an old question is dropped.
  useEffect(() => {
    let live = true;
    setAnswer(null);
    setFailed(false);
    if (invalid) return;
    const t = setTimeout(() => {
      evaluatePayment(sender, recipient, amount).then((a) => live && setAnswer(a)).catch(() => live && setFailed(true));
    }, 350);
    return () => { live = false; clearTimeout(t); };
  }, [sender, recipient, amount, invalid, result, retry, evaluatePayment]);

  useEffect(() => {
    let live = true;
    setBalance(null);
    if (wallet.address) getWalletBalance(wallet.address).then((b) => live && setBalance(b)).catch(() => {});
    return () => { live = false; };
  }, [wallet.address, result, getWalletBalance]);

  function edit(set: (v: string) => void, v: string) { set(v.trim()); setResult(null); }

  async function send() {
    setResult(null);
    const r = await executeRealPayment(recipient, amount);
    setResult(r);
    onDone({
      at: Date.now(), recipient, amount, txHash: r.txHash, block: r.blockNumber, gas: r.gasUsed,
      status: r.success ? 'executed' : r.cancelled ? 'cancelled' : r.txHash || r.revertReason ? 'reverted' : 'failed',
      reason: r.success ? 'Payment sent' : r.revertReason || r.error || 'Failed',
    });
  }

  const stop = answer && !answer.allowed ? RULES.indexOf(answer.reason) : -1;
  const values = [
    policy ? (policy.isPaused ? 'Paused' : 'Running') : '…',
    short(sender),
    invalid ? '…' : short(recipient),
    policy ? (policy.whitelistEnabled ? 'On' : 'Whitelist off') : '…',
    `Max ${limit(policy?.globalMaxPayment)}`,
    'If one is set',
    answer ? `${limit(answer.dailyRemaining)} left` : '…',
  ];
  const names = ['Firewall is running', 'Sender is not blocked', 'Recipient is not blacklisted', 'Recipient is allowed', 'Amount is within the max', 'Within the recipient’s cap', 'Within the daily cap'];

  return (
    <>
      <dl className="d-stats">
        <div><dt>Payments executed</dt><dd>{stats ? stats.totalExecuted : '…'}</dd></div>
        <div><dt>Volume</dt><dd>{stats ? cro(stats.totalVolume) : '…'}</dd></div>
        <div><dt>Max per payment</dt><dd>{limit(policy?.globalMaxPayment)}</dd></div>
        <div><dt>Daily cap</dt><dd>{limit(policy?.globalDailyLimit)}</dd></div>
      </dl>
      <hr className="d-rule" />
      <div className="d-pay">
        <form onSubmit={(e) => { e.preventDefault(); if (wallet.isConnected && wallet.isCorrectChain && !invalid && !isExecuting) send(); }}>
          <h2>Send a payment</h2>
          <label>Recipient
            <input className="d-mono" value={recipient} onChange={(e) => edit(setRecipient, e.target.value)} spellCheck={false} autoComplete="off" placeholder="0x…" />
          </label>
          <label>Amount
            <span className="d-amount"><input value={amount} onChange={(e) => edit(setAmount, e.target.value)} inputMode="decimal" autoComplete="off" placeholder="0.00" /><i>CRO</i></span>
          </label>
          <div className="d-presets" role="group" aria-label="Try an amount">
            {PRESETS.map((p) => <button key={p} type="button" aria-pressed={amount === p} onClick={() => edit(setAmount, p)}>{Number(p).toLocaleString('en-US')}</button>)}
          </div>
          {invalid && <p className="d-bad" role="alert">{invalid}</p>}
          {!wallet.isConnected ? (
            wallet.availableWallets.length
              ? <button type="button" className="d-pill" onClick={wallet.connect} disabled={wallet.isConnecting}>{wallet.isConnecting ? 'Connecting…' : 'Connect a wallet to send'}</button>
              : <a className="d-pill" href="https://metamask.io/download/" target="_blank" rel="noopener noreferrer">Install MetaMask to send</a>
          ) : !wallet.isCorrectChain ? (
            <button type="button" className="d-pill" onClick={wallet.switchToCronosTestnet}>Switch to Cronos testnet</button>
          ) : (
            <button type="submit" className="d-pill" disabled={!!invalid || isExecuting}>{isExecuting ? <><LoaderCircle className="d-spin" aria-hidden="true" />Waiting for the transaction</> : answer && !answer.allowed ? 'Send anyway (it will revert)' : `Send ${amount || '0'} CRO`}</button>
          )}
          {wallet.error && <p className="d-bad" role="alert">{wallet.error}</p>}
          <p className="d-hint">{wallet.isConnected ? `Balance ${balance ? cro(balance) : '…'} on testnet. A reverted payment still costs gas.` : 'Checking is free and needs no wallet.'}</p>
        </form>

        <section aria-live="polite" className="d-answer">
          <header data-s={answer ? (answer.allowed ? 'ok' : 'no') : 'wait'}>
            <h2>{invalid ? 'Nothing to check yet' : failed ? 'Couldn’t reach Cronos testnet' : !answer ? 'Asking the contract…' : answer.allowed ? 'This would go through' : 'This would be stopped'}</h2>
            <p>{failed ? <button type="button" onClick={() => setRetry(retry + 1)}>Try again</button> : answer ? `${answer.reason}. Checked as ${wallet.address ? 'your wallet' : 'a sample sender'}.` : invalid ? 'Fix the payment on the left.' : 'simulatePayment on X402PaymentFirewall'}</p>
          </header>
          <ol>
            {names.map((name, i) => {
              const s = !answer ? 'wait' : answer.allowed ? 'ok' : stop < 0 ? 'wait' : i < stop ? 'ok' : i === stop ? 'no' : 'skip';
              return (
                <li key={name} data-s={s}>
                  <span className="d-n">{i + 1}</span>
                  <span className="d-face" aria-hidden="true">{s === 'ok' ? <Check /> : s === 'no' ? <X /> : <Minus />}</span>
                  <b>{name}</b>
                  <em>{s === 'skip' ? 'Not reached' : values[i]}</em>
                </li>
              );
            })}
          </ol>
        </section>
      </div>
      {result && (
        <>
          <hr className="d-rule" />
          <div className="d-result" data-s={result.success ? 'ok' : result.cancelled ? 'wait' : 'no'} role="status">
            <h3>{result.success ? 'Payment sent' : result.cancelled ? 'Cancelled' : result.revertReason ? 'Stopped by the firewall' : 'Payment failed'}</h3>
            <p>{result.success ? `${cro(amount)} to ${short(recipient)}, block ${result.blockNumber?.toLocaleString('en-US')}, ${Number(result.gasUsed).toLocaleString('en-US')} gas.` : result.revertReason || result.error}</p>
            {result.txHash && <a href={`${EXPLORER_BASE}/tx/${result.txHash}`} target="_blank" rel="noopener noreferrer">View transaction<ArrowUpRight aria-hidden="true" /></a>}
          </div>
        </>
      )}
    </>
  );
}
