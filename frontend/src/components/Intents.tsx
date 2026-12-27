import { useCallback, useEffect, useState } from 'react';
import { formatEther, isAddress, isHexString, parseEther } from 'ethers';
import { CONTRACT_VERSION, STATUS, isAgent, readIntent, readIntents, write, type Intent } from '../hooks/useContracts';
import type { useWallet } from '../hooks/useWallet';
import { useWrite } from '../hooks/useWrite';
import { cro, short } from '../format';

const HOURS = [['3600', '1 hour'], ['86400', '1 day'], ['604800', '7 days']];

function wei(amount: string): bigint | null {
  try { const v = parseEther(amount); return v > 0n ? v : null; } catch { return null; }
}

export default function Intents({ wallet, onDone }: { wallet: ReturnType<typeof useWallet>; onDone: () => void }) {
  const { address } = wallet;
  const [intents, setIntents] = useState<Intent[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [agent, setAgent] = useState(false);
  const [recipient, setRecipient] = useState('');
  const [amount, setAmount] = useState('');
  const [validFor, setValidFor] = useState(HOURS[0][0]);
  const [reloads, setReloads] = useState(0);
  const reload = useCallback(() => setReloads((n) => n + 1), []);
  const { busy, note, run } = useWrite(() => { reload(); onDone(); });

  useEffect(() => { setIntents(null); }, [address]);
  useEffect(() => {
    if (!address) return;
    let live = true;
    setFailed(false);
    Promise.all([readIntents(address), isAgent(address)])
      .then(([list, yes]) => { if (live) { setIntents(list); setAgent(yes); } })
      .catch(() => live && setFailed(true));
    return () => { live = false; };
  }, [address, reloads]);

  if (!address || !wallet.isCorrectChain) {
    return (
      <div className="d-empty">
        <p>{address ? 'Your wallet is on another network' : 'Connect a wallet to use intents'}</p>
        <span>An intent announces a payment so an agent can approve it before any money moves.</span>
        <button type="button" className="d-pill" onClick={address ? wallet.switchToCronosTestnet : wallet.connect} disabled={wallet.isConnecting}>{address ? 'Switch to Cronos testnet' : 'Connect wallet'}</button>
        {wallet.error && <span className="d-bad" role="alert">{wallet.error}</span>}
      </div>
    );
  }

  const value = wei(amount);
  const ready = isAddress(recipient) && value !== null && !busy;

  return (
    <>
      <form className="d-row-form" onSubmit={async (e) => {
        e.preventDefault();
        if (ready && await run('register', () => write('firewall', 'registerIntent', [recipient, value, validFor]), 'Registered. An agent can review it now.')) { setRecipient(''); setAmount(''); }
      }}>
        <h2>Register an intent</h2>
        <label>Recipient<input className="d-mono" value={recipient} onChange={(e) => setRecipient(e.target.value.trim())} placeholder="0x…" spellCheck={false} autoComplete="off" /></label>
        <label>Amount in CRO<input value={amount} onChange={(e) => setAmount(e.target.value.trim())} inputMode="decimal" placeholder="0.00" autoComplete="off" /></label>
        <label>Valid for<select value={validFor} onChange={(e) => setValidFor(e.target.value)}>{HOURS.map(([v, name]) => <option key={v} value={v}>{name}</option>)}</select></label>
        <button type="submit" className="d-pill" disabled={!ready}>{busy === 'register' ? 'Waiting…' : 'Register'}</button>
      </form>
      {note && <p className={note.ok ? 'd-good' : 'd-bad'} role="status">{note.text}</p>}
      <hr className="d-rule" />
      {failed ? <div className="d-empty"><p>Couldn’t read your intents</p><button type="button" className="d-line-btn" onClick={reload}>Try again</button></div>
        : !intents ? <div className="d-empty"><p>Reading your intents…</p></div>
        : !intents.length ? <div className="d-empty"><p>No intents yet</p><span>The ones you register from this wallet are listed here.</span></div>
        : (
          <div className="d-scroll">
            <table className="d-table d-intents">
              <thead><tr><th>Status</th><th>Amount</th><th>To</th><th>Risk</th><th>Reason</th><th>Expires</th><th><span className="d-sr">Actions</span></th></tr></thead>
              <tbody>
                {intents.map((i) => (
                  <tr key={i.hash} data-hash={i.hash}>
                    <td><span className="d-tag" data-s={i.status === 3 || i.status === 1 ? 'executed' : i.status === 2 ? 'reverted' : ''}>{STATUS[i.status]}</span></td>
                    <td>{cro(formatEther(i.amount))}</td>
                    <td className="d-mono">{short(i.recipient)}</td>
                    <td>{i.status === 1 || i.status === 2 || i.status === 3 ? i.riskScore : ''}</td>
                    <td className="d-wrap">{i.reason}</td>
                    <td>{new Date(i.expiry * 1000).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}</td>
                    <td className="d-acts">
                      {i.status === 1 && <button type="button" className="d-line-btn" disabled={!!busy} onClick={() => run(i.hash, () => write('firewall', 'executeIntent', [i.hash], i.amount), 'Paid.')}>{busy === i.hash ? 'Waiting…' : 'Pay'}</button>}
                      {i.status < 2 && CONTRACT_VERSION >= 2 && <button type="button" className="d-line-btn" disabled={!!busy} onClick={() => run(i.hash, () => write('firewall', 'cancelIntent', [i.hash]), 'Cancelled.')}>Cancel</button>}
                      <button type="button" className="d-line-btn" onClick={() => navigator.clipboard?.writeText(i.hash)} aria-label="Copy intent hash" title={i.hash}>Copy hash</button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      {agent && <><hr className="d-rule" /><Review onDone={reload} /></>}
    </>
  );
}

/** For wallets the owner has made agents. */
function Review({ onDone }: { onDone: () => void }) {
  const [hash, setHash] = useState('');
  const [intent, setIntent] = useState<Intent | null>(null);
  const [state, setState] = useState<'' | 'loading' | 'missing' | 'failed'>('');
  const [score, setScore] = useState('20');
  const [reason, setReason] = useState('');
  const [reloads, setReloads] = useState(0);
  const { busy, note, run } = useWrite(() => { setReloads((n) => n + 1); onDone(); });

  useEffect(() => {
    let live = true;
    setIntent(null);
    if (!isHexString(hash, 32)) { setState(''); return; }
    setState('loading');
    readIntent(hash).then((i) => { if (live) { setIntent(i); setState(i ? '' : 'missing'); } }).catch(() => live && setState('failed'));
    return () => { live = false; };
  }, [hash, reloads]);

  const n = Number(score);
  const ready = intent?.status === 0 && score !== '' && Number.isInteger(n) && n >= 0 && n <= 100 && reason.trim() !== '' && !busy;
  const decide = (method: 'approveIntent' | 'rejectIntent', done: string) => run(method, () => write('firewall', method, [hash, n, reason.trim()]), done);

  return (
    <section className="d-review">
      <h2>Review an intent</h2>
      <p className="d-hint">This wallet is an agent. Your score and reason are stored on-chain with the intent.</p>
      <div className="d-row-form">
        <label className="d-wide">Intent hash<input className="d-mono" value={hash} onChange={(e) => setHash(e.target.value.trim())} placeholder="0x…" spellCheck={false} autoComplete="off" /></label>
        <label>Risk, 0 to 100<input value={score} onChange={(e) => setScore(e.target.value.trim())} inputMode="numeric" /></label>
        <label>Reason<input value={reason} onChange={(e) => setReason(e.target.value)} maxLength={140} /></label>
        <button type="button" className="d-pill" disabled={!ready} onClick={() => decide('approveIntent', 'Approved.')}>Approve</button>
        <button type="button" className="d-line-btn" disabled={!ready} onClick={() => decide('rejectIntent', 'Rejected.')}>Reject</button>
      </div>
      {state && <p className="d-hint">{state === 'loading' ? 'Looking it up…' : state === 'missing' ? 'No intent has that hash.' : 'Couldn’t reach Cronos testnet.'}</p>}
      {intent && <p className="d-found">{cro(formatEther(intent.amount))} from <span className="d-mono">{short(intent.sender)}</span> to <span className="d-mono">{short(intent.recipient)}</span>. {STATUS[intent.status]}.</p>}
      {note && <p className={note.ok ? 'd-good' : 'd-bad'} role="status">{note.text}</p>}
    </section>
  );
}
