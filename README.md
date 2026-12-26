# Lumenix

Trade Stellar assets from X with limited, revocable on-chain permissions.

> **Status:** in development, testnet only. Nothing here has been audited.

## Idea

A user funds a personal Soroban vault and grants a bot a narrow permission: swap one pair, up to a
budget, above a minimum rate, until an expiry date. A mention on X triggers the swap on Aquarius and
the bought tokens go to the owner's wallet. Only the owner can withdraw, change or revoke.

## What works today

Only the project base: a vault contract that records its owner, an API with a health check and a
placeholder page. Swaps, wallet connection and the X bot are not implemented yet. A separate
experiment proved on testnet that a contract can swap its own XLM and pay the owner.

## How to run

Needs Node.js 24 and pnpm 9.15.

```bash
pnpm install
cp .env.example .env
pnpm dev
```

The web app opens on http://localhost:5173 and the API on http://localhost:3001/health.

## Checks and builds

These also need Rust through rustup and cargo-deny. `setup:stellar` downloads the pinned Stellar CLI
into `.tools/` without touching a global one.

```bash
pnpm check
pnpm setup:stellar
pnpm build
```

## Documentation

- [Architecture](docs/architecture.md)
- [Stellar and Aquarius integration](docs/integration.md)
- [Testnet evidence](docs/testnet-evidence.md)
- [Contributor and agent guide](AGENTS.md)

## License

[Apache-2.0](LICENSE)
