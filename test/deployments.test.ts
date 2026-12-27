import { expect } from "chai";
import { readFileSync } from "fs";
import deployed from "../deployments/cronos-testnet.json";
import { DEPLOYED_CONTRACTS } from "@venkat5599/x402-firewall-sdk";

it("the SDK and the dashboard point at the recorded deployment", () => {
  const { firewall, policyEngine, version } = deployed;
  expect(DEPLOYED_CONTRACTS.testnet).to.deep.equal({ firewall, policyEngine, version });
  const hook = readFileSync("frontend/src/hooks/useContracts.ts", "utf8");
  expect(hook).to.include(firewall).and.include(policyEngine);
});
