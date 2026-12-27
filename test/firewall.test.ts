import { expect } from "chai";
import { ethers } from "hardhat";
import { loadFixture, time } from "@nomicfoundation/hardhat-network-helpers";

const cro = ethers.parseEther;
const DAY = 86400;

async function deploy() {
  const [owner, agent, payer, shop, other] = await ethers.getSigners();
  const engine = await ethers.deployContract("X402PolicyEngine");
  const firewall = await ethers.deployContract("X402PaymentFirewall", [engine.target]);
  await engine.setEnforcer(firewall.target, true);
  await engine.setGlobalMaxPayment(cro("100"));
  await engine.setGlobalDailyLimit(cro("250"));
  await firewall.addAgent(agent.address);
  const pay = (amount: string, to: string = shop.address) => firewall.connect(payer).executePayment(to, { value: cro(amount) });
  const simulate = (amount: string, to: string = shop.address) => firewall.simulatePayment(payer.address, to, cro(amount));
  async function register(amount = "50", validFor = 3600) {
    const hash = await firewall.connect(payer).registerIntent.staticCall(shop.address, cro(amount), validFor);
    await firewall.connect(payer).registerIntent(shop.address, cro(amount), validFor);
    return hash;
  }
  return { owner, agent, payer, shop, other, engine, firewall, pay, simulate, register };
}

describe("direct payments", () => {
  it("forwards an allowed payment and keeps nothing", async () => {
    const { firewall, payer, shop, pay } = await loadFixture(deploy);
    await expect(pay("40")).to.changeEtherBalances([payer, shop, firewall], [cro("-40"), cro("40"), 0]);
    const stats = await firewall.getStats();
    expect(stats[3]).to.equal(1);
    expect(stats[5]).to.equal(cro("40"));
  });

  it("logs PaymentExecuted", async () => {
    const { firewall, payer, shop, pay } = await loadFixture(deploy);
    await expect(pay("1")).to.emit(firewall, "PaymentExecuted").withArgs(ethers.ZeroHash, payer.address, shop.address, cro("1"), await time.latest().then((t) => t + 1));
  });

  it("allows exactly the max and refuses one wei more", async () => {
    const { firewall, payer, shop, pay } = await loadFixture(deploy);
    await pay("100");
    await expect(firewall.connect(payer).executePayment(shop.address, { value: cro("100") + 1n })).to.be.revertedWith("X402Firewall: Amount exceeds maximum");
  });

  it("refuses a zero amount and the zero address", async () => {
    const { pay } = await loadFixture(deploy);
    await expect(pay("0")).to.be.revertedWith("X402Firewall: Zero amount");
    await expect(pay("1", ethers.ZeroAddress)).to.be.revertedWith("X402Firewall: Invalid recipient");
  });

  it("refuses plain transfers to the contract", async () => {
    const { firewall, payer } = await loadFixture(deploy);
    await expect(payer.sendTransaction({ to: firewall.target, value: 1 })).to.be.reverted;
  });

  it("reverts when the recipient cannot receive, and does not count it", async () => {
    const { engine, payer, pay } = await loadFixture(deploy);
    await expect(pay("1", engine.target as string)).to.be.revertedWith("X402Firewall: transfer failed");
    expect(await engine.getDailySpent(payer.address)).to.equal(0);
  });

  it("stops a recipient that pays again while being paid", async () => {
    const { firewall, pay } = await loadFixture(deploy);
    const attacker = await ethers.deployContract("Reentrant", [firewall.target], { value: 10 });
    await expect(pay("1", attacker.target as string)).to.be.revertedWith("X402Firewall: transfer failed");
  });
});

describe("tryPayment", () => {
  it("refunds a refused payment and records it on-chain", async () => {
    const { firewall, payer, shop } = await loadFixture(deploy);
    const call = () => firewall.connect(payer).tryPayment(shop.address, { value: cro("101") });
    await expect(call()).to.changeEtherBalances([payer, shop, firewall], [0, 0, 0]);
    await expect(call()).to.emit(firewall, "PaymentBlocked").withArgs(ethers.ZeroHash, payer.address, shop.address, cro("101"), "Amount exceeds maximum");
    expect((await firewall.getStats())[4]).to.equal(2);
  });

  it("pays when the rules allow it", async () => {
    const { firewall, payer, shop } = await loadFixture(deploy);
    await expect(firewall.connect(payer).tryPayment(shop.address, { value: cro("5") })).to.changeEtherBalance(shop, cro("5"));
    expect(await firewall.totalBlocked()).to.equal(0);
  });
});

describe("policy rules", () => {
  it("adds up the day and resets after 24 hours", async () => {
    const { engine, payer, pay } = await loadFixture(deploy);
    await pay("100");
    await pay("100");
    await expect(pay("51")).to.be.revertedWith("X402Firewall: Daily limit exceeded");
    await pay("50");
    expect(await engine.getDailyRemaining(payer.address)).to.equal(0);
    await time.increase(DAY);
    await pay("100");
    expect(await engine.getDailySpent(payer.address)).to.equal(cro("100"));
  });

  it("counts spending made while there was no cap", async () => {
    const { engine, pay } = await loadFixture(deploy);
    await engine.setGlobalDailyLimit(0);
    await pay("100");
    await engine.setGlobalDailyLimit(cro("120"));
    await expect(pay("21")).to.be.revertedWith("X402Firewall: Daily limit exceeded");
  });

  it("does not let a stranger use up someone's daily cap", async () => {
    const { engine, payer, shop, other, owner } = await loadFixture(deploy);
    for (const who of [other, owner]) {
      await expect(engine.connect(who).evaluate(payer.address, shop.address, cro("100"))).to.be.revertedWith("X402Policy: not enforcer");
    }
    expect(await engine.getDailyRemaining(payer.address)).to.equal(cro("250"));
  });

  const cases: [string, string, (c: Awaited<ReturnType<typeof deploy>>) => Promise<unknown>][] = [
    ["a blocked sender", "Sender is blocked", (c) => c.engine.blockSender(c.payer.address, true)],
    ["a blacklisted recipient", "Recipient is blacklisted", (c) => c.engine.blacklistRecipient(c.shop.address, true)],
    ["a recipient missing from the whitelist", "Recipient not whitelisted", (c) => c.engine.setGlobalWhitelistEnabled(true)],
    ["a sender's own max", "Amount exceeds maximum", (c) => c.engine.setSenderMaxPayment(c.payer.address, cro("9"))],
    ["a recipient cap", "Amount exceeds recipient limit", (c) => c.engine.setSenderRecipientMax(c.payer.address, c.shop.address, cro("9"))],
    ["a sender's own daily cap", "Daily limit exceeded", (c) => c.engine.setSenderDailyLimit(c.payer.address, cro("9"))],
    ["a recipient missing from the sender's allowlist", "Recipient not allowed for sender", (c) => c.engine.setSenderAllowlistEnabled(c.payer.address, true)],
    ["a pause", "Firewall paused", (c) => c.firewall.pause()],
    ["the intent threshold", "Approved intent required", (c) => c.firewall.setIntentThreshold(cro("9"))],
    ["the rate limit", "Rate limited", async (c) => { await c.pay("1"); await c.firewall.setMinPaymentInterval(60); }],
  ];
  for (const [name, reason, setup] of cases) {
    it(`${name} stops the payment, and the simulation gives the same reason`, async () => {
      const c = await loadFixture(deploy);
      await setup(c);
      expect(await c.simulate("10")).to.deep.equal([false, reason]);
      await expect(c.pay("10")).to.be.revertedWith(`X402Firewall: ${reason}`);
    });
  }

  it("lets listed recipients through both lists, and ends a rate limit on time", async () => {
    const { engine, firewall, payer, shop, pay } = await loadFixture(deploy);
    await engine.setGlobalWhitelistEnabled(true);
    await engine.whitelistRecipient(shop.address, true);
    await engine.setSenderAllowlistEnabled(payer.address, true);
    await engine.setSenderRecipientAllowed(payer.address, shop.address, true);
    await firewall.setMinPaymentInterval(60);
    await pay("1");
    await time.increase(60);
    await pay("1");
  });

  it("simulation and enforcement agree over 300 random payments", async () => {
    const { engine, firewall, payer, shop, other } = await loadFixture(deploy);
    let seed = 402;
    const rand = (n: number) => {
      seed = (seed + 0x6d2b79f5) | 0;
      let x = Math.imul(seed ^ (seed >>> 15), 1 | seed);
      x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x;
      return ((x ^ (x >>> 14)) >>> 0) % n;
    };
    let spent = 0n, start = 0, paid = 0, refused = 0;
    for (let i = 0; i < 300; i++) {
      if (rand(6) === 0) await engine.blacklistRecipient(other.address, rand(2) === 0);
      if (rand(8) === 0) await engine.setSenderMaxPayment(payer.address, BigInt(rand(90)) * cro("1"));
      if (rand(5) === 0) await time.increase(rand(DAY) + 1);
      const to = rand(2) ? shop : other;
      const amount = BigInt(rand(130) + 1) * cro("1");
      const [allowed] = await firewall.simulatePayment(payer.address, to.address, amount);
      const tx = firewall.connect(payer).executePayment(to.address, { value: amount });
      if (allowed) {
        await tx;
        const now = await time.latest();
        if (now >= start + DAY) { start = now; spent = 0n; }
        spent += amount;
        paid++;
        expect(spent).to.be.at.most(cro("250"));
        expect(await engine.getDailySpent(payer.address)).to.equal(spent);
      } else {
        await expect(tx).to.be.reverted;
        refused++;
      }
      expect(await ethers.provider.getBalance(firewall.target)).to.equal(0);
    }
    expect(paid).to.be.greaterThan(30);
    expect(refused).to.be.greaterThan(30);
  });
});

describe("intents", () => {
  it("pays only after approval, and only once", async () => {
    const { firewall, agent, payer, shop, register } = await loadFixture(deploy);
    const hash = await register();
    const execute = () => firewall.connect(payer).executeIntent(hash, { value: cro("50") });
    await expect(execute()).to.be.revertedWith("X402Firewall: not approved");
    await firewall.connect(agent).approveIntent(hash, 15, "Known shop");
    await expect(execute()).to.changeEtherBalance(shop, cro("50"));
    await expect(execute()).to.be.revertedWith("X402Firewall: not approved");
    const intent = await firewall.getIntent(hash);
    expect([intent.status, intent.riskScore, intent.reason]).to.deep.equal([3n, 15n, "Known shop"]);
  });

  it("passes the intent threshold but not the policy rules", async () => {
    const { engine, firewall, agent, payer, shop, register } = await loadFixture(deploy);
    await firewall.setIntentThreshold(cro("10"));
    const ok = await register();
    const late = await register();
    for (const h of [ok, late]) await firewall.connect(agent).approveIntent(h, 1, "");
    await expect(firewall.connect(payer).executeIntent(ok, { value: cro("50") })).to.changeEtherBalance(shop, cro("50"));
    await engine.blacklistRecipient(shop.address, true);
    await expect(firewall.connect(payer).executeIntent(late, { value: cro("50") })).to.be.revertedWith("X402Firewall: Recipient is blacklisted");
  });

  it("checks the sender, the amount and that it exists", async () => {
    const { firewall, agent, payer, other, register } = await loadFixture(deploy);
    const hash = await register();
    await firewall.connect(agent).approveIntent(hash, 1, "");
    await expect(firewall.connect(other).executeIntent(hash, { value: cro("50") })).to.be.revertedWith("X402Firewall: not intent sender");
    await expect(firewall.connect(payer).executeIntent(hash, { value: cro("49") })).to.be.revertedWith("X402Firewall: wrong amount");
    await expect(firewall.connect(payer).executeIntent(ethers.ZeroHash)).to.be.revertedWith("X402Firewall: intent not found");
  });

  it("expires", async () => {
    const { firewall, agent, payer, register } = await loadFixture(deploy);
    const [approved, pending] = [await register(), await register()];
    await firewall.connect(agent).approveIntent(approved, 1, "");
    await time.increase(3600);
    expect((await firewall.getIntent(approved)).status).to.equal(4);
    await expect(firewall.connect(payer).executeIntent(approved, { value: cro("50") })).to.be.revertedWith("X402Firewall: expired");
    await expect(firewall.connect(agent).approveIntent(pending, 1, "")).to.be.revertedWith("X402Firewall: expired");
  });

  it("can be cancelled by its sender, or have its approval withdrawn by an agent", async () => {
    const { firewall, agent, payer, other, register } = await loadFixture(deploy);
    const [a, b] = [await register(), await register()];
    for (const h of [a, b]) await firewall.connect(agent).approveIntent(h, 1, "");
    await expect(firewall.connect(other).cancelIntent(a)).to.be.revertedWith("X402Firewall: not intent sender");
    await firewall.connect(payer).cancelIntent(a);
    await firewall.connect(agent).rejectIntent(b, 90, "Changed our mind");
    for (const h of [a, b]) await expect(firewall.connect(payer).executeIntent(h, { value: cro("50") })).to.be.revertedWith("X402Firewall: not approved");
    await expect(firewall.connect(agent).rejectIntent(a, 90, "")).to.be.revertedWith("X402Firewall: not open");
  });

  it("gives identical intents different hashes and lists them", async () => {
    const { firewall, payer, register } = await loadFixture(deploy);
    const [a, b] = [await register(), await register()];
    expect(a).to.not.equal(b);
    expect(await firewall.getSenderIntents(payer.address)).to.deep.equal([a, b]);
  });

  it("refuses bad validity and risk scores", async () => {
    const { firewall, agent, payer, shop, register } = await loadFixture(deploy);
    for (const v of [0, 7 * DAY + 1]) await expect(firewall.connect(payer).registerIntent(shop.address, 1, v)).to.be.revertedWith("X402Firewall: invalid validity");
    await expect(firewall.connect(agent).approveIntent(await register(), 101, "")).to.be.revertedWith("X402Firewall: invalid risk score");
  });
});

describe("permissions", () => {
  it("keeps every owner function owner-only", async () => {
    const { engine, firewall, other } = await loadFixture(deploy);
    for (const contract of [engine, firewall]) {
      const c = contract.connect(other) as any;
      const names = contract.interface.fragments
        .filter((f: any) => f.type === "function" && f.stateMutability === "nonpayable")
        .map((f: any) => f)
        .filter((f: any) => !["evaluate", "acceptOwnership", "registerIntent", "approveIntent", "rejectIntent", "cancelIntent"].includes(f.name));
      expect(names.length).to.be.greaterThan(5);
      for (const f of names) {
        const args = f.inputs.map((i: any) => (i.type === "address" ? other.address : i.type === "bool" ? true : 1));
        await expect(c[f.name](...args), f.name).to.be.revertedWith("X402: not owner");
      }
    }
  });

  it("lets only agents decide, and removal works", async () => {
    const { firewall, agent, payer, register } = await loadFixture(deploy);
    const hash = await register();
    await expect(firewall.connect(payer).approveIntent(hash, 1, "")).to.be.revertedWith("X402Firewall: not agent");
    await firewall.removeAgent(agent.address);
    await expect(firewall.connect(agent).approveIntent(hash, 1, "")).to.be.revertedWith("X402Firewall: not agent");
  });

  it("moves ownership only when accepted", async () => {
    const { engine, owner, other, payer } = await loadFixture(deploy);
    await engine.transferOwnership(other.address);
    expect(await engine.owner()).to.equal(owner.address);
    await expect(engine.connect(payer).acceptOwnership()).to.be.revertedWith("X402: not pending owner");
    await engine.connect(other).acceptOwnership();
    expect(await engine.owner()).to.equal(other.address);
  });

  it("refuses a policy engine with no code", async () => {
    const { other } = await loadFixture(deploy);
    await expect(ethers.deployContract("X402PaymentFirewall", [other.address])).to.be.revertedWith("X402Firewall: invalid policy engine");
  });
});
