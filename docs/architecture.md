# Architecture

This is the target design. Today the vault contract, the dashboard and the order worker run on
testnet. The X connection is pending, so the worker is fed by simulated X posts.

```mermaid
flowchart LR
    U[Owner's wallet] -->|deposit, set policy, revoke, withdraw| V[Vault contract]
    U --> W[Web dashboard]
    X[Mention on X] --> A[API and worker]
    W --> A
    A -->|swap, signed by the operator| V
    V -->|swap within policy| Q[Aquarius]
    Q -->|bought tokens| V
    V -->|bought tokens| U
```

## Who can do what

- **Owner:** the only one who can deposit, set the policy, revoke and withdraw. Signs in a wallet.
- **Operator:** the bot's own account. It can only request a swap, and it pays the network fee.
- **Contract:** checks pair, amount, budget, minimum rate, expiry and nonce, and always pays the
  owner.

## Vault rules

- The owner, pool and token pair are fixed at deployment. There is no upgrade or admin function.
- Each order names a generation and a nonce. A new policy or a revocation changes the generation, and
  each swap uses up one nonce, so an old order can never run.
- The nonce and budget are spent before the pool is called. If anything fails, all of it is undone.
- The vault measures its own balances instead of trusting what the pool returns.
- All state is archived and restored together with the contract, so none of it can silently reset.
- The owner can withdraw any token at any time, even with the policy expired or revoked.

## Dashboard

- It talks to Stellar RPC directly. The API only tells it the bot's handle and public account.
- Each action is built and simulated in the browser, signed in the wallet and shown as done only when
  the network confirms it. The page never sees a secret key.
- There is one vault per wallet, at an address derived from the wallet. The owner finds it from any
  device, and nothing about the user is stored.
- The setup step is worked out from the state on the network, so it can be left and resumed.
- The activity comes from the contract's events, which the RPC keeps for about seven days.
- It says in advance what the vault would answer to a swap, but only the vault decides.

## Life of an order

```mermaid
stateDiagram-v2
    [*] --> pending: valid command from a linked account
    pending --> rejected: vault, price or age do not allow it
    pending --> submitting: transaction signed and stored
    submitting --> confirmed: network reports success and the output
    submitting --> failed: it failed or can no longer be included
    submitting --> unknown: the result cannot be verified
```

- One post creates at most one order.
- The signed transaction is stored before it is sent. After a crash, its hash tells what happened.
- An order is signed once. Its transaction may be sent again, which is safe, but never replaced.
- An order fails as not included only after its expiry has passed on the network, about a minute.
- One order is in flight at a time, even with two workers, because the operator has one account.
- A post older than five minutes, or older than the vault link, is never run.

## What the limits do not prevent

A stolen operator key or X account can still trigger swaps inside the policy. The minimum rate
limits bad prices but does not guarantee the best one. The owner also carries contract, exchange and
token risk.

## Aquarius call

The vault calls the Aquarius pool directly, not the router. Both were tested from a contract on
testnet; [integration.md](integration.md) has the authorization each one needs and the reason.
