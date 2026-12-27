import { defineConfig, devices } from '@playwright/test';

export default defineConfig({
  testDir: 'e2e',
  workers: 1,
  timeout: 60_000,
  expect: { timeout: 15_000 },
  retries: process.env.CI ? 1 : 0,
  use: { baseURL: 'http://127.0.0.1:5190', trace: 'retain-on-failure' },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: [
    { command: 'npx hardhat node --port 8546', cwd: '..', env: { HARDHAT_CHAIN_ID: '338' }, port: 8546, reuseExistingServer: false },
    {
      command: 'npx vite --port 5190 --strictPort --host 127.0.0.1',
      port: 5190,
      reuseExistingServer: false,
      // the first two contracts a fresh local chain's first account deploys always land here
      env: { VITE_RPC_URL: 'http://127.0.0.1:8546', VITE_POLICY_ENGINE_ADDRESS: '0x5FbDB2315678afecb367f032d93F642f64180aa3', VITE_FIREWALL_ADDRESS: '0xe7f1725E7734CE288F8367e1Bb143E90bb3F0512', VITE_CONTRACT_VERSION: '2' },
    },
  ],
});
