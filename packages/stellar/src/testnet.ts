/**
 * Testnet deployment used by Peep. How each value was checked is recorded in
 * docs/integration.md.
 */
export const TESTNET = {
  // Public identities verified against the historical Testnet transactions.
  operator: "GAQE5GR43AK5FYJFCEPBZRTWDFHAYYJDMVW62F4OK5ACSNJJPTIYRFQA",
  legacy: {
    owner: "GACW2RDYWIRVCQE5EOXR7FEZANCYXGJR4PFQBKQOR7DWPQRRLQKPVSZD",
    vault: "CB56FQCU33VMPVA63XPLHBIRNASLP236NTYT4ZEOO4IPBYG6BVJ5TH74",
  },
  passphrase: "Test SDF Network ; September 2015",
  rpcUrl: "https://soroban-testnet.stellar.org",
  aquarius: {
    router: "CBCFTQSPDBAIZ6R6PJQKSQWKNKWH2QIV3I4J72SHWBIK3ADRRAM5A6GD",
    /** Constant-product XLM/AQUA pool with a 0.3% fee. XLM is index 0 and AQUA is 1. */
    pool: "CCSXYUVLYALKJGIIYMGYLZI447VS6TDWFTVDL43B4IKK2WERHLWUVCRC",
    /** The USDC/XLM pool of the same kind. USDC is index 0 and XLM is 1. */
    usdcPool: "CAYBMZYJCOMMOHOGOGBK7ANIKF3JPZAL4D7SWAPVPHC4WBMOUT5DJN5B",
  },
  /** Vault builds the bot may operate; any other contract is refused. */
  vaultWasmHashes: [
    // Current build, with payments; new vaults use this one.
    "afe6ced928a1f623df810261f0973b887be73b089dd32100c5f7351549a7a971",
    // Swaps only.
    "9b2909652653f47f9d284735252766f236e693b1d9ee406670a99a9aacdf2692",
    // Same source as the previous one, built before the package was renamed from Lumenix to Peep.
    "ce3db3339c39fdc7a914cc9b6dff8d36251ea6d1b24a303832c66d2c47d3ebef",
  ],
  /** The vault builds above that can also pay recipients. */
  paymentWasmHashes: ["afe6ced928a1f623df810261f0973b887be73b089dd32100c5f7351549a7a971"],
  assets: {
    XLM: {
      contract: "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC",
      decimals: 7,
    },
    AQUA: {
      contract: "CDNVQW44C3HALYNVQ4SOBXY5EWYTGVYXX6JPESOLQDABJI5FC5LTRRUE",
      issuer: "GAHPYWLK6YRN7CVYZOO4H3VDRZ7PVF5UJGLZCSPAEIKJE2XSWF5LAGER",
      decimals: 7,
    },
    /** Circle's test USDC. */
    USDC: {
      contract: "CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA",
      issuer: "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5",
      decimals: 7,
    },
  },
} as const;
