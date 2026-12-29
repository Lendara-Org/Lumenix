#![allow(clippy::arithmetic_side_effects)]

use soroban_sdk::{
    contract, contractimpl, contracttype,
    testutils::{Address as _, Events as _, Ledger as _, MockAuth, MockAuthInvoke},
    token::{StellarAssetClient, TokenClient},
    vec, Address, Env, IntoVal, InvokeError, Val, Vec,
};

use crate::{Error, Vault, VaultClient};

const NOW: u64 = 1_000_000;
const EXPIRY: u64 = NOW + 3_600;
const UNIT: i128 = 10_000_000;
const DEPOSIT: i128 = 100 * UNIT;
const MAX: i128 = 10 * UNIT;
const BUDGET: i128 = 25 * UNIT;
/// The mock pool pays 300 per unit and the policy asks for at least 290.
const RATE: i128 = 300;
const MIN_RATE: i128 = 290;

#[contracttype]
#[derive(Clone, Copy)]
enum Behavior {
    Honest,
    /// Tries to take one unit more than the order.
    Overcharge,
    /// Takes nothing but still pays.
    Undercharge,
    /// Pays less than the minimum while reporting success.
    Underpay,
}

#[contracttype]
enum PoolKey {
    Tokens,
    Behavior,
}

#[contract]
struct MockPool;

#[contractimpl]
impl MockPool {
    pub fn __constructor(env: Env, tokens: Vec<Address>) {
        env.storage().instance().set(&PoolKey::Tokens, &tokens);
        Self::behave(env, Behavior::Honest);
    }

    pub fn behave(env: Env, behavior: Behavior) {
        env.storage().instance().set(&PoolKey::Behavior, &behavior);
    }

    pub fn get_tokens(env: Env) -> Vec<Address> {
        env.storage().instance().get(&PoolKey::Tokens).unwrap()
    }

    pub fn swap(
        env: Env,
        user: Address,
        in_idx: u32,
        out_idx: u32,
        in_amount: u128,
        out_min: u128,
    ) -> u128 {
        user.require_auth();
        let tokens = Self::get_tokens(env.clone());
        let amount = in_amount as i128;
        let (taken, paid) = match env.storage().instance().get(&PoolKey::Behavior).unwrap() {
            Behavior::Honest => (amount, amount * RATE),
            Behavior::Overcharge => (amount + 1, amount * RATE),
            Behavior::Undercharge => (0, amount * RATE),
            Behavior::Underpay => (amount, out_min as i128 - 1),
        };
        let this = env.current_contract_address();
        if taken > 0 {
            TokenClient::new(&env, &tokens.get(in_idx).unwrap()).transfer(&user, &this, &taken);
        }
        TokenClient::new(&env, &tokens.get(out_idx).unwrap()).transfer(&this, &user, &paid);
        out_min
    }
}

struct Setup {
    env: Env,
    owner: Address,
    operator: Address,
    pool: Address,
    token_in: Address,
    token_out: Address,
    vault: Address,
}

impl Setup {
    /// A funded vault without a policy.
    fn unconfigured_for(owner: impl FnOnce(&Env) -> Address) -> Self {
        let env = Env::default();
        env.mock_all_auths();
        env.ledger().set_timestamp(NOW);
        let owner = owner(&env);
        let operator = Address::generate(&env);
        let admin = Address::generate(&env);
        let token_in = env
            .register_stellar_asset_contract_v2(admin.clone())
            .address();
        let token_out = env.register_stellar_asset_contract_v2(admin).address();
        // The token to sell is second, so a hardcoded index would be caught.
        let pool = env.register(MockPool, (vec![&env, token_out.clone(), token_in.clone()],));
        let vault = env.register(Vault, (&owner, &pool, &token_in, &token_out));
        StellarAssetClient::new(&env, &token_out).mint(&pool, &(1_000_000 * UNIT));
        StellarAssetClient::new(&env, &token_in).mint(&vault, &DEPOSIT);
        Self {
            env,
            owner,
            operator,
            pool,
            token_in,
            token_out,
            vault,
        }
    }

    fn unconfigured() -> Self {
        Self::unconfigured_for(Address::generate)
    }

    fn new() -> Self {
        let setup = Self::unconfigured();
        setup.set_policy();
        setup
    }

    fn client(&self) -> VaultClient<'_> {
        VaultClient::new(&self.env, &self.vault)
    }

    fn set_policy(&self) -> u32 {
        self.client()
            .set_policy(&self.operator, &MAX, &BUDGET, &MIN_RATE, &1, &EXPIRY)
    }

    fn balance(&self, token: &Address, who: &Address) -> i128 {
        TokenClient::new(&self.env, token).balance(who)
    }

    fn behave(&self, behavior: Behavior) {
        MockPoolClient::new(&self.env, &self.pool).behave(&behavior);
    }

    /// A valid order, for tests that then change one field.
    fn order(&self) -> Order {
        let state = self.client().state();
        Order {
            amount_in: UNIT,
            min_out: UNIT * MIN_RATE,
            generation: state.generation,
            nonce: state.next_nonce,
            deadline: NOW + 60,
        }
    }

    fn swap(&self, order: &Order) -> Result<i128, Failure> {
        flatten(self.client().try_swap(
            &order.amount_in,
            &order.min_out,
            &order.generation,
            &order.nonce,
            &order.deadline,
        ))
    }

    /// Runs the order and checks that a refusal left everything untouched.
    fn assert_refused(&self, order: &Order, expected: Failure) {
        let before = self.snapshot();
        assert_eq!(self.swap(order), Err(expected));
        assert_eq!(self.snapshot(), before);
    }

    fn snapshot(&self) -> (crate::State, Option<crate::Policy>, i128, i128) {
        (
            self.client().state(),
            self.client().policy(),
            self.balance(&self.token_in, &self.vault),
            self.balance(&self.token_out, &self.vault),
        )
    }

    /// Lets only `who` sign, and only this exact call to the vault.
    fn only_auth(&self, who: &Address, fn_name: &str, args: Vec<Val>) {
        self.env.mock_auths(&[MockAuth {
            address: who,
            invoke: &MockAuthInvoke {
                contract: &self.vault,
                fn_name,
                args,
                sub_invokes: &[],
            },
        }]);
    }
}

#[derive(Clone)]
struct Order {
    amount_in: i128,
    min_out: i128,
    generation: u32,
    nonce: u64,
    deadline: u64,
}

impl Order {
    fn args(&self, env: &Env) -> Vec<Val> {
        (
            self.amount_in,
            self.min_out,
            self.generation,
            self.nonce,
            self.deadline,
        )
            .into_val(env)
    }
}

#[derive(Debug, Eq, PartialEq)]
enum Failure {
    /// The vault refused with its own error.
    Vault(Error),
    /// The host, a token or the pool stopped the call.
    Outside,
}

type CallResult<T, C> = Result<Result<T, C>, Result<Error, InvokeError>>;

fn flatten<T, C: core::fmt::Debug>(result: CallResult<T, C>) -> Result<T, Failure> {
    match result {
        Ok(value) => Ok(value.unwrap()),
        Err(Ok(error)) => Err(Failure::Vault(error)),
        Err(Err(_)) => Err(Failure::Outside),
    }
}

// Deployment

#[test]
fn deployment_records_the_owner_and_the_pool_order() {
    let s = Setup::unconfigured();
    let config = s.client().config();
    assert_eq!(config.owner, s.owner);
    assert_eq!(config.pool, s.pool);
    assert_eq!((config.in_idx, config.out_idx), (1, 0));
    assert_eq!(s.client().policy(), None);
}

#[test]
#[should_panic(expected = "Error(Contract, #9002)")]
fn deployment_refuses_a_token_outside_the_pool() {
    let s = Setup::unconfigured();
    let other = Address::generate(&s.env);
    s.env
        .register(Vault, (&s.owner, &s.pool, &s.token_in, &other));
}

#[test]
#[should_panic(expected = "Error(Contract, #9002)")]
fn deployment_refuses_the_same_token_twice() {
    let s = Setup::unconfigured();
    s.env
        .register(Vault, (&s.owner, &s.pool, &s.token_in, &s.token_in));
}

// Successful swaps

#[test]
fn swap_pays_the_owner_and_spends_the_budget_once() {
    let s = Setup::new();

    assert_eq!(s.swap(&s.order()), Ok(UNIT * RATE));

    assert_eq!(s.balance(&s.token_in, &s.vault), DEPOSIT - UNIT);
    assert_eq!(s.balance(&s.token_out, &s.vault), 0);
    assert_eq!(s.balance(&s.token_out, &s.owner), UNIT * RATE);
    assert_eq!(s.balance(&s.token_out, &s.operator), 0);
    let state = s.client().state();
    assert_eq!(state.next_nonce, 1);
    assert_eq!(s.client().policy().unwrap().remaining_budget, BUDGET - UNIT);
}

#[test]
fn swap_emits_an_event_from_the_vault() {
    let s = Setup::new();
    s.swap(&s.order()).unwrap();
    let events = s.env.events().all().filter_by_contract(&s.vault);
    assert_eq!(events.events().len(), 1);
}

#[test]
fn swap_sends_only_what_it_bought() {
    let s = Setup::new();
    let earlier = 7 * UNIT;
    StellarAssetClient::new(&s.env, &s.token_out).mint(&s.vault, &earlier);

    s.swap(&s.order()).unwrap();

    assert_eq!(s.balance(&s.token_out, &s.vault), earlier);
    assert_eq!(s.balance(&s.token_out, &s.owner), UNIT * RATE);
}

#[test]
fn swap_accepts_the_exact_limits() {
    let s = Setup::new();
    s.env.ledger().set_timestamp(EXPIRY);
    let order = Order {
        amount_in: MAX,
        min_out: MAX * MIN_RATE,
        deadline: EXPIRY,
        ..s.order()
    };
    assert_eq!(s.swap(&order), Ok(MAX * RATE));
}

// Orders the vault must refuse

#[test]
fn swap_refuses_orders_outside_the_policy() {
    let s = Setup::new();
    let ok = s.order();
    let cases = [
        (
            Order {
                amount_in: 0,
                ..ok.clone()
            },
            Error::InvalidAmount,
        ),
        (
            Order {
                amount_in: -1,
                ..ok.clone()
            },
            Error::InvalidAmount,
        ),
        (
            Order {
                amount_in: MAX + 1,
                min_out: i128::MAX,
                ..ok.clone()
            },
            Error::OverTradeLimit,
        ),
        (
            Order {
                min_out: ok.min_out - 1,
                ..ok.clone()
            },
            Error::MinimumTooLow,
        ),
        (
            Order {
                min_out: -1,
                ..ok.clone()
            },
            Error::MinimumTooLow,
        ),
        (
            Order {
                generation: ok.generation - 1,
                ..ok.clone()
            },
            Error::WrongGeneration,
        ),
        (
            Order {
                generation: ok.generation + 1,
                ..ok.clone()
            },
            Error::WrongGeneration,
        ),
        (
            Order {
                nonce: ok.nonce + 1,
                ..ok.clone()
            },
            Error::WrongNonce,
        ),
        (
            Order {
                deadline: NOW - 1,
                ..ok.clone()
            },
            Error::OrderExpired,
        ),
    ];
    for (order, error) in cases {
        s.assert_refused(&order, Failure::Vault(error));
    }
}

#[test]
fn swap_refuses_a_repeated_order() {
    let s = Setup::new();
    let order = s.order();
    s.swap(&order).unwrap();
    s.assert_refused(&order, Failure::Vault(Error::WrongNonce));
}

#[test]
fn swap_refuses_to_exceed_the_total_budget() {
    let s = Setup::new();
    for _ in 0..2 {
        let order = Order {
            amount_in: MAX,
            min_out: MAX * MIN_RATE,
            ..s.order()
        };
        s.swap(&order).unwrap();
    }
    let left = BUDGET - 2 * MAX;
    let over = Order {
        amount_in: left + 1,
        min_out: (left + 1) * MIN_RATE,
        ..s.order()
    };
    s.assert_refused(&over, Failure::Vault(Error::OverBudget));
}

#[test]
fn swap_refuses_an_expired_policy() {
    let s = Setup::new();
    s.env.ledger().set_timestamp(EXPIRY + 1);
    let order = Order {
        deadline: EXPIRY + 60,
        ..s.order()
    };
    s.assert_refused(&order, Failure::Vault(Error::PolicyExpired));
}

#[test]
fn swap_refuses_without_a_policy() {
    let s = Setup::unconfigured();
    s.assert_refused(&s.order(), Failure::Vault(Error::PolicyDisabled));
}

#[test]
fn swap_refuses_after_revocation_even_with_the_new_generation() {
    let s = Setup::new();
    let old = s.order();
    s.client().revoke();
    s.assert_refused(&old, Failure::Vault(Error::PolicyDisabled));
    s.assert_refused(&s.order(), Failure::Vault(Error::PolicyDisabled));
}

#[test]
fn swap_refuses_more_than_the_vault_holds() {
    let s = Setup::new();
    s.client().withdraw(&s.token_in, &(DEPOSIT - UNIT + 1));
    s.assert_refused(&s.order(), Failure::Vault(Error::InsufficientBalance));
}

#[test]
fn minimum_rate_rounds_up_and_refuses_overflow() {
    let s = Setup::unconfigured();
    s.client()
        .set_policy(&s.operator, &MAX, &BUDGET, &1, &3, &EXPIRY);
    let order = Order {
        amount_in: 10,
        min_out: 3,
        ..s.order()
    };
    s.assert_refused(&order, Failure::Vault(Error::MinimumTooLow));
    assert!(s
        .swap(&Order {
            min_out: 4,
            ..order
        })
        .is_ok());

    s.client()
        .set_policy(&s.operator, &MAX, &BUDGET, &i128::MAX, &1, &EXPIRY);
    s.assert_refused(&s.order(), Failure::Vault(Error::Overflow));
}

// A misbehaving pool or token

#[test]
fn pool_cannot_take_more_than_the_order() {
    let s = Setup::new();
    s.behave(Behavior::Overcharge);
    s.assert_refused(&s.order(), Failure::Outside);
}

#[test]
fn swap_refuses_a_pool_that_does_not_take_the_input() {
    let s = Setup::new();
    s.behave(Behavior::Undercharge);
    s.assert_refused(&s.order(), Failure::Vault(Error::UnexpectedSpend));
}

#[test]
fn swap_refuses_a_pool_that_underpays() {
    let s = Setup::new();
    s.behave(Behavior::Underpay);
    s.assert_refused(&s.order(), Failure::Vault(Error::OutputTooLow));
}

#[test]
fn swap_changes_nothing_when_the_owner_cannot_receive() {
    // A classic account without a trustline for the bought token.
    let s = Setup::unconfigured_for(|env| {
        Address::from_str(
            env,
            "GACW2RDYWIRVCQE5EOXR7FEZANCYXGJR4PFQBKQOR7DWPQRRLQKPVSZD",
        )
    });
    s.set_policy();
    s.assert_refused(&s.order(), Failure::Outside);
}

// Who may sign

#[test]
fn swap_works_with_only_the_operator_signature() {
    let s = Setup::new();
    let order = s.order();
    s.only_auth(&s.operator, "swap", order.args(&s.env));
    assert_eq!(s.swap(&order), Ok(UNIT * RATE));
}

#[test]
fn swap_refuses_any_other_signer() {
    let s = Setup::new();
    let order = s.order();
    let stranger = Address::generate(&s.env);
    for signer in [&s.owner, &stranger] {
        s.only_auth(signer, "swap", order.args(&s.env));
        s.assert_refused(&order, Failure::Outside);
    }
}

#[test]
fn swap_refuses_an_operator_signature_for_another_amount() {
    let s = Setup::new();
    let signed = s.order();
    s.only_auth(&s.operator, "swap", signed.args(&s.env));
    let changed = Order {
        amount_in: 2 * UNIT,
        min_out: 2 * UNIT * MIN_RATE,
        ..signed
    };
    s.assert_refused(&changed, Failure::Outside);
}

#[test]
fn operator_cannot_use_owner_functions() {
    let s = Setup::new();
    let before = s.snapshot();
    let c = s.client();

    s.only_auth(
        &s.operator,
        "withdraw",
        (&s.token_in, UNIT).into_val(&s.env),
    );
    assert_eq!(
        flatten(c.try_withdraw(&s.token_in, &UNIT)),
        Err(Failure::Outside)
    );
    s.only_auth(&s.operator, "revoke", vec![&s.env]);
    assert_eq!(flatten(c.try_revoke()), Err(Failure::Outside));
    s.only_auth(&s.operator, "deposit", (UNIT,).into_val(&s.env));
    assert_eq!(flatten(c.try_deposit(&UNIT)), Err(Failure::Outside));
    let args = (&s.operator, MAX, BUDGET * 10, 1_i128, 1_i128, EXPIRY).into_val(&s.env);
    s.only_auth(&s.operator, "set_policy", args);
    assert_eq!(
        flatten(c.try_set_policy(&s.operator, &MAX, &(BUDGET * 10), &1, &1, &EXPIRY)),
        Err(Failure::Outside)
    );

    assert_eq!(s.snapshot(), before);
}

// Owner functions

#[test]
fn deposit_moves_the_owner_tokens_in() {
    let s = Setup::unconfigured();
    StellarAssetClient::new(&s.env, &s.token_in).mint(&s.owner, &UNIT);
    s.client().deposit(&UNIT);
    assert_eq!(s.balance(&s.token_in, &s.vault), DEPOSIT + UNIT);
    assert_eq!(s.balance(&s.token_in, &s.owner), 0);
}

#[test]
fn owner_withdraws_everything_after_expiry_and_revocation() {
    let s = Setup::new();
    s.env.ledger().set_timestamp(EXPIRY + 1);
    s.client().revoke();
    s.only_auth(
        &s.owner,
        "withdraw",
        (&s.token_in, DEPOSIT).into_val(&s.env),
    );
    s.client().withdraw(&s.token_in, &DEPOSIT);
    assert_eq!(s.balance(&s.token_in, &s.owner), DEPOSIT);
}

#[test]
fn deposit_and_withdraw_refuse_amounts_that_are_not_positive() {
    let s = Setup::unconfigured();
    for amount in [0, -1] {
        let expected = Err(Failure::Vault(Error::InvalidAmount));
        assert_eq!(flatten(s.client().try_deposit(&amount)), expected);
        assert_eq!(
            flatten(s.client().try_withdraw(&s.token_in, &amount)),
            expected
        );
    }
}

#[test]
fn a_new_policy_invalidates_old_orders_but_keeps_the_nonce() {
    let s = Setup::new();
    s.swap(&s.order()).unwrap();
    let old = s.order();

    assert_eq!(s.set_policy(), old.generation + 1);

    s.assert_refused(&old, Failure::Vault(Error::WrongGeneration));
    let state = s.client().state();
    assert_eq!(state.next_nonce, 1);
    assert_eq!(s.client().policy().unwrap().remaining_budget, BUDGET);
}

#[test]
fn set_policy_refuses_invalid_limits() {
    let s = Setup::new();
    let before = s.snapshot();
    for (max, budget, num, den, until) in [
        (0, BUDGET, 1, 1, EXPIRY),
        (MAX, MAX - 1, 1, 1, EXPIRY),
        (MAX, BUDGET, 0, 1, EXPIRY),
        (MAX, BUDGET, 1, 0, EXPIRY),
        (MAX, BUDGET, 1, 1, NOW),
    ] {
        assert_eq!(
            flatten(
                s.client()
                    .try_set_policy(&s.operator, &max, &budget, &num, &den, &until)
            ),
            Err(Failure::Vault(Error::InvalidPolicy))
        );
    }
    assert_eq!(s.snapshot(), before);
}

#[test]
fn revocation_near_ttl_renews_the_instance_without_resetting_spent_budget_or_nonce() {
    use soroban_sdk::testutils::storage::Instance as _;
    let s = Setup::new();
    s.swap(&s.order()).unwrap();
    let ttl = || {
        s.env
            .as_contract(&s.vault, || s.env.storage().instance().get_ttl())
    };
    let before = s.client().state();
    let remaining = s.client().policy().unwrap().remaining_budget;
    let until = s.env.ledger().sequence() + ttl();
    s.env.ledger().set_sequence_number(until - 1);
    assert_eq!(ttl(), 1);
    s.client().revoke();
    assert!(ttl() > crate::TTL_THRESHOLD);
    assert_eq!(s.client().config().owner, s.owner);
    let state = s.client().state();
    assert_eq!(state.next_nonce, before.next_nonce);
    assert_eq!(state.generation, before.generation + 1);
    let policy = s.client().policy().unwrap();
    assert_eq!(policy.remaining_budget, remaining);
    assert!(!policy.enabled);
}

// Payments to approved recipients

const ALLOWANCE: i128 = 15 * UNIT;

#[derive(Clone)]
struct Payment {
    payee: Address,
    amount: i128,
    generation: u32,
    nonce: u64,
    deadline: u64,
}

impl Setup {
    /// A vault with a policy and one approved recipient.
    fn with_payee() -> (Self, Address) {
        let s = Self::new();
        let payee = Address::generate(&s.env);
        s.client().set_payee(&payee, &ALLOWANCE);
        (s, payee)
    }

    fn payment(&self, payee: &Address) -> Payment {
        let state = self.client().state();
        Payment {
            payee: payee.clone(),
            amount: UNIT,
            generation: state.generation,
            nonce: state.next_nonce,
            deadline: NOW + 60,
        }
    }

    fn pay(&self, p: &Payment) -> Result<(), Failure> {
        flatten(
            self.client()
                .try_pay(&p.payee, &p.amount, &p.generation, &p.nonce, &p.deadline),
        )
    }

    fn assert_payment_refused(&self, p: &Payment, expected: Failure) {
        let before = (
            self.snapshot(),
            self.client().payees(),
            self.balance(&self.token_in, &p.payee),
        );
        assert_eq!(self.pay(p), Err(expected));
        let after = (
            self.snapshot(),
            self.client().payees(),
            self.balance(&self.token_in, &p.payee),
        );
        assert_eq!(after, before);
    }

    fn sign_payment(&self, who: &Address, p: &Payment) {
        let args = (&p.payee, p.amount, p.generation, p.nonce, p.deadline).into_val(&self.env);
        self.only_auth(who, "pay", args);
    }
}

#[test]
fn payment_reaches_the_payee_and_spends_every_limit_once() {
    let (s, payee) = Setup::with_payee();
    let p = s.payment(&payee);
    s.sign_payment(&s.operator, &p);

    assert_eq!(s.pay(&p), Ok(()));
    let events = s.env.events().all().filter_by_contract(&s.vault);
    assert_eq!(events.events().len(), 1);

    assert_eq!(s.balance(&s.token_in, &payee), UNIT);
    assert_eq!(s.balance(&s.token_in, &s.vault), DEPOSIT - UNIT);
    assert_eq!(s.client().payees().get(payee), Some(ALLOWANCE - UNIT));
    assert_eq!(s.client().policy().unwrap().remaining_budget, BUDGET - UNIT);
    assert_eq!(s.client().state().next_nonce, 1);
}

#[test]
fn payment_refuses_recipients_the_owner_did_not_approve() {
    let (s, payee) = Setup::with_payee();
    let stranger = Address::generate(&s.env);
    for other in [&stranger, &s.operator, &s.owner] {
        s.assert_payment_refused(&s.payment(other), Failure::Vault(Error::PayeeNotApproved));
    }
    s.client().set_payee(&payee, &0);
    s.assert_payment_refused(&s.payment(&payee), Failure::Vault(Error::PayeeNotApproved));
}

#[test]
fn payment_refuses_orders_outside_the_policy() {
    let (s, payee) = Setup::with_payee();
    let ok = s.payment(&payee);
    let with = |change: fn(&mut Payment)| {
        let mut p = ok.clone();
        change(&mut p);
        p
    };
    for (p, error) in [
        (with(|p| p.amount = 0), Error::InvalidAmount),
        (with(|p| p.amount = -1), Error::InvalidAmount),
        (with(|p| p.amount = MAX + 1), Error::OverTradeLimit),
        (with(|p| p.generation -= 1), Error::WrongGeneration),
        (with(|p| p.generation += 1), Error::WrongGeneration),
        (with(|p| p.nonce += 1), Error::WrongNonce),
        (with(|p| p.deadline = NOW - 1), Error::OrderExpired),
    ] {
        s.assert_payment_refused(&p, Failure::Vault(error));
    }
}

#[test]
fn payment_accepts_the_exact_allowance_and_nothing_more() {
    let (s, payee) = Setup::with_payee();
    s.pay(&Payment {
        amount: MAX,
        ..s.payment(&payee)
    })
    .unwrap();
    let left = ALLOWANCE - MAX;
    let over = Payment {
        amount: left + 1,
        ..s.payment(&payee)
    };
    s.assert_payment_refused(&over, Failure::Vault(Error::OverPayeeLimit));
    s.pay(&Payment {
        amount: left,
        ..s.payment(&payee)
    })
    .unwrap();
    s.assert_payment_refused(&s.payment(&payee), Failure::Vault(Error::OverPayeeLimit));
}

#[test]
fn payments_and_swaps_share_the_budget_and_the_nonce() {
    let (s, payee) = Setup::with_payee();
    s.client().set_payee(&payee, &(BUDGET * 2));
    let swap = s.order();
    let first = s.payment(&payee);
    s.pay(&Payment {
        amount: MAX,
        ..first.clone()
    })
    .unwrap();
    s.assert_payment_refused(&first, Failure::Vault(Error::WrongNonce));
    s.assert_refused(&swap, Failure::Vault(Error::WrongNonce));

    s.swap(&Order {
        amount_in: MAX,
        min_out: MAX * MIN_RATE,
        ..s.order()
    })
    .unwrap();
    let over = Payment {
        amount: BUDGET - 2 * MAX + 1,
        ..s.payment(&payee)
    };
    s.assert_payment_refused(&over, Failure::Vault(Error::OverBudget));
}

#[test]
fn payment_stops_with_the_policy() {
    let (s, payee) = Setup::with_payee();
    s.client().revoke();
    s.assert_payment_refused(&s.payment(&payee), Failure::Vault(Error::PolicyDisabled));

    // Approvals survive a new policy, which has its own expiry.
    s.set_policy();
    s.env.ledger().set_timestamp(EXPIRY + 1);
    let late = Payment {
        deadline: EXPIRY + 60,
        ..s.payment(&payee)
    };
    s.assert_payment_refused(&late, Failure::Vault(Error::PolicyExpired));

    let bare = Setup::unconfigured();
    let payee = Address::generate(&bare.env);
    bare.client().set_payee(&payee, &ALLOWANCE);
    bare.assert_payment_refused(&bare.payment(&payee), Failure::Vault(Error::PolicyDisabled));
}

#[test]
fn payment_refuses_more_than_the_vault_holds() {
    let (s, payee) = Setup::with_payee();
    s.client().withdraw(&s.token_in, &(DEPOSIT - UNIT + 1));
    s.assert_payment_refused(
        &s.payment(&payee),
        Failure::Vault(Error::InsufficientBalance),
    );
}

#[test]
fn payment_needs_the_operator_signature_for_the_exact_order() {
    let (s, payee) = Setup::with_payee();
    let other = Address::generate(&s.env);
    s.client().set_payee(&other, &ALLOWANCE);
    let p = s.payment(&payee);
    for signer in [&s.owner, &payee] {
        s.sign_payment(signer, &p);
        s.assert_payment_refused(&p, Failure::Outside);
    }
    s.sign_payment(&s.operator, &p);
    for changed in [
        Payment {
            payee: other,
            ..p.clone()
        },
        Payment {
            amount: UNIT + 1,
            ..p
        },
    ] {
        s.assert_payment_refused(&changed, Failure::Outside);
    }
}

#[test]
fn only_the_owner_approves_payees() {
    let s = Setup::new();
    let payee = Address::generate(&s.env);
    for signer in [&s.operator, &payee] {
        s.only_auth(signer, "set_payee", (&payee, UNIT).into_val(&s.env));
        assert_eq!(
            flatten(s.client().try_set_payee(&payee, &UNIT)),
            Err(Failure::Outside)
        );
    }
    assert!(s.client().payees().is_empty());
    s.only_auth(&s.owner, "set_payee", (&payee, UNIT).into_val(&s.env));
    s.client().set_payee(&payee, &UNIT);
    assert_eq!(s.client().payees().get(payee), Some(UNIT));
}

#[test]
fn approvals_refuse_bad_values_and_too_many_payees() {
    let s = Setup::new();
    let payee = Address::generate(&s.env);
    assert_eq!(
        flatten(s.client().try_set_payee(&payee, &-1)),
        Err(Failure::Vault(Error::InvalidAmount))
    );
    assert_eq!(
        flatten(s.client().try_set_payee(&s.vault, &UNIT)),
        Err(Failure::Vault(Error::InvalidPayee))
    );
    s.client().set_payee(&payee, &UNIT);
    for _ in 1..crate::MAX_PAYEES {
        s.client().set_payee(&Address::generate(&s.env), &UNIT);
    }
    let extra = Address::generate(&s.env);
    assert_eq!(
        flatten(s.client().try_set_payee(&extra, &UNIT)),
        Err(Failure::Vault(Error::TooManyPayees))
    );
    // A full list still lets the owner change or replace a recipient.
    s.client().set_payee(&payee, &(2 * UNIT));
    s.client().set_payee(&payee, &0);
    s.client().set_payee(&extra, &UNIT);
    assert_eq!(s.client().payees().len(), crate::MAX_PAYEES);
}
