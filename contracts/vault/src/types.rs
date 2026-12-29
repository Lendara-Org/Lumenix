use soroban_sdk::{contracttype, Address};

/// Everything lives in instance storage: it is archived and restored together
/// with the contract, so an expired entry can never reset a nonce or a budget.
#[contracttype]
pub enum DataKey {
    Config,
    State,
    Policy,
    /// Map of approved recipients to what each may still receive.
    Payees,
}

/// Fixed at deployment.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Config {
    pub owner: Address,
    pub pool: Address,
    pub token_in: Address,
    pub token_out: Address,
    pub in_idx: u32,
    pub out_idx: u32,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct State {
    /// Grows with every new policy and every revocation.
    pub generation: u32,
    /// Grows with every swap or payment and never restarts, not even with a new policy.
    pub next_nonce: u64,
}

/// Amounts are in base units of the token being sold.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Policy {
    pub operator: Address,
    pub enabled: bool,
    /// Also the most that one payment may send.
    pub max_per_trade: i128,
    /// Shared by swaps and payments.
    pub remaining_budget: i128,
    /// Minimum base units bought per base unit sold, as a fraction.
    pub min_rate_num: i128,
    pub min_rate_den: i128,
    /// Last valid ledger timestamp, in seconds.
    pub valid_until: u64,
}
