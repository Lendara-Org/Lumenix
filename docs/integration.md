# Stellar and Aquarius integration

Read from Stellar testnet and the Aquarius documentation on 2026-12-24. No Lumenix transaction has
been sent yet.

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

The pool comes from the Aquarius API and itself reports these two tokens. A unit test derives both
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

## Still to prove

- The exact authorization a contract needs to swap its own funds. The Aquarius pages read so far
  show no example of it.
- That the owner needs an AQUA trustline to receive the output, and how a missing one fails.

## Reproduce

```bash
stellar contract info interface --network testnet --id <CONTRACT_ID>
stellar contract invoke --network testnet --send=no --source-account <ANY_FUNDED_ACCOUNT> \
  --id CCSXYUVLYALKJGIIYMGYLZI447VS6TDWFTVDL43B4IKK2WERHLWUVCRC -- get_reserves
```
