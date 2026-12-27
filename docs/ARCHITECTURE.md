# Architecture

Two contracts do the enforcing. Everything else is a way to call or watch them.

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

## Contracts

`X402PaymentFirewall` receives the CRO, asks the policy engine, and forwards the money in the same call. It holds no balance between transactions.

| Call | When a rule fails |
|---|---|
| `executePayment(recipient)` | Reverts with the reason. Nothing is recorded, because a revert undoes events and counters too. |
| `tryPayment(recipient)` | Returns the money, emits `PaymentBlocked` and adds to `totalBlocked`. |
| `executeIntent(hash)` | Reverts with the reason. The approved intent stays open until it expires. |
| `simulatePayment(sender, recipient, amount)` | Returns `(false, reason)`. A free read. |

`X402PolicyEngine` keeps the limits and each sender's spending. One internal function, `_check`, answers both the simulation and the enforcing call. `evaluate` consumes the daily cap, so only contracts the owner registered with `setEnforcer` may call it.

## Order of checks

1. Firewall paused
2. Invalid recipient, zero amount
3. Approved intent required (direct payments above `intentThreshold`)
4. Rate limited
5. Sender is blocked
6. Recipient is blacklisted, or not whitelisted while whitelist mode is on
7. Amount exceeds maximum (the sender's own, otherwise the global one)
8. Amount exceeds recipient limit
9. Daily limit exceeded
10. Recipient not allowed for sender (when that sender has an allowlist)

The daily window opens with a payment and resets 24 hours later. It is not a calendar day.

## Intents

```mermaid
stateDiagram-v2
  [*] --> PENDING: registerIntent
  PENDING --> APPROVED: approveIntent (agent)
  PENDING --> REJECTED: rejectIntent (agent)
  APPROVED --> REJECTED: rejectIntent (agent)
  APPROVED --> EXECUTED: executeIntent (sender)
  PENDING --> CANCELLED: cancelIntent (sender)
  APPROVED --> CANCELLED: cancelIntent (sender)
  PENDING --> EXPIRED: time
  APPROVED --> EXPIRED: time
```

Approval does not skip the policy rules: they are checked again when the intent is paid. `EXPIRED` is worked out when the intent is read.

## Review agent

The agent finds `IntentRegistered` events, gathers facts from the chain and scores them. The scoring in `backend/src/risk.ts` is a fixed set of rules, not a model, so the same facts always give the same answer.

| Fact | Points |
|---|---|
| The policy rules refuse it | 100, rejected |
| First intent to this recipient | 20 |
| Recipient has never sent a transaction and is not a contract | 25 |
| Sender has no executed intents | 10 |
| More than 3x, or 10x, the sender's median intent | 15, or 35 |
| Uses over half of what is left today | 20 |

Below `APPROVE_BELOW` it approves, from `REJECT_FROM` it rejects, and anything between waits for a person in the dashboard. It stores nothing: after a restart it looks back `LOOKBACK_BLOCKS` and skips every intent already decided on-chain.
