# Architecture

This is the target design. Today only the project base exists: a vault that records its owner, an
API with a health check and a placeholder page.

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

## What the limits do not prevent

A stolen operator key or X account can still trigger swaps inside the policy. The minimum rate
limits bad prices but does not guarantee the best one. The owner also carries contract, exchange and
token risk.

## Aquarius call

The vault calls the Aquarius pool directly, not the router. Both were tested from a contract on
testnet; [integration.md](integration.md) has the authorization each one needs and the reason.
