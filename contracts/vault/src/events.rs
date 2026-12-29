use soroban_sdk::{contractevent, Address};

#[contractevent]
pub struct PolicySet {
    #[topic]
    pub owner: Address,
    #[topic]
    pub operator: Address,
    pub generation: u32,
    pub max_per_trade: i128,
    pub budget: i128,
    pub min_rate_num: i128,
    pub min_rate_den: i128,
    pub valid_until: u64,
}

#[contractevent]
pub struct Revoked {
    #[topic]
    pub owner: Address,
    pub generation: u32,
}

#[contractevent]
pub struct Deposited {
    #[topic]
    pub owner: Address,
    #[topic]
    pub token: Address,
    pub amount: i128,
}

#[contractevent]
pub struct Withdrawn {
    #[topic]
    pub owner: Address,
    #[topic]
    pub token: Address,
    pub amount: i128,
}

#[contractevent]
pub struct Swapped {
    #[topic]
    pub owner: Address,
    pub generation: u32,
    pub nonce: u64,
    pub amount_in: i128,
    pub amount_out: i128,
    pub remaining_budget: i128,
}

/// An allowance of zero means that the recipient was removed.
#[contractevent]
pub struct PayeeSet {
    #[topic]
    pub owner: Address,
    #[topic]
    pub payee: Address,
    pub allowance: i128,
}

#[contractevent]
pub struct Paid {
    #[topic]
    pub owner: Address,
    #[topic]
    pub payee: Address,
    pub generation: u32,
    pub nonce: u64,
    pub amount: i128,
    pub remaining_allowance: i128,
    pub remaining_budget: i128,
}
