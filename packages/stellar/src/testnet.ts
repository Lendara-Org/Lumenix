/**
 * Testnet deployment used by Lumenix. How each value was checked is recorded in
 * docs/integration.md.
 */
export const TESTNET = {
  passphrase: "Test SDF Network ; September 2015",
  rpcUrl: "https://soroban-testnet.stellar.org",
  aquarius: {
    router: "CBCFTQSPDBAIZ6R6PJQKSQWKNKWH2QIV3I4J72SHWBIK3ADRRAM5A6GD",
    /** Constant-product XLM/AQUA pool with a 0.3% fee. XLM is index 0 and AQUA is 1. */
    pool: "CCSXYUVLYALKJGIIYMGYLZI447VS6TDWFTVDL43B4IKK2WERHLWUVCRC",
  },
  /** Vault builds the bot may operate; any other contract is refused. */
  vaultWasmHashes: ["ce3db3339c39fdc7a914cc9b6dff8d36251ea6d1b24a303832c66d2c47d3ebef"],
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
  },
} as const;
