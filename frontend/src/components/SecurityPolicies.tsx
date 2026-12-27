import { ArrowUpRight } from 'lucide-react';
import { CONTRACTS, EXPLORER_BASE, type PolicyState } from '../hooks/useContracts';
import { limit } from '../format';
import OwnerControls from './OwnerControls';

const CHECKS = ['Sender is not blocked', 'Recipient is not blacklisted', 'Recipient is whitelisted, when whitelist mode is on', 'Amount is within the max per payment', 'Amount is within the cap for that recipient', 'Today’s total stays within the daily cap', 'Recipient is on the sender’s own allowlist, when it has one'];

export default function SecurityPolicies({ policy, wallet, onDone }: { policy: PolicyState | null; wallet: string | null; onDone: () => void }) {
  const rows: [string, string, string][] = [
    ['Max per payment', limit(policy?.globalMaxPayment), 'A larger payment reverts.'],
    ['Daily cap', limit(policy?.globalDailyLimit), 'Per sender. The count resets 24 hours after it started.'],
    ['Whitelist mode', policy ? (policy.whitelistEnabled ? 'On' : 'Off') : '…', policy?.whitelistEnabled ? 'Only whitelisted recipients can be paid.' : 'Any recipient can be paid unless it is blacklisted.'],
    ['Rate limit', policy ? (policy.rateLimit ? `${policy.rateLimit} s` : 'Off') : '…', 'Minimum wait between payments from one sender.'],
    ['Emergency pause', policy ? (policy.isPaused ? 'Paused' : 'Not paused') : '…', 'While paused, every payment reverts.'],
  ];
  return (
    <>
      <div className="d-intro">
        <h2>The limits in force</h2>
        <p>Read from the contracts on Cronos testnet. Only the owner can change them, and a sender can have its own limits on top.</p>
      </div>
      <hr className="d-rule" />
      <dl className="d-limits">
        {rows.map(([name, value, what]) => <div key={name}><dt>{name}</dt><dd>{value}</dd><p>{what}</p></div>)}
      </dl>
      <hr className="d-rule" />
      <div className="d-two">
        <section>
          <h3>Checked in this order</h3>
          <ol className="d-order">{CHECKS.map((c, i) => <li key={c}><span>{i + 1}</span>{c}</li>)}</ol>
        </section>
        <section>
          <h3>Contracts</h3>
          <ul className="d-contracts">
            {([['X402PaymentFirewall', CONTRACTS.firewall], ['X402PolicyEngine', CONTRACTS.policyEngine]] as const).map(([name, address]) => (
              <li key={name}><a href={`${EXPLORER_BASE}/address/${address}#code`} target="_blank" rel="noopener noreferrer"><b>{name}<ArrowUpRight aria-hidden="true" /></b><span className="d-mono">{address}</span></a></li>
            ))}
            {policy && <li><b>Owner</b><span className="d-mono">{policy.ownerAddress}</span></li>}
          </ul>
        </section>
      </div>
      {policy && wallet?.toLowerCase() === policy.ownerAddress.toLowerCase() && <><hr className="d-rule" /><OwnerControls policy={policy} onDone={onDone} /></>}
    </>
  );
}
