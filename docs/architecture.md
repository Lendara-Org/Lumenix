# Architecture

The vault contract, the dashboard, the order worker, the X link and the bot have run on testnet. The
[first swap from a real X post](testnet-evidence.md) was on 2026-12-28, and the first payment
on 2026-12-29. The bot is off unless `X_BOT_LIVE=true`.

```mermaid
flowchart LR
    U[Owner's wallet] -->|deposit, set policy, revoke, withdraw| V[Vault contract]
    U --> W[Web dashboard]
    X[Mention on X] --> A[API and worker]
    W --> A
    A -->|swap or payment, signed by the operator| V
    V -->|payment within policy| P[Approved recipient]
    V -->|swap within policy| Q[Aquarius]
    Q -->|bought tokens| V
    V -->|bought tokens| U
```

## Who can do what

- **Owner:** the only one who can deposit, set the policy, approve payment recipients, revoke and
  withdraw. Signs in a wallet.
- **Operator:** the bot's own account. It can only request a swap or a payment to an approved
  recipient, and it pays the network fee.
- **Contract:** checks pair, amount, budget, minimum rate, expiry and nonce. What a swap buys always
  goes to the owner.

## Vault rules

- The owner, pool and token pair are fixed at deployment. There is no upgrade or admin function.
- Each order names a generation and a nonce. A new policy or a revocation changes the generation, and
  each swap uses up one nonce, so an old order can never run.
- The nonce and budget are spent before the pool is called. If anything fails, all of it is undone.
- The vault measures its own balances instead of trusting what the pool returns.
- All state is archived and restored together with the contract, so none of it can silently reset.
- The owner can withdraw any token at any time, even with the policy expired or revoked.
- Using a vault renews the life of its state and of the shared contract code when less than 30 days
  are left. That can exceed the client's fee limit, so after uploading a build, and before its code
  gets that low, the team must renew the code itself.

## Payments from the vault

The contract does this and [it ran on testnet](testnet-evidence.md). The bot
understands `send 2 XLM to @name`, and has done it from a real X post. The dashboard approves the
recipients. On the public site that waits for the second cloud migration. Vaults created
before 2026-12-29 can only swap, and cannot be upgraded, but their owner can create a second one.

- The owner approves each recipient with `set_payee` and a total allowance. The operator can only
  `pay` approved recipients. An allowance of zero removes one, and a vault holds up to 20.
- A payment obeys the same limits as a swap: the policy's expiry, its maximum per order and its
  budget, which both share. Each also uses up one nonce.
- A payment sends the token that the vault holds. The allowance only goes down until the owner sets it again.
- Approvals survive a revocation or a new policy. Without an active policy, none of them can be used.
- The bot keeps, for each owner, the address that each approved X name stands for. A post only picks a
  name from that list and never supplies an address. An order keeps the address it was made with.
- That list gives no permission. If it were altered, the vault would still refuse any address its
  owner did not approve.
- A payment goes through the same queue as a swap: signed once, stored before it is sent and
  confirmed only with the vault's own `paid` event for that recipient, amount and nonce.
- The cloud database gets these tables with its second migration, `pnpm migrate:cloud`. The same code
  runs before it, without payments, and turns them on by itself afterwards.
- The vault knows addresses, not X accounts. If the wrong address is approved for a handle, the
  contract cannot notice it, so the owner must check the address before signing.
- The dashboard saves the name through `POST /me/payees`, with the wallet session, and then asks the
  owner to sign `set_payee`. If the name cannot be saved, nothing is signed. The recipient is not
  asked and proves nothing: the owner gets the address from them and confirms it.
- `GET /bot` says in `payments` whether the API can keep names. If not, the dashboard hides payments.

## USDC vault

An owner can also create a vault that holds Circle's test USDC and only pays people. It
[paid from a real X post](testnet-evidence.md) on 2026-12-29.

- It is the same contract, unchanged, with USDC as the deposited token and the Aquarius USDC/XLM pool.
  Its address comes from the owner's wallet, like the others.
- It never swaps. The dashboard signs its rules with a minimum rate that no pool can give, so the
  contract refuses a swap even if the operator asks for one. The worker refuses it earlier.
- Each vault has its own rules, budget and allowances. The names of the recipients are shared.
- Each vault needs its own link with X. `send 2 USDC to @name` uses the USDC vault, and everything else
  uses the XLM one. Unlinking X closes both.
- A recipient needs a USDC trustline. The dashboard checks it before the owner signs, and the contract
  fails with code 13 if it is missing.
- The cloud database links only XLM vaults, so the bot can use a USDC vault only with the local API.

## Dashboard

- It talks to Stellar RPC directly. The API supplies bot configuration, wallet sessions, linked X identity and private order history.
- Until a post can work, it shows the next missing step, one at a time: deposit, rules, a person to pay
  (USDC only) and the link with X. Two tabs switch between the XLM and USDC vaults.
- Each action is built and simulated in the browser, signed in the wallet and shown as done only when
  the network confirms it. The page never sees a secret key.
- Peep derives the canonical vault from the wallet. The known Lumenix owner has a historical
  address override. Other historical addresses can be selected by ID. Both reads and signing
  validate the instance, owner, Wasm, pool, assets and indices. Only the pinned operator can be
  authorized through the UI. The wallet receipt is saved before sending and checked by hash.
  This prevents automatic repeats in the same browser profile with Web Locks and local storage.
  Profiles and devices do not share this state.
- The owner of an earlier build can create a second vault with the same wallet, at another address that
  also depends only on the wallet. Nothing moves by itself: the first vault keeps its XLM and its
  rules, and the dashboard offers to open either. X has to be linked again to the vault in use.
- The setup step is worked out from the state on the network, so it can be left and resumed.
- Activity merges contract events (about seven days of RPC history) and the signed-in owner's latest
  50 X orders for the selected vault. A matching transaction hash is shown once. A visible dashboard
  refreshes every 20 seconds while idle. Only explicit user actions can request signatures.
- It says in advance what the vault would answer to a swap, but only the vault decides.

## Linking an X account

1. The API sends a message with the site, the wallet, a one-time code and an expiry. The wallet signs
   it as a message, which can never be a transaction. A valid signature opens a session.
2. X identifies the visitor with OAuth 2.0 and PKCE. Only the session that started the login can
   finish it once. Changes and callbacks require wallet proof less than five minutes old.
3. The API reads the account's id and handle, revokes the token and stores no X credential. The
   permission asked for cannot post.

- An X account gives orders to one vault. A second wallet is refused until the first one unlinks it.
- Orders are matched by X's numeric id, because a handle can change owner.
- Posts must be strictly newer than the link. Each order binds the numeric author, wallet,
  vault, link version and policy generation. Renewing rules requires a new link. Removing the
  link invalidates sessions, pending callbacks, unsigned orders and unsent financial replies.
  It cannot cancel a transaction already broadcast. Revoke on chain to disable the operator.
- The session is a cookie that scripts cannot read, stored hashed, valid for seven days. Requests
  that change something must come from the web app's own address.

## Reading and answering on X

- The bot searches X only for posts by the accounts in `X_ALLOWED_HANDLES`. X does not return, or
  bill, posts by anyone else. An account outside the list cannot be linked either.
- It asks every few seconds, from the last one it handled and never older than
  an order may be. After a long stop, old posts are skipped.
- Each post is handled once. An edited post keeps the identity of the original, so it cannot create a
  second order.
- A swap is answered when the network gives its result. A failure on X never repeats a swap.
- A reply is marked before it is sent. If nobody knows whether it left, it is not sent again.
- A linked account gets an answer to every command. An allowed account without a link gets quotes and one
  invitation to link; anything that does not start with the bot's handle is ignored.
- Reads and replies have separate rolling 24-hour budgets of `X_DAILY_MENTIONS` each.
  Identity checks share a limit of 32. Reservations precede requests. A search
  that X refuses counts nothing and one with an unknown result counts 10 posts. These counters cannot enforce a provider spending cap.
  Configure that cap separately before approving live use.
- X replaces the bot's refresh token on every use, so the current one is kept in the database, in a
  file that only its user can read. Rotated tokens are encrypted using the seed and OAuth secret.
  An interrupted exchange requires a new seed. The process lock is local to the checkout.
  Never run the same operator from another copy or machine.

## Life of an order

```mermaid
stateDiagram-v2
    [*] --> pending: valid command from a linked account
    pending --> rejected: vault, price or age do not allow it
    pending --> submitting: transaction signed and stored
    submitting --> confirmed: network reports success and the output
    submitting --> failed: it failed or can no longer be included
    submitting --> unknown: the result cannot be verified
    unknown --> confirmed: matching hash, event and amount
    unknown --> failed: verified failure
```

- One post creates at most one order.
- The signed transaction is stored before it is sent. After a crash, its hash tells what happened.
- The worker rechecks the link under a SQLite write lock before signing. Only the stored envelope
  may be retransmitted, while authorized, unexpired and missing from the RPC. Unknown transactions
  are only looked up by hash. The minimum is the larger of the two rounded-up floors for policy
  and quote after slippage. The client caps total transaction fees at 1,000,000 stroops.
- An order fails as not included only after its expiry has passed on the network, about a minute.
- One order is in flight at a time, even with two workers, because the operator has one account.
- A post older than five minutes, or older than the vault link, is never run.

## What the limits do not prevent

A stolen operator key or X account can still trigger swaps inside the policy and, in vaults with
payments, pay approved recipients up to their allowance. The minimum rate
limits bad prices but does not guarantee the best one. The owner also carries contract, exchange and
token risk.

## Aquarius call

The vault calls the Aquarius pool directly, not the router. Both were tested from a contract on
testnet; [integration.md](integration.md) has the authorization each one needs and the reason.
