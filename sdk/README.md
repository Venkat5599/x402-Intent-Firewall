# @venkat5599/x402-firewall-sdk

On-chain spending limits for agents that pay in CRO on Cronos.

> This describes 2.0. `npm view @venkat5599/x402-firewall-sdk version` shows what is published.

```bash
npm install @venkat5599/x402-firewall-sdk ethers
```

```ts
import { JsonRpcProvider, Wallet } from 'ethers';
import { X402Firewall } from '@venkat5599/x402-firewall-sdk';

const provider = new JsonRpcProvider('https://evm-t3.cronos.org');
const firewall = new X402Firewall(new Wallet(process.env.PRIVATE_KEY!, provider));

const result = await firewall.pay('0xRecipient', '0.5');
if (result.success) console.log(result.txHash);
else console.log(result.code, result.reason); // EXCEEDS_MAX  Amount exceeds maximum
```

Amounts are strings in CRO. Without a key, use `X402Firewall.readOnly()`.

## Paying

| Method | On refusal |
|---|---|
| `pay(recipient, amount)` | Normally caught before sending, so it costs no gas |
| `tryPay(recipient, amount)` | Sent, refunded and recorded on-chain as `PaymentBlocked` |
| `simulate(sender, recipient, amount)` | Returns `{ allowed, reason }` for free |
| `estimatePaymentCost(recipient, amount)` | Throws |

## Intents

```ts
const { hash } = await firewall.registerIntent('0xRecipient', '500', 3600);
await agentFirewall.approveIntent(hash, 15, 'Known supplier'); // an agent's signer
await firewall.executeIntent(hash);
```

Also `rejectIntent`, `cancelIntent`, `getIntent` and `getSenderIntents`.

## Events

```ts
const stop = firewall.onPaymentExecuted((e) => console.log(e.amount, e.recipient));
stop();
```

Also `onPaymentBlocked` (from `tryPay` only: a reverted payment leaves no event), `onIntentRegistered`, `onIntentApproved` and `onIntentRejected`.

## Other entry points

| Import | Contents |
|---|---|
| `/http` | `requirePayment` and `payingFetch`, for [paid HTTP endpoints](https://github.com/Venkat5599/x402-Intent-Firewall/blob/main/docs/PAID_HTTP.md) |
| `/hooks` | React: `useFirewall`, `usePayment`, `useFirewallStats`, `usePolicyState`, `useDailyRemaining` |
| `/batch` | `batchPay`, `batchRegisterIntents`, `batchSimulate` |
| `/errors` | `FirewallError`, `parseFirewallError` |

## Command line

```bash
npx x402-firewall simulate <sender> <recipient> 15000
npx x402-firewall help
```

## Contracts

`DEPLOYED_CONTRACTS` holds the recorded testnet deployment. To use your own, pass `firewallAddress` and `policyEngineAddress`. SDK 2.0 needs the version 2 contracts: 1.x used an earlier deployment without `tryPayment`, `cancelIntent` or an intent threshold.

MIT
