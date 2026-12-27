#!/usr/bin/env node
import { JsonRpcProvider, Wallet } from 'ethers';
import { CRONOS_MAINNET, CRONOS_TESTNET, IntentStatus, X402Firewall, parseFirewallError, type Network, type PaymentResult } from './index';

const HELP = `x402-firewall <command>

  simulate <sender> <recipient> <amount>   check a payment (free, no key)
  stats                                    contract totals
  policy                                   limits in force
  intent <hash>                            one intent
  pay <recipient> <amount>                 pay; a refusal is caught before sending
  try-pay <recipient> <amount>             pay; a refusal is refunded and logged on-chain
  register <recipient> <amount> [seconds]  announce a payment for review
  execute <hash>                           pay an approved intent
  cancel <hash>                            withdraw your own intent

Amounts are in CRO. Environment:
  PRIVATE_KEY             needed by every command from "pay" down
  NETWORK                 testnet (default) or mainnet
  RPC_URL, FIREWALL_ADDRESS, POLICY_ENGINE_ADDRESS   use another node or deployment`;

const print = (o: object) => { for (const [k, v] of Object.entries(o)) console.log(`${k.padEnd(18)} ${v}`); };

function report(result: PaymentResult) {
  print(result);
  if (!result.success) process.exitCode = 1;
}

async function main([command, ...args]: string[]) {
  if (!command || command === 'help' || command === '--help') return console.log(HELP);
  const need = (n: number) => { if (args.length < n) throw new Error(`Missing arguments for "${command}". Run x402-firewall help.`); };
  const network = (process.env.NETWORK ?? 'testnet') as Network;
  if (network !== 'testnet' && network !== 'mainnet') throw new Error('NETWORK must be testnet or mainnet');
  const provider = new JsonRpcProvider(process.env.RPC_URL ?? (network === 'mainnet' ? CRONOS_MAINNET : CRONOS_TESTNET).rpc, undefined, { batchMaxCount: 1 });
  const options = { network, firewallAddress: process.env.FIREWALL_ADDRESS, policyEngineAddress: process.env.POLICY_ENGINE_ADDRESS };
  const reader = () => new X402Firewall(provider, options);
  const writer = () => {
    if (!process.env.PRIVATE_KEY) throw new Error(`"${command}" needs PRIVATE_KEY`);
    return new X402Firewall(new Wallet(process.env.PRIVATE_KEY, provider), options);
  };

  switch (command) {
    case 'simulate': need(3); return print(await reader().simulate(args[0], args[1], args[2]));
    case 'stats': return print(await reader().getStats());
    case 'policy': return print(await reader().getPolicyState());
    case 'intent': {
      need(1);
      const intent = await reader().getIntent(args[0]);
      if (!intent) throw new Error('Intent not found');
      return print({ ...intent, status: IntentStatus[intent.status], expiry: new Date(intent.expiry * 1000).toISOString(), createdAt: new Date(intent.createdAt * 1000).toISOString() });
    }
    case 'pay': need(2); return report(await writer().pay(args[0], args[1]));
    case 'try-pay': need(2); return report(await writer().tryPay(args[0], args[1]));
    case 'register': need(2); return print({ hash: (await writer().registerIntent(args[0], args[1], args[2] ? Number(args[2]) : undefined)).hash });
    case 'execute': need(1); return report(await writer().executeIntent(args[0]));
    case 'cancel': need(1); return print({ txHash: (await writer().cancelIntent(args[0])).hash });
    default: throw new Error(`Unknown command "${command}". Run x402-firewall help.`);
  }
}

main(process.argv.slice(2)).catch((error) => {
  console.error(parseFirewallError(error).reason);
  process.exitCode = 1;
});
