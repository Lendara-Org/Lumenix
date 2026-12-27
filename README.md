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

With the bot off, `pnpm demo:swap` plays the part of an X post. The practice mode of the landing page
uses the bot's parser with a sample price, and says that nothing real moves.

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

## Try a swap on testnet

Finish the five steps of the dashboard and use **Copy address** under your vault. Then run a
simulated X post through the real parser, database, worker and contracts:

```bash
pnpm demo:swap <VAULT_ID> "@Peep_Trade swap 2 XLM to AQUA"
```

The commands are `swap 2 XLM to AQUA`, `quote 2 XLM to AQUA` and `status`.

## Test with the real X

**Who can use the bot:** anyone who creates a vault and links their X account in the dashboard. There
is no list of allowed users. Each person has their own wallet, vault, rules and X account, and nobody
can move another person's funds.

The bot's account is [@Peep_Trade](https://x.com/Peep_Trade). It answers in public and spends X
credits, so agree with the team before turning it on.

### 1. Prepare the computer that runs the bot

Only one computer may run the bot at a time. The links between wallets and X accounts live in the
database of that computer (`data/peep.db`), so everyone has to link their account there.

1. In the [X console](https://console.x.com), open the app of the bot. It needs OAuth 2.0 as a
   confidential client, and this callback:
   `http://127.0.0.1:5173/api/auth/x/callback`
2. Fill in `.env`. Ask the team for the values through a private channel, never through GitHub, X or
   an issue.

   | Variable                                     | Value                                                                                                        |
   | -------------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
   | `OPERATOR_SECRET_KEY`                        | Key of the bot's testnet account                                                                             |
   | `X_BOT_HANDLE`                               | `Peep_Trade`                                                                                                 |
   | `X_OAUTH_CLIENT_ID`, `X_OAUTH_CLIENT_SECRET` | Keys of the X app                                                                                            |
   | `X_BOT_REFRESH_TOKEN`                        | Refresh token of @Peep_Trade, with the scopes `tweet.read`, `tweet.write`, `users.read` and `offline.access` |
   | `X_BOT_LIVE`                                 | `true` to turn the bot on                                                                                    |

3. Run `pnpm dev`. The log must say `Bot is live on X`, with no `X step failed` after it.

The refresh token works once; the bot then keeps the next ones in its database. To move the bot to
another computer, stop it first and create a new token in the X console.

### 2. Each person who tests

On the same computer, each person uses their own browser profile, with their own Varial wallet.

1. Open http://127.0.0.1:5173/app and finish the five steps.
2. Press **Link my X** and sign in on X with a personal account, not with @Peep_Trade.
3. Press **Post on X**, or post this from any device:
   `@Peep_Trade swap 2 XLM to AQUA`
4. The bot replies in about half a minute, and the swap appears under **Activity**.

Also try what must be refused: an amount above the limit, and a swap after **Turn off Peep**.

### 3. When you finish

Set `X_BOT_LIVE=false` and restart. Add the transactions to
[docs/testnet-evidence.md](docs/testnet-evidence.md) and update what this file says was tested.

| Problem                                                    | What to do                                                                                   |
| ---------------------------------------------------------- | -------------------------------------------------------------------------------------------- |
| The dashboard says "Posting from X: coming soon"           | The bot is off. Set `X_BOT_LIVE=true` and restart                                            |
| The dashboard says "Linking X: coming soon"                | The keys of the X app are missing in `.env`                                                  |
| X shows an error before asking for permission              | The callback in the X console is not exactly the one above                                   |
| The dashboard says that another wallet uses that X account | Unlink it from that wallet first                                                             |
| `X refused the bot's token` in the log                     | The token was already used. Create another in the X console                                  |
| `X_BOT_HANDLE is not the account of the bot` in the log    | The token belongs to another X account                                                       |
| `X refused the request: 402` or `403` in the log           | Check the credits and permissions in the X console                                           |
| The bot does not answer                                    | The post must contain only the command, be under five minutes old and be newer than the link |
| The dashboard says "Needs new rules"                       | The bot has another account now. Save the rules again                                        |

## Contribute

```bash
git switch develop && git pull
git switch -c feat/my-change      # or fix/, docs/, chore/
pnpm check                        # must pass before pushing
git push -u origin feat/my-change
```

Open the pull request against `develop` and merge it with **Create a merge commit**. Read
[AGENTS.md](AGENTS.md) first: it has the rules, and AI assistants follow it too.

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
