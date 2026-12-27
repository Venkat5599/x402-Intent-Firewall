<div align="center">

# x402 Payment Firewall

### An agent can be talked into anything. The contract holding its spending limit can't.

[![CI](https://github.com/Venkat5599/x402-Intent-Firewall/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/Venkat5599/x402-Intent-Firewall/actions/workflows/ci.yml)
![Tests](https://img.shields.io/badge/tests-57%20passing-2ecc71)
[![npm](https://img.shields.io/npm/v/@venkat5599/x402-firewall-sdk.svg)](https://www.npmjs.com/package/@venkat5599/x402-firewall-sdk)
[![Network](https://img.shields.io/badge/network-Cronos%20testnet-0270c0)](https://explorer.cronos.com/testnet/address/0xc0EaD0971Df17641a533650aae301Cc8b78A05A2)
[![License: MIT](https://img.shields.io/badge/license-MIT-yellow)](LICENSE)
![Stack](https://img.shields.io/badge/Solidity%20·%20TypeScript%20·%20React-14151a)

x402 Payment Firewall sits between an agent and its money. Every payment sent through it is checked by a contract on Cronos **before any CRO moves**: a maximum per payment, a daily cap, blocked and allowed addresses, a rate limit and a pause switch. A payment that breaks a rule doesn't go through, whatever the agent was told.

**[ Open the app ↗ ](https://x402-intent-firewall.vercel.app)** · **[ Try a payment ↗ ](https://x402-intent-firewall.vercel.app/app)** · **[ See it in one command ↓ ](#-see-it-in-one-command)** · **[ Run it locally ↓ ](#run-it-locally)** · **[ Architecture ↓ ](#architecture)**

</div>

```
REQUESTED  ≠  ALLOWED  ≠  PAID
```

![The dashboard stopping a 15,000 CRO payment](frontend/public/home/app.webp)

## Live status

| Surface | Status | Where to check |
|---|---|---|
| App and dashboard | Live | [x402-intent-firewall.vercel.app](https://x402-intent-firewall.vercel.app) |
| Contracts on Cronos testnet | Live, version 2 | [Firewall](https://explorer.cronos.com/testnet/address/0xc0EaD0971Df17641a533650aae301Cc8b78A05A2) · [Policy engine](https://explorer.cronos.com/testnet/address/0x2E291aa76297929652eE2B621b8EC8F9c39593e7) |
| Review agent | Live, deciding intents | [Its decisions on testnet](docs/EVIDENCE.md) |
| SDK 2.0 | In this repo, not published yet | [`sdk/`](sdk) · [changelog](sdk/CHANGELOG.md) |
| Tests | 57 passing, on every push | [CI runs](https://github.com/Venkat5599/x402-Intent-Firewall/actions) |
| Mainnet, audit | Neither yet | [Security](docs/SECURITY.md) |

## The 20-second pitch

Give an agent a wallet and a prompt, and the only thing between a bad instruction and an empty balance is the agent's own judgement. Limits in the prompt can be argued with. Limits in the agent's code disappear with the next bug.

This puts them in a contract. The agent asks, the contract answers, and "no" comes with a reason: `Amount exceeds maximum`. Only the owner's key can change the rules, and the agent never has that key.

```
agent ── executePayment ──> X402PaymentFirewall ── evaluate ──> X402PolicyEngine
                                   |                                  |
                                   | <────── allowed, or a reason ────┘
                                   |
                                   +── allowed ──> CRO goes to the recipient
                                   +── refused ──> the transaction reverts
```

---

## Table of contents

- [See it in one command](#-see-it-in-one-command)
- [Screenshots](#screenshots)
- [The problem](#the-problem)
- [How it works](#how-it-works)
  - [1 · Pay](#1--pay)
  - [2 · Get refused, on the record](#2--get-refused-on-the-record)
  - [3 · Ask first for the big ones](#3--ask-first-for-the-big-ones)
  - [4 · Pay for an API call](#4--pay-for-an-api-call)
- [Architecture](#architecture)
  - [Component by component](#component-by-component)
  - [API surface](#api-surface)
- [Every rule, and where it is enforced](#every-rule-and-where-it-is-enforced)
- [Attack to test](#attack-to-test)
- [Engineering decisions and the hard problems](#engineering-decisions-and-the-hard-problems)
- [What's real and what's pending](#whats-real-and-whats-pending)
- [Tests](#tests)
- [Run it locally](#run-it-locally)
- [Configuration](#configuration)
- [Deploy](#deploy)
- [Project layout](#project-layout)
- [Tech stack](#tech-stack)
- [Limitations](#limitations)
- [License](#license)

---

## ▶ See it in one command

This asks the live testnet contract about a 15,000 CRO payment. You don't need a key or any CRO.

```bash
git clone https://github.com/Venkat5599/x402-Intent-Firewall.git && cd x402-Intent-Firewall
npm install && npm run build
S=0x71C7656EC7ab88b098defB751B7401B5f6d8976F
node sdk/dist/cli.js simulate $S $S 15000
```

```text
allowed            false
reason             Amount exceeds maximum
```

The same question about 100 CRO, and the limits behind both answers:

```text
$ node sdk/dist/cli.js simulate $S $S 100
allowed            true
reason             Policy checks passed

$ node sdk/dist/cli.js policy
maxPayment         10000.0
dailyLimit         50000.0
whitelistEnabled   false
```

## Screenshots

| Intents: one paid, one waiting | Owner controls |
|---|---|
| ![A 20 CRO intent paid after review, and a 1 CRO intent waiting](docs/media/intents.webp) | ![Owner controls for limits, lists and pausing](docs/media/owner-controls.webp) |
| The 20 CRO intent was approved with risk 20 and the reason "Known shop", then paid. | Shown only to the owner's wallet. The contract enforces that too. |

Both were taken during the browser tests, which run the same contracts on a local chain. The picture at the top is the app reading the live testnet contracts.

## The problem

Agents already pay for API calls, data and each other's work. The usual setup is a private key in an environment variable and a sentence in the prompt asking the agent to be careful.

| Where the limit lives | What gets past it |
|---|---|
| In the prompt | A persuasive message |
| In the agent's code | A bug, or a second copy of the agent |
| In a server you run | The server being down, or skipped |
| In a contract | Changing it takes the owner's key |

A contract limit only binds payments that go through the contract. If the agent's wallet also holds a large balance, it can spend that directly. Keep that balance small and top it up. [Security](docs/SECURITY.md) covers this and what else the firewall doesn't do.

## How it works

### 1 · Pay

```ts
import { X402Firewall } from '@venkat5599/x402-firewall-sdk';

const firewall = new X402Firewall(signer);
const result = await firewall.pay('0xRecipient', '0.5');
if (!result.success) console.log(result.code, result.reason); // EXCEEDS_MAX  Amount exceeds maximum
```

The SDK estimates gas first, so a refusal is normally caught before anything is sent and costs nothing.

### 2 · Get refused, on the record

A reverted transaction undoes its own events, so `executePayment` can't log a refusal. `tryPayment` can: it returns the money, emits `PaymentBlocked` with the reason and adds to a counter.

```ts
await firewall.tryPay('0xRecipient', '15000'); // refunded, and recorded on-chain
```

### 3 · Ask first for the big ones

Above `intentThreshold`, a direct payment is refused. The agent registers an intent, a reviewer approves or rejects it, and only then can it be paid. The rules are checked again at that moment, so an approval never overrides a limit.

The backend can do the reviewing. It scores each intent from facts on the chain: whether the recipient is new, whether it has ever sent a transaction, how the amount compares with the sender's usual one, and how much of today's cap it would use. Clear cases are decided and the rest wait for a person. It's a [fixed list of points](docs/ARCHITECTURE.md#review-agent), not a model.

### 4 · Pay for an API call

A server can answer with `402 Payment Required` and a price. The agent pays through the firewall, so its limits cover what it buys online as well.

```ts
// server
app.get('/report', requirePayment({ provider, payTo, price: '0.1' }), handler);

// agent
const paidFetch = payingFetch(firewall, { maxAmount: '0.5' });
const response = await paidFetch('https://api.example.com/report');
```

The proof is the transaction hash plus the payer's signature over that exact request. A hash copied off the public chain is no use to anyone else, and each payment buys one response. Details in [Paid HTTP endpoints](docs/PAID_HTTP.md).

## Architecture

```mermaid
flowchart TB
  subgraph callers [Callers]
    direction LR
    A[Agent or app<br/>sdk/index.ts] ~~~ D[Dashboard<br/>frontend/] ~~~ H[Paid API client<br/>sdk/http.ts]
  end
  subgraph chain [Cronos]
    direction LR
    F[X402PaymentFirewall<br/>pause, rate limit, intents, transfer] --> E[X402PolicyEngine<br/>limits, lists, daily caps]
  end
  subgraph server [Backend]
    direction LR
    R[Review agent<br/>backend/src/agent.ts] ~~~ P[HTTP API<br/>backend/src/app.ts]
  end
  callers -->|payment or intent| chain
  server -->|approve, reject, read| chain
```

The contracts do all the enforcing. If the app, the backend and the SDK all went away, the limits would still hold. The order of the checks and the intent states are in [Architecture](docs/ARCHITECTURE.md).

### Component by component

| Component | What it does |
|---|---|
| `contracts/X402PaymentFirewall.sol` | Takes the CRO, asks the policy engine, forwards or refuses. Holds no balance between transactions |
| `contracts/X402PolicyEngine.sol` | Limits, lists and each sender's daily spending |
| `sdk/index.ts` | Payments, intents, events and owner calls |
| `sdk/http.ts` | Charging for a request, and paying for one |
| `sdk/cli.ts` | The same from a terminal |
| `backend/src/risk.ts` | Scores an intent from chain facts |
| `backend/src/agent.ts` | Finds new intents and decides the clear ones |
| `backend/src/app.ts` | HTTP API, rate limited per client |
| `frontend/src/App.tsx` | Dashboard: Pay, Intents, Policies, Activity |

### API surface

| Route | Returns |
|---|---|
| `GET /api/health` | Chain head, contract state, what the review agent has done |
| `GET /api/stats` | Contract totals |
| `GET /api/policy` | Limits in force |
| `POST /api/simulate` | `{ allowed, reason }` for `{ sender, recipient, amount }` |
| `GET /api/intents/:hash` | The intent, with an assessment while it waits |
| `GET /api/paid/address/:address` | What the chain says about an address. Costs `PRICE_CRO`; on when `PAY_TO` is set |

## Every rule, and where it is enforced

| Rule | Reason returned | Contract |
|---|---|---|
| Pause switch | `Firewall paused` | Firewall |
| Large payments need approval | `Approved intent required` | Firewall |
| Wait between payments | `Rate limited` | Firewall |
| Blocked sender | `Sender is blocked` | Policy engine |
| Blacklisted recipient | `Recipient is blacklisted` | Policy engine |
| Whitelist mode | `Recipient not whitelisted` | Policy engine |
| Max per payment, global or per sender | `Amount exceeds maximum` | Policy engine |
| Cap for one recipient | `Amount exceeds recipient limit` | Policy engine |
| Daily cap, global or per sender | `Daily limit exceeded` | Policy engine |
| Sender's own allowlist | `Recipient not allowed for sender` | Policy engine |

Each row has a test that checks the payment is refused and that the free simulation gives the same reason.

## Attack to test

| Someone tries to | The test that answers it |
|---|---|
| Use up another sender's daily cap | `does not let a stranger use up someone's daily cap` |
| Pay again from inside a payment | `stops a recipient that pays again while being paid` |
| Find a gap between simulation and payment | `simulation and enforcement agree over 300 random payments` |
| Pay an intent twice, or before approval | `pays only after approval, and only once` |
| Use an approval to get past a limit | `passes the intent threshold but not the policy rules` |
| Call an owner function | `keeps every owner function owner-only` |
| Reuse a paid request | `serves a payment once, even when the proof is sent many times at once` |
| Claim someone else's payment | `refuses someone else's transaction, another resource and garbage` |
| Overcharge an agent | `the client will not overpay, and the firewall's limit still applies` |
| Flood the API | `limits each client address` |

## Engineering decisions and the hard problems

**A revert erases its own evidence.** The first version counted blocked payments and then reverted, which undid the count. It read 0 however many payments were stopped. That's why `tryPayment` exists.

**The simulation has to be the same code.** The first version had two copies of the rules, and the simulated one skipped the rate limit and the allowlist. Now there is a single `_check` behind both, and a test throws 300 random payments at it to confirm they agree.

**Reading a limit and spending it are different permissions.** `evaluate` adds to the sender's daily total. In the first version anyone could call it with someone else's address until that sender was locked out for the day. Now only the firewall can.

**A transaction hash proves a payment, not who made it.** Hashes are public. For paid requests the payer also signs the hash together with the method and path.

**The node doesn't always say why.** When a sender can't cover the amount, Cronos answers "missing revert data" and the contract's reason is lost. The SDK then asks the simulation, so you still get `Amount exceeds maximum`.

**The public RPC drops large batches.** `ethers` groups parallel reads into one request, and past a certain size the response never came back. Every client here sends one call per request.

## What's real and what's pending

| Item | Status |
|---|---|
| Payment, refusal, reviewed intents and a paid HTTP request on testnet | Real. [Every transaction](docs/EVIDENCE.md) |
| Review agent deciding intents on testnet | Real |
| Dashboard reading live contracts | Real |
| Dashboard payments | Browser tests use a simulated wallet that sends real transactions to a local chain |
| Source verified on the explorer | Pending. The explorer has not indexed the new contracts yet |
| SDK 2.0 | In this repo. npm still has the older version |
| Security audit | Not done |
| Mainnet | Not deployed |

## Tests

| Suite | Tests |
|---|---|
| Contracts: payments and refusals | 9 |
| Contracts: policy rules | 15 |
| Contracts: intents | 7 |
| Contracts: permissions | 4 |
| SDK | 6 |
| Paid HTTP endpoint | 5 |
| Review agent | 2 |
| Backend API | 2 |
| Recorded addresses match the code | 1 |
| Dashboard, in a browser | 6 |
| **Total** | **57** |

```bash
npm test                                           # the first 51
cd frontend && npx playwright install chromium
npm test                                           # the 6 browser tests
```

## Run it locally

You need Node 22 or newer.

```bash
npm install && npm run build
npm --prefix frontend install
npm run dev:frontend        # http://localhost:5173
npm start -w backend        # http://localhost:3000/api/health
```

The dashboard opens on the live testnet contracts, and checking a payment needs no wallet. To send one, connect a wallet on Cronos testnet and get test CRO from the [faucet](https://faucet.cronos.com).

## Configuration

Copy `.env.example` to `.env`. Every variable has a comment there.

| Variable | Used for |
|---|---|
| `PRIVATE_KEY` | Deploying the contracts |
| `MAX_PAYMENT_CRO`, `DAILY_LIMIT_CRO`, `INTENT_THRESHOLD_CRO` | Limits set at deployment |
| `AGENT_PRIVATE_KEY` | Letting the backend decide intents. Without it the API is read-only |
| `APPROVE_BELOW`, `REJECT_FROM` | The scores it decides on its own |
| `REQUESTS_PER_MINUTE` | API limit per client address |
| `PAY_TO`, `PRICE_CRO` | The paid endpoint |
| `VITE_FIREWALL_ADDRESS`, `VITE_POLICY_ENGINE_ADDRESS` | Pointing a frontend build at another deployment |

## Deploy

**Contracts.** `npm run deploy:testnet` deploys both, sets the limits, connects them, reads everything back and writes `deployments/cronos-testnet.json`. Put the new addresses in `sdk/index.ts` and `frontend/src/hooks/useContracts.ts`; `npm test` fails until they match. Then `npx hardhat run scripts/live-check.ts --network cronos-testnet` uses the deployment for real, with the backend running.

**Backend.** `npm run bundle -w backend` builds one file. Copy it to `/opt/x402-firewall/server.cjs`, [`deploy/x402-firewall.service`](deploy/x402-firewall.service) to `/etc/systemd/system/`, and the backend variables to `/etc/x402-firewall.env` with mode 600. Run `systemctl enable --now x402-firewall`. It listens on localhost, so put a reverse proxy with HTTPS in front.

**Frontend.** Any static host works, as long as `/app` is served by `index.html`. `frontend/vercel.json` does that on Vercel.

## Project layout

```
contracts/     X402PaymentFirewall, X402PolicyEngine
sdk/           TypeScript SDK, React hooks, paid HTTP, CLI
backend/       review agent and HTTP API
frontend/      landing page at /, dashboard at /app, browser tests
test/          contract, SDK, agent and API tests
scripts/       contract deployment and the live check
deploy/        systemd unit for the backend
deployments/   recorded addresses
docs/          architecture, paid HTTP, security, testnet evidence
```

## Tech stack

Solidity 0.8.19 and Hardhat for the contracts. TypeScript and ethers 6 for the SDK, Express for the API, React and Vite for the app. Mocha and Playwright for tests.

## Limitations

- It handles native CRO only, with no ERC-20 payments.
- The paid HTTP flow uses its own scheme, so clients of the standard `exact` scheme can't pay it. See [Compatibility](docs/PAID_HTTP.md#compatibility).
- The dashboard's Activity page lists what you sent from the open tab, and clears on reload.
- The daily cap resets 24 hours after the first payment in a window, not at midnight.

## License

[MIT](LICENSE)
