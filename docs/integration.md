# Stellar and Aquarius integration

Read from Stellar testnet and the Aquarius documentation on 2026-12-24, and tested with real swaps on
2026-12-26. The transactions are in [testnet-evidence.md](testnet-evidence.md).

## Network

- Passphrase `Test SDF Network ; September 2015`, protocol 30 (RPC `getNetwork`)
- RPC: `https://soroban-testnet.stellar.org`
- Aquarius API: `https://amm-api-testnet.aqua.network/api/external/v2`

Testnet is reset a few times a year, which removes accounts and pools.

## Contracts

- Router: `CBCFTQSPDBAIZ6R6PJQKSQWKNKWH2QIV3I4J72SHWBIK3ADRRAM5A6GD`
- XLM/AQUA pool, constant product, 0.3% fee:
  `CCSXYUVLYALKJGIIYMGYLZI447VS6TDWFTVDL43B4IKK2WERHLWUVCRC`
- Pool index: `9ac7a9cde23ac2ada11105eeaa42e43c2ea8332ca0aa8f41f58d7160274d718e`
- XLM: `CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC`
- AQUA: `CDNVQW44C3HALYNVQ4SOBXY5EWYTGVYXX6JPESOLQDABJI5FC5LTRRUE`, issued by
  `GAHPYWLK6YRN7CVYZOO4H3VDRZ7PVF5UJGLZCSPAEIKJE2XSWF5LAGER`

The USDC vault uses another pool of the same kind, and does not swap in it:

- USDC/XLM pool, constant product, 0.3% fee:
  `CAYBMZYJCOMMOHOGOGBK7ANIKF3JPZAL4D7SWAPVPHC4WBMOUT5DJN5B`
- USDC: `CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA`, issued by Circle's
  `GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5`. Free from https://faucet.circle.com.

The XLM/AQUA pool comes from the Aquarius API and itself reports these two tokens. A unit test derives both
token contract IDs from their assets.

## Swap functions

Taken from the interface of the deployed contracts:

```text
router.swap(user, tokens, token_in, token_out, pool_index, in_amount: u128, out_min: u128) -> u128
pool.swap(user, in_idx: u32, out_idx: u32, in_amount: u128, out_min: u128) -> u128
pool.estimate_swap(in_idx: u32, out_idx: u32, in_amount: u128) -> u128
```

In this pool XLM is index 0 and AQUA is index 1. When read, it held 13,100.8214121 XLM and
4,030,696.4218239 AQUA, and estimated 613.3955499 AQUA for 2 XLM.

## Authorization for a contract caller

The Aquarius authorization page only covers swaps signed by an account. This was found by testing a
contract that swaps its own XLM:

- **Pool:** `authorize_as_current_contract` with one entry, `XLM.transfer(contract, pool, amount)`.
- **Router:** one entry, `pool.swap(contract, 0, 1, amount, out_min)`, with that same transfer nested
  inside it.
- With no entry the token refuses the transfer, and the whole transaction fails.

**Decision:** the vault calls the pool. It authorizes one exact transfer and depends on one contract
fewer. The router would only help with routes, which the MVP does not have.

## Trustline

The owner needs an AQUA trustline before a swap. Without it an account swap fails in simulation with
`Error(Contract, #13)`. A contract needs none to hold AQUA. The dashboard must check the owner's
trustline before a deposit.

## Errors

Errors from the token and the pool reach the client with their own number, so they could be confused
with the vault's. The vault numbers its errors from 9001; `contracts/vault/src/error.rs` lists them.

## Deploying a vault

The owner must be the source account of the deployment. When another account sent it, simulation
refused the owner's authorization.

## Reproduce

```bash
stellar contract info interface --network testnet --id <CONTRACT_ID>
stellar contract invoke --network testnet --send=no --source-account <ANY_FUNDED_ACCOUNT> \
  --id CCSXYUVLYALKJGIIYMGYLZI447VS6TDWFTVDL43B4IKK2WERHLWUVCRC -- get_reserves
```
