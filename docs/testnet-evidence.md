# Testnet evidence

Every status below was read from Stellar RPC. Testnet is reset a few times a
year, so these links will stop working.

## USDC payment from a real X post, 2026-12-29

The same owner paid the same recipient in Circle's test USDC, from a separate vault created in the
dashboard with the Varial extension. The API ran in the limited mode of `X_TRIAL_UNTIL`.

- Vault: `CBD3SDG5JXBH5UXVMZ2JROFDKVLXTFIH6E2WZLGRSO54BDCOFVOMXOPS`, with 10 USDC and the Wasm hash
  `afe6ced928a1f623df810261f0973b887be73b089dd32100c5f7351549a7a971`
- Policy: 3 USDC per order and 10 USDC in total. Recipient approved for up to 7 USDC.

| Time (UTC) | Step                                                              | Evidence                                                                                                                |
| ---------- | ----------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| 23:15:02   | The linked account posts `@Peep_Trade send 2 USDC to @karu_giann` | [Post](https://x.com/Anouk_Rimola/status/2138051193327042579)                                                           |
| 23:15:22   | 2 USDC sent to the recipient, ledger 6512492                      | [f6a26491](https://stellar.expert/explorer/testnet/tx/f6a264915a4e2fdefbfb2ab476b29ccd7eefbfa6f3fec14327d9edf5ef0f59c2) |
| After it   | The bot answers and turns itself off                              | [Reply](https://x.com/Peep_Trade/status/2138051283500097595)                                                            |

The recipient's balance went from 6446.2816425 to 6448.2816425 USDC. Afterwards the vault held 8 USDC,
with 8 USDC of budget left, an allowance of 5 USDC for the recipient and the nonce at 1.

## Payment from a real X post, 2026-12-29

A post paid another X user from the owner's vault. The API ran on a team computer in the limited mode
of `X_TRIAL_UNTIL`, which allows one order and one reply.

- Owner: `GASTGRVMFUXWUDXSWG6NHCZY4BPT43YAA34RUN2C35ISXM4IV4JSWWVP`
- Vault: `CCKHVSMK7KWEUGVSCQGNIDTYNNRR64BZIA5EV7AEYLUM4ISTJGJ2DJOI`, with the Wasm hash
  `afe6ced928a1f623df810261f0973b887be73b089dd32100c5f7351549a7a971`
- Policy: 3 XLM per order, 10 XLM in total,
  [7269a4fb](https://stellar.expert/explorer/testnet/tx/7269a4fbd0595d9fa905cf87ff34a63da1659a858519547cccf70b714405f0dc)
- Deposit: 5 XLM, [529f6757](https://stellar.expert/explorer/testnet/tx/529f6757a5577dfdc3ad63fdcd98136b995ce9d620f57a84905f67d617822635)
- Recipient: `GC4NA75MPXPVZD26HMIWCG5GPZU4COFFAAHLLZ4DKAZFZS3XWIDZ35HJ`, saved as `@karu_giann` and
  approved by the owner for up to 5 XLM,
  [9dd833ab](https://stellar.expert/explorer/testnet/tx/9dd833ab4204dcab611b8dd2b88bfb49f2f7f80e9feb5af44b613f7e64bf72b0)

| Time (UTC) | Step                                                             | Evidence                                                                                                                |
| ---------- | ---------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| 22:21:18   | The linked account posts `@Peep_Trade send 2 XLM to @karu_giann` | [Post](https://x.com/Anouk_Rimola/status/2138037673944342888)                                                           |
| 22:21:42   | 2 XLM sent to the recipient, ledger 6511848                      | [01d02137](https://stellar.expert/explorer/testnet/tx/01d021372a98d6a917f71519aa7cb149096d7e2a0e22f384603ec0e302242015) |
| After it   | The bot answers and turns itself off                             | [Reply](https://x.com/Peep_Trade/status/2138037774187934199)                                                            |

The recipient's balance went from 7497.8916174 to 7499.8916174 XLM. Afterwards the vault had 8 XLM of
budget left, the recipient's allowance was 3 XLM and the nonce was 1. The run read one post and sent
one reply.

## Payments from the vault, 2026-12-29

A script signed for the owner, a new account made for this test, and for the bot's account. It
used no real X post and no wallet extension.

- Wasm hash: `afe6ced928a1f623df810261f0973b887be73b089dd32100c5f7351549a7a971`, uploaded in
  [d59571c3](https://stellar.expert/explorer/testnet/tx/d59571c33cf5becb83d6be5e474675d87bcf940d558409404b3520b68722a07e).
- Owner: `GB5QFMWOQILZB7FNOCVOSYNX2NYX7ZJPHOS4JTLYPMNV6L37IYSOOGDM`
- Vault: `CAAVQYXMOWYQPNDOXC3LHPONUV224FWNNW5PEQK25YCMTOI2F4MBBEBY`, with 10 XLM deposited
- Recipient: `GCG2R2ETKZQ3GDTE6YUZE2AXZXZDBTO5JB3KKYLIFI5HKRSSCXOGVROG`

| Step                              | Result                             | Status  | Ledger  | Transaction                                                                                                             |
| --------------------------------- | ---------------------------------- | ------- | ------- | ----------------------------------------------------------------------------------------------------------------------- |
| Owner approves the recipient      | 4 XLM in total                     | SUCCESS | 6507267 | [33648405](https://stellar.expert/explorer/testnet/tx/33648405ccb796ed7c0918405b76d2a36acff71af5dc8f29ea50d9e5bd66c7bf) |
| Operator pays 2 XLM               | 2 XLM to the recipient             | SUCCESS | 6507268 | [6b50097d](https://stellar.expert/explorer/testnet/tx/6b50097de8d46e38ca5bfa169c2033e794205edd8a14512c70f6050299c41612) |
| Owner removes the recipient       | Allowance 0                        | SUCCESS | 6507269 | [fe7c1d85](https://stellar.expert/explorer/testnet/tx/fe7c1d852017c6c00fa5a7842c03ee7cae5da51703c87fba7177d5f298adcc2e) |
| Payment signed before the removal | Refused: `PayeeNotApproved` (9017) | FAILED  | 6507270 | [536f3eb9](https://stellar.expert/explorer/testnet/tx/536f3eb942733d7f7b650919ec27d9055e8ff4493b702bc64101965e8ad9cf36) |

The same vault then swapped 1 XLM for 327.2593366 AQUA, ledger 6507278,
[647f8fd4](https://stellar.expert/explorer/testnet/tx/647f8fd473bbcaad7ca5769dbb845498619bd25d78b4175d20270edf577df74b).

Later that day, `pnpm demo:swap` ran two simulated posts, `@Peep_Trade send 1 XLM to @test_payee`,
through the bot's parser, database and worker, with an allowance of 1.5 XLM. The first
[paid 1 XLM](https://stellar.expert/explorer/testnet/tx/0ae97a9fcbf4d94d1e31c00a1fafea98bc29f6c2b28118fa2103d0f3362c55b7). The second was rejected before signing, above the allowance.

The dashboard ran in a real browser against that vault. A script signed with the throwaway key in place
of Varial, and a local API kept the name. It
[approved the recipient for 3 XLM](https://stellar.expert/explorer/testnet/tx/fd4377e6c9c05715be39723c4a6b5258d676a76bae15b0b5866a460a09e54a54) and
[removed it](https://stellar.expert/explorer/testnet/tx/7afea40871ffd091bbfb97b6597fc352cedaaa6ec238e0c17a1a4e46ea132e97).

In the same way, a throwaway wallet with a swaps-only vault holding 3 XLM
[created its second vault](https://stellar.expert/explorer/testnet/tx/ed85db6265b9b724ad509cf7bc20a07f72f27ba69849e9a3098a8d046358a98a), [withdrew the 3 XLM](https://stellar.expert/explorer/testnet/tx/71712511ac51ccfdc4a94e2b0f8bcc053cce39f8227c054b025c038ce8d8344b) from the first one, and then set
rules and [deposited 10 XLM](https://stellar.expert/explorer/testnet/tx/445f50aedd7ae69312a051276dcef9c7817a6260461d711528119b1c616b49d6) in the new one.

In simulation, the vault also refused a payment before the approval (9017) and one above the
allowance (9018).

The first attempt to create a vault stopped at the client's fee limit. The new code had seven days of
life left, and the first vault would have paid 18.5 XLM to renew it. It was renewed for 120 days in
[b2002fa6](https://stellar.expert/explorer/testnet/tx/b2002fa64aac99bf97f6b82a898f853b2cd8fd1ada5191f45bcccc855424530b).

## Payments in USDC, 2026-12-29

A script signed for a throwaway owner and for the bot's account. It used no real X post and no wallet
extension.

- Owner: `GCRH57TK6FAO2TBMAUU4SRPEI2HTCOM2MAO7XI6KVY7IXORFRMQBUBJB`
- Vault: `CCFXO24NVBOSNLDKRVUDHBIY65Q3EGTGRSXQZBVFKCL6U2Z2LMZ73BKN`
- Recipient: `GAQXQDN437F6NOZWYYG4RXRTWLUA5V72J76KZQL7AX277COSPF7WAAU3`

| Step                  | Result                                  | Transaction                                                                                                             |
| --------------------- | --------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| Create the USDC vault | Holds USDC, only pays                   | [2fdc0ea4](https://stellar.expert/explorer/testnet/tx/2fdc0ea4cf36ce7c2bf0bbafdf6c7e83f328fbe27cad8ca0564c8fbe9006f506) |
| Set rules             | 3 USDC per payment, 10 in total         | [a5cbb565](https://stellar.expert/explorer/testnet/tx/a5cbb5654e01f58bdf8cce6753d782005c14d54ceb604ffe34d95af8b792d047) |
| Deposit               | 5 USDC                                  | [d41214a4](https://stellar.expert/explorer/testnet/tx/d41214a44ee62da3750f749ce9a430477da4b0e3597bd849a3bd0ecf13e13a0e) |
| Approve the recipient | 4 USDC in total                         | [7e36e91c](https://stellar.expert/explorer/testnet/tx/7e36e91c8eddcb1c615e00a999261b1bc2b48f6a342debf9c5e85a0a0bcae43c) |
| Operator pays         | 2 USDC to the recipient, ledger 6512144 | [9e581720](https://stellar.expert/explorer/testnet/tx/9e581720d4ac237412b79cd5df83c1bae5b5be210bf22c00c96cfc3058b3bacd) |
| Withdraw              | 3 USDC to the owner                     | [be2c420c](https://stellar.expert/explorer/testnet/tx/be2c420c4befdd8d6ee85dd159f3bdba3fc0b4d8cbe1b12f7cf1a8cea54156c1) |
| Revoke                | Peep off                                | [1f292970](https://stellar.expert/explorer/testnet/tx/1f292970a726187ce06184b4da6406b886c03351017b8dd7b8c32b255b27d7e4) |

In simulation, the vault refused a swap with a low minimum (9012), a swap at the rate of its rules
(2006, from the pool), a payment to someone not approved (9017), one above the maximum per order (9010)
and one to an approved wallet without a USDC trustline (13, from the token).

The dashboard then did the same steps in a real browser with another throwaway wallet, except the
payment. A script signed in place of Varial, and the answers of the API were simulated.

## Swap from a real X post, 2026-12-28

The first complete run with the real X and the real Varial extension. The API ran on a team computer
in the limited mode of `X_TRIAL_UNTIL`, which allows one swap and one reply.

- Owner: `GASTGRVMFUXWUDXSWG6NHCZY4BPT43YAA34RUN2C35ISXM4IV4JSWWVP`
- Vault: `CD4T6SDKQRGEZOVZ7H5VU5VPLWBMPZAJ437USVMZVHPSIUTJ55DSK7IZ`, with the current Wasm hash
- Policy: 3 XLM per swap, 10 XLM in total, at least 294 AQUA per XLM,
  [e2ad5b3d](https://stellar.expert/explorer/testnet/tx/e2ad5b3d77803032c8949a41b5435fb15d260473bb467e9cc8889a11c4c37e16).
- Deposits: 20 XLM in two transactions,
  [d3858a65](https://stellar.expert/explorer/testnet/tx/d3858a65322e990a34a546d3e3f1f7e159140bff9e5c025f2ef0a9c1769f1a6c) and
  [241f11c9](https://stellar.expert/explorer/testnet/tx/241f11c9ed758b9ababb762f034dcc47236cc7c48824754973d0d201cfdcc6fb).

| Time (UTC) | Step                                                      | Evidence                                                                                                                |
| ---------- | --------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| 20:04:40   | The linked account posts `@Peep_Trade swap 2 XLM to AQUA` | [Post](https://x.com/Anouk_Rimola/status/2137640897680740428)                                                           |
| 20:04:56   | 2 XLM swapped for 655.1968226 AQUA, ledger 6492927        | [a39866cc](https://stellar.expert/explorer/testnet/tx/a39866cc8b3d774a9bf625a4a53d5d27525d11c4a43d75ff30d6dc2e4eac8f13) |
| 20:04:58   | The bot has answered and turned itself off                | [Reply](https://x.com/Peep_Trade/status/2137640972297101633)                                                            |

Afterwards the vault held 18 XLM, the policy had 8 XLM of budget left and the nonce was 1. The run
read one post and sent one reply. An attempt minutes before stopped before reading X, because the
bot's saved session was no longer valid; its account had to be authorized again.

## Rename to Peep, 2026-12-27

The project was called Lumenix until this date. Renaming the contract package changed the Wasm hash,
not the source, so earlier evidence below refers to the previous build.

- New Wasm hash: `9b2909652653f47f9d284735252766f236e693b1d9ee406670a99a9aacdf2692`, uploaded in
  [53c7acdc](https://stellar.expert/explorer/testnet/tx/53c7acdcbf3edd45cffce454f2073b770575c32cc5d4f6b5708c0363290e7178).
- The bot accepts vaults of both builds.

## Dashboard, 2026-12-27

Run in a real browser, from an empty wallet, with a test script signing in place of the extension.

- Owner: `GDJ5253LITZRCRATGVGBOC32TGK4T7PLBMSZIAKPQ4NBFKZJGVQ5YX4P`
- Vault: `CAPAYCESQNTWXIZIWTEDAG5OFBXRAGT2J7GOH3Q4XXD5TOJUXDT5EK55`, with the new Wasm hash
- The five setup steps, then `swap 2 XLM to AQUA` through the worker: 913.6164877 AQUA,
  [c8ade51f](https://stellar.expert/explorer/testnet/tx/c8ade51f0540d7eb3a55b18bac069532afe2c34de6c604867327e33e4ef116bc).
- A withdrawal of 3 XLM and turning the bot off, both confirmed and shown in the activity.

## Order worker, 2026-12-26

Same vault as below, with a new deposit and policy. The X posts were simulated with
`pnpm demo:swap`; the swaps are real.

- `swap 2 XLM to AQUA`: 904.8930162 AQUA,
  [7bf384f3](https://stellar.expert/explorer/testnet/tx/7bf384f359e422093948448a0bcf4e9c1315414abe299264b3c5c70ded5f6204).
- `swap 1 XLM to AQUA`, with the process killed right after signing: 452.3229723 AQUA,
  [56943a4f](https://stellar.expert/explorer/testnet/tx/56943a4f031bda6c2b7ad2b211df4078277d7f082a68979c364d57a81ae90cca).
  The restarted worker settled it by hash, and the vault's nonce shows that it ran once.
- `swap 3.1 XLM to AQUA`: rejected before signing, above the limit per swap.
- `withdraw 2 XLM`: not a command the bot accepts.

## Vault, 2026-12-26

- Vault: `CB56FQCU33VMPVA63XPLHBIRNASLP236NTYT4ZEOO4IPBYG6BVJ5TH74`
- Wasm hash: `ce3db3339c39fdc7a914cc9b6dff8d36251ea6d1b24a303832c66d2c47d3ebef`
- Same owner and operator as the spike below, same Aquarius pool.

| Step                                  | Result                           | Status  | Ledger  | Transaction                                                                                                             |
| ------------------------------------- | -------------------------------- | ------- | ------- | ----------------------------------------------------------------------------------------------------------------------- |
| Owner deploys the vault               | Done                             | SUCCESS | 6458632 | [772c3f60](https://stellar.expert/explorer/testnet/tx/772c3f6068b794fe409ddcffd756c0d4b302b99977d3c0f8fe92b9c76cc48236) |
| Owner deposits                        | 10 XLM                           | SUCCESS | 6458634 | [10d8590c](https://stellar.expert/explorer/testnet/tx/10d8590c880e887029eb95a708b8238e1e484c01dd5b6fdeec1ae0dc2c622e70) |
| Owner sets the policy                 | 3 XLM per trade, 5 XLM budget    | SUCCESS | 6458636 | [0884a6f1](https://stellar.expert/explorer/testnet/tx/0884a6f1030b499dc176944a1b4cd07f6d077205a40bc991aab1f5ed5383d3c6) |
| Operator swaps 2 XLM                  | 905.2225125 AQUA to the owner    | SUCCESS | 6458638 | [5cd5530f](https://stellar.expert/explorer/testnet/tx/5cd5530f59aa575d41a1324f9162c46b84413868b12f21c29be9ae44234c2d5e) |
| Swap without the operator's signature | Refused: `require_auth`          | FAILED  | 6458639 | [7b31833d](https://stellar.expert/explorer/testnet/tx/7b31833d2b0e80479423dad314710b174cd83db6f739ec5dd37f93cd61494b83) |
| Owner revokes                         | Generation 2                     | SUCCESS | 6458640 | [48f6388c](https://stellar.expert/explorer/testnet/tx/48f6388c7256e3ccd5e6b870b55fa2c780d67a19680373733351d4c7039360fd) |
| Order signed before the revocation    | Refused: `PolicyDisabled` (9005) | FAILED  | 6458641 | [3d0d5422](https://stellar.expert/explorer/testnet/tx/3d0d5422ba7056c4889f7af69d81dff3be0867d085b620543332bcc236bfd8bf) |
| Owner withdraws                       | 8 XLM                            | SUCCESS | 6458642 | [8009f7e2](https://stellar.expert/explorer/testnet/tx/8009f7e255d957ac3bd072d1474d9ee82ceff2d8ffd30c3813f62446f6bb6907) |

Afterwards the vault held 0 XLM and 0 AQUA, with 3 XLM of unused budget in a disabled policy.

These were refused during simulation, so they have no transaction:

- The same order again: `WrongNonce` (9008).
- An order above the limit per trade: `OverTradeLimit` (9010).
- An order with a minimum below the owner's rate: `MinimumTooLow` (9012).
- A vault for this owner deployed by the operator, without the owner's signature.

## Aquarius spike, 2026-12-26

The code of this experiment was removed once the vault could swap. It is in commit `50655af`.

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

## Remediation checks, 2026-12-28

- **New Testnet operation.** A temporary account funded by Friendbot used `OwnerClient.prepare`
  for a single AQUA trustline. It signed locally, submitted once and a new client reconciled the
  locally calculated hash. [7cdf3226](https://stellar.expert/explorer/testnet/tx/7cdf32266e40ea161d8979ec934db0247ee432f32be44c7b38125606c28a81c9)
  succeeded in ledger 6480738. The wallet showed the trustline with zero balance.
- **Read-only integration.** `pnpm verify:testnet` found the Peep and Lumenix instances, simulated
  an unsigned withdrawal of one stroop on each and obtained a positive Aquarius quote. A synthetic
  SQLite queue and the real worker reconciled the two historical receipts `c8ade51f` and `5cd5530f`
  by envelope hash, event, owner, nonce, generation and amount. The check disables signing and
  submission. It depends on the RPC retaining the transactions and on the current vault state.
- No new vault, swap, withdrawal, live X interaction or Varial extension signature in this run.

- **Unsigned simulations.** For the account from `7cdf3226` the constructor returned the expected
  deterministic address. Both documented vaults accepted deposit, policy and revocation simulations.
- **Local execution.** `pnpm verify:cycle` used public ledger 6480940, the compiled Peep Wasm,
  the Testnet Aquarius pool Wasm and local simulated authorizations. Of 2 XLM deposited, 1 XLM
  yielded 359.5306722 AQUA to the owner. Replay and post-revocation execution were refused.
  The owner withdrew the remaining 1 XLM. No transaction was broadcast by this check.

## Public demo domain, 2026-12-28

The [landing page](https://peep-trade.vercel.app/) and [dashboard](https://peep-trade.vercel.app/app)
returned HTTP 200. The [health endpoint](https://peep-trade.vercel.app/api/health) reported Testnet.
The former domain redirected all three paths with HTTP 308 and preserved the dashboard query string.
An empty wallet challenge reached input validation from the new origin (400) and was rejected from
the former origin (403). These HTTP checks involved no wallet signature, transaction or X login.
