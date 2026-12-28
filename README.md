<div align="center">
  <a href="https://peep-rho.vercel.app/">
    <img src="docs/assets/readme/hero.png" width="900" alt="Peep — Post it. Swap it. Stellar Hacks: Full Orbit.">
  </a>

  <h1>Peep · XLM to AQUA</h1>
  <p><strong>Request a swap from X. Let your Stellar vault enforce the rules.</strong><br>
  <sub>Testnet only · Live wallet dashboard · Simulated X commands</sub></p>
  <p>
    <a href="https://peep-rho.vercel.app/"><strong>Try the demo</strong></a> &nbsp;·&nbsp;
    <a href="https://peep-rho.vercel.app/app"><strong>Open the live app</strong></a> &nbsp;·&nbsp;
    <a href="#testnet-evidence">Verify a swap</a> &nbsp;·&nbsp;
    <a href="https://peep-rho.vercel.app/api/health">API health</a> &nbsp;·&nbsp;
    <a href="https://github.com/Lendara-Org/Peep">GitHub</a>
  </p>
  <p>
    <img alt="Stellar Testnet" src="https://img.shields.io/badge/Stellar-Testnet-87cedc?labelColor=080706">
    <img alt="Soroban Rust" src="https://img.shields.io/badge/Soroban-Rust-f7d254?labelColor=080706">
    <img alt="Aquarius XLM to AQUA" src="https://img.shields.io/badge/Aquarius-XLM_%E2%86%92_AQUA-e49be0?labelColor=080706">
    <img alt="Vercel Node.js" src="https://img.shields.io/badge/Vercel-Node.js-fbefe2?labelColor=080706">
    <img alt="Supabase PostgreSQL" src="https://img.shields.io/badge/Supabase-PostgreSQL-ddf3e4?labelColor=080706">
  </p>
</div>

**How much control would you give a trading bot?** With Peep, you can authorize up to 3 XLM per
trade and 5 XLM in total. Your Soroban vault checks each request, swaps through Aquarius and
sends the AQUA straight to your wallet. You can revoke access at any time.

**Try it without a wallet.** [Open Peep](https://peep-rho.vercel.app/), select **Try a sample post**
and drag the swap size from 2 to 6 XLM. With the limit at 3 XLM, the result changes from
**Would swap** to **Blocked**.

<p align="center">
  <a href="https://peep-rho.vercel.app/">
    <img src="docs/assets/readme/demo.gif" width="900" alt="Live site recording. A 6 XLM practice order exceeds the 3 XLM limit. Returning to 2 XLM passes. The dashboard opens at Connect Varial.">
  </a>
  <br>
  <sub>Recorded on the public site · Sample price in practice mode · No funds move</sub>
</p>

> **Stellar Testnet only.** The dashboard is live. Public X linking, mention polling and replies
> are off. The [recorded swaps](#testnet-evidence) settled on Testnet with simulated commands.
> The contracts have not been independently audited.

## The problem

You spot a trade in a conversation on X. You could leave the conversation, open a wallet, check
a quote and sign. Or you could let a bot trade for you. What should that bot be able to do if
someone takes over its account?

## Our solution

Peep gives each owner a personal Soroban vault. The owner deposits XLM and signs a policy that
names one operator, limits each trade, caps total spending and sets a minimum exchange rate and
expiry. The operator can request one kind of trade, **XLM → AQUA**, through a fixed Aquarius pool.

The operator cannot withdraw the deposit, change the rules or choose a recipient. The owner can
revoke permission and withdraw the remaining balance directly from the vault.

## How it works

<p align="center">
  <a href="https://peep-rho.vercel.app/">
    <img src="docs/assets/readme/how-it-works.png" width="900" alt="Connect Varial and fund the vault, set spending rules, request a swap from a linked account when X is enabled, and receive AQUA in the owner wallet.">
  </a>
</p>

In the [dashboard](https://peep-rho.vercel.app/app), connect Varial on Testnet, add the AQUA
trustline so your wallet can receive the token, create or recover your vault, set the rules and
deposit test XLM.

The playground uses the bot’s English command parser with a sample price. Try these commands
there while public X access is off.

| Command                           | What it requests                           |
| --------------------------------- | ------------------------------------------ |
| `@Peep_Trade quote 2 XLM to AQUA` | Estimate the output without spending XLM.  |
| `@Peep_Trade swap 2 XLM to AQUA`  | Request a trade within the current policy. |
| `@Peep_Trade status`              | Ask for the latest order result.           |

## Why Stellar?

Soroban lets the vault check permission, call Aquarius, measure the actual token balances and
pay the owner **in one transaction**. If the pool spends the wrong amount or returns too little
AQUA, the swap, budget deduction and nonce update all roll back together.

The owner can still call the contract through Stellar when the bot is offline.
[See the vault code](contracts/vault/src/lib.rs) · [Inspect the pool and asset IDs](packages/stellar/src/testnet.ts)

## Architecture

<p align="center">
  <a href="docs/assets/readme/architecture.svg">
    <img src="docs/assets/readme/architecture.svg" width="900" alt="The browser calls Stellar RPC directly for owner actions. Vercel hosts the API and monitor. Supabase stores sessions and orders. The vault calls Aquarius on Stellar Testnet.">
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
post and spend the remaining authorized budget within the policy. The vault enforces the spending
rules. It cannot verify who posted on X.

| Control  | What enforces it                                                                                                                                     |
| -------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| Identity | Wallet proof, OAuth 2.0 with PKCE, an allowlist and the numeric X account ID bind a link to a vault.                                                 |
| Spend    | The contract checks the operator signature, fixed pool and assets, per-trade cap, remaining budget, policy expiry and order deadline.                |
| Price    | The worker takes the higher of the slippage-adjusted quote and the owner's floor, rounding both up. The contract checks the floor and actual output. |
| Replay   | Each successful swap consumes a nonce. Replacing or revoking a policy changes its generation, invalidating older orders.                             |

**Unlinking X** stops new commands through that link. **Revoking on-chain** disables the operator.
An order that settles before revocation takes effect stays settled. Withdrawal remains available
after revocation.

## Testnet evidence

<p align="center">
  <a href="docs/testnet-evidence.md">
    <img src="docs/assets/readme/security-model.svg" width="900" alt="Historical Testnet vault. The owner authorized a 5 XLM budget with a 3 XLM trade cap. A 2 XLM swap succeeded. After revocation, a previously signed order failed with PolicyDisabled.">
  </a>
</p>

**Start with the failed transaction.** The vault still had funds and 3 XLM of unused budget.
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
  <img src="docs/assets/readme/ecosystem.png" width="900" alt="Stellar for settlement, Soroban for vault rules, Aquarius for liquidity, Varial for signing and X for gated commands.">
</p>

| Layer                                                                 | Implementation                                                          |
| --------------------------------------------------------------------- | ----------------------------------------------------------------------- |
| [Dashboard](apps/web)                                                 | React, TypeScript, Vite and the Varial SDK                              |
| [API and worker](apps/api)                                            | Node.js, Fastify and Vercel Functions                                   |
| [Persistence](apps/api/src/pg)                                        | Supabase PostgreSQL in production, SQLite for local development         |
| [Contract](contracts/vault)                                           | Rust compiled to Wasm for Soroban                                       |
| [Shared logic](packages/shared) · [Stellar clients](packages/stellar) | Command parsing, integer token amounts, Stellar SDK and Aquarius quotes |

## Getting started

For the public demo, open the [landing page](https://peep-rho.vercel.app/) or the
[Testnet dashboard](https://peep-rho.vercel.app/app). Wallet actions require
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

Open `http://127.0.0.1:5173`. Local development uses SQLite. Practice mode needs no credentials.
Keep X and the signing worker off. Setting a local policy for the pinned operator requires the
team's Testnet operator configuration. Never put a user's wallet key in the API.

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
<summary><strong>Operator notes for an approved X trial</strong></summary>

Live X access can incur charges. Keep `X_LINK_ENABLED`, `X_BOT_LIVE` and `WORKER_ENABLED` off
for the public demo. An approved trial requires an allowlist, OAuth credentials, a verified bot ID,
the bot's refresh token, the pinned operator and explicit usage limits. Run only one executor.
X rotates refresh tokens, so separate instances must never share the same bot session.

Register the exact callback for the selected environment.

- Production — `https://peep-rho.vercel.app/api/auth/x/callback`
- Local — `http://127.0.0.1:5173/api/auth/x/callback`

A user must link from a fresh wallet session after authorizing the vault. Changing a policy requires
linking again. [Configuration checks](apps/api/src/config.ts) · [Bot implementation](apps/api/src/bot)

</details>

## Current status

| Available now                 | Scope                                                                                                                                        |
| ----------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| Public website                | English and Spanish UI, practice mode with a sample price, Testnet vault dashboard and [API health](https://peep-rho.vercel.app/api/health). |
| Verified on Testnet           | Deposits, policy changes, Aquarius swaps, revocation, refusal after revocation and withdrawals.                                              |
| Implemented with gated access | X linking, mention processing and public replies. The public deployment runs in monitor mode. A live X round trip remains unverified.        |

## Roadmap

- Run a capped, opt-in X trial and match the public reply to a verified Testnet receipt.
- Test recovery across wallet reconnects and worker interruptions during that flow.
- Arrange an independent contract review before considering real funds.

## Team

[Anouk Rímola](https://github.com/AnoukRImola) · [Karen Giannetto](https://github.com/KaruG1999) · [Maria Elisa Araya - 3lisa](https://github.com/mariaelisaaraya)

Contributions go through pull requests to `develop`. Read the [contributor guide](AGENTS.md) and
run `pnpm check` before opening a pull request.

## License

[Apache License 2.0](LICENSE)
