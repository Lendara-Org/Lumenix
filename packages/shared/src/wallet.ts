/** The wallet must display the exact challenge issued for this site and network. */
export function walletChallenge(
  wallet: string,
  site: string,
  nonce: string,
  expiresAt: number,
): string {
  return [
    "Peep: prove that this wallet is yours.",
    "This signature moves no funds.",
    "",
    `Site: ${site}`,
    "Network: Stellar testnet",
    `Wallet: ${wallet}`,
    `Code: ${nonce}`,
    `Expires: ${new Date(expiresAt * 1000).toISOString()}`,
  ].join("\n");
}
