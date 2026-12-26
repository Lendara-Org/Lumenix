# Architecture

This is the target design. Today the vault contract works on testnet; the API has only a health
check and the web page is a placeholder.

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

## What the limits do not prevent

A stolen operator key or X account can still trigger swaps inside the policy. The minimum rate
limits bad prices but does not guarantee the best one. The owner also carries contract, exchange and
token risk.

## Aquarius call

The vault calls the Aquarius pool directly, not the router. Both were tested from a contract on
testnet; [integration.md](integration.md) has the authorization each one needs and the reason.
