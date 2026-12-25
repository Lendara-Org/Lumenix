#![no_std]
//! Personal trading vault. This first version only records its owner; deposits,
//! the trading policy and swaps are not implemented yet.

use soroban_sdk::{contract, contracterror, contractimpl, contracttype, Address, Env};

#[contracterror]
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum Error {
    /// The vault state is missing, so nothing may be authorized.
    NotInitialized = 1,
}

#[contracttype]
enum DataKey {
    Owner,
}

#[contract]
pub struct Vault;

#[contractimpl]
impl Vault {
    /// Runs once, at deployment. The owner must sign and can never change.
    pub fn __constructor(env: Env, owner: Address) {
        owner.require_auth();
        env.storage().instance().set(&DataKey::Owner, &owner);
    }

    pub fn owner(env: Env) -> Result<Address, Error> {
        env.storage()
            .instance()
            .get(&DataKey::Owner)
            .ok_or(Error::NotInitialized)
    }
}

#[cfg(test)]
mod test;
