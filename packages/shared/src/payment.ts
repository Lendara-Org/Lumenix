/** Consent to receive XLM. This is separate from a trading mandate or transfer signature. */
export function paymentConsent(
  site: string,
  wallet: string,
  xId: string,
  handle: string,
  nonce: string,
  expires: number,
) {
  return [
    "Peep: link this wallet to receive XLM on Stellar testnet.",
    "Allow senders to see this address. This does not authorize spending or trading.",
    "Site: " + site,
    "Wallet: " + wallet,
    "X account: @" + handle + " (ID " + xId + ")",
    "Code: " + nonce,
    "Expires: " + new Date(expires * 1000).toISOString(),
  ].join("\n");
}
