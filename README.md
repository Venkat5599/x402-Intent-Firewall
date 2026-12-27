<div align="center">

# x402 Payment Firewall

**On-chain spending limits for agents that pay in CRO.**

Payments go through a contract that checks every rule before the money moves.

[![CI](https://github.com/Venkat5599/x402-Intent-Firewall/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/Venkat5599/x402-Intent-Firewall/actions/workflows/ci.yml)
[![npm](https://img.shields.io/npm/v/@venkat5599/x402-firewall-sdk.svg)](https://www.npmjs.com/package/@venkat5599/x402-firewall-sdk)
[![Network](https://img.shields.io/badge/network-Cronos_testnet-0270c0)](https://cronos.org/explorer/testnet3/address/0xC3C4E069B294C8ED3841c87d527c942F873CFAA9)
[![License](https://img.shields.io/badge/license-MIT-161616)](LICENSE)

[App](https://x402-intent-firewall.vercel.app) · [Architecture](docs/ARCHITECTURE.md) · [Paid HTTP endpoints](docs/PAID_HTTP.md) · [Security](docs/SECURITY.md)

</div>

![The dashboard stopping a 15,000 CRO payment](frontend/public/home/app.webp)

An agent that can pay can also be talked into paying. This firewall puts the limits in a contract the agent cannot edit: a maximum per payment, a daily cap, blocked and allowed addresses, a rate limit and a pause switch. A payment that breaks a rule does not go through.

It covers payments sent through it. An agent that also holds CRO in its own wallet can still spend that directly, so keep that balance small. See [Security](docs/SECURITY.md).

> **Status:** testnet, not audited. The live contracts are version 1. This repository holds version 2, which fixes the [problems listed here](docs/SECURITY.md#known-problems-in-the-live-testnet-contracts) and is tested but not yet deployed.

## Contents

[Features](#features) · [How it works](#how-it-works) · [Getting started](#getting-started) · [Configuration](#configuration) · [Deployment](#deployment) · [Testing](#testing) · [Limitations](#limitations) · [Project structure](#project-structure)

## Features

- **Limits in a contract.** Per payment, per day, per sender and per recipient.
- **Free checks.** `simulatePayment` gives the same answer and the same reason as a real payment.
- **Refusals on the record.** `tryPayment` returns the money and logs why.
- **Approval for large payments.** Above a threshold, a payment needs an intent that an agent has approved.
- **Review agent.** Scores intents from on-chain facts, decides the clear ones and leaves the rest to a person.
- **Paid HTTP endpoints.** Charge CRO for a request with a 402 response, or pay for one within the firewall's limits.
- **SDK, CLI and dashboard** over the same contracts.

## How it works

```
agent ── executePayment ──> X402PaymentFirewall ── evaluate ──> X402PolicyEngine
                                   │                                  │
                                   │ <────── allowed, or a reason ────┘
                                   ├── allowed: CRO goes to the recipient
                                   └── refused: the transaction reverts
```

The order of the checks, the intent states and the review scoring are in [Architecture](docs/ARCHITECTURE.md).

## Getting started

Open the [app](https://x402-intent-firewall.vercel.app/app) and type an amount: it asks the live contract, and needs no wallet. To send, connect a wallet on Cronos testnet with CRO from the [faucet](https://faucet.cronos.com).

To run it locally you need Node 22 or newer.

```bash
git clone https://github.com/Venkat5599/x402-Intent-Firewall.git
cd x402-Intent-Firewall
npm install && npm run build
npm --prefix frontend install
npm run dev:frontend        # http://localhost:5173
npm start -w backend        # http://localhost:3000/api/health
```

From code:

```ts
import { X402Firewall } from '@venkat5599/x402-firewall-sdk';

const firewall = new X402Firewall(signer);
const result = await firewall.pay('0xRecipient', '0.5');
if (!result.success) console.log(result.reason); // "Amount exceeds maximum"
```

This is SDK 2.0, as in this repository. The npm badge above shows the published version. The full reference is in the [SDK README](sdk/README.md).

### Backend API

| Route | Returns |
|---|---|
| `GET /api/health` | Chain head, contract state, what the review agent has done |
| `GET /api/stats`, `GET /api/policy` | Contract totals, limits in force |
| `POST /api/simulate` | `{ allowed, reason }` for `{ sender, recipient, amount }` |
| `GET /api/intents/:hash` | The intent, with the agent's assessment while it waits |
| `GET /api/paid/address/:address` | What the chain says about an address. Costs `PRICE_CRO`, on when `PAY_TO` is set |

## Configuration

Copy `.env.example` to `.env`. Everything has a comment there; these matter most:

| Variable | Used for |
|---|---|
| `PRIVATE_KEY` | Deploying the contracts |
| `AGENT_PRIVATE_KEY` | Letting the backend decide intents. Without it the API is read-only |
| `APPROVE_BELOW`, `REJECT_FROM` | Risk scores the agent decides on its own |
| `PAY_TO`, `PRICE_CRO` | The paid endpoint |
| `VITE_FIREWALL_ADDRESS`, `VITE_POLICY_ENGINE_ADDRESS`, `VITE_CONTRACT_VERSION` | Pointing a frontend build at another deployment |

## Deployment

```bash
npm run deploy:testnet
```

This deploys both contracts, sets the limits, connects them, reads everything back and writes `deployments/cronos-testnet.json`. Then put the new addresses in `sdk/index.ts` and `frontend/src/hooks/useContracts.ts`, with version 2 in both. `npm test` fails until the addresses match.

| Live contract (version 1) | Address |
|---|---|
| X402PaymentFirewall | [`0xC3C4E069B294C8ED3841c87d527c942F873CFAA9`](https://cronos.org/explorer/testnet3/address/0xC3C4E069B294C8ED3841c87d527c942F873CFAA9) |
| X402PolicyEngine | [`0xD0CE6F16969d81997750afE018A34921DeDd04A0`](https://cronos.org/explorer/testnet3/address/0xD0CE6F16969d81997750afE018A34921DeDd04A0) |

### Hosting the backend

The backend bundles to one file and runs as a locked-down systemd service. It listens on localhost, so put a reverse proxy with HTTPS in front.

```bash
npm run bundle -w backend     # backend/bundle/server.cjs
```

Copy the bundle to `/opt/x402-firewall/server.cjs`, [`deploy/x402-firewall.service`](deploy/x402-firewall.service) to `/etc/systemd/system/`, and the backend variables from `.env.example` to `/etc/x402-firewall.env` (mode 600). Then run `systemctl enable --now x402-firewall` and check `/api/health`.

## Testing

```bash
npm test                                           # contracts, SDK, review agent, API
cd frontend && npx playwright install chromium
npm test                                           # dashboard in a browser, against a local chain
```

| Someone tries to | Covered by |
|---|---|
| Use up another sender's daily cap | `does not let a stranger use up someone's daily cap` |
| Pay again from inside a payment | `stops a recipient that pays again while being paid` |
| Find a gap between simulation and payment | `simulation and enforcement agree over 300 random payments` |
| Reuse a paid request | `serves a payment once, even when the proof is sent many times at once` |
| Claim someone else's payment | `refuses someone else's transaction, another resource and garbage` |
| Overcharge a client | `the client will not overpay, and the firewall's limit still applies` |

## Limitations

- **Native CRO only.** No ERC-20 payments.
- **Testnet only.** No mainnet deployment and no audit.
- **Its own 402 scheme.** It does not interoperate with clients of the `exact` scheme. See [Paid HTTP endpoints](docs/PAID_HTTP.md#compatibility).
- **Activity is per session.** The dashboard lists what you sent from the open tab.

## Project structure

```
contracts/     X402PaymentFirewall, X402PolicyEngine
sdk/           TypeScript SDK, React hooks, paid HTTP, CLI
backend/       review agent and HTTP API
frontend/      landing page at /, dashboard at /app, browser tests
test/          contract, SDK, agent and API tests
scripts/       contract deployment
deploy/        systemd unit for the backend
deployments/   recorded addresses
docs/          architecture, paid HTTP, security
```

## License

[MIT](LICENSE)
