import { expect } from "chai";
import { ethers, network } from "hardhat";
import express from "express";
import type { AddressInfo } from "net";
import type { Server } from "http";
import { IntentStatus, X402Firewall } from "@venkat5599/x402-firewall-sdk";
import { batchPay } from "@venkat5599/x402-firewall-sdk/batch";
import { PaidRequestError, payingFetch, requirePayment } from "@venkat5599/x402-firewall-sdk/http";
import { ReviewAgent } from "../backend/src/agent";
import { createApp } from "../backend/src/app";
import { assess, type Facts } from "../backend/src/risk";

const cro = ethers.parseEther;
const thresholds = { approveBelow: 40, rejectFrom: 70 };

async function setup() {
  await network.provider.send("hardhat_reset");
  const [owner, agent, payer, shop, thief] = await ethers.getSigners();
  const engine = await ethers.deployContract("X402PolicyEngine");
  const contract = await ethers.deployContract("X402PaymentFirewall", [engine.target]);
  await engine.setEnforcer(contract.target, true);
  await engine.setGlobalMaxPayment(cro("100"));
  await engine.setGlobalDailyLimit(cro("250"));
  await contract.addAgent(agent.address);
  const provider = new ethers.BrowserProvider(network.provider as any, undefined, { cacheTimeout: -1, polling: true });
  provider.pollingInterval = 50;
  const as = async (s: { address: string }) => new X402Firewall(await provider.getSigner(s.address), { firewallAddress: contract.target as string, policyEngineAddress: engine.target as string });
  return { owner, agent, payer, shop, thief, engine, contract, provider, as, fw: await as(payer) };
}

describe("SDK", () => {
  it("pays, and catches a refusal before sending", async () => {
    const { fw, shop, payer, provider } = await setup();
    const ok = await fw.pay(shop.address, "1.5");
    expect(ok.success).to.equal(true);
    const nonce = await provider.getTransactionCount(payer.address);
    expect(await fw.pay(shop.address, "101")).to.deep.equal({ success: false, code: "EXCEEDS_MAX", reason: "Amount exceeds maximum" });
    expect(await provider.getTransactionCount(payer.address)).to.equal(nonce);
    expect((await fw.getStats()).totalVolume).to.equal("1.5");
  });

  it("still names the reason when the sender cannot cover the amount", async () => {
    const { as, payer, shop } = await setup();
    await network.provider.send("hardhat_setBalance", [payer.address, "0x" + cro("2").toString(16)]);
    const poor = await as(payer);
    expect(await poor.pay(shop.address, "101")).to.include({ success: false, code: "EXCEEDS_MAX", reason: "Amount exceeds maximum" });
    expect(await poor.pay(shop.address, "50")).to.include({ success: false, code: "INSUFFICIENT_FUNDS" });
  });

  it("tryPay reports a refusal with its transaction, and the event fires", async () => {
    const { fw, shop } = await setup();
    const seen = new Promise<any>((resolve) => fw.onPaymentBlocked(resolve));
    await new Promise((r) => setTimeout(r, 200)); // let the subscription note its starting block
    const result = await fw.tryPay(shop.address, "101");
    expect(result).to.include({ success: false, code: "EXCEEDS_MAX" });
    expect(await seen).to.include({ amount: "101.0", reason: "Amount exceeds maximum", txHash: result.txHash });
    await fw.contract.removeAllListeners();
  });

  it("runs an intent from registration to payment", async () => {
    const { fw, as, agent, shop } = await setup();
    const { hash } = await fw.registerIntent(shop.address, "50");
    expect(await fw.executeIntent(hash)).to.include({ success: false, code: "INTENT_NOT_APPROVED" });
    await (await as(agent)).approveIntent(hash, 5, "ok");
    expect((await fw.executeIntent(hash)).success).to.equal(true);
    expect((await fw.getIntent(hash))?.status).to.equal(IntentStatus.EXECUTED);
    expect(await fw.getIntent(ethers.ZeroHash)).to.equal(null);
  });

  it("batches stop on the first refusal when asked, and add up what moved", async () => {
    const { fw, shop } = await setup();
    const list = ["0.1", "0.2", "101", "1"].map((amount) => ({ recipient: shop.address, amount }));
    const stopped = await batchPay(fw, list, { stopOnError: true });
    expect([stopped.success, stopped.results.length, stopped.totalAmount]).to.deep.equal([false, 3, "0.3"]);
    expect((await batchPay(fw, list)).totalAmount).to.equal("1.3");
  });

  it("names the permission problem", async () => {
    const { fw } = await setup();
    await expect(fw.pause()).to.be.rejectedWith("not owner").and.eventually.have.property("code", "UNAUTHORIZED");
  });
});

describe("paid HTTP endpoint", () => {
  let server: Server, url: string, ctx: Awaited<ReturnType<typeof setup>>, served: number;

  beforeEach(async () => {
    ctx = await setup();
    served = 0;
    const app = express();
    const gate = requirePayment({ provider: ctx.provider, firewallAddress: ctx.fw.address, payTo: ctx.shop.address, price: "0.5" });
    app.get("/report", gate as any, (req: any, res: any) => { served++; res.json({ payer: req.payment.payer }); });
    app.get("/other", gate as any, (_req: any, res: any) => { served++; res.json({}); });
    server = await new Promise<Server>((resolve) => { const s = app.listen(0, "127.0.0.1", () => resolve(s)); });
    url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterEach(() => new Promise((resolve) => server.close(resolve)));

  /** Pays once and keeps the header that was sent. */
  async function payAndCapture(path = "/report") {
    let header = "";
    const spy = ((input: any, init: any) => { header = new Headers(init?.headers).get("X-PAYMENT") ?? header; return fetch(input, init); }) as typeof fetch;
    const response = await payingFetch(ctx.fw, { maxAmount: "1", fetch: spy })(url + path);
    return { header, response };
  }

  it("asks for payment, gets paid through the firewall and serves the request", async () => {
    const bare = await fetch(`${url}/report`);
    expect(bare.status).to.equal(402);
    expect(((await bare.json()) as any).accepts[0]).to.include({ scheme: "x402-firewall", network: "eip155:31337", amount: cro("0.5").toString(), resource: "GET /report" });
    const { response } = await payAndCapture();
    expect(response.status).to.equal(200);
    expect(await response.json()).to.deep.equal({ payer: ctx.payer.address });
    expect((await ctx.fw.getStats()).totalVolume).to.equal("0.5");
  });

  it("serves a payment once, even when the proof is sent many times at once", async () => {
    const { header } = await payAndCapture();
    const again = await Promise.all(Array.from({ length: 5 }, () => fetch(`${url}/report`, { headers: { "X-PAYMENT": header } })));
    expect(again.map((r) => r.status)).to.deep.equal([402, 402, 402, 402, 402]);
    expect(served).to.equal(1);
  });

  it("refuses someone else's transaction, another resource and garbage", async () => {
    const paid = await ctx.fw.pay(ctx.shop.address, "0.5");
    if (!paid.success) throw new Error(paid.reason);
    const offer = ((await (await fetch(`${url}/report`)).json()) as any).accepts[0];
    const text = `x402-firewall payment\nnetwork: ${offer.network}\npay to: ${offer.payTo}\nresource: ${offer.resource}\ntransaction: ${paid.txHash}`;
    const send = async (path: string, who: any) => {
      const header = btoa(JSON.stringify({ txHash: paid.txHash, signature: await who.signMessage(text) }));
      const r = await fetch(url + path, { headers: { "X-PAYMENT": header } });
      return [r.status, r.status === 402 && ((await r.json()) as any).error];
    };
    expect(await send("/report", ctx.thief)).to.deep.equal([402, "That transaction does not pay for this request"]);
    expect((await send("/other", ctx.payer))[0]).to.equal(402);
    expect((await fetch(`${url}/report`, { headers: { "X-PAYMENT": "nonsense" } })).status).to.equal(402);
    expect((await send("/report", ctx.payer))[0]).to.equal(200);
  });

  it("refuses a payment that is too small or too old", async () => {
    const small = await ctx.fw.pay(ctx.shop.address, "0.4");
    if (!small.success) throw new Error(small.reason);
    const { verifyPayment, memoryStore } = await import("@venkat5599/x402-firewall-sdk/http");
    const offer = ((await (await fetch(`${url}/report`)).json()) as any).accepts[0];
    const sign = async (txHash: string) => btoa(JSON.stringify({ txHash, signature: await ctx.payer.signMessage(`x402-firewall payment\nnetwork: ${offer.network}\npay to: ${offer.payTo}\nresource: ${offer.resource}\ntransaction: ${txHash}`) }));
    const store = memoryStore();
    expect(await verifyPayment(await sign(small.txHash), offer, { provider: ctx.provider, store })).to.deep.equal({ ok: false, error: "That transaction does not pay for this request" });
    const full = await ctx.fw.pay(ctx.shop.address, "0.5");
    if (!full.success) throw new Error(full.reason);
    expect(await verifyPayment(await sign(full.txHash), offer, { provider: ctx.provider, store, maxAge: -3600 })).to.deep.equal({ ok: false, error: "Payment is too old" });
  });

  it("the client will not overpay, and the firewall's limit still applies", async () => {
    const attempt = (maxAmount: string) => payingFetch(ctx.fw, { maxAmount })(`${url}/report`);
    await expect(attempt("0.4")).to.be.rejectedWith(PaidRequestError, "over the 0.4 CRO maximum");
    await ctx.engine.setGlobalMaxPayment(cro("0.1"));
    await expect(attempt("1")).to.be.rejectedWith(PaidRequestError, "Payment refused: Amount exceeds maximum");
    expect((await ctx.fw.getStats()).totalExecuted).to.equal(0);
  });
});

describe("review agent", () => {
  const facts = (over: Partial<Facts> = {}): Facts => ({ policy: { allowed: true, reason: "" }, amount: 10n, dailyRemaining: 1000n, history: [{ recipient: "0xAb", amount: 10n }], recipient: "0xab", recipientNonce: 5, recipientIsContract: false, ...over });

  it("scores from the facts", () => {
    expect(assess(facts(), thresholds)).to.deep.equal({ score: 0, decision: "approve", reasons: ["Known recipient, usual amount"] });
    expect(assess(facts({ policy: { allowed: false, reason: "Sender is blocked" } }), thresholds)).to.include({ score: 100, decision: "reject" });
    expect(assess(facts({ amount: 101n }), thresholds)).to.include({ score: 35, decision: "approve" });
    expect(assess(facts({ recipient: "0xcd", recipientNonce: 0 }), thresholds)).to.include({ score: 45, decision: "review" });
    expect(assess(facts({ recipient: "0xcd", recipientNonce: 0, amount: 600n }), thresholds)).to.include({ score: 99, decision: "reject" });
  });

  it("approves, rejects and leaves intents on-chain, once each", async () => {
    const { as, agent, payer, shop, engine, contract, fw } = await setup();
    await shop.sendTransaction({ to: payer.address, value: 1 });
    await contract.setIntentThreshold(cro("1"));
    const reviewer = new ReviewAgent(await as(agent), { thresholds, lookback: 100 });

    const { hash: normal } = await fw.registerIntent(shop.address, "5");
    const { hash: unknown } = await fw.registerIntent(ethers.Wallet.createRandom().address, "5");
    const { hash: tooBig } = await fw.registerIntent(shop.address, "101");
    expect((await reviewer.runOnce()).map((d) => d.assessment.decision)).to.deep.equal(["approve", "review", "reject"]);
    const status = async (h: string) => (await fw.getIntent(h))!.status;
    expect([await status(normal), await status(unknown), await status(tooBig)]).to.deep.equal([IntentStatus.APPROVED, IntentStatus.PENDING, IntentStatus.REJECTED]);
    expect((await fw.getIntent(tooBig))!.reason).to.equal("Amount exceeds maximum");
    expect(await reviewer.runOnce()).to.deep.equal([]);
    expect((await fw.executeIntent(normal)).success).to.equal(true);
    void engine;
  });
});

describe("HTTP API", () => {
  it("serves chain data, validates input and sells the paid report", async () => {
    const { as, agent, payer, shop, fw } = await setup();
    const firewall = await as(agent);
    const app = createApp({ firewall, agent: new ReviewAgent(firewall, { thresholds, lookback: 10 }), deciding: true, origins: [], paid: { payTo: shop.address, price: "0.01" } });
    const server = await new Promise<Server>((resolve) => { const s = app.listen(0, "127.0.0.1", () => resolve(s)); });
    const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
    const get = async (path: string, init?: RequestInit) => { const r = await fetch(url + path, init); return [r.status, (await r.json()) as any]; };
    const simulate = (body: string) => get("/simulate", { method: "POST", headers: { "Content-Type": "application/json" }, body });
    try {
      expect((await get("/health"))[1]).to.include({ ok: true, chainId: 31337, paused: false });
      expect(await simulate(JSON.stringify({ sender: payer.address, recipient: shop.address, amount: "101" }))).to.deep.equal([200, { allowed: false, reason: "Amount exceeds maximum" }]);
      expect((await simulate(JSON.stringify({ sender: "x", recipient: shop.address, amount: "1" })))[0]).to.equal(400);
      expect((await simulate(JSON.stringify({ sender: payer.address, recipient: shop.address, amount: "-1" })))[0]).to.equal(400);
      expect((await simulate("{"))[0]).to.equal(400);
      const { hash } = await fw.registerIntent(shop.address, "5");
      const [, intent] = await get(`/intents/${hash}`);
      expect(intent).to.include({ status: "PENDING", amount: "5.0" });
      expect(intent.assessment.decision).to.be.oneOf(["approve", "review"]);
      expect((await get(`/intents/${ethers.ZeroHash}`))[0]).to.equal(404);
      expect((await get("/intents/0x12"))[0]).to.equal(400);
      expect((await get("/paid/address/nope"))[0]).to.equal(400);
      expect((await get(`/paid/address/${shop.address}`))[0]).to.equal(402);
      const paid = await payingFetch(fw, { maxAmount: "0.01" })(`${url}/paid/address/${shop.address}`);
      expect(await paid.json()).to.include({ address: shop.address, isContract: false, blacklisted: false });
    } finally {
      await new Promise((resolve) => server.close(resolve));
    }
  });

  it("limits each client address", async () => {
    const { fw } = await setup();
    const app = createApp({ firewall: fw, agent: new ReviewAgent(fw, { thresholds, lookback: 10 }), deciding: false, origins: [], perMinute: 2 });
    const server = await new Promise<Server>((resolve) => { const s = app.listen(0, "127.0.0.1", () => resolve(s)); });
    const call = (from: string) => fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}/api/stats`, { headers: { "X-Forwarded-For": from } }).then((r) => r.status);
    try {
      expect([await call("1.1.1.1"), await call("1.1.1.1"), await call("1.1.1.1"), await call("2.2.2.2")]).to.deep.equal([200, 200, 429, 200]);
    } finally {
      await new Promise((resolve) => server.close(resolve));
    }
  });
});
