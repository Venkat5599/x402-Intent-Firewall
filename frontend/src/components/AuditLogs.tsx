import { ArrowUpRight, Download } from 'lucide-react';
import { CONTRACTS, EXPLORER_BASE } from '../hooks/useContracts';
import { cro, short, type LogEntry } from '../format';

export default function AuditLogs({ history }: { history: LogEntry[] }) {
  function download() {
    const url = URL.createObjectURL(new Blob([JSON.stringify(history, null, 2)], { type: 'application/json' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `x402-activity-${Date.now()}.json`;
    a.click();
    URL.revokeObjectURL(url);
  }

  return (
    <>
      <div className="d-intro">
        <h2>Payments from this session</h2>
        <p>Everything you send from this tab. It clears when you reload, but the transactions stay on-chain.</p>
        <button type="button" className="d-line-btn" onClick={download} disabled={!history.length}><Download aria-hidden="true" />Export JSON</button>
      </div>
      <hr className="d-rule" />
      {history.length === 0 ? (
        <div className="d-empty">
          <p>No payments yet</p>
          <span>Send one from the <a href="#pay">Pay</a> page and it will be listed here.</span>
        </div>
      ) : (
        <div className="d-scroll">
          <table className="d-table">
            <thead><tr><th>Time</th><th>Result</th><th>Amount</th><th>To</th><th>Detail</th><th>Transaction</th></tr></thead>
            <tbody>
              {history.map((h) => (
                <tr key={h.at}>
                  <td>{new Date(h.at).toLocaleTimeString()}</td>
                  <td><span className="d-tag" data-s={h.status}>{h.status}</span></td>
                  <td>{cro(h.amount)}</td>
                  <td className="d-mono">{short(h.recipient)}</td>
                  <td>{h.reason}</td>
                  <td>{h.txHash ? <a className="d-mono" href={`${EXPLORER_BASE}/tx/${h.txHash}`} target="_blank" rel="noopener noreferrer">{short(h.txHash)}</a> : 'Not sent'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <hr className="d-rule" />
      <div className="d-note">
        <h3>What the chain keeps</h3>
        <p>An executed payment emits PaymentExecuted. A stopped payment reverts, which undoes its event too, so look for it on the explorer as a failed transaction.</p>
        <a href={`${EXPLORER_BASE}/address/${CONTRACTS.firewall}`} target="_blank" rel="noopener noreferrer">Firewall on the explorer<ArrowUpRight aria-hidden="true" /></a>
      </div>
    </>
  );
}
