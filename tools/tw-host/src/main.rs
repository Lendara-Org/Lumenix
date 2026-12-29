//! Offline Soroban test host. Only the upstream Wasm supplies escrow logic.
//! The snapshot is private to the API and never accepted from the browser.
use serde::Deserialize;
use serde_json::{json, Value};
use soroban_sdk::{
    testutils::{Address as _, EnvTestConfig, Ledger, Snapshot},
    token::{Client as Token, StellarAssetClient},
    vec, xdr, Address, BytesN, Env, Map, String as Str,
};
use std::rc::Rc;

mod tw {
    soroban_sdk::contractimport!(
        file = "../../.tools/tw-v2/upstream/target/wasm32v1-none/release/escrow.wasm",
        sha256 = "276f12fefeadba63b8682cd82c7bc496f158a2e16188bdaf66df355ec439d379"
    );
}

#[derive(Deserialize, Clone)]
struct Command {
    op: String,
    contract: String,
    source: String,
    verifier: String,
    receiver: Option<String>,
    amount: String,
    snapshot: Option<String>,
    now: u64,
}

// The test host creates an isolated account and trustline for each demo G address.
fn account(e: &Env, addr: &Address, asset: &StellarAssetClient) {
    let xdr::ScAddress::Account(id) = addr.into() else {
        panic!("expected G address")
    };
    let key = Rc::new(xdr::LedgerKey::Account(xdr::LedgerKeyAccount {
        account_id: id.clone(),
    }));
    let entry = xdr::AccountEntry {
        account_id: id,
        balance: 1_000_000_000,
        flags: 0,
        home_domain: Default::default(),
        inflation_dest: None,
        num_sub_entries: 0,
        seq_num: xdr::SequenceNumber(0),
        thresholds: xdr::Thresholds([1; 4]),
        signers: Default::default(),
        ext: xdr::AccountEntryExt::V0,
    };
    let value = Rc::new(xdr::LedgerEntry {
        data: xdr::LedgerEntryData::Account(entry),
        last_modified_ledger_seq: 0,
        ext: xdr::LedgerEntryExt::V0,
    });
    e.host().add_ledger_entry(&key, &value, None).unwrap();
    asset.trust(addr);
}

// Host authorization is simulated, but each requested principal is checked.
// App-level signatures are verified separately before this process is invoked.
fn principal(e: &Env, expected: &Address) {
    let auth = e.auths();
    assert_eq!(auth.len(), 1);
    assert_eq!(&auth[0].0, expected);
}

fn run(input: Command) -> Value {
    let mut e = match input.snapshot {
        Some(s) => Env::from_snapshot(serde_json::from_str::<Snapshot>(&s).unwrap()),
        None => Env::default(),
    };
    e.set_config(EnvTestConfig {
        capture_snapshot_at_drop: false,
    });
    // Restoring the test host resets its mock-auth RNG to zero. Give each
    // local ledger a distinct seed so a previously recorded nonce isn't reused.
    let sequence = e.ledger().sequence() + 1;
    e.ledger().set_sequence_number(sequence);
    let mut seed = [0; 32];
    seed[..4].copy_from_slice(&sequence.to_be_bytes());
    e.host().set_base_prng_seed(seed).unwrap();
    assert!(input.now >= e.ledger().timestamp());
    e.ledger().set_timestamp(input.now);
    e.mock_all_auths();
    let text = |s: &str| Str::from_str(&e, s);
    let id = Address::from_str(&e, &input.contract);
    let sol = Address::from_str(&e, &input.source);
    let luna = Address::from_str(&e, &input.verifier);
    let amount = input.amount.parse::<i128>().unwrap();
    let client = tw::Client::new(&e, &id);
    if input.op == "create" {
        let issuer = Address::generate(&e);
        let asset = e.register_stellar_asset_contract_v2(issuer).address();
        let token = StellarAssetClient::new(&e, &asset);
        account(&e, &sol, &token);
        token.mint(&sol, &200_000_000);
        let fee = Address::generate(&e);
        let resolver = Address::generate(&e);
        let hash: BytesN<32> = e
            .crypto()
            .sha256(&soroban_sdk::Bytes::from_slice(&e, tw::WASM))
            .into();
        e.register_at(&id, tw::WASM, (&sol, &hash));
        client.initialize_escrow(&tw::Escrow {
            engagement_id: id.to_string(),
            title: text("Peep"),
            description: text("Offline only"),
            roles: tw::Roles {
                admin: sol.clone(),
                approvers: vec![&e, luna.clone()],
                release_signers: vec![&e, luna.clone()],
                service_providers: vec![&e, Address::generate(&e)],
                dispute_resolvers: vec![&e, resolver],
                platform: fee,
                observers: vec![&e],
            },
            platform_fee: 0,
            milestones: vec![&e],
            trustline: tw::Trustline { address: asset },
            receiver_memo: 0,
        });
        principal(&e, &sol);
    }
    let escrow = client.get_escrow();
    assert_eq!(escrow.roles.admin, sol);
    assert_eq!(escrow.roles.approvers.get(0).unwrap(), luna);
    let asset = &escrow.trustline.address;
    let token = Token::new(&e, asset);
    // The develop-v2 ABI takes a fee recipient. Use a dedicated local address.
    let fee = &escrow.roles.platform;
    let indexes = vec![&e, 0u32];
    let mut blocked = Vec::new();
    match input.op.as_str() {
        "create" => (),
        "fund" => {
            client.fund_escrow(&sol, &escrow, &amount);
            principal(&e, &sol);
        }
        "assign" => {
            let receiver = Address::from_str(&e, input.receiver.as_ref().unwrap());
            account(&e, &receiver, &StellarAssetClient::new(&e, asset));
            let milestone = tw::Milestone {
                amount,
                receiver,
                description: text("Private payment"),
                status: text("pending"),
                evidence: text(""),
                approvals: tw::MilestoneApprovals {
                    target: 1,
                    approval_count: 0,
                    approved_by: vec![&e],
                },
                dispute: tw::Dispute {
                    is_disputed: false,
                    resolved: false,
                    reason: text(""),
                },
                released: false,
            };
            client.manage_milestones(&sol, &vec![&e, milestone], &vec![&e]);
            principal(&e, &sol);
        }
        "approve" => {
            client.approve_milestones(&indexes, &luna);
            principal(&e, &luna);
        }
        "claim" => {
            // A Peep claim request is not a TW authorization. Probe the real
            // receiver-only release and preserve its rejection for the UI.
            let receiver = escrow.milestones.get(0).unwrap().receiver;
            match client.try_release_funds(&receiver, fee, &indexes) {
                Err(Ok(err)) => blocked.push(err as u32),
                _ => panic!("Unexpected receiver release outcome"),
            }
        }
        "release" => {
            client.release_funds(&luna, fee, &indexes);
            principal(&e, &luna);
        }
        "expire" => {
            let mut dist = Map::new(&e);
            dist.set(sol.clone(), amount);
            for actor in [sol.clone(), escrow.roles.dispute_resolvers.get(0).unwrap()] {
                match client.try_withdraw_remaining_funds(&actor, fee, &dist) {
                    Err(Ok(err)) => blocked.push(err as u32),
                    _ => panic!("Unexpected withdrawal outcome"),
                }
            }
        }
        _ => panic!("unsupported operation"),
    }
    let state = client.get_escrow();
    let m = state.milestones.get(0);
    let net = m
        .as_ref()
        .map(|v| token.balance(&v.receiver))
        .unwrap_or_default();
    let (sender, held, charged) = (token.balance(&sol), token.balance(&id), token.balance(fee));
    assert_eq!(sender + held + charged + net, 200_000_000);
    let snapshot = serde_json::to_string(&e.to_snapshot()).unwrap();
    json!({"snapshot":snapshot,"report":{
        "sender":sender.to_string(),"held":held.to_string(),"fee":charged.to_string(),"net":net.to_string(),
        "asset":asset.to_string().to_string(),"receiver":m.as_ref().map(|v|v.receiver.to_string().to_string()),
        "milestones":state.milestones.len(),"approved":m.as_ref().map(|v|v.approvals.approval_count).unwrap_or_default(),
        "released":m.is_some_and(|v|v.released),"blocked":blocked,"time":e.ledger().timestamp()
    }})
}
fn main() {
    let input = serde_json::from_reader(std::io::stdin().lock()).unwrap();
    println!("{}", run(input));
}

#[cfg(test)]
mod tests {
    use super::*;
    use soroban_sdk::TryFromVal;
    fn fixture() -> Command {
        let e = Env::default();
        let address = |n| {
            let account =
                xdr::AccountId(xdr::PublicKey::PublicKeyTypeEd25519(xdr::Uint256([n; 32])));
            Address::try_from_val(&e, &xdr::ScAddress::Account(account))
                .unwrap()
                .to_string()
                .to_string()
        };
        Command {
            op: "create".into(),
            contract: Address::generate(&e).to_string().to_string(),
            source: address(10),
            verifier: address(11),
            receiver: None,
            amount: "20000000".into(),
            snapshot: None,
            now: 1800000000,
        }
    }
    fn step(c: &mut Command, op: &str) -> Value {
        c.op = op.into();
        c.now += 1;
        let v = run(c.clone());
        c.snapshot = Some(v["snapshot"].as_str().unwrap().into());
        v["report"].clone()
    }
    fn funded() -> Command {
        let mut c = fixture();
        // Keep the contract address out of the host's generated fixture range.
        c.contract = "CAVCUKRKFIVCUKRKFIVCUKRKFIVCUKRKFIVCUKRKFIVCUKRKFIVCVLQ3".into();
        assert_eq!(step(&mut c, "create")["held"], "0");
        let funded = step(&mut c, "fund");
        assert_eq!(funded["held"], "20000000");
        assert_eq!(funded["milestones"], 0);
        assert!(funded["receiver"].is_null());
        c
    }
    #[test]
    fn funded_roles_cannot_be_replaced() {
        let c = funded();
        let e = Env::from_snapshot(serde_json::from_str(c.snapshot.as_ref().unwrap()).unwrap());
        e.mock_all_auths();
        let client = tw::Client::new(&e, &Address::from_str(&e, &c.contract));
        let mut state = client.get_escrow();
        let previous = state.roles.release_signers.clone();
        state.roles.release_signers = soroban_sdk::vec![
            &e,
            Address::from_str(
                &e,
                "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF"
            )
        ];
        let result = client.try_update_escrow(&state.roles.admin, &state);
        assert_eq!(result.unwrap_err().unwrap() as u32, 9);
        assert_eq!(client.get_escrow().roles.release_signers, previous);
    }
    #[test]
    fn expiry_does_not_refund_an_empty_escrow() {
        let mut c = funded();
        c.now += 86400 * 8;
        let v = step(&mut c, "expire");
        assert_eq!(v["blocked"], json!([25, 5]));
        assert_eq!(v["held"], "20000000");
        assert_eq!(v["sender"], "180000000");
    }
    #[test]
    fn late_receiver_approval_and_only_one_payout() {
        let mut c = funded();
        c.receiver = Some("GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF".into());
        assert_eq!(step(&mut c, "assign")["milestones"], 1);
        for (before, code) in [("approve", 7), ("done", 8)] {
            let e = Env::from_snapshot(serde_json::from_str(c.snapshot.as_ref().unwrap()).unwrap());
            e.mock_all_auths();
            let client = tw::Client::new(&e, &Address::from_str(&e, &c.contract));
            let state = client.get_escrow();
            let actor = state.roles.approvers.first().unwrap();
            let index = soroban_sdk::vec![&e, 0u32];
            let x = client.try_release_funds(&actor, &state.roles.platform, &index);
            assert_eq!(x.unwrap_err().unwrap() as u32, code);
            let x = client.try_approve_milestones(&index, &state.roles.admin);
            assert_eq!(x.unwrap_err().unwrap() as u32, 11);
            if before == "approve" {
                assert_eq!(step(&mut c, "approve")["approved"], 1);
                let request = step(&mut c, "claim");
                assert_eq!(request["blocked"], json!([2]));
                assert_eq!(request["held"], "20000000");
                let v = step(&mut c, "release");
                assert_eq!(v["net"], "19940000");
                assert_eq!(v["fee"], "60000");
                assert_eq!(v["held"], "0");
            }
        }
    }
}
