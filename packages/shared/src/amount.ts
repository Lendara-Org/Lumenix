const DECIMAL = /^(\d+)(?:\.(\d+))?$/;

/** Largest token amount a Soroban `i128` can hold. */
const MAX_AMOUNT = 2n ** 127n - 1n;

/** Converts a plain decimal such as "2.5" into base units. Never rounds. */
export function parseAmount(text: string, decimals: number): bigint {
  const match = DECIMAL.exec(text);
  if (!match) throw new Error("Amount must be a plain positive decimal number");

  const [, whole = "", fraction = ""] = match;
  if (fraction.length > decimals) {
    throw new Error(`Amount has more than ${String(decimals)} decimals`);
  }

  const amount = BigInt(whole + fraction.padEnd(decimals, "0"));
  if (amount === 0n) throw new Error("Amount must be greater than zero");
  if (amount > MAX_AMOUNT) throw new Error("Amount is too large");
  return amount;
}

/** Converts base units into a decimal string without trailing zeros. */
export function formatAmount(amount: bigint, decimals: number): string {
  if (amount < 0n) throw new Error("Amount must not be negative");

  const digits = amount.toString().padStart(decimals + 1, "0");
  const split = digits.length - decimals;
  const fraction = digits.slice(split).replace(/0+$/, "");
  return fraction ? `${digits.slice(0, split)}.${fraction}` : digits.slice(0, split);
}
