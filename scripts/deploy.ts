import { mkdirSync, writeFileSync } from "fs";
import { ethers, network, run } from "hardhat";

/** Deploys both contracts, connects them, sets the limits, reads everything back and records the addresses. */
async function main() {
  const [deployer] = await ethers.getSigners();
  if (!deployer) throw new Error("Set PRIVATE_KEY in .env to a funded account");
  const { MAX_PAYMENT_CRO = "10000", DAILY_LIMIT_CRO = "50000", INTENT_THRESHOLD_CRO = "0", AGENT_ADDRESS, CRONOSCAN_API_KEY } = process.env;
  console.log(`${network.name}: ${deployer.address}, ${ethers.formatEther(await ethers.provider.getBalance(deployer.address))} CRO`);

  const engine = await ethers.deployContract("X402PolicyEngine");
  await engine.waitForDeployment();
  const firewall = await ethers.deployContract("X402PaymentFirewall", [engine.target]);
  await firewall.waitForDeployment();

  const [max, daily, threshold] = [MAX_PAYMENT_CRO, DAILY_LIMIT_CRO, INTENT_THRESHOLD_CRO].map((v) => ethers.parseEther(v));
  await (await engine.setGlobalMaxPayment(max)).wait();
  await (await engine.setGlobalDailyLimit(daily)).wait();
  if (threshold > 0n) await (await firewall.setIntentThreshold(threshold)).wait();
  if (AGENT_ADDRESS) await (await firewall.addAgent(AGENT_ADDRESS)).wait();
  // last, so nothing can be paid before the limits are in place
  await (await engine.setEnforcer(firewall.target, true)).wait();

  const ok = (await engine.enforcers(firewall.target)) && (await firewall.policyEngine()) === engine.target
    && (await engine.globalMaxPayment()) === max && (await engine.globalDailyLimit()) === daily && (await firewall.intentThreshold()) === threshold
    && (!AGENT_ADDRESS || (await firewall.authorizedAgents(AGENT_ADDRESS)));
  if (!ok) throw new Error("The deployed contracts do not read back as configured");

  const receipt = await firewall.deploymentTransaction()!.wait();
  const record = { version: 2, chainId: network.config.chainId, firewall: firewall.target, policyEngine: engine.target, deployer: deployer.address, block: receipt!.blockNumber };
  mkdirSync("deployments", { recursive: true });
  writeFileSync(`deployments/${network.name}.json`, JSON.stringify(record, null, 2) + "\n");
  console.log(record);

  if (CRONOSCAN_API_KEY && network.config.chainId !== 31337) {
    await run("verify:verify", { address: engine.target }).catch((e) => console.warn("Verification failed:", e.message));
    await run("verify:verify", { address: firewall.target, constructorArguments: [engine.target] }).catch((e) => console.warn("Verification failed:", e.message));
  }
  if (network.name === "cronos-testnet") console.log("Now put these addresses in sdk/index.ts and frontend/src/hooks/useContracts.ts. npm test fails until they match.");
}

main().catch((error) => { console.error(error); process.exitCode = 1; });
