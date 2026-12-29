use soroban_sdk::contracterror;

/// Clients map these numbers to messages, so never reuse or renumber one.
/// They start at 9001 because errors from the token (13 is a missing trustline)
/// and the pool (2006 is a low output) reach the client with their own number.
#[contracterror]
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum Error {
    /// The vault state is missing, so nothing may be authorized.
    NotInitialized = 9001,
    InvalidPair = 9002,
    InvalidPolicy = 9003,
    InvalidAmount = 9004,
    PolicyDisabled = 9005,
    PolicyExpired = 9006,
    WrongGeneration = 9007,
    WrongNonce = 9008,
    OrderExpired = 9009,
    OverTradeLimit = 9010,
    OverBudget = 9011,
    /// The order's minimum is below the rate set by the owner.
    MinimumTooLow = 9012,
    InsufficientBalance = 9013,
    UnexpectedSpend = 9014,
    OutputTooLow = 9015,
    Overflow = 9016,
    /// The owner has not approved this recipient.
    PayeeNotApproved = 9017,
    /// The payment is above what the owner still allows for this recipient.
    OverPayeeLimit = 9018,
    TooManyPayees = 9019,
    InvalidPayee = 9020,
}
