# Paid HTTP endpoints

`sdk/http.ts` lets a server charge CRO for a request, and lets an agent pay for it through the firewall, so its on-chain limits apply to everything it buys.

```mermaid
sequenceDiagram
  participant C as Agent
  participant S as Server
  participant F as Firewall contract
  C->>S: GET /report
  S-->>C: 402 with price, payTo and resource
  C->>F: executePayment(payTo)
  F-->>C: PaymentExecuted
  C->>S: GET /report with X-PAYMENT
  S->>F: read the receipt
  S-->>C: 200 with X-PAYMENT-RESPONSE
```

## Server

```ts
import { JsonRpcProvider } from 'ethers';
import { requirePayment } from '@venkat5599/x402-firewall-sdk/http';

const provider = new JsonRpcProvider('https://evm-t3.cronos.org');
app.get('/report', requirePayment({ provider, payTo: '0xYourAddress', price: '0.1' }), (req, res) => res.json({ paidBy: req.payment.payer }));
```

## Client

```ts
import { payingFetch } from '@venkat5599/x402-firewall-sdk/http';

const paidFetch = payingFetch(firewall, { maxAmount: '0.5' });
const response = await paidFetch('https://api.example.com/report');
```

`maxAmount` is required because the server names the price. The client also refuses a different chain, a different firewall contract, or a resource it did not ask for. If the request fails after paying, `PaidRequestError.txHash` holds the payment.

## What the server checks

The `X-PAYMENT` header is base64 JSON: a transaction hash, and the payer's signature over the network, recipient, resource and hash.

| Check | Stops |
|---|---|
| The receipt succeeded and the firewall itself logged `PaymentExecuted` | Made-up hashes, look-alike contracts |
| The log's sender signed the header | Using a hash copied from the public chain |
| Recipient matches and the amount covers the price | Underpaying |
| The signature names this method and path | Moving a payment to another resource |
| The payment is under five minutes old (`maxAge`) | Old payments |
| The hash has not been spent | Replays |

Spent hashes are kept in memory by default. With more than one process, pass a `store` whose `claim` inserts into a table with a unique key. After a restart, memory is empty, so a payment younger than `maxAge` could be used once more.

## Compatibility

The scheme name is `x402-firewall`. The client pays on-chain first and sends the receipt. It does not implement the `exact` scheme, where a client signs a token transfer and a facilitator submits it, so standard x402 clients cannot pay these endpoints and `payingFetch` cannot pay theirs.
