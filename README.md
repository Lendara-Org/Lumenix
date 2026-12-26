# Lumenix

Trade Stellar assets from X with limited, revocable on-chain permissions.

> **Status:** in development, testnet only. Nothing here has been audited.

## Idea

A user funds a personal Soroban vault and grants a bot a narrow permission: swap one pair, up to a
budget, above a minimum rate, until an expiry date. A mention on X triggers the swap on Aquarius and
the bought tokens go to the owner's wallet. Only the owner can withdraw, change or revoke.

## What works today

The vault contract works on testnet: deposit, policy, a real swap on Aquarius, revocation and
withdrawal, with the [transactions](docs/testnet-evidence.md) to prove it. The order worker reads a command, quotes it,
asks the vault to swap and verifies the result on the network. For now the commands come from a
simulated X post. The X bot and wallet connection are not implemented yet, and the web page is a
placeholder.

## How to run

Needs Node.js 24 and pnpm 9.15.

```bash
pnpm install
cp .env.example .env
pnpm dev
```

The web app opens on http://localhost:5173 and the API on http://localhost:3001/health.

## Try a swap on testnet

This runs a simulated X post through the real parser, database, worker and contracts. It needs a
funded vault whose policy allows the bot's account, and that account's secret key in
`OPERATOR_SECRET_KEY`. The dashboard that will create the vault does not exist yet.

```bash
pnpm demo:swap <VAULT_ID> "@LumenixBot swap 2 XLM to AQUA"
```

The commands are `swap 2 XLM to AQUA`, `quote 2 XLM to AQUA` and `status`.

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
