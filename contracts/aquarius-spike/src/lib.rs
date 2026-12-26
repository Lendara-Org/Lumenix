#![no_std]
//! Throwaway testnet experiment, not the vault. It answers one question: which
//! authorization does a contract need to swap its own tokens on Aquarius?
//! It has no budget, expiry or withdrawal, so never fund it with real value.

// The router ABI has eight arguments; its shape is not ours to change.
#![allow(clippy::too_many_arguments)]

use soroban_sdk::{
    auth::{ContractContext, InvokerContractAuthEntry, SubContractInvocation},
    contract, contractclient, contracterror, contractimpl, contracttype, token, vec, Address,
    BytesN, Env, IntoVal, Symbol, Vec,
};

const XLM_INDEX: u32 = 0;
const AQUA_INDEX: u32 = 1;

#[contractclient(name = "PoolClient")]
pub trait Pool {
    fn swap(
        env: Env,
        user: Address,
        in_idx: u32,
        out_idx: u32,
        in_amount: u128,
        out_min: u128,
    ) -> u128;
}

#[contractclient(name = "RouterClient")]
pub trait Router {
    fn swap(
        env: Env,
        user: Address,
        tokens: Vec<Address>,
        token_in: Address,
        token_out: Address,
        pool_index: BytesN<32>,
        in_amount: u128,
        out_min: u128,
    ) -> u128;
}

#[contracterror]
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum Error {
    InvalidAmount = 1,
    OutputTooLow = 2,
}

#[contracttype]
pub struct Config {
    pub owner: Address,
    pub operator: Address,
    pub router: Address,
    pub pool: Address,
    pub pool_index: BytesN<32>,
    pub xlm: Address,
    pub aqua: Address,
}

#[contracttype]
enum DataKey {
    Config,
}

#[contract]
pub struct AquariusSpike;

#[contractimpl]
impl AquariusSpike {
    pub fn __constructor(env: Env, config: Config) {
        env.storage().instance().set(&DataKey::Config, &config);
    }

    /// Calls the pool directly, authorizing only the XLM transfer to it.
    pub fn via_pool(env: Env, in_amount: i128, out_min: i128) -> Result<i128, Error> {
        run(&env, in_amount, out_min, |config, amount, min| {
            env.authorize_as_current_contract(vec![&env, transfer_auth(&env, config, in_amount)]);
            pool_swap(&env, config, amount, min);
        })
    }

    /// Control: the same call without authorizing the transfer. It must fail.
    pub fn via_pool_no_auth(env: Env, in_amount: i128, out_min: i128) -> Result<i128, Error> {
        run(&env, in_amount, out_min, |config, amount, min| {
            pool_swap(&env, config, amount, min);
        })
    }

    /// Calls the router, authorizing the nested pool swap and its transfer.
    pub fn via_router(env: Env, in_amount: i128, out_min: i128) -> Result<i128, Error> {
        run(&env, in_amount, out_min, |config, amount, min| {
            let this = env.current_contract_address();
            env.authorize_as_current_contract(vec![
                &env,
                InvokerContractAuthEntry::Contract(SubContractInvocation {
                    context: ContractContext {
                        contract: config.pool.clone(),
                        fn_name: Symbol::new(&env, "swap"),
                        args: (this.clone(), XLM_INDEX, AQUA_INDEX, amount, min).into_val(&env),
                    },
                    sub_invocations: vec![&env, transfer_auth(&env, config, in_amount)],
                }),
            ]);
            RouterClient::new(&env, &config.router).swap(
                &this,
                &vec![&env, config.xlm.clone(), config.aqua.clone()],
                &config.xlm,
                &config.aqua,
                &config.pool_index,
                &amount,
                &min,
            );
        })
    }
}

/// Runs a swap signed by the operator and pays the owner only what it added.
fn run(
    env: &Env,
    in_amount: i128,
    out_min: i128,
    swap: impl FnOnce(&Config, u128, u128),
) -> Result<i128, Error> {
    let config: Config = env.storage().instance().get(&DataKey::Config).unwrap();
    config.operator.require_auth();
    if in_amount <= 0 || out_min <= 0 {
        return Err(Error::InvalidAmount);
    }
    let amount = u128::try_from(in_amount).map_err(|_| Error::InvalidAmount)?;
    let min = u128::try_from(out_min).map_err(|_| Error::InvalidAmount)?;

    let this = env.current_contract_address();
    let aqua = token::Client::new(env, &config.aqua);
    let before = aqua.balance(&this);
    swap(&config, amount, min);
    let received = aqua
        .balance(&this)
        .checked_sub(before)
        .ok_or(Error::OutputTooLow)?;
    if received < out_min {
        return Err(Error::OutputTooLow);
    }
    aqua.transfer(&this, &config.owner, &received);
    Ok(received)
}

fn pool_swap(env: &Env, config: &Config, amount: u128, min: u128) {
    PoolClient::new(env, &config.pool).swap(
        &env.current_contract_address(),
        &XLM_INDEX,
        &AQUA_INDEX,
        &amount,
        &min,
    );
}

fn transfer_auth(env: &Env, config: &Config, amount: i128) -> InvokerContractAuthEntry {
    InvokerContractAuthEntry::Contract(SubContractInvocation {
        context: ContractContext {
            contract: config.xlm.clone(),
            fn_name: Symbol::new(env, "transfer"),
            args: (env.current_contract_address(), config.pool.clone(), amount).into_val(env),
        },
        sub_invocations: vec![env],
    })
}
