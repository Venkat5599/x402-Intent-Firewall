# Testnet evidence

What the live contracts did, with a transaction for each step. Reproduce it with `scripts/live-check.ts`, which stops at the first unexpected result.

| Contract | Address |
|---|---|
| X402PaymentFirewall | [`0xc0EaD0971Df17641a533650aae301Cc8b78A05A2`](https://explorer.cronos.com/testnet/address/0xc0EaD0971Df17641a533650aae301Cc8b78A05A2) |
| X402PolicyEngine | [`0x2E291aa76297929652eE2B621b8EC8F9c39593e7`](https://explorer.cronos.com/testnet/address/0x2E291aa76297929652eE2B621b8EC8F9c39593e7) |

Chain 338, deployed at block 136374685, limits 10,000 CRO per payment and 50,000 per day.

| Step | Result | Transaction |
|---|---|---|
| Pay 0.01 CRO | Paid | [`0xf06ffa73…`](https://explorer.cronos.com/testnet/tx/0xf06ffa73438878c96e6f0498d895255c94cd3c32d6a5fce595e6c16d09b9cd58) |
| Pay 10,001 CRO | `Amount exceeds maximum`, caught before sending | none |
| `tryPayment` to a blacklisted address | Refunded, `PaymentBlocked` recorded: `Recipient is blacklisted` | [`0xd88c56ce…`](https://explorer.cronos.com/testnet/tx/0xd88c56ce5d366ff07d2936bb1a26d3797332d98c442a7c3cf5f82eaa23a472cc) |
| A stranger calls `evaluate` for the payer | `X402Policy: not enforcer` | none, a read call |
| Register a 20,000 CRO intent | The review agent rejected it: 100, `Amount exceeds maximum` | [`0x5e7d5d07…`](https://explorer.cronos.com/testnet/tx/0x5e7d5d07dcbe81c3c1c2043b2fd8fe3e65dfd28bfc900f23f0ebc49667bf8ead) |
| Register a 0.02 CRO intent | The review agent approved it: 0, `Known recipient, usual amount` | [`0xaebe6720…`](https://explorer.cronos.com/testnet/tx/0xaebe67203b12a2849f3ab24f4f4ec35ca4d081c113ed90e50add2d50eb77a63e) |
| Pay that intent | Paid | [`0x36c82282…`](https://explorer.cronos.com/testnet/tx/0x36c82282c3929a4201d66a39d1b9665d54f1c7c2675483ddede56bc5bc7a4346) |
| Buy an HTTP response for 0.01 CRO | 402, paid, then 200 | [`0xd6c42fb1…`](https://explorer.cronos.com/testnet/tx/0xd6c42fb168b8038360bc3a1b8ee99d76952be1451585996e90295a010519121e) |

The payer owns the contracts and the recipient is the review agent's own address. Both are project wallets. The HTTP server in the last step ran on the same machine as the client.

The first time this ran, the agent scored the same small intent 30, for a new recipient and a sender with no history. The second time it scored 0, because by then the chain showed an earlier payment.
