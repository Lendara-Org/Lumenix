//! Run only through pnpm verify:cycle. Nothing here sends a transaction.
//! The input is public Testnet ledger data, including the Aquarius Wasm.
use peep_vault::{Error, VaultClient};
use soroban_sdk::{
    testutils::{AuthorizedFunction, EnvTestConfig},
    token::TokenClient,
    xdr::{LedgerEntry, LedgerEntryData, LedgerEntryExt, LedgerKey, Limits, ReadXdr},
    Address, Env, IntoVal, Symbol,
};
use std::io::{self, BufRead};

fn main() {
    let mut lines = io::stdin().lock().lines().map(Result::unwrap);
    let mut input = || lines.next().expect("missing snapshot field");
    let mut snapshot = Env::default().to_ledger_snapshot();
    snapshot.sequence_number = input().parse().unwrap();
    snapshot.timestamp = input().parse().unwrap();
    snapshot.network_id = input().parse::<soroban_sdk::xdr::Hash>().unwrap().0;
    let owner_id = input();
    let operator_id = input();
    let pool_id = input();
    let xlm_id = input();
    let aqua_id = input();
    let amount: i128 = input().parse().unwrap();
    let minimum: i128 = input().parse().unwrap();
    let quote: i128 = input().parse().unwrap();
    let deadline = snapshot.timestamp.checked_add(300).unwrap();
    for line in lines {
        let mut fields = line.split_whitespace();
        let ttl: u32 = fields.next().unwrap().parse().unwrap();
        let key = LedgerKey::from_xdr_base64(fields.next().unwrap(), Limits::none()).unwrap();
        let data =
            LedgerEntryData::from_xdr_base64(fields.next().unwrap(), Limits::none()).unwrap();
        let entry = LedgerEntry {
            last_modified_ledger_seq: snapshot.sequence_number,
            data,
            ext: LedgerEntryExt::V0,
        };
        snapshot
            .ledger_entries
            .push((Box::new(key), (Box::new(entry), (ttl > 0).then_some(ttl))));
    }
    let mut env = Env::from_ledger_snapshot(snapshot);
    env.set_config(EnvTestConfig {
        capture_snapshot_at_drop: false,
    });
    let owner = Address::from_str(&env, &owner_id);
    let pool = Address::from_str(&env, &pool_id);
    let operator = Address::from_str(&env, &operator_id);
    let xlm = Address::from_str(&env, &xlm_id);
    let aqua = Address::from_str(&env, &aqua_id);
    let input = TokenClient::new(&env, &xlm);
    let output = TokenClient::new(&env, &aqua);
    let before = input.balance(&owner);
    let received = output.balance(&owner);
    let wasm = std::fs::read("target/wasm32v1-none/release/peep_vault.wasm").unwrap();
    // Owner approval is simulated, never requested from the public example account.
    // Registration wraps the constructor in a host function, unlike an ordinary invocation.
    env.mock_all_auths_allowing_non_root_auth();
    let id = env.register(wasm.as_slice(), (&owner, &pool, &xlm, &aqua));
    env.mock_all_auths();
    let vault = VaultClient::new(&env, &id);
    assert_eq!(vault.config().owner, owner);
    let deposit = amount.checked_mul(2).unwrap();
    vault.deposit(&deposit);
    assert_eq!(input.balance(&id), deposit);
    let generation = vault.set_policy(&operator, &amount, &deposit, &minimum, &amount, &deadline);
    let bought = vault.swap(&amount, &minimum, &generation, &0, &deadline);
    let approvals = env.auths();
    assert_eq!(approvals.len(), 1);
    let (who, action) = &approvals[0];
    assert_eq!(who, &operator);
    assert_eq!(
        action.function,
        AuthorizedFunction::Contract((
            id.clone(),
            Symbol::new(&env, "swap"),
            (amount, minimum, generation, 0u64, deadline).into_val(&env)
        ))
    );
    assert!(action.sub_invocations.is_empty());
    assert_eq!(bought, quote);
    assert_eq!(output.balance(&owner).checked_sub(received), Some(quote));
    assert_eq!(output.balance(&id), 0);
    assert_eq!(input.balance(&id), amount);
    assert_eq!(vault.policy().unwrap().remaining_budget, amount);
    assert_eq!(vault.state().next_nonce, 1);
    assert_eq!(
        vault.try_swap(&amount, &minimum, &generation, &0, &deadline),
        Err(Ok(Error::WrongNonce))
    );
    vault.revoke();
    assert_eq!(
        vault.try_swap(&amount, &minimum, &generation, &1, &deadline),
        Err(Ok(Error::PolicyDisabled))
    );
    vault.withdraw(&xlm, &amount);
    assert_eq!(input.balance(&id), 0);
    assert_eq!(before.checked_sub(input.balance(&owner)), Some(amount));
    assert_eq!(output.balance(&owner).checked_sub(received), Some(quote));
    println!("Local Wasm cycle: deposited {deposit}, swapped {amount} for {bought}, refused replay, revoked, refused stale permission, withdrew {amount} (base units)");
}
