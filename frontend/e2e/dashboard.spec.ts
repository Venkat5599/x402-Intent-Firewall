import { execSync } from 'node:child_process';
import { expect, test, type Page } from '@playwright/test';

const RPC = 'http://127.0.0.1:8546';
// the local chain's well-known unlocked accounts
const OWNER = '0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266';
const PAYER = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8';
const SHOP = '0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC';

test.describe.configure({ mode: 'serial' });

test.beforeAll(() => {
  execSync('npx hardhat run scripts/deploy.ts --network localhost', { cwd: '..', env: { ...process.env, LOCAL_RPC: RPC, MAX_PAYMENT_CRO: '100', DAILY_LIMIT_CRO: '250' } });
});

/** A wallet that signs with one unlocked account. Set window.refuse to decline the next transaction. */
async function connect(page: Page, account: string, path = '/app') {
  await page.addInitScript(({ account, rpc }) => {
    (window as any).ethereum = {
      isMetaMask: true, on() {}, removeListener() {},
      async request({ method, params }: { method: string; params?: any[] }) {
        if (method === 'eth_requestAccounts' || method === 'eth_accounts') return [account];
        if (method === 'eth_sendTransaction' && (window as any).refuse) throw { code: 4001, message: 'User rejected the request.' };
        const r = await (await fetch(rpc, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params: params ?? [] }) })).json();
        if (r.error) throw r.error;
        return r.result;
      },
    };
  }, { account, rpc: RPC });
  await page.goto(path);
  await page.locator('.d-top').getByRole('button', { name: 'Connect wallet' }).click();
  await expect(page.locator('.d-who')).toBeVisible();
}

test('the landing page reads the contracts and links to the dashboard', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('/');
  await expect(page.locator('.h-table')).toContainText('100 CRO');
  await page.getByRole('link', { name: 'Open the firewall' }).first().click();
  await expect(page.getByRole('heading', { name: 'Send a payment' })).toBeVisible();
  expect(errors).toEqual([]);
});

test('checks a payment without a wallet', async ({ page }) => {
  await page.goto('/app');
  await expect(page.locator('.d-answer h2')).toHaveText('This would be stopped');
  await page.getByLabel('Amount', { exact: false }).first().fill('5');
  await expect(page.locator('.d-answer h2')).toHaveText('This would go through');
});

test('pays, reports a refusal and a cancel, and lists all three', async ({ page }) => {
  await connect(page, PAYER);
  const [to, amount] = [page.locator('.d-pay input').nth(0), page.locator('.d-pay input').nth(1)];
  await to.fill(SHOP);
  await amount.fill('5');
  await page.getByRole('button', { name: 'Send 5 CRO' }).click();
  await expect(page.locator('.d-result')).toContainText('Payment sent');
  await expect(page.locator('.d-stats')).toContainText('5 CRO');

  await amount.fill('101');
  await page.getByRole('button', { name: 'Send anyway' }).click();
  await expect(page.locator('.d-result')).toContainText('Amount exceeds maximum');

  await page.evaluate(() => { (window as any).refuse = true; });
  await amount.fill('6');
  await page.getByRole('button', { name: 'Send 6 CRO' }).click();
  await expect(page.locator('.d-result')).toContainText('Nothing was sent');

  await page.getByRole('link', { name: 'Activity' }).click();
  await expect(page.locator('.d-table tbody tr')).toHaveCount(3);
});

test('an intent is registered, approved by an agent, then paid', async ({ browser }) => {
  const payer = await (await browser.newContext()).newPage();
  await connect(payer, PAYER, '/app#intents');
  await payer.getByRole('textbox', { name: 'Recipient' }).fill(SHOP);
  await payer.getByLabel('Amount in CRO').fill('20');
  await payer.getByRole('button', { name: 'Register' }).click();
  const row = payer.locator('.d-table tbody tr').first();
  await expect(row).toContainText('Waiting for review');
  await expect(payer.getByText('Review an intent')).toHaveCount(0);
  const hash = (await row.getAttribute('data-hash'))!;

  const agent = await (await browser.newContext()).newPage();
  await connect(agent, OWNER, '/app#intents');
  await agent.getByLabel('Intent hash').fill(hash);
  await expect(agent.locator('.d-found')).toContainText('20 CRO');
  await agent.getByLabel('Reason').fill('Known shop');
  await agent.getByRole('button', { name: 'Approve' }).click();
  await expect(agent.getByText('Approved.', { exact: true })).toBeVisible();

  await payer.reload();
  await payer.locator('.d-top').getByRole('button', { name: 'Connect wallet' }).click();
  await expect(row).toContainText('Known shop');
  await row.getByRole('button', { name: 'Pay' }).click();
  await expect(row).toContainText('Paid');

  await payer.getByRole('textbox', { name: 'Recipient' }).fill(SHOP);
  await payer.getByLabel('Amount in CRO').fill('1');
  await payer.getByRole('button', { name: 'Register' }).click();
  await expect(payer.locator('.d-table tbody tr')).toHaveCount(2);
  if (process.env.SHOTS) await payer.screenshot({ path: `${process.env.SHOTS}/v2-intents.png` });
  await row.getByRole('button', { name: 'Cancel' }).click();
  await expect(row).toContainText('Cancelled');
});

test('the owner changes a limit and pauses; others see no controls', async ({ browser }) => {
  const other = await (await browser.newContext()).newPage();
  await connect(other, PAYER, '/app#policies');
  await expect(other.getByRole('heading', { name: 'Contracts' })).toBeVisible();
  await expect(other.getByText('Owner controls')).toHaveCount(0);

  const owner = await (await browser.newContext()).newPage();
  await connect(owner, OWNER, '/app#policies');
  await owner.getByLabel('Max per payment, CRO').fill('42');
  await owner.getByRole('button', { name: 'Set' }).first().click();
  await expect(owner.locator('.d-limits')).toContainText('42 CRO');
  if (process.env.SHOTS) await owner.screenshot({ path: `${process.env.SHOTS}/v2-owner.png`, fullPage: true });
  await owner.getByRole('button', { name: 'Pause all payments' }).click();
  await expect(owner.locator('.d-limits')).toContainText('Paused');
  await other.goto('/app#pay');
  await other.reload();
  await expect(other.locator('.d-answer')).toContainText('Firewall paused');
  await owner.getByRole('button', { name: 'Resume payments' }).click();
  await expect(owner.locator('.d-limits')).toContainText('Not paused');
});

test('no page scrolls sideways on a phone', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await connect(page, OWNER);
  for (const path of ['#pay', '#intents', '#policies', '#activity']) {
    await page.evaluate((h) => { location.hash = h; }, path);
    await page.waitForTimeout(500);
    if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/v2-phone-${path.slice(1)}.png`, fullPage: true });
    expect(await page.evaluate(() => document.documentElement.scrollWidth), path).toBeLessThanOrEqual(390);
  }
});
