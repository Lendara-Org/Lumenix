<div align="center">
  <a href="https://peep-trade.vercel.app/">
    <img src="docs/assets/readme/hero.png" width="900" alt="Peep — Swap it. Send it. Stellar Hacks: Full Orbit.">
  </a>

  <h1>Peep · Swap and pay from X</h1>
  <p><strong>Swap or pay from X. Let your Stellar vault enforce the rules.</strong><br>
  <sub>Testnet only · Live wallet dashboard · A real swap and payments from X posts</sub></p>
  <p>
    <a href="https://peep-trade.vercel.app/"><strong>Try the demo</strong></a> &nbsp;·&nbsp;
    <a href="https://peep-trade.vercel.app/app"><strong>Open the live app</strong></a> &nbsp;·&nbsp;
    <a href="#testnet-evidence">Verify the transactions</a> &nbsp;·&nbsp;
    <a href="https://peep-trade.vercel.app/api/health">API health</a> &nbsp;·&nbsp;
    <a href="https://github.com/Lendara-Org/Peep">GitHub</a>
  </p>
  <p>
    <img alt="Stellar Testnet" src="https://img.shields.io/badge/Stellar-Testnet-87cedc?labelColor=080706">
    <img alt="Soroban Rust" src="https://img.shields.io/badge/Soroban-Rust-f7d254?labelColor=080706">
    <img alt="Aquarius XLM to AQUA" src="https://img.shields.io/badge/Aquarius-XLM_%E2%86%92_AQUA-e49be0?labelColor=080706">
    <img alt="Circle USDC payments" src="https://img.shields.io/badge/Circle-USDC_payments-a9c8f5?labelColor=080706">
    <img alt="Vercel Node.js" src="https://img.shields.io/badge/Vercel-Node.js-fbefe2?labelColor=080706">
    <img alt="Supabase PostgreSQL" src="https://img.shields.io/badge/Supabase-PostgreSQL-ddf3e4?labelColor=080706">
    <br>
    <a href="https://github.com/Lendara-Org/Peep/releases/latest"><img alt="Latest Peep release" src="https://img.shields.io/github/v/release/Lendara-Org/Peep?label=Release&amp;labelColor=080706&amp;color=f7d254"></a>
    <a href="https://github.com/Lendara-Org/Peep/actions/workflows/ci.yml?query=branch%3Adevelop"><img alt="CI status on develop" src="https://img.shields.io/github/actions/workflow/status/Lendara-Org/Peep/ci.yml?branch=develop&amp;label=CI&amp;labelColor=080706"></a>
  </p>
</div>

## For judges

- **Watch:** the [demo video](https://youtu.be/sFAa-ISG9q0), under a minute.
- **Try it, no wallet:** [open Peep](https://peep-trade.vercel.app/), select **Try a sample post**, then
  try a swap and **Pay someone**. Move the amount over the limit to see it blocked.
- **Verify on Testnet:** the vaults behind the real X posts, and their transactions.

| From a real X post | Vault contract                                                                                                             | Transaction                                                                                                             |
| ------------------ | -------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| Swap 2 XLM to AQUA | [`CD4T6S…K7IZ`](https://stellar.expert/explorer/testnet/contract/CD4T6SDKQRGEZOVZ7H5VU5VPLWBMPZAJ437USVMZVHPSIUTJ55DSK7IZ) | [a39866cc](https://stellar.expert/explorer/testnet/tx/a39866cc8b3d774a9bf625a4a53d5d27525d11c4a43d75ff30d6dc2e4eac8f13) |
| Send 2 XLM         | [`CCKHVS…DJOI`](https://stellar.expert/explorer/testnet/contract/CCKHVSMK7KWEUGVSCQGNIDTYNNRR64BZIA5EV7AEYLUM4ISTJGJ2DJOI) | [01d02137](https://stellar.expert/explorer/testnet/tx/01d021372a98d6a917f71519aa7cb149096d7e2a0e22f384603ec0e302242015) |
| Send 2 USDC        | [`CBD3SD…XOPS`](https://stellar.expert/explorer/testnet/contract/CBD3SDG5JXBH5UXVMZ2JROFDKVLXTFIH6E2WZLGRSO54BDCOFVOMXOPS) | [f6a26491](https://stellar.expert/explorer/testnet/tx/f6a264915a4e2fdefbfb2ab476b29ccd7eefbfa6f3fec14327d9edf5ef0f59c2) |

- **What you cannot try:** the bot on X is limited to the team's accounts and is off on the public
  site. See [Current status](#current-status).
- **Code:** [CI](.github/workflows/ci.yml) runs lint, type checks, TypeScript and contract tests,
  including the cases that must be refused, plus dependency and secret scans.
- **Built during the hackathon:** the first commit is from December 24, 2026.

## Meet Peep

**How much control would you give a trading bot?** With Peep, you can authorize up to 3 XLM per
trade and 5 XLM in total. Your Soroban vault checks each request, swaps through Aquarius and
sends the AQUA straight to your wallet. It can also pay people you approved, in XLM or USDC. You can
revoke access at any time.

**Try it without a wallet.** [Open Peep](https://peep-trade.vercel.app/), select **Try a sample post**
and drag the swap size from 2 to 6 XLM. With the limit at 3 XLM, the result changes from
**Would swap** to **Blocked**.

<p align="center">
  <a href="https://peep-trade.vercel.app/">
    <img src="docs/assets/readme/demo.gif" width="720" alt="Live site recording. The page shows a swap and a payment. In practice mode, 6 XLM is blocked by the 3 XLM limit, 2 XLM passes, and Pay someone shows a payment. The dashboard opens at Connect your wallet.">
  </a>
  <br>
  <sub>Recorded on the public site · Sample price in practice mode · No funds move</sub>
</p>

## A real swap from X

On December 28, 2026, a post from a linked account moved real Testnet funds. The swap reached the
ledger **16 seconds** after the post, and the bot answered in public.

<p align="center">
  <a href="https://x.com/Anouk_Rimola/status/2137640897680740428"><img src="docs/assets/readme/x-swap.png" width="38%" alt="Anouk Rímola posts: @Peep_Trade swap 2 XLM to AQUA. Peep answers: Swapped 2 XLM for 655.1968226 AQUA on Stellar testnet, with the transaction hash."></a>
  <a href="https://stellar.expert/explorer/testnet/tx/a39866cc8b3d774a9bf625a4a53d5d27525d11c4a43d75ff30d6dc2e4eac8f13"><img src="docs/assets/readme/tx-swap.png" width="60%" alt="Stellar Expert: transaction a39866cc, successful, ledger 6492927. The operator invoked swap on the vault, which returned 6551968226 units of AQUA."></a>
  <br>
  <sub><a href="https://x.com/Anouk_Rimola/status/2137640897680740428">Post</a> · <a href="https://x.com/Peep_Trade/status/2137640972297101633">Bot reply</a> · <a href="https://stellar.expert/explorer/testnet/tx/a39866cc8b3d774a9bf625a4a53d5d27525d11c4a43d75ff30d6dc2e4eac8f13">Transaction</a></sub>
</p>

The vault paid 2 XLM and the owner's wallet received 655.1968226 AQUA. The owner used the Varial
extension to create the vault, set the rules, deposit and link the X account.

## Real payments from X

People asked to pay someone else with a post, so we added it. On December 29, 2026,
`@Peep_Trade send 2 XLM to @karu_giann` sent 2 XLM from the owner's vault to a teammate's wallet. It
reached the ledger **24 seconds** after the post.

<p align="center">
  <a href="https://x.com/Anouk_Rimola/status/2138037673944342888"><img src="docs/assets/readme/x-pay-xlm.png" width="53%" alt="Anouk Rímola posts: @Peep_Trade send 2 XLM to @karu_giann. Peep answers: Sent 2 XLM to @karu_giann on Stellar testnet, with the transaction hash."></a>
  <a href="https://stellar.expert/explorer/testnet/tx/01d021372a98d6a917f71519aa7cb149096d7e2a0e22f384603ec0e302242015"><img src="docs/assets/readme/tx-pay-xlm.png" width="45%" alt="Stellar Expert: transaction 01d02137, successful, ledger 6511848. The operator invoked pay on the vault, and 2 XLM were credited to the recipient."></a>
  <br>
  <sub><a href="https://x.com/Anouk_Rimola/status/2138037673944342888">Post</a> · <a href="https://x.com/Peep_Trade/status/2138037774187934199">Bot reply</a> · <a href="https://stellar.expert/explorer/testnet/tx/01d021372a98d6a917f71519aa7cb149096d7e2a0e22f384603ec0e302242015">Transaction</a></sub>
</p>

The owner first [approved that recipient on chain](https://stellar.expert/explorer/testnet/tx/9dd833ab4204dcab611b8dd2b88bfb49f2f7f80e9feb5af44b613f7e64bf72b0)
for up to 5 XLM. The vault refuses to pay anyone the owner has not approved.

An hour later, `@Peep_Trade send 2 USDC to @karu_giann` paid 2 of Circle's test USDC from a separate
vault, **20 seconds** after the post.

<p align="center">
  <a href="https://x.com/Anouk_Rimola/status/2138051193327042579"><img src="docs/assets/readme/x-pay-usdc.png" width="53%" alt="Anouk Rímola posts: @Peep_Trade send 2 USDC to @karu_giann. Peep answers: Sent 2 USDC to @karu_giann on Stellar testnet, with the transaction hash."></a>
  <a href="https://stellar.expert/explorer/testnet/tx/f6a264915a4e2fdefbfb2ab476b29ccd7eefbfa6f3fec14327d9edf5ef0f59c2"><img src="docs/assets/readme/tx-pay-usdc.png" width="45%" alt="Stellar Expert: transaction f6a26491, successful, ledger 6512492. The operator invoked pay on the USDC vault, and 2 USDC were credited to the recipient."></a>
  <br>
  <sub><a href="https://x.com/Anouk_Rimola/status/2138051193327042579">Post</a> · <a href="https://x.com/Peep_Trade/status/2138051283500097595">Bot reply</a> · <a href="https://stellar.expert/explorer/testnet/tx/f6a264915a4e2fdefbfb2ab476b29ccd7eefbfa6f3fec14327d9edf5ef0f59c2">Transaction</a></sub>
</p>

> **Stellar Testnet only.** The dashboard is public. The bot is not: each X request costs money, so
> only the team's three X accounts can use it, and it ran on a team computer for these tests.
> X is off on the public site. The contracts have not been independently audited.

## The problem

You spot a trade in a conversation on X. You could leave the conversation, open a wallet, check
a quote and sign. Or you could let a bot trade for you. What should that bot be able to do if
someone takes over its account?

## Our solution

Peep gives each owner a personal Soroban vault. The owner deposits XLM and signs a policy that
names one operator, limits each trade, caps total spending and sets a minimum exchange rate and
expiry. The operator can request one kind of trade, **XLM → AQUA**, through a fixed Aquarius pool. It
can also send XLM, but only to recipients the owner approved, each up to its own total. A
separate vault can hold test USDC and only pay people. It has paid from a real X post.

The operator cannot withdraw the deposit, change the rules or approve a recipient. The owner can
revoke permission and withdraw the remaining balance directly from the vault.

## What's new here

A custodial trading bot holds your funds, so its limits are only as good as its server. Peep gives
each owner a vault of their own, and the **contract** enforces the limit per order, the total budget,
the end date, the minimum price and who can be paid. The bot can ask, but it cannot withdraw.

## Who it is for

- **People who already talk about trades on X.** They can act on an idea with one post, without
  opening the wallet for each swap.
- **People who want a trading bot but not its usual risk.** The funds stay in a vault that only its
  owner can withdraw from, and the most the bot can spend is set in advance.
- **Developers building bots or agents on Stellar.** The [vault](contracts/vault/src/lib.rs) is an
  open example of a spending limit that the contract enforces, not the backend.

**For example:** a friend covers lunch and you owe them 2 USDC. You approved them once, so you post
`@Peep_Trade send 2 USDC to @friend` without opening a wallet. If someone took over your X account,
they could only spend what is left of your budget, on swaps to your own wallet or payments to people
you approved. This runs with test tokens today.

## How it works

<p align="center">
  <a href="https://peep-trade.vercel.app/">
    <img src="docs/assets/readme/how-it-works.png" width="900" alt="Fund your vault with XLM or USDC, set your rules and approve who can be paid, post a swap or a payment from a linked account, and the vault acts if the rules pass.">
  </a>
</p>

In the [dashboard](https://peep-trade.vercel.app/app), connect Varial on Testnet, add the AQUA
trustline so your wallet can receive the token, create or recover your vault, set the rules and
deposit test XLM. A guide shows the next step. To pay in USDC, create the second vault from its tab: it has
its own rules, approved people and link with X.

The bot reads these commands in English. Practice mode uses the same
parser with a sample price.

| Command                            | What it requests                           |
| ---------------------------------- | ------------------------------------------ |
| `@Peep_Trade quote 2 XLM to AQUA`  | Estimate the output without spending XLM.  |
| `@Peep_Trade swap 2 XLM to AQUA`   | Request a trade within the current policy. |
| `@Peep_Trade send 2 XLM to @name`  | Pay a recipient the owner approved.        |
| `@Peep_Trade send 2 USDC to @name` | The same, from the USDC vault.             |
| `@Peep_Trade status`               | Ask for the latest order result.           |

## Why Stellar?

Soroban lets the vault check permission, call Aquarius, measure the actual token balances and
pay the owner **in one transaction**. If the pool spends the wrong amount or returns too little
AQUA, the swap, budget deduction and nonce update all roll back together.

The owner can still call the contract through Stellar when the bot is offline.
[See the vault code](contracts/vault/src/lib.rs) · [Inspect the pool and asset IDs](packages/stellar/src/testnet.ts)

## Architecture

<p align="center">
  <a href="docs/assets/readme/architecture.png">
    <img src="docs/assets/readme/architecture.png" width="900" alt="The browser calls Stellar RPC directly for owner actions. Vercel hosts the API and monitor. Supabase stores sessions and orders. The vault calls Aquarius on Stellar Testnet.">
  </a>
</p>

- **Owner actions.** The browser builds and simulates transactions, asks Varial to sign and checks
  the result through Stellar RPC. Wallet keys stay in the wallet.
- **Identity and history.** Fastify verifies a one-time wallet challenge. Supabase stores hashed
  session tokens, account links and orders in a private PostgreSQL schema. The dashboard combines
  on-chain events with the signed-in owner's order history.
- **Order execution.** When enabled, the worker checks the linked X user ID, quotes Aquarius and
  saves the signed transaction and hash before submission. It reconciles uncertain results by hash
  and verifies the output before reporting success. The deployed daily job only checks receipts.

[Design and order lifecycle](docs/architecture.md) · [Deployed worker](apps/api/src/pg/jobs.ts) · [Stellar integration](docs/integration.md)

## Security model

**What if the operator key leaks?** A compromised operator can initiate trades without a genuine
post and spend the remaining authorized budget within the policy, on swaps for the owner or payments
to approved recipients. The vault enforces the spending rules. It cannot verify who posted on X.

| Control  | What enforces it                                                                                                                                     |
| -------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| Identity | Wallet proof, OAuth 2.0 with PKCE, an allowlist and the numeric X account ID bind a link to a vault.                                                 |
| Spend    | The contract checks the operator signature, fixed pool and assets, per-trade cap, remaining budget, policy expiry and order deadline.                |
| Price    | The worker takes the higher of the slippage-adjusted quote and the owner's floor, rounding both up. The contract checks the floor and actual output. |
| Payee    | The contract pays only addresses the owner approved, up to a total for each. It does not know X names: the API links each name to its address.       |
| Replay   | Each successful swap or payment consumes a nonce. Replacing or revoking a policy changes its generation, invalidating older orders.                  |

**Unlinking X** stops new commands through that link. **Revoking on-chain** disables the operator.
An order that settles before revocation takes effect stays settled. Withdrawal remains available
after revocation.

## Testnet evidence

<p align="center">
  <a href="docs/testnet-evidence.md">
    <img src="docs/assets/readme/security-model.png" width="900" alt="Historical Testnet vault. The owner authorized a 5 XLM budget with a 3 XLM trade cap. A 2 XLM swap succeeded. After revocation, a previously signed order failed with PolicyDisabled.">
  </a>
</p>

**The full path, with a real wallet and a real post.** In the [swap from X](#a-real-swap-from-x),
the owner had authorized 3 XLM per swap and 10 XLM in total. After [the transaction](https://stellar.expert/explorer/testnet/tx/a39866cc8b3d774a9bf625a4a53d5d27525d11c4a43d75ff30d6dc2e4eac8f13), 8 XLM of
budget were left.

**Then look at the failed transaction.** In an earlier run, the vault still had funds and 3 XLM of unused budget.
The owner revoked permission in ledger 6,458,640. One ledger later, the contract refused the
already signed order with `PolicyDisabled` (9005).

| Testnet action           | Recorded result               | Stellar Expert                                                                                                          |
| ------------------------ | ----------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| Set policy               | 3 XLM per swap, 5 XLM total   | [0884a6f1](https://stellar.expert/explorer/testnet/tx/0884a6f1030b499dc176944a1b4cd07f6d077205a40bc991aab1f5ed5383d3c6) |
| Swap 2 XLM               | 905.2225125 AQUA to the owner | [5cd5530f](https://stellar.expert/explorer/testnet/tx/5cd5530f59aa575d41a1324f9162c46b84413868b12f21c29be9ae44234c2d5e) |
| Revoke                   | Policy disabled, generation 2 | [48f6388c](https://stellar.expert/explorer/testnet/tx/48f6388c7256e3ccd5e6b870b55fa2c780d67a19680373733351d4c7039360fd) |
| Submit the earlier order | **Failed as expected**        | [3d0d5422](https://stellar.expert/explorer/testnet/tx/3d0d5422ba7056c4889f7af69d81dff3be0867d085b620543332bcc236bfd8bf) |
| Withdraw                 | 8 XLM returned to the owner   | [8009f7e2](https://stellar.expert/explorer/testnet/tx/8009f7e255d957ac3bd072d1474d9ee82ceff2d8ffd30c3813f62446f6bb6907) |

That sequence used the earlier **Lumenix** build. A separate run using the **Peep** build
[swapped 2 XLM for 913.6164877 AQUA](https://stellar.expert/explorer/testnet/tx/c8ade51f0540d7eb3a55b18bac069532afe2c34de6c604867327e33e4ef116bc). A test signer stood in for the wallet extension.
In a [worker restart test](https://stellar.expert/explorer/testnet/tx/56943a4f031bda6c2b7ad2b211df4078277d7f082a68979c364d57a81ae90cca), a 1 XLM order settled once after an interruption.

[Full receipts, build hashes and simulation notes](docs/testnet-evidence.md). Testnet resets and
RPC history limits can affect how long these records remain available.

## Tech stack

<p align="center">
  <img src="docs/assets/readme/ecosystem.png" width="900" alt="Stellar for settlement, Soroban for vault rules, Aquarius for liquidity, Varial for signing and X for commands.">
</p>

| Layer                                                                 | Implementation                                                          |
| --------------------------------------------------------------------- | ----------------------------------------------------------------------- |
| [Dashboard](apps/web)                                                 | React, TypeScript, Vite and the Varial SDK                              |
| [API and worker](apps/api)                                            | Node.js, Fastify and Vercel Functions                                   |
| [Persistence](apps/api/src/pg)                                        | Supabase PostgreSQL in production, SQLite for local development         |
| [Contract](contracts/vault)                                           | Rust compiled to Wasm for Soroban                                       |
| [Shared logic](packages/shared) · [Stellar clients](packages/stellar) | Command parsing, integer token amounts, Stellar SDK and Aquarius quotes |

## How to run

For the public demo, open the [landing page](https://peep-trade.vercel.app/) or the
[Testnet dashboard](https://peep-trade.vercel.app/app). Wallet actions require
[Varial](https://varialwallet.com/) set to **Testnet**. Use test tokens only.

### Run locally

Use Node.js 24 and pnpm 9.15. Start from a fresh checkout.

```bash
git clone --branch develop https://github.com/Lendara-Org/Peep.git
cd Peep
pnpm install --frozen-lockfile
cp .env.example .env
pnpm dev
```

`pnpm dev` starts the web app and the API. Open `http://127.0.0.1:5173`. Local development uses
SQLite. Practice mode needs no credentials.
Keep X and the signing worker off. Setting a local policy for the pinned operator requires the
team's Testnet operator configuration. Never put a user's wallet key in the API.

<details>
<summary><strong>Environment variables</strong></summary>

The defaults in [.env.example](.env.example) are enough for the site and practice mode. These turn on
the rest. Never commit their values.

| Variable                                     | What it is for                                                                 |
| -------------------------------------------- | ------------------------------------------------------------------------------ |
| `OPERATOR_SECRET_KEY`                        | Testnet key of the bot. It signs swaps and payments and is never a user's key. |
| `WORKER_ENABLED`                             | Runs the worker. With X off, it only checks receipts.                          |
| `X_LINK_ENABLED`                             | Lets a wallet link an X account.                                               |
| `X_OAUTH_CLIENT_ID`, `X_OAUTH_CLIENT_SECRET` | The X app that identifies users.                                               |
| `X_ALLOWED_HANDLES`                          | The only X accounts that can link and use the bot.                             |
| `X_BOT_LIVE`                                 | The bot reads X and answers in public. This spends X credits.                  |
| `X_BOT_ID`, `X_BOT_REFRESH_TOKEN`            | The bot's X account and its session.                                           |
| `X_DAILY_MENTIONS`                           | Most posts read in 24 hours.                                                   |
| `X_TRIAL_UNTIL`, `X_TRIAL_WALLET`            | Optional. Limit a live run to 10 minutes, one wallet, one order and reply.     |

</details>

<details>
<summary><strong>Verify the build and replay the checks</strong></summary>

Install Rust via rustup, cargo-deny and PostgreSQL tools (`initdb`, `pg_ctl`, `createdb`) on your
path. The integration tests start a disposable PostgreSQL instance.

```bash
pnpm setup:stellar
pnpm check
pnpm build
pnpm verify:testnet
pnpm verify:cycle
```

- `verify:testnet` reads historical receipts and runs unsigned simulations against Testnet.
- `verify:cycle` runs the compiled vault and Aquarius pool locally with simulated authorizations.
- `demo:swap` simulates the X post but **can submit a real Testnet trade**. It requires an
  authorized operator and funded Testnet vault. See the [CLI](apps/api/src/demo.ts) before use.

</details>

<details>
<summary><strong>Operator notes for running the bot on X</strong></summary>

Live X access can incur charges. Keep `X_LINK_ENABLED`, `X_BOT_LIVE` and `WORKER_ENABLED` off
for the public demo. A live run requires an allowlist, OAuth credentials, a verified bot ID,
the bot's refresh token, the pinned operator and explicit usage limits. Run only one executor.
X rotates refresh tokens, so separate instances must never share the same bot session.

For a limited run like the recorded ones, set `X_TRIAL_WALLET` to the owner's address and
`X_TRIAL_UNTIL` to a Unix time at most 10 minutes ahead. It accepts only
`@Peep_Trade swap 2 XLM to AQUA` or a `send` of 2 XLM or 2 USDC, posted after the bot starts, and turns itself off after one reply.

Register the exact callback for the selected environment.

- Production — `https://peep-trade.vercel.app/api/auth/x/callback`
- Local — `http://127.0.0.1:5173/api/auth/x/callback`

A user must link from a fresh wallet session after authorizing the vault. Changing a policy requires
linking again. [Configuration checks](apps/api/src/config.ts) · [Bot implementation](apps/api/src/bot)

</details>

## Current status

| Available now        | Scope                                                                                                                                          |
| -------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| Public website       | English and Spanish UI, practice mode with a sample price, Testnet vault dashboard and [API health](https://peep-trade.vercel.app/api/health). |
| Verified on Testnet  | Deposits, policy changes, Aquarius swaps, payments in XLM and USDC, revocation, refusal after revocation and withdrawals.                      |
| Verified with real X | One swap and two payments, in XLM and USDC, each with its post, transaction and public reply. The bot is limited to the team's accounts.       |
| Simulated            | The sample price and commands in practice mode, and the posts in the earlier swaps of the [evidence](docs/testnet-evidence.md).                |
| Not running yet      | X on the public site. That deployment only checks receipts, and its database can link only XLM vaults.                                         |

## Roadmap

- Test recovery across wallet reconnects and worker interruptions during a live X run.
- Host the bot, so that it does not depend on a team computer.
- Arrange an independent contract review before considering real funds.

## Team

[Anouk Rímola](https://github.com/AnoukRImola) · [Elisa Araya](https://github.com/mariaelisaaraya) · [Karen Giannetto](https://github.com/KaruG1999)

Contributions go through pull requests to `develop`. Read the [contributor guide](AGENTS.md) and
run `pnpm check` before opening a pull request.

<p align="center">
  <a href="https://peep-trade.vercel.app/#peeps"><img src="docs/assets/readme/peeps.png" width="420" alt="Five Peeps. Find out which one is yours."></a>
</p>

## License

[Apache License 2.0](LICENSE)
