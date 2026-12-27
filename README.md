# Peep

Trade Stellar assets from X with limited, revocable on-chain permissions.

> **Status:** in development, testnet only. Nothing here has been audited.

## Idea

A user funds a personal Soroban vault and grants a bot a narrow permission: swap one pair, up to a
budget, above a minimum rate, until an expiry date. A mention on X triggers the swap on Aquarius and
the bought tokens go to the owner's wallet. Only the owner can withdraw, change or revoke.

## What works today

- **Vault contract:** deposit, policy, a real swap on Aquarius, revocation and withdrawal, with the
  [transactions](docs/testnet-evidence.md) to prove it.
- **Web app:** a landing page with a practice mode, and a dashboard that connects the Varial wallet
  (called Freighter until October 2026), creates the vault, sets its rules, moves funds, turns the
  bot off and lists what happened on chain.
  Everything is in English and Spanish; commands are always in English.
- **X account link:** the owner signs a message with the wallet and gives permission on X.
- **X bot:** reads its mentions, runs the commands of linked accounts and replies with the result.
  Both were tested against a simulated X only, and the bot is off unless `X_BOT_LIVE=true`.
- **Order worker:** reads a command, quotes it, asks the vault to swap and verifies the result on the
  network.

**Simulated for now:** with the bot off, `pnpm demo:swap` plays the part of an X post. The practice mode of the landing page uses the bot's parser with a sample
price, and says that nothing real moves.

## How to run

Needs Node.js 24, pnpm 9.15 and the [Varial](https://varialwallet.com) extension set to Testnet.

```bash
pnpm install
cp .env.example .env
pnpm setup:stellar
.tools/bin/stellar keys generate peep-bot --network testnet --fund
.tools/bin/stellar keys secret peep-bot   # paste it as OPERATOR_SECRET_KEY in .env
pnpm dev
```

Open http://127.0.0.1:5173. The key belongs to the bot's own test account, never to a user. Without
it everything works except setting the rules, because there is no bot to give permission to.

To link X accounts, create an X app with OAuth 2.0 (confidential client), add the callback
`http://127.0.0.1:5173/api/auth/x/callback` and set `X_OAUTH_CLIENT_ID` and `X_OAUTH_CLIENT_SECRET`
in `.env`. To run the bot, also set `X_BOT_HANDLE`, `X_BOT_REFRESH_TOKEN` and `X_BOT_LIVE=true`. It
replies in public and spends X credits; `X_DAILY_MENTIONS` limits how much.

## Try a swap on testnet

Finish the five steps of the dashboard and use **Copy address** under your vault. Then run a simulated X post through the real parser, database, worker and contracts:

```bash
pnpm demo:swap <VAULT_ID> "@peep swap 2 XLM to AQUA"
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
