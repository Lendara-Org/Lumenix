# AGENTS.md

Peep lets a user swap Stellar assets by mentioning a bot on X. A Soroban vault, one per user,
enforces what the bot may do. Read [docs/architecture.md](docs/architecture.md) before changing
behavior and [docs/integration.md](docs/integration.md) before touching Aquarius or Stellar code.

## Layout

- `apps/web`: React landing page (`src/landing`) and dashboard (`src/app`). Texts are in
  `src/i18n`, in English and Spanish.
- `apps/api`: Fastify API and the order worker, with SQLite.
- `packages/shared`: code with no network access, such as amount handling.
- `packages/stellar`: Stellar and Aquarius configuration and clients.
- `contracts/vault`: the Soroban vault.

## Commands

- `pnpm install`: install dependencies and Git hooks.
- `pnpm dev`: run the web app and the API.
- `pnpm demo:swap <VAULT_ID> "<post>"`: run a simulated X post against testnet.
- `pnpm check`: everything CI checks except the secret scan, npm audit, builds and commit messages.
- `pnpm build`: build the web app and the contract Wasm. Run `pnpm setup:stellar` once
  before.
- `pnpm format`: format TypeScript, docs and Rust.

## Rules that must not break

1. Testnet only. Reject any other network at startup.
2. The backend never asks for, receives or stores a user's secret key.
3. Limits are enforced by the contract. Backend checks are only for early, readable errors.
4. The operator can never withdraw, change the policy or choose who receives funds.
5. Token amounts are `bigint` in TypeScript, integers in Rust and strings in JSON. Never `number`.
6. A swap is confirmed only when Stellar RPC reports success and the output was verified.
7. An order with an unknown result is reconciled by hash. It is never sent again blindly.
8. Resolve assets by contract ID, never by ticker alone.
9. Say what is simulated or pending. Do not document as working what has not run.

## Workflow

- Branch from `develop` and open pull requests against it. `main` only receives `develop`.
- Commits follow Conventional Commits, in English, with at most 14 words. A hook checks it.
- New behavior comes with tests, including the cases that must be refused.
- Pin dependency versions and commit lockfiles.
