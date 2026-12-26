# Testnet evidence

Only transactions that Stellar RPC reported as `SUCCESS` are listed. Testnet is reset a few times a
year, so these links will stop working.

## Aquarius spike, 2026-12-26

- Owner: `GACW2RDYWIRVCQE5EOXR7FEZANCYXGJR4PFQBKQOR7DWPQRRLQKPVSZD`
- Operator: `GAQE5GR43AK5FYJFCEPBZRTWDFHAYYJDMVW62F4OK5ACSNJJPTIYRFQA`
- Spike contract: `CANFMALZTO3K4GTE5KWAG4TOQ2TSIOB26T2IDWIZB6EB5RHZT6X6HXXQ`
- Wasm hash: `ee102d092f9d57a880af55abb379f2a869d50895c709364b0ceea7fadf8f6a03`

| Step                                    | Result           | Ledger  | Transaction                                                                                                             |
| --------------------------------------- | ---------------- | ------- | ----------------------------------------------------------------------------------------------------------------------- |
| Owner adds the AQUA trustline           | Done             | 6458122 | [b61f2f0e](https://stellar.expert/explorer/testnet/tx/b61f2f0ef03fe77af83d7909fdb35d082eac530842352726c845b2e837cad196) |
| Owner swaps 2 XLM on the pool           | 906.2120822 AQUA | 6458123 | [8be77dd0](https://stellar.expert/explorer/testnet/tx/8be77dd06c14b63cd72d23ece6badb99fce302fe54c16d5f103539283c54f1a7) |
| Spike contract deployed                 | Done             | 6458137 | [da418d90](https://stellar.expert/explorer/testnet/tx/da418d9074538c1bc6664393b124e041e22f3919d9d8061ae2f8b59884b7f007) |
| Owner funds the contract                | 6 XLM            | 6458138 | [b1ca961c](https://stellar.expert/explorer/testnet/tx/b1ca961c3cbd9bf59810d56aa01931c1f6a760bb7d25cd8eeb2331d6d5c5b129) |
| Contract swaps 2 XLM through the pool   | 905.8820454 AQUA | 6458140 | [81491cdc](https://stellar.expert/explorer/testnet/tx/81491cdc798dd171476268e594e9232ecfeb6a8d967059880337c0bcfaf575d3) |
| Contract swaps 2 XLM through the router | 905.5521889 AQUA | 6458141 | [fda3bbde](https://stellar.expert/explorer/testnet/tx/fda3bbde6a9faa4b534cd071f917c205fc2af907d6c47e74be512e775bf665fd) |

The operator signed both contract swaps and the AQUA went to the owner in the same transaction.
Afterwards the contract held 2 XLM and 0 AQUA, and the owner held 2,717.6463165 AQUA, the exact sum
of the three swaps.

These were refused during simulation, so they have no transaction:

- A swap by the owner before the trustline existed: `Error(Contract, #13)`.
- A contract swap that did not authorize the XLM transfer: `Error(Auth, InvalidAction)`.
- A contract swap with a minimum above the market: pool error `#2006`.

Not proven here: that the network refuses a swap signed by someone other than the operator. The CLI
stopped earlier, because it lacked the operator's signature.
