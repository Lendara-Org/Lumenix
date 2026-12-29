/** Why an order did not move funds, with the text shown to the user. */
export const ORDER_ERRORS = {
  EXPIRED: "The order was too old to run.",
  VAULT_INVALID: "This vault is not one the bot can operate.",
  NO_PERMISSION: "The bot has no active permission on this vault.",
  POLICY_EXPIRED: "The permission given to the bot has expired.",
  OVER_TRADE_LIMIT: "The amount is above the limit per order.",
  OVER_BUDGET: "The amount is above the remaining budget.",
  INSUFFICIENT_BALANCE: "The vault does not hold enough funds.",
  PAYEE_NOT_APPROVED: "The owner has not approved this recipient in the vault.",
  OVER_PAYEE_LIMIT: "The amount is above what the owner still allows for this recipient.",
  PRICE_BELOW_MINIMUM: "The market pays less than the minimum rate set by the owner.",
  PRICE_MOVED: "The price moved too much while preparing the swap.",
  NO_TRUSTLINE: "The owner's wallet needs a trustline for the bought asset.",
  PAYEE_NO_TRUSTLINE: "The recipient's wallet does not accept that token yet.",
  REFUSED: "The contract refused the order.",
  EXECUTION_FAILED: "The network ran the order and it failed. No funds moved.",
  NOT_INCLUDED: "The network did not include the order in time. No funds moved.",
  UNVERIFIED: "The result could not be verified. Check the transaction.",
} as const;

export type OrderError = keyof typeof ORDER_ERRORS;

/** The order must not run. Anything else thrown is a fault that may be retried. */
export class OrderRefusal extends Error {
  readonly code: OrderError;

  constructor(code: OrderError) {
    super(ORDER_ERRORS[code]);
    this.name = "OrderRefusal";
    this.code = code;
  }
}

/** The vault uses 9001 and up, the pool 2006 and Stellar's token 13. */
const BY_CONTRACT_CODE: Readonly<Record<number, OrderError>> = {
  13: "NO_TRUSTLINE",
  2006: "PRICE_MOVED",
  9005: "NO_PERMISSION",
  9006: "POLICY_EXPIRED",
  9009: "EXPIRED",
  9010: "OVER_TRADE_LIMIT",
  9011: "OVER_BUDGET",
  9012: "PRICE_BELOW_MINIMUM",
  9013: "INSUFFICIENT_BALANCE",
  9015: "PRICE_MOVED",
  9017: "PAYEE_NOT_APPROVED",
  9018: "OVER_PAYEE_LIMIT",
};

export function errorForContractCode(code: number): OrderError {
  return BY_CONTRACT_CODE[code] ?? "REFUSED";
}
