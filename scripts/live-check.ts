import { createServer } from "http";
import type { AddressInfo } from "net";
import { ethers } from "hardhat";
import { IntentStatus, X402Firewall } from "@venkat5599/x402-firewall-sdk";
import { payingFetch, requirePayment } from "@venkat5599/x402-firewall-sdk/http";

/**
 * Uses the recorded deployment for real: payments, refusals, intents decided by the running review agent, and a
 * paid HTTP request. Spends about 0.05 CRO plus gas. Stops at the first thing that is not as expected.
 *   npx hardhat run scripts/live-check.ts --network cronos-testnet
 */
async function main() {
  const [payer] = await ethers.getSigners();
  const recipient = process.env.AGENT_ADDRESS;
  if (!recipient) throw new Error("Set AGENT_ADDRESS to the agent's address. It also receives the test payments.");
  const provider = new ethers.JsonRpcProvider(process.env.CRONOS_TESTNET_RPC || "https://evm-t3.cronos.org", 338, { staticNetwork: true, batchMaxCount: 1, polling: true });
  const firewall = new X402Firewall(new ethers.Wallet(process.env.PRIVATE_KEY!, provider));
  const show = (name: string, detail: string) => console.log(`${name.padEnd(30)} ${detail}`);
  const must = (ok: unknown, what: string) => { if (!ok) throw new Error(`Unexpected: ${what}`); };

  const paid = await firewall.pay(recipient, "0.01");
  if (!paid.success) throw new Error(paid.reason);
  show("payment", paid.txHash);

  const caught = await firewall.pay(recipient, "10001");
  must(!caught.success && !caught.txHash && caught.code === "EXCEEDS_MAX", `over the max: ${JSON.stringify(caught)}`);
  show("over the max, not sent", (caught as { reason: string }).reason);

  // blocked for one moment, so a refusal can be recorded without holding 10,000 CRO
  await firewall.blacklistRecipient(recipient, true);
  const refused = await firewall.tryPay(recipient, "0.01");
  await firewall.blacklistRecipient(recipient, false);
  if (refused.success || !refused.txHash) throw new Error("the refusal was not recorded");
  show("refused, refunded, recorded", `${refused.txHash} ${refused.reason}`);

  const stranger = ethers.Wallet.createRandom();
  const evaluate = new ethers.Interface(["function evaluate(address,address,uint256) returns (bool,string)"]).encodeFunctionData("evaluate", [payer.address, recipient, 1n]);
  const attack = await provider.call({ from: stranger.address, to: firewall.policyEngineAddress, data: evaluate }).then(() => "allowed", (e) => e.reason ?? e.shortMessage);
  must(attack === "X402Policy: not enforcer", `a stranger's evaluate: ${attack}`);
  show("stranger using the daily cap", attack);

  async function review(amount: string) {
    const { hash, receipt } = await firewall.registerIntent(recipient!, amount);
    show(`intent, ${amount} CRO`, receipt.hash);
    for (let i = 0; i < 40; i++) {
      const intent = (await firewall.getIntent(hash))!;
      if (intent.status !== IntentStatus.PENDING) {
        show("  review agent", `${IntentStatus[intent.status]} (${intent.riskScore}) ${intent.reason}`);
        return { hash, intent };
      }
      await new Promise((r) => setTimeout(r, 3000));
    }
    throw new Error("The review agent did not decide in two minutes. Is the backend running?");
  }
  must((await review("20000")).intent.status === IntentStatus.REJECTED, "an intent over the max was not rejected");
  const good = await review("0.02");
  must(good.intent.status === IntentStatus.APPROVED, "a small intent was not approved");
  const executed = await firewall.executeIntent(good.hash);
  if (!executed.success) throw new Error(executed.reason);
  show("  paid", executed.txHash);

  const gate = requirePayment({ provider, payTo: recipient, price: "0.01" });
  const server = createServer((req, res) => void gate(req, res, (e) => { res.statusCode = e ? 500 : 200; res.end(e ? String(e) : "the report"); }));
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    const response = await payingFetch(firewall, { maxAmount: "0.01" })(`http://127.0.0.1:${(server.address() as AddressInfo).port}/report`);
    must(response.status === 200, `the paid request answered ${response.status}: ${await response.clone().text()}`);
    show("paid HTTP request, 200", JSON.parse(atob(response.headers.get("X-PAYMENT-RESPONSE")!)).txHash);
  } finally {
    server.close();
  }
  console.log(await firewall.getStats());
}

main().then(() => process.exit(0), (error) => { console.error(error); process.exit(1); });
