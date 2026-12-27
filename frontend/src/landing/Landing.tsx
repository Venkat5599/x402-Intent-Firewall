import { useEffect, useState } from 'react';
import { ArrowUpRight, Ban, Check as Tick, ChevronRight, Code2, FileCode2, Lock, Pause, Play, ShieldCheck, Terminal, Webhook, X } from 'lucide-react';
import { check, cro, snapshot, timings, type Check, type Snapshot } from './chain';
import { CONTRACTS, EXPLORER_BASE } from '../hooks/useContracts';
import Shield from '../components/Mark';
import './landing.css';

const REPO = 'https://github.com/Venkat5599/x402-Intent-Firewall';
const NPM = 'https://www.npmjs.com/package/@venkat5599/x402-firewall-sdk';
const APP = '/app';
const src = (file: string, line: number) => `${REPO}/blob/335b02c/contracts/${file}.sol#L${line}`; // the commit the live contracts were deployed from

const RULES = ['Max per payment', 'Daily cap', 'Blocked senders', 'Blacklisted recipients', 'Whitelist mode', 'Rate limit', 'Emergency pause', 'Intent expiry', 'Agent approval', 'Logged on-chain'];
const KEYS = ['executePayment', 'simulatePayment', 'registerIntent', 'approveIntent', 'rejectIntent', 'executeIntent', 'getStats', 'pause', 'unpause', 'evaluate', 'getDailySpent', 'blockSender', 'blacklistRecipient', 'addAgent', 'getIntent', 'setMinPaymentInterval'];

/** Real revert reasons, each linked to the line that returns it. */
const REASONS = [
  { reason: 'Amount exceeds maximum', file: 'X402PolicyEngine', line: 113, when: 'one payment is over the max' },
  { reason: 'Daily limit exceeded', file: 'X402PolicyEngine', line: 130, when: 'today’s total would pass the cap' },
  { reason: 'Recipient is blacklisted', file: 'X402PolicyEngine', line: 99, when: 'the owner barred that address' },
  { reason: 'Sender is blocked', file: 'X402PolicyEngine', line: 94, when: 'the agent itself was cut off' },
  { reason: 'X402Firewall: paused', file: 'X402PaymentFirewall', line: 126, when: 'the owner hit the brake' },
  { reason: 'X402Firewall: not approved', file: 'X402PaymentFirewall', line: 257, when: 'an intent skips approval' },
];

const PRESETS = ['0.01', '100', '15000'];

const Mark = () => <Shield className="h-mark" />;

const Face = ({ ok }: { ok: boolean | null }) => (
  <span className="h-face" data-who={ok === null ? 'wait' : ok ? 'ok' : 'no'} aria-hidden="true">{ok === null ? '…' : ok ? <Tick /> : <X />}</span>
);

const Bars = ({ heights }: { heights: number[] }) => (
  <span className="h-bars" aria-hidden="true">
    {heights.map((h, i) => <i key={i} style={{ height: `${h}%`, animationDelay: `${((i * 7) % 11) * 0.09}s` }} />)}
  </span>
);

function Card({ title, children, art }: { title: string; children: React.ReactNode; art: React.ReactNode }) {
  return (
    <article className="h-card">
      <div className="h-art">{art}</div>
      <h3>{title}</h3>
      <p>{children}</p>
    </article>
  );
}

function Section({ id, children, className = '' }: { id?: string; children: React.ReactNode; className?: string }) {
  return (
    <section id={id} className="h-section">
      <div className={`h-column ${className}`}>{children}</div>
    </section>
  );
}

/** Asks the live policy engine about one amount when pressed. */
function Ask({ amount, className, label, children, onResult }: { amount: string; className?: string; label: string; children?: React.ReactNode; onResult?: (c: Check) => void }) {
  const [busy, setBusy] = useState(false);
  async function run() {
    setBusy(true);
    try { onResult?.(await check(amount)); } catch { /* the RPC hiccuped; the last answer stays */ } finally { setBusy(false); }
  }
  return (
    <button type="button" className={className} data-on={busy || undefined} aria-label={label} onClick={run}>
      <span className="h-play" aria-hidden="true">{busy ? <Pause /> : <Play />}</span>
      {children}
    </button>
  );
}

const FOOT: { title: string; links: [string, string][] }[] = [
  { title: 'Product', links: [['Dashboard', APP], ['Policies', '#product'], ['Intents', '#intents'], ['Safety', '#safety']] },
  { title: 'Contracts', links: [['X402PaymentFirewall', `${EXPLORER_BASE}/address/${CONTRACTS.firewall}#code`], ['X402PolicyEngine', `${EXPLORER_BASE}/address/${CONTRACTS.policyEngine}#code`], ['Source', `${REPO}/tree/main/contracts`]] },
  { title: 'SDK', links: [['npm package', NPM], ['SDK guide', `${REPO}/blob/main/sdk/README.md`], ['Changelog', `${REPO}/blob/main/sdk/CHANGELOG.md`]] },
  { title: 'Docs', links: [['Architecture', `${REPO}/blob/main/docs/ARCHITECTURE.md`], ['Paid HTTP endpoints', `${REPO}/blob/main/docs/PAID_HTTP.md`], ['Security', `${REPO}/blob/main/docs/SECURITY.md`]] },
  { title: 'Repository', links: [['GitHub', REPO], ['Issues', `${REPO}/issues`], ['Get test CRO', 'https://faucet.cronos.org']] },
];

const Go = ({ href, children, className }: { href: string; children: React.ReactNode; className?: string }) =>
  href.startsWith('http') ? <a href={href} className={className} target="_blank" rel="noopener noreferrer">{children}</a> : <a href={href} className={className}>{children}</a>;

export default function Landing() {
  const [snap, setSnap] = useState<Snapshot | null>(null);
  const [times, setTimes] = useState<{ what: string; ms: number }[] | null>(null);
  const [answers, setAnswers] = useState<Record<string, Check>>({});
  const put = (c: Check) => setAnswers((a) => ({ ...a, [c.amount]: c }));

  useEffect(() => {
    document.title = 'x402 Payment Firewall: on-chain spending limits for AI agents';
    snapshot().then(setSnap).catch(() => {});
    Promise.all(['0.01', '100', '15000', '60000'].map(check)).then((cs) => cs.forEach(put)).catch(() => {});
    timings().then(setTimes).catch(() => {});
  }, []);

  const slowest = times ? Math.max(...times.map((t) => t.ms)) : 1;
  const big = answers['15000'];
  const n = (v?: string) => (v ? `${cro(v)} CRO` : '…');

  return (
    <div className="home">
      <header className="h-top">
        <div className="h-bar">
          <a href="/" className="h-brand"><Mark />x402 Firewall</a>
          <nav aria-label="Main">
            <a href="#product">Product</a>
            <a href="#intents">Intents</a>
            <a href="#sdk">SDK</a>
            <a href={REPO}>GitHub</a>
          </nav>
          <a href={APP} className="h-pill h-small">Open</a>
        </div>
      </header>

      <main>
        <div className="h-hero">
          <div className="h-sky" aria-hidden="true" />
          <h1>Let your agent pay.<br />Never past the limit.</h1>
          <a href={APP} className="h-pill">Open the firewall</a>
          <div className="h-window">
            <div className="h-chrome" aria-hidden="true"><i /><i /><i /><span>x402-intent-firewall.vercel.app/app</span></div>
            <img src="/home/app.webp" alt="The x402 Firewall dashboard stopping a 15,000 CRO payment at the max per payment rule" width={1320} height={760} className="h-wide" />
            <img src="/home/app-phone.webp" alt="The x402 Firewall dashboard on a phone" width={390} height={640} className="h-narrow" />
          </div>
        </div>

        <Section className="h-reads">
          <h2>Built into the contracts</h2>
          <ul>{RULES.map((r) => <li key={r}>{r}</li>)}</ul>
        </Section>

        <Section id="product" className="h-soft">
          <h2 className="h-title h-mid">Any agent payment.<br />Checked on-chain.</h2>
          <div className="h-keys" aria-hidden="true">
            {[0, 1, 2].map((row) => (
              <div key={row}>
                {Array.from({ length: 8 }, (_, i) => {
                  const middle = row === 1 && (i === 3 || i === 4);
                  const k = KEYS[(row * 8 + i + (row === 1 && i > 4 ? 9 : 0)) % KEYS.length];
                  return <span key={i} data-key={middle ? (i === 3 ? 'mark' : 'book') : undefined} style={{ animationDelay: `${((row * 5 + i * 3) % 9) * 0.6}s` }}>{middle ? (i === 3 ? <Mark /> : 'x402') : k}</span>;
                })}
              </div>
            ))}
          </div>
          <p className="h-lead h-mid">Point your agent at the firewall contract instead of paying from its wallet. Every payment runs through the policy engine first, and one that breaks a rule reverts before any CRO moves.</p>

          <div className="h-cards">
            <Card title="Simulate" art={
              <div className="h-scan">
                <span className="h-bubble">Will 15,000 CRO go through?</span>
                <pre className="h-code">{`firewall.simulatePayment(
  agent,
  recipient,
  parseEther("15000")
)

→ allowed  ${big ? String(big.allowed) : '…'}
→ reason   "${big ? big.reason : '…'}"`}</pre>
                <i className="h-beam" />
              </div>
            }>Ask before you pay. It is a free read call, and it says exactly which rule would stop you.</Card>
            <Card title="Enforce" art={
              <div className="h-sheet">
                <span className="h-bubble">What does the policy engine say right now?</span>
                <ul>{['0.01', '100', '15000', '60000'].map((a) => { const c = answers[a]; return (
                  <li key={a}><Face ok={c ? c.allowed : null} /><span><b>{cro(a)} CRO<em>{c ? `${c.ms} ms` : 'asking'}</em></b><q>{c ? c.reason : '…'}</q></span></li>
                ); })}</ul>
              </div>
            }>The same check runs inside executePayment. If it fails, the transaction reverts and nothing is sent.</Card>
            <Card title="Policy view" art={
              <div className="h-sheet h-table">
                <span className="h-bubble">Show me the limits on testnet</span>
                <table><thead><tr><th>Rule</th><th>Now</th><th>Set by</th></tr></thead>
                  <tbody>
                    <tr><td>Max per payment</td><td data-tone="limit">{n(snap?.maxPayment)}</td><td>Owner</td></tr>
                    <tr><td>Daily cap</td><td data-tone="limit">{n(snap?.dailyLimit)}</td><td>Owner</td></tr>
                    <tr><td>Whitelist mode</td><td data-tone="limit">{snap ? (snap.whitelist ? 'On' : 'Off') : '…'}</td><td>Owner</td></tr>
                    <tr><td>Rate limit</td><td data-tone="limit">{snap ? `${snap.interval} s` : '…'}</td><td>Owner</td></tr>
                    <tr><td>Paused</td><td data-tone="limit">{snap ? (snap.paused ? 'Yes' : 'No') : '…'}</td><td>Owner</td></tr>
                    <tr><td>Payments executed</td><td data-tone="count">{snap ? snap.executed : '…'}</td><td>Contract</td></tr>
                  </tbody></table>
              </div>
            }>Every limit is public contract state. These values are read from Cronos testnet as the page loads.</Card>
          </div>
        </Section>

        <Section>
          <div className="h-speed">
            <div>
              <h2 className="h-sub">Fast enough<br />to check every time.</h2>
              <p>Measured just now, from this page, against the public Cronos testnet RPC.</p>
              <a className="h-link" href={`${EXPLORER_BASE}/address/${CONTRACTS.firewall}#code`} target="_blank" rel="noopener noreferrer">See the contract</a>
            </div>
            <figure>
              <figcaption>Your browser → Cronos testnet{snap ? `, block ${snap.block.toLocaleString('en-US')}` : ''}</figcaption>
              <dl>{(times ?? ['Policy check, 15,000 CRO', 'Policy check, 100 CRO', 'Reading the limits', 'Latest block'].map((what) => ({ what, ms: 0 }))).map((t) => (
                <div key={t.what}><i style={{ width: `${times ? Math.max(4, (t.ms / slowest) * 48) : 4}%` }} /><dt>{t.what}</dt><dd>{times ? `${t.ms} ms` : '…'}</dd></div>
              ))}</dl>
            </figure>
          </div>
          <div className="h-duo">
            <blockquote>
              <strong>X402PolicyEngine <span>testnet</span></strong>
              <p>“{big ? big.reason : 'Amount exceeds maximum'}”</p>
              <footer><b>simulatePayment</b>15,000 CRO, asked live</footer>
            </blockquote>
            <Ask amount="15000" label="Ask the contract about 15,000 CRO again" className="h-voice" onResult={put}>
              <Bars heights={[20, 44, 78, 36, 66, 100, 58, 30, 62, 40, 22]} />
              <span className="h-name">{big ? (big.allowed ? 'ALLOW' : 'REVERT') : '…'}</span>
              <small>{big ? `Answered in ${big.ms} ms. Press to ask again` : 'Asking the contract'}</small>
            </Ask>
          </div>
        </Section>

        <Section id="intents">
          <h2 className="h-title">Announce it first.<br />Then pay.</h2>
          <p className="h-lead">For bigger payments the agent registers an intent. An authorised agent approves or rejects it with a risk score, and only an approved intent can execute.</p>
          <div className="h-cards">
            <Card title="Nothing moves early" art={
              <ol className="h-sheet h-cut">{['registerIntent(to, 100 CRO, 1h)', 'IntentRegistered', 'status: PENDING', 'approveIntent(hash, 15, …)', 'executeIntent(hash)', 'PaymentExecuted'].map((s, i) => <li key={s} data-later={i > 2 || undefined}><span>{i + 1}</span><q>{s}</q></li>)}<li className="h-stop" aria-hidden="true">Waiting for approval</li></ol>
            }>Until an agent approves it, an intent is only a record. executeIntent reverts with “not approved”.</Card>
            <Card title="Six states, on-chain" art={<div className="h-tiles">{['PENDING', 'APPROVED', 'EXECUTED'].map((s) => <span key={s}>{s}</span>)}</div>}>
              The contract defines pending, approved, rejected, executed, expired and cancelled. An intent is valid for seven days at most.
            </Card>
            <Card title="Approved with a reason" art={
              <div className="h-sheet h-quiz">
                <p><Face ok /><span><b>Agent approves</b>risk score 15, “Low risk payment”</span></p>
                <p className="h-you">executeIntent(hash)</p>
                <p className="h-right"><Tick aria-hidden="true" />Executed. PaymentExecuted logged</p>
              </div>
            }>The risk score and reason are stored with the intent, so the audit trail says why it was allowed.</Card>
          </div>
        </Section>

        <section className="h-section">
          <div className="h-column h-split">
            <div>
              <h2 className="h-sub">Same agent, <span>two different answers.</span></h2>
              <p>Ask the policy engine about 100 CRO and it says yes. Ask about 15,000 and it says no, with the reason. Both answers here are read live.</p>
              <a href={APP} className="h-link">Try it in the dashboard</a>
            </div>
            <div className="h-lilac">
              <p className="h-said">Can I send this?</p>
              <div className="h-answers">
                {['100', '15000'].map((a) => { const c = answers[a]; return (
                  <p key={a}><Face ok={c ? c.allowed : null} /><span><b>{cro(a)} CRO<em>live</em></b>{c ? c.reason : 'Asking…'}</span></p>
                ); })}
              </div>
            </div>
          </div>
        </section>

        <Section id="sdk">
          <h2 className="h-title">Call it from TypeScript.<br />Or the terminal.</h2>
          <p className="h-lead">The SDK wraps both contracts with ethers v6: pay, simulate, intents, events, gas estimates and batches.</p>
          <div className="h-cards">
            <Card title="One npm package." art={<div className="h-orbit">{['pay', 'simulate', 'batch', 'hooks', 'CLI'].map((s, i) => <span key={s} data-i={i}>{s}</span>)}<span data-i="5"><Terminal aria-hidden="true" /></span><span data-i="6"><Mark /></span></div>}>
              npm install @venkat5599/x402-firewall-sdk ethers, then firewall.pay(recipient, “100”).
            </Card>
            <Card title="React hooks." art={
              <div className="h-pages">{[['Hooks', ['useFirewall', 'usePayment', 'usePolicyState']], ['', ['useFirewallStats', 'useDailyRemaining']]].map(([t, hs]) => <div key={hs[0]}><small>{t || '\u00a0'}</small>{(hs as string[]).map((h) => <span key={h}><Code2 aria-hidden="true" />{h}</span>)}</div>)}</div>
            }>Drop the firewall into a dApp: connection, payments, stats and the daily allowance as hooks.</Card>
            <Card title="Events as they happen." art={
              <div className="h-chat"><p><b>You</b>Tell me when a payment goes through.</p><p><Mark /><span><b>firewall.onPaymentExecuted</b>PaymentExecuted: 100 CRO</span></p></div>
            }>Subscribe to executed payments and to intents as they are registered and approved.</Card>
          </div>
          <div className="h-troupe">
            <div className="h-trio">
              {PRESETS.map((a, i) => { const c = answers[a]; return (
                <Ask key={a} amount={a} label={`Ask the contract about ${cro(a)} CRO`} onResult={put} className={`h-player h-${['p0', 'p1', 'p2'][i]}`}>
                  <span className="h-letter">{c ? (c.allowed ? <ShieldCheck /> : <Ban />) : '…'}</span><Bars heights={[45, 80, 100, 65, 40]} /><small>{cro(a)} CRO</small>
                </Ask>
              ); })}
            </div>
            <h2 className="h-sub">Try three payments.</h2>
            <p>Each one asks the live policy engine. Nothing is sent and no wallet is needed.<small>Simulations are read-only calls to Cronos testnet.</small></p>
          </div>
        </Section>

        <Section id="safety">
          <p className="h-eyebrow">Safety <ChevronRight aria-hidden="true" /></p>
          <h2 className="h-title h-mid">The rules live in the contract.</h2>
          <p className="h-lead h-mid">No prompt can change them. They cover payments sent through the firewall, so make that your agent’s only way to pay.</p>
          <div className="h-cards">
            <Card title="Rules live on-chain" art={<div className="h-stack"><i /><i /><i><Lock aria-hidden="true" /></i></div>}>Limits are stored in X402PolicyEngine. Changing them takes the owner key, not the agent’s.</Card>
            <Card title="Pause in one call" art={<div className="h-stack"><i /><i /><i><Pause aria-hidden="true" /></i></div>}>The owner can pause the firewall. Every payment reverts until unpause().</Card>
            <Card title="Deploy your own" art={<div className="h-ring">{[FileCode2, Terminal, Webhook, Code2, ShieldCheck, Lock].map((Icon, i) => <span key={i} data-i={i}><Icon aria-hidden="true" /></span>)}<Mark /></div>}>Clone the repo, set a key and deploy both contracts to Cronos testnet with one Hardhat script.</Card>
          </div>
        </Section>

        <Section>
          <h2 className="sr">Why a payment gets stopped</h2>
          <div className="h-quotes">
            {REASONS.map((r) => (
              <blockquote key={r.reason}>
                <strong>{r.file} <span>line {r.line}</span></strong>
                <p>“{r.reason}”</p>
                <footer><Face ok={false} /><span><b>Reverts when</b>{r.when}</span><a className="h-hear" href={src(r.file, r.line)} target="_blank" rel="noopener noreferrer" aria-label={`Source for ${r.reason}`}><span className="h-play"><ArrowUpRight /></span></a></footer>
              </blockquote>
            ))}
          </div>
        </Section>

        <section className="h-section">
          <div className="h-column h-close">
            <h2>Put a limit on your agent today.</h2>
            <a href={APP} className="h-pill">Open the firewall</a>
          </div>
        </section>
      </main>

      <footer className="h-foot">
        <div className="h-foot-links">
          {FOOT.map((c) => <div key={c.title}><h2>{c.title}</h2><ul>{c.links.map(([name, href]) => <li key={name}><Go href={href}>{name}</Go></li>)}</ul></div>)}
        </div>
        <p>© 2026 x402 Payment Firewall</p>
      </footer>
    </div>
  );
}
