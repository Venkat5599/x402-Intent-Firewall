# Security

The contracts have not been audited. Use them on testnet.

## What the firewall does not do

- **It only sees payments sent through it.** An agent that holds a private key can also pay straight from its wallet. To make the limits binding, keep the agent's wallet nearly empty and top it up, or give the agent a contract wallet that can only call the firewall.
- **It does not limit a stolen owner key.** The owner can change every rule. Use a multisig.
- **An agent key can approve any intent**, but the policy rules still apply when the intent is paid.

## Roles

| Role | Can | Cannot |
|---|---|---|
| Owner | Change limits and lists, add agents, pause | Take money: the contract holds none |
| Agent | Approve or reject intents | Pay, or change a limit |
| Enforcer | Consume daily caps | Change a limit |
| Sender | Pay, register and cancel its own intents | Approve them, unless it is also an agent |

Ownership moves in two steps: the new owner must accept.

## Known problems in the live testnet contracts

The contracts at the addresses in [`deployments/cronos-testnet.json`](../deployments/cronos-testnet.json) are version 1, built from commit `335b02c`. The source in this repository is version 2 and fixes these:

| Version 1 | Version 2 |
|---|---|
| Anyone can call `evaluate` and use up another sender's daily cap | Only registered enforcers can |
| A refused payment leaves no trace, though the contract counts "blocked" | `tryPayment` refunds and records it |
| `simulatePayment` ignores the rate limit and the sender's allowlist | It runs the same checks as a payment |
| Nothing makes a large payment use an intent | `intentThreshold` does |
| An approval cannot be withdrawn | The sender can cancel, an agent can reject |
| `transferOwnership` to a wrong address loses the contract | The new owner must accept |

## Reporting

Open an issue that asks for a private contact, and leave the details out of it.
