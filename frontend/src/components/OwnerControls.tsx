import { useState } from 'react';
import { isAddress, parseEther } from 'ethers';
import { write, type PolicyState } from '../hooks/useContracts';
import { useWrite } from '../hooks/useWrite';

const LISTS = [
  { name: 'Block sender', target: 'policyEngine', method: 'blockSender', on: true },
  { name: 'Unblock sender', target: 'policyEngine', method: 'blockSender', on: false },
  { name: 'Blacklist recipient', target: 'policyEngine', method: 'blacklistRecipient', on: true },
  { name: 'Clear from blacklist', target: 'policyEngine', method: 'blacklistRecipient', on: false },
  { name: 'Whitelist recipient', target: 'policyEngine', method: 'whitelistRecipient', on: true },
  { name: 'Remove from whitelist', target: 'policyEngine', method: 'whitelistRecipient', on: false },
  { name: 'Make agent', target: 'firewall', method: 'addAgent', on: null },
] as const;

function Setting({ label, busy, parse, onSave }: { label: string; busy: boolean; parse: (v: string) => bigint; onSave: (v: bigint) => Promise<boolean> }) {
  const [value, setValue] = useState('');
  let parsed: bigint | null = null;
  try { if (value) { parsed = parse(value); if (parsed < 0n) parsed = null; } } catch { /* not a number yet */ }
  return (
    <form className="d-set" onSubmit={async (e) => { e.preventDefault(); if (parsed !== null && await onSave(parsed)) setValue(''); }}>
      <label>{label}<input value={value} onChange={(e) => setValue(e.target.value.trim())} inputMode="decimal" autoComplete="off" /></label>
      <button type="submit" className="d-line-btn" disabled={busy || parsed === null}>Set</button>
    </form>
  );
}

/** Shown only to the owner's wallet. The contracts enforce that; hiding it is a courtesy. */
export default function OwnerControls({ policy, onDone }: { policy: PolicyState; onDone: () => void }) {
  const { busy, note, run } = useWrite(onDone);
  const [action, setAction] = useState(0);
  const [who, setWho] = useState('');
  const off = !!busy;
  const chosen = LISTS[action];

  return (
    <section className="d-review">
      <h2>Owner controls</h2>
      <p className="d-hint">Zero removes a limit. Every change is a transaction and applies to the next payment.</p>
      <div className="d-sets">
        <Setting label="Max per payment, CRO" busy={off} parse={parseEther} onSave={(v) => run('max', () => write('policyEngine', 'setGlobalMaxPayment', [v]), 'Max per payment updated.')} />
        <Setting label="Daily cap, CRO" busy={off} parse={parseEther} onSave={(v) => run('daily', () => write('policyEngine', 'setGlobalDailyLimit', [v]), 'Daily cap updated.')} />
        <Setting label="Seconds between payments" busy={off} parse={BigInt} onSave={(v) => run('rate', () => write('firewall', 'setMinPaymentInterval', [v]), 'Rate limit updated.')} />
      </div>
      <form className="d-row-form" onSubmit={async (e) => {
        e.preventDefault();
        if (isAddress(who) && await run('list', () => write(chosen.target, chosen.method, chosen.on === null ? [who] : [who, chosen.on]), `${chosen.name}: done.`)) setWho('');
      }}>
        <label>Change<select value={action} onChange={(e) => setAction(Number(e.target.value))}>{LISTS.map((l, i) => <option key={l.name} value={i}>{l.name}</option>)}</select></label>
        <label className="d-wide">Address<input className="d-mono" value={who} onChange={(e) => setWho(e.target.value.trim())} placeholder="0x…" spellCheck={false} autoComplete="off" /></label>
        <button type="submit" className="d-line-btn" disabled={off || !isAddress(who)}>Apply</button>
      </form>
      <div className="d-switches">
        <button type="button" className="d-line-btn" disabled={off} onClick={() => run('list', () => write('policyEngine', 'setGlobalWhitelistEnabled', [!policy.whitelistEnabled]), 'Whitelist mode updated.')}>Turn whitelist mode {policy.whitelistEnabled ? 'off' : 'on'}</button>
        <button type="button" className={policy.isPaused ? 'd-pill d-small' : 'd-stop'} disabled={off} onClick={() => run('pause', () => write('firewall', policy.isPaused ? 'unpause' : 'pause', []), policy.isPaused ? 'Payments are running again.' : 'Paused. Every payment is refused.')}>{policy.isPaused ? 'Resume payments' : 'Pause all payments'}</button>
      </div>
      {(busy || note) && <p className={busy ? 'd-hint' : note!.ok ? 'd-good' : 'd-bad'} role="status">{busy ? 'Waiting for the transaction…' : note!.text}</p>}
    </section>
  );
}
