#![no_std]
//! Personal trading vault. The owner deposits one token and lets an operator
//! swap it on one Aquarius pool or pay recipients the owner approved, inside
//! limits this contract enforces. The bought tokens always go to the owner.
//! Nothing here has been audited.

mod error;
mod events;
mod types;

use soroban_sdk::{
    auth::{ContractContext, InvokerContractAuthEntry, SubContractInvocation},
    contract, contractclient, contractimpl, token, vec, Address, Env, IntoVal, Map, Symbol, Vec,
};

pub use error::Error;
pub use types::{Config, Policy, State};

use types::DataKey;

const DAY_IN_LEDGERS: u32 = 17_280;
const TTL_THRESHOLD: u32 = 30 * DAY_IN_LEDGERS;
const TTL_EXTEND_TO: u32 = 60 * DAY_IN_LEDGERS;
/// Payees share the instance entry, which is read on every call.
const MAX_PAYEES: u32 = 20;

/// The part of the deployed Aquarius pool interface that the vault uses.
#[contractclient(name = "PoolClient")]
pub trait Pool {
    fn get_tokens(env: Env) -> Vec<Address>;
    fn swap(
        env: Env,
        user: Address,
        in_idx: u32,
        out_idx: u32,
        in_amount: u128,
        out_min: u128,
    ) -> u128;
}

#[contract]
pub struct Vault;

#[contractimpl]
impl Vault {
    /// Runs once, at deployment. The owner signs, and none of this can change.
    pub fn __constructor(
        env: Env,
        owner: Address,
        pool: Address,
        token_in: Address,
        token_out: Address,
    ) -> Result<(), Error> {
        owner.require_auth();
        if token_in == token_out {
            return Err(Error::InvalidPair);
        }
        let tokens = PoolClient::new(&env, &pool).get_tokens();
        let in_idx = tokens.first_index_of(&token_in).ok_or(Error::InvalidPair)?;
        let out_idx = tokens
            .first_index_of(&token_out)
            .ok_or(Error::InvalidPair)?;

        let config = Config {
            owner,
            pool,
            token_in,
            token_out,
            in_idx,
            out_idx,
        };
        let state = State {
            generation: 0,
            next_nonce: 0,
        };
        env.storage().instance().set(&DataKey::Config, &config);
        save_state(&env, &state);
        Ok(())
    }

    /// Replaces the whole policy and returns its generation. Orders made for
    /// an earlier generation stop being valid.
    pub fn set_policy(
        env: Env,
        operator: Address,
        max_per_trade: i128,
        budget: i128,
        min_rate_num: i128,
        min_rate_den: i128,
        valid_until: u64,
    ) -> Result<u32, Error> {
        let config = load_config(&env)?;
        config.owner.require_auth();
        if max_per_trade <= 0
            || budget < max_per_trade
            || min_rate_num <= 0
            || min_rate_den <= 0
            || valid_until <= env.ledger().timestamp()
        {
            return Err(Error::InvalidPolicy);
        }

        let mut state = load_state(&env)?;
        state.generation = next_generation(&state)?;
        let policy = Policy {
            operator: operator.clone(),
            enabled: true,
            max_per_trade,
            remaining_budget: budget,
            min_rate_num,
            min_rate_den,
            valid_until,
        };
        save_policy(&env, &policy);
        save_state(&env, &state);
        events::PolicySet {
            owner: config.owner,
            operator,
            generation: state.generation,
            max_per_trade,
            budget,
            min_rate_num,
            min_rate_den,
            valid_until,
        }
        .publish(&env);
        Ok(state.generation)
    }

    /// Stops the operator at once. Funds stay until the owner withdraws them.
    pub fn revoke(env: Env) -> Result<u32, Error> {
        let config = load_config(&env)?;
        config.owner.require_auth();

        let mut state = load_state(&env)?;
        state.generation = next_generation(&state)?;
        if let Some(mut policy) = load_policy(&env) {
            policy.enabled = false;
            save_policy(&env, &policy);
        }
        save_state(&env, &state);
        events::Revoked {
            owner: config.owner,
            generation: state.generation,
        }
        .publish(&env);
        Ok(state.generation)
    }

    /// Moves the token to sell from the owner to the vault.
    pub fn deposit(env: Env, amount: i128) -> Result<(), Error> {
        let config = load_config(&env)?;
        config.owner.require_auth();
        require_positive(amount)?;

        extend_ttl(&env);
        token::Client::new(&env, &config.token_in).transfer(
            &config.owner,
            env.current_contract_address(),
            &amount,
        );
        events::Deposited {
            owner: config.owner,
            token: config.token_in,
            amount,
        }
        .publish(&env);
        Ok(())
    }

    /// Returns any token the vault holds to the owner, whatever the policy.
    pub fn withdraw(env: Env, token: Address, amount: i128) -> Result<(), Error> {
        let config = load_config(&env)?;
        config.owner.require_auth();
        require_positive(amount)?;

        extend_ttl(&env);
        token::Client::new(&env, &token).transfer(
            &env.current_contract_address(),
            &config.owner,
            &amount,
        );
        events::Withdrawn {
            owner: config.owner,
            token,
            amount,
        }
        .publish(&env);
        Ok(())
    }

    /// Sells `amount_in` within the policy and sends what it bought to the
    /// owner. Only the operator can call it. Returns the amount bought.
    pub fn swap(
        env: Env,
        amount_in: i128,
        min_out: i128,
        generation: u32,
        nonce: u64,
        deadline: u64,
    ) -> Result<i128, Error> {
        let config = load_config(&env)?;
        let (mut state, mut policy) = check_order(&env, amount_in, generation, nonce, deadline)?;
        if min_out < minimum_output(amount_in, &policy)? {
            return Err(Error::MinimumTooLow);
        }

        let this = env.current_contract_address();
        let token_in = token::Client::new(&env, &config.token_in);
        let token_out = token::Client::new(&env, &config.token_out);
        let in_before = token_in.balance(&this);
        let out_before = token_out.balance(&this);
        if in_before < amount_in {
            return Err(Error::InsufficientBalance);
        }

        spend(&env, &mut state, &mut policy, amount_in)?;
        swap_on_pool(&env, &config, amount_in, min_out)?;

        // Trust the balances, not the value the pool returned.
        if checked_sub(in_before, token_in.balance(&this))? != amount_in {
            return Err(Error::UnexpectedSpend);
        }
        let amount_out = checked_sub(token_out.balance(&this), out_before)?;
        if amount_out < min_out {
            return Err(Error::OutputTooLow);
        }
        token_out.transfer(&this, &config.owner, &amount_out);

        events::Swapped {
            owner: config.owner,
            generation,
            nonce,
            amount_in,
            amount_out,
            remaining_budget: policy.remaining_budget,
        }
        .publish(&env);
        Ok(amount_out)
    }

    /// Approves a recipient for payments, or replaces what it may still
    /// receive in total. An allowance of zero removes it.
    pub fn set_payee(env: Env, payee: Address, allowance: i128) -> Result<(), Error> {
        let config = load_config(&env)?;
        config.owner.require_auth();
        if payee == env.current_contract_address() {
            return Err(Error::InvalidPayee);
        }
        if allowance < 0 {
            return Err(Error::InvalidAmount);
        }

        let mut payees = load_payees(&env);
        if allowance == 0 {
            payees.remove(payee.clone());
        } else {
            payees.set(payee.clone(), allowance);
            if payees.len() > MAX_PAYEES {
                return Err(Error::TooManyPayees);
            }
        }
        save_payees(&env, &payees);
        extend_ttl(&env);
        events::PayeeSet {
            owner: config.owner,
            payee,
            allowance,
        }
        .publish(&env);
        Ok(())
    }

    /// Sends `amount` of the deposited token to a recipient the owner approved.
    /// Only the operator can call it, within the policy and the allowance.
    pub fn pay(
        env: Env,
        payee: Address,
        amount: i128,
        generation: u32,
        nonce: u64,
        deadline: u64,
    ) -> Result<(), Error> {
        let config = load_config(&env)?;
        let (mut state, mut policy) = check_order(&env, amount, generation, nonce, deadline)?;
        let mut payees = load_payees(&env);
        let allowance = payees.get(payee.clone()).ok_or(Error::PayeeNotApproved)?;
        if amount > allowance {
            return Err(Error::OverPayeeLimit);
        }

        let this = env.current_contract_address();
        let token = token::Client::new(&env, &config.token_in);
        if token.balance(&this) < amount {
            return Err(Error::InsufficientBalance);
        }

        // A recipient that used up its allowance stays listed with zero.
        let remaining_allowance = checked_sub(allowance, amount)?;
        payees.set(payee.clone(), remaining_allowance);
        save_payees(&env, &payees);
        spend(&env, &mut state, &mut policy, amount)?;

        token.transfer(&this, &payee, &amount);

        events::Paid {
            owner: config.owner,
            payee,
            generation,
            nonce,
            amount,
            remaining_allowance,
            remaining_budget: policy.remaining_budget,
        }
        .publish(&env);
        Ok(())
    }

    pub fn config(env: Env) -> Result<Config, Error> {
        load_config(&env)
    }

    pub fn state(env: Env) -> Result<State, Error> {
        load_state(&env)
    }

    /// The last policy, also when it was revoked. Empty if there was none.
    pub fn policy(env: Env) -> Option<Policy> {
        load_policy(&env)
    }

    /// Approved recipients, with what each may still receive.
    pub fn payees(env: Env) -> Map<Address, i128> {
        load_payees(&env)
    }
}

/// What every order of the operator must meet, whether it swaps or pays.
fn check_order(
    env: &Env,
    amount: i128,
    generation: u32,
    nonce: u64,
    deadline: u64,
) -> Result<(State, Policy), Error> {
    let state = load_state(env)?;
    let policy = load_policy(env).ok_or(Error::PolicyDisabled)?;
    policy.operator.require_auth();

    if !policy.enabled {
        return Err(Error::PolicyDisabled);
    }
    if generation != state.generation {
        return Err(Error::WrongGeneration);
    }
    if nonce != state.next_nonce {
        return Err(Error::WrongNonce);
    }
    let now = env.ledger().timestamp();
    if now > policy.valid_until {
        return Err(Error::PolicyExpired);
    }
    if now > deadline {
        return Err(Error::OrderExpired);
    }
    require_positive(amount)?;
    if amount > policy.max_per_trade {
        return Err(Error::OverTradeLimit);
    }
    if amount > policy.remaining_budget {
        return Err(Error::OverBudget);
    }
    Ok((state, policy))
}

/// Uses up the nonce and the budget. Call it before any transfer or swap.
fn spend(env: &Env, state: &mut State, policy: &mut Policy, amount: i128) -> Result<(), Error> {
    policy.remaining_budget = checked_sub(policy.remaining_budget, amount)?;
    state.next_nonce = state.next_nonce.checked_add(1).ok_or(Error::Overflow)?;
    save_policy(env, policy);
    save_state(env, state);
    Ok(())
}

/// Calls the pool with permission for one exact transfer and nothing else.
fn swap_on_pool(env: &Env, config: &Config, amount_in: i128, min_out: i128) -> Result<(), Error> {
    let this = env.current_contract_address();
    env.authorize_as_current_contract(vec![
        env,
        InvokerContractAuthEntry::Contract(SubContractInvocation {
            context: ContractContext {
                contract: config.token_in.clone(),
                fn_name: Symbol::new(env, "transfer"),
                args: (this.clone(), config.pool.clone(), amount_in).into_val(env),
            },
            sub_invocations: vec![env],
        }),
    ]);
    PoolClient::new(env, &config.pool).swap(
        &this,
        &config.in_idx,
        &config.out_idx,
        &u128::try_from(amount_in).map_err(|_| Error::InvalidAmount)?,
        &u128::try_from(min_out).map_err(|_| Error::InvalidAmount)?,
    );
    Ok(())
}

/// The policy's minimum rate applied to `amount_in`, rounded up.
fn minimum_output(amount_in: i128, policy: &Policy) -> Result<i128, Error> {
    let scaled = amount_in
        .checked_mul(policy.min_rate_num)
        .ok_or(Error::Overflow)?;
    let floor = scaled
        .checked_div(policy.min_rate_den)
        .ok_or(Error::Overflow)?;
    let remainder = scaled
        .checked_rem(policy.min_rate_den)
        .ok_or(Error::Overflow)?;
    floor
        .checked_add(i128::from(remainder > 0))
        .ok_or(Error::Overflow)
}

fn require_positive(amount: i128) -> Result<(), Error> {
    if amount > 0 {
        Ok(())
    } else {
        Err(Error::InvalidAmount)
    }
}

fn checked_sub(a: i128, b: i128) -> Result<i128, Error> {
    a.checked_sub(b).ok_or(Error::Overflow)
}

fn next_generation(state: &State) -> Result<u32, Error> {
    state.generation.checked_add(1).ok_or(Error::Overflow)
}

fn load_config(env: &Env) -> Result<Config, Error> {
    env.storage()
        .instance()
        .get(&DataKey::Config)
        .ok_or(Error::NotInitialized)
}

fn load_state(env: &Env) -> Result<State, Error> {
    env.storage()
        .instance()
        .get(&DataKey::State)
        .ok_or(Error::NotInitialized)
}

fn load_policy(env: &Env) -> Option<Policy> {
    env.storage().instance().get(&DataKey::Policy)
}

fn save_policy(env: &Env, policy: &Policy) {
    env.storage().instance().set(&DataKey::Policy, policy);
}

fn load_payees(env: &Env) -> Map<Address, i128> {
    env.storage()
        .instance()
        .get(&DataKey::Payees)
        .unwrap_or_else(|| Map::new(env))
}

fn save_payees(env: &Env, payees: &Map<Address, i128>) {
    env.storage().instance().set(&DataKey::Payees, payees);
}

fn save_state(env: &Env, state: &State) {
    env.storage().instance().set(&DataKey::State, state);
    extend_ttl(env);
}

fn extend_ttl(env: &Env) {
    env.storage()
        .instance()
        .extend_ttl(TTL_THRESHOLD, TTL_EXTEND_TO);
}

#[cfg(test)]
mod test;
