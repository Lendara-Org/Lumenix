# Scenario C · local Trustless Work demo

Use Node 24, pnpm 9.15, Git and the repository Rust toolchain. First setup downloads public dependencies. No X, wallet provider, network account or API key is required.

```sh
pnpm install --frozen-lockfile
pnpm setup:stellar
pnpm test:escrow
pnpm demo:escrow
```

Open [Peep on loopback](http://127.0.0.1:5192/escrow). One in-memory trial runs per server. Reloading keeps it. Stopping the server discards it. Browser keys stay in IndexedDB. Use a fresh server when switching between independent groups of profiles.

1. Start as Sol. Create and fund 2 AAA for the simulated @nico_demo (X ID 202). Check that there are zero milestones.
2. Copy the private invitation into a new tab, or continue as Nico. Link Nico's wallet. With separate browser profiles on this machine, refresh the original window to continue as Sol and Luna. Refresh Nico's window for the payout request.
3. Confirm the exact wallet as Sol. Approve as Luna. Request as Nico. The receiver-only release fails with `ReleaseError 2`. Release as Luna and verify 1.994 AAA delivered and 0.006 AAA charged.
4. Reset and fund again. Try expiry as Sol. The host advances ledger time past the local deadline. Withdrawals by Sol and by the dispute resolver fail with `EscrowError 25` and `5`. The 2 AAA remain held. Reset only discards the sandbox.

## What runs

[Official Multi Release V2 source](https://github.com/Trustless-Work/trustlesswork-smart-contract-stellar/tree/3c52edde586f561b77221ef715ae1f7a41f3f090/contracts/escrow/src) is compiled with its lockfile and checked against a pinned Wasm hash. The host registers the Wasm directly, uses a synthetic Stellar asset, mocks Soroban authorization and verifies requested principals. Peep verifies real local Ed25519 message signatures separately. The SDK builds approval and release requests through an in-process transport. Amount-bearing calls use the Wasm ABI with integer units. No factory, remote API, XDR submission, live OAuth or real token is tested.

The X identity, invitation, receiver request and seven-day deadline are Peep rules. The contract allows the admin to add a milestone after funding and does not commit the original X identity. Luna can approve and release without an on-chain request from Nico. Funded role changes fail with code 9. There is no verified timeout refund. **Unsafe for real funds.**

For optional browser QA with Playwright and Chromium available, build the preview with `node apps/web/build-payments.js --escrow`, run `node apps/api/src/payments/demo.ts --escrow --check` and then `node scripts/check-escrow.js` in a second terminal. Restart the check server for `node scripts/check-escrow.js --two-browsers`. Regular `pnpm check` uses a test double for the host. `pnpm test:escrow` runs the Rust tests and the API suite against the pinned Wasm.
