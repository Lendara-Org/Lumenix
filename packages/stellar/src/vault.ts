import { scValToNative, type xdr } from "@stellar/stellar-sdk";
import { TESTNET } from "./testnet.ts";
import { z } from "zod";

const configSchema = z.object({
  owner: z.string(),
  pool: z.string(),
  token_in: z.string(),
  token_out: z.string(),
  in_idx: z.literal(0),
  out_idx: z.literal(1),
});

const policySchema = z.object({
  operator: z.string(),
  enabled: z.boolean(),
  max_per_trade: z.bigint(),
  remaining_budget: z.bigint(),
  min_rate_num: z.bigint(),
  min_rate_den: z.bigint(),
  valid_until: z.bigint(),
});

const payeesSchema = z.record(z.string(), z.bigint());

const stateSchema = z.object({ generation: z.number(), next_nonce: z.bigint() });

export interface VaultPolicy {
  operator: string;
  enabled: boolean;
  maxPerTrade: bigint;
  remainingBudget: bigint;
  minRateNum: bigint;
  minRateDen: bigint;
  /** Ledger timestamp, in seconds. */
  validUntil: bigint;
}

export interface Vault {
  wasmHash: string;
  owner: string;
  pool: string;
  tokenIn: string;
  tokenOut: string;
  generation: number;
  nextNonce: bigint;
  policy: VaultPolicy | null;
  /** What each approved recipient may still receive, by address. */
  payees: Readonly<Record<string, bigint>>;
}

/** Decodes the contract instance, which holds all of the vault's state at one ledger. */
export function decodeVault(entry: xdr.LedgerEntryData): Vault {
  if (entry.type !== "contractData" || entry.contractData.val.type !== "scvContractInstance") {
    throw new Error("Not a contract instance");
  }
  const { executable, storage } = entry.contractData.val.instance;
  if (executable.type !== "contractExecutableWasm") throw new Error("Not a Wasm contract");

  const values = new Map<string, unknown>();
  for (const { key, val } of storage ?? []) {
    const name: unknown = scValToNative(key);
    if (Array.isArray(name)) values.set(String(name[0]), scValToNative(val));
  }
  const config = configSchema.parse(values.get("Config"));
  const state = stateSchema.parse(values.get("State"));
  const policy = policySchema.optional().parse(values.get("Policy"));
  // Builds without payments, and vaults with no recipient yet, have no entry.
  const payees = payeesSchema.parse(values.get("Payees") ?? {});

  return {
    wasmHash: toHex(executable.wasmHash.value),
    owner: config.owner,
    pool: config.pool,
    tokenIn: config.token_in,
    tokenOut: config.token_out,
    generation: state.generation,
    nextNonce: state.next_nonce,
    payees,
    policy: policy
      ? {
          operator: policy.operator,
          enabled: policy.enabled,
          maxPerTrade: policy.max_per_trade,
          remainingBudget: policy.remaining_budget,
          minRateNum: policy.min_rate_num,
          minRateDen: policy.min_rate_den,
          validUntil: policy.valid_until,
        }
      : null,
  };
}

/** This also runs in the browser, which has no Buffer. */
export function toHex(bytes: Uint8Array): string {
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

/** Vaults cannot be upgraded, so the earlier ones will only ever swap. */
export function supportsPayments(vault: Vault): boolean {
  return TESTNET.paymentWasmHashes.some((hash) => hash === vault.wasmHash);
}

/** What a vault holds. A USDC vault only pays people. */
export type VaultAsset = "XLM" | "USDC";

/** Null for a vault set up for any other pool or pair. */
export function vaultAsset({ pool, tokenIn, tokenOut }: Vault): VaultAsset | null {
  const { assets, aquarius } = TESTNET;
  const { XLM, AQUA, USDC } = assets;
  if (pool === aquarius.pool && tokenIn === XLM.contract && tokenOut === AQUA.contract)
    return "XLM";
  if (pool === aquarius.usdcPool && tokenIn === USDC.contract && tokenOut === XLM.contract)
    return "USDC";
  return null;
}

export function trustedVault(vault: Vault, owner: string): boolean {
  const asset = vaultAsset(vault);
  return (
    vault.owner === owner &&
    TESTNET.vaultWasmHashes.some((hash) => hash === vault.wasmHash) &&
    asset !== null &&
    (asset === "XLM" || supportsPayments(vault))
  );
}
