import { useCallback, useEffect, useState } from 'react';
import { ArrowLeft, FileCheck2, LogOut, ReceiptText, Send, SlidersHorizontal } from 'lucide-react';
import AuditLogs from './components/AuditLogs';
import Intents from './components/Intents';
import Mark from './components/Mark';
import Pay from './components/Pay';
import SecurityPolicies from './components/SecurityPolicies';
import { useContracts, type FirewallStats, type PolicyState } from './hooks/useContracts';
import { useWallet } from './hooks/useWallet';
import { short, type LogEntry } from './format';
import './dash.css';

const PAGES = [
  { key: 'pay', name: 'Pay', Icon: Send },
  { key: 'intents', name: 'Intents', Icon: FileCheck2 },
  { key: 'policies', name: 'Policies', Icon: SlidersHorizontal },
  { key: 'activity', name: 'Activity', Icon: ReceiptText },
] as const;

const fromHash = () => PAGES.find((p) => `#${p.key}` === window.location.hash) ?? PAGES[0];

export default function App() {
  const [page, setPage] = useState(fromHash);
  const [policy, setPolicy] = useState<PolicyState | null>(null);
  const [stats, setStats] = useState<FirewallStats | null>(null);
  const [failed, setFailed] = useState(false);
  const [history, setHistory] = useState<LogEntry[]>([]);
  const wallet = useWallet();
  const { fetchPolicyState, fetchFirewallStats } = useContracts();

  const load = useCallback(() => {
    setFailed(false);
    Promise.all([fetchPolicyState().then(setPolicy), fetchFirewallStats().then(setStats)]).catch(() => setFailed(true));
  }, [fetchPolicyState, fetchFirewallStats]);

  useEffect(load, [load, history]);
  useEffect(() => {
    const go = () => { setPage(fromHash()); window.scrollTo(0, 0); };
    window.addEventListener('hashchange', go);
    return () => window.removeEventListener('hashchange', go);
  }, []);
  useEffect(() => { document.title = `${page.name} | x402 Firewall`; }, [page]);

  return (
    <div className="dash">
      <aside className="d-side">
        <a href="/" className="d-brand"><Mark />x402 Firewall</a>
        <nav aria-label="Dashboard">
          {PAGES.map(({ key, name, Icon }) => <a key={key} href={`#${key}`} aria-current={page.key === key ? 'page' : undefined}><Icon aria-hidden="true" />{name}</a>)}
        </nav>
        <a href="/" className="d-back"><ArrowLeft aria-hidden="true" />Back to the site</a>
      </aside>
      <div className="d-body">
        <header className="d-top">
          <h1>{page.name}</h1>
          <span className="d-net">Cronos testnet</span>
          {wallet.address ? (
            <>
              {!wallet.isCorrectChain && <button type="button" className="d-line-btn" onClick={wallet.switchToCronosTestnet}>Switch network</button>}
              <span className="d-who d-mono">{short(wallet.address)}</span>
              <button type="button" className="d-out" onClick={wallet.disconnect} aria-label="Disconnect wallet"><LogOut aria-hidden="true" /></button>
            </>
          ) : <button type="button" className="d-pill d-small" onClick={wallet.connect} disabled={wallet.isConnecting}>{wallet.isConnecting ? 'Connecting…' : 'Connect wallet'}</button>}
        </header>
        <main className="d-frame">
          <hr className="d-rule" />
          {failed && <p className="d-fail" role="alert">Couldn’t read the contracts from Cronos testnet. <button type="button" onClick={load}>Try again</button></p>}
          {/* Pay stays mounted, so switching pages never loses a form or a pending payment */}
          <div hidden={page.key !== 'pay'}><Pay wallet={wallet} policy={policy} stats={stats} onDone={(e) => setHistory((h) => [e, ...h])} /></div>
          {page.key === 'intents' && <Intents wallet={wallet} onDone={load} />}
          {page.key === 'policies' && <SecurityPolicies policy={policy} wallet={wallet.isCorrectChain ? wallet.address : null} onDone={load} />}
          {page.key === 'activity' && <AuditLogs history={history} />}
          <hr className="d-rule" />
        </main>
      </div>
    </div>
  );
}
