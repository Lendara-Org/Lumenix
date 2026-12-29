import {
  Address,
  Asset,
  Contract,
  hash,
  Keypair,
  nativeToScVal,
  Operation,
  rpc,
  scValToNative,
  StrKey,
  TransactionBuilder,
  xdr,
} from "@stellar/stellar-sdk";
import { z } from "zod";
import {
  ContractRefusal,
  MAX_FEE,
  transactionId,
  matchesReceipt,
  build,
  StellarReader,
} from "./reader.ts";
import { TESTNET } from "./testnet.ts";
import {
  supportsPayments,
  trustedVault,
  vaultAsset,
  type Vault,
  type VaultAsset,
} from "./vault.ts";

const AQUA = new Asset("AQUA", TESTNET.assets.AQUA.issuer);
const USDC = new Asset("USDC", TESTNET.assets.USDC.issuer);

/** Time to read and sign in the wallet before the transaction expires. */
const SIGNING_SECONDS = 300;

/** Half an XLM, kept by the network for each entry an account owns. */
const BASE_RESERVE = 5_000_000n;
/** Left in the wallet so that the owner can always pay to revoke or withdraw. */
const FEE_RESERVE = 10_000_000n;

/** Changing either one would lose the vaults already created. */
const VAULT_SALT = "peep-vault-v1";
const REPLACEMENT_SALT = "peep-vault-v2";
const USDC_SALT = "peep-vault-usdc-v1";

/**
 * The contract asks every policy for a minimum rate. No pool pays a million XLM for one USDC, so
 * with this one the contract itself refuses to swap what a USDC vault holds.
 */
export const NO_SWAPS_RATE = 1_000_000n;

/** Ledgers the RPC scans in one request for events. */
const EVENT_WINDOW = 10_000;

export interface Rules {
  operator: string;
  maxPerTrade: bigint;
  budget: bigint;
  /** Whole AQUA the owner accepts, at least, for each XLM. `NO_SWAPS_RATE` in a USDC vault. */
  minRate: bigint;
  /** Unix seconds. */
  validUntil: number;
}

export type OwnerAction =
  | { kind: "allowAqua" }
  | { kind: "allowUsdc" }
  | { kind: "createVault" }
  /** A second vault for the same wallet, because an earlier build cannot pay. */
  | { kind: "replaceVault"; vault: string }
  /** A separate vault, because each one holds a single token. */
  | { kind: "createUsdcVault" }
  | { kind: "setRules"; vault: string; rules: Rules }
  | { kind: "revoke"; vault: string }
  /** Replaces what a recipient may still receive. Zero removes it. */
  | { kind: "setPayee"; vault: string; payee: string; allowance: bigint }
  | { kind: "deposit"; vault: string; amount: bigint }
  | { kind: "withdraw"; vault: string; token: string; amount: bigint };

export interface WalletState {
  /** False until the account receives its first XLM. */
  exists: boolean;
  total: bigint;
  /** XLM that can leave the wallet, after reserves and room for fees. */
  spendable: bigint;
  /** Null when the wallet does not accept AQUA yet. */
  aqua: bigint | null;
  /** The same for USDC. */
  usdc: bigint | null;
}

const amount = z.bigint();
const eventSchema = z.discriminatedUnion("name", [
  z.object({ name: z.literal("swapped"), amount_in: amount, amount_out: amount }),
  z.object({ name: z.literal("deposited"), amount }),
  z.object({ name: z.literal("withdrawn"), amount, token: z.string() }),
  z.object({ name: z.literal("policy_set"), max_per_trade: amount, budget: amount }),
  z.object({ name: z.literal("revoked") }),
  z.object({ name: z.literal("payee_set"), payee: z.string(), allowance: amount }),
  z.object({ name: z.literal("paid"), payee: z.string(), amount }),
]);

export type ActivityEvent = z.infer<typeof eventSchema> & {
  id: string;
  /** ISO time at which the ledger closed. */
  at: string;
  txHash: string;
};

export type SubmissionProblemKind = "rejected" | "busy" | "failed";

/** The network answered, and nothing moved. */
export class SubmissionProblem extends Error {
  readonly kind: SubmissionProblemKind;

  constructor(kind: SubmissionProblemKind) {
    super(`Transaction not completed: ${kind}`);
    this.name = "SubmissionProblem";
    this.kind = kind;
  }
}

/** It was sent, but the network has not said what happened to it. */
export class UnconfirmedTransaction extends Error {
  readonly hash: string;

  constructor(hash: string) {
    super("The network has not confirmed the transaction");
    this.name = "UnconfirmedTransaction";
    this.hash = hash;
  }
}

type Rpc = Pick<
  rpc.Server,
  | "getTransaction"
  | "getAccount"
  | "getContractData"
  | "getEvents"
  | "getHealth"
  | "getLedgerEntries"
  | "pollTransaction"
  | "sendTransaction"
  | "simulateTransaction"
>;

/** What the owner does from the dashboard. It never sees a secret key. */
export class OwnerClient extends StellarReader<Rpc> {
  readonly #now: () => number;
  #recent: { vault: string; latest: number; events: rpc.Api.EventResponse[] } | undefined;

  constructor(server: Rpc, now: () => number = () => Math.floor(Date.now() / 1000)) {
    super(server);
    this.#now = now;
  }

  async wallet(owner: string): Promise<WalletState> {
    return (await this.#readWallet(owner)).state;
  }

  async #readWallet(owner: string) {
    const accountId = Keypair.fromPublicKey(owner).xdrAccountId();
    const usdcLine = USDC.toTrustLineXdrObject().toXdr("base64");
    let canReceive = false;
    const { entries } = await this.rpc.getLedgerEntries(
      xdr.LedgerKey.account(new xdr.LedgerKeyAccount({ accountId })),
      xdr.LedgerKey.trustline(
        new xdr.LedgerKeyTrustLine({ accountId, asset: AQUA.toTrustLineXdrObject() }),
      ),
      xdr.LedgerKey.trustline(
        new xdr.LedgerKeyTrustLine({ accountId, asset: USDC.toTrustLineXdrObject() }),
      ),
    );
    const state: WalletState = { exists: false, total: 0n, spendable: 0n, aqua: null, usdc: null };
    for (const { val } of entries) {
      if (val.type === "account") {
        state.exists = true;
        const v1 = val.account.ext.type === "v1" ? val.account.ext.v1 : null;
        const v2 = v1?.ext.type === "v2" ? v1.ext.v2 : null;
        const reserve =
          BASE_RESERVE *
            BigInt(
              2 + val.account.numSubEntries + (v2?.numSponsoring ?? 0) - (v2?.numSponsored ?? 0),
            ) +
          FEE_RESERVE +
          (v1?.liabilities.selling ?? 0n);
        state.total = val.account.balance;
        // The current deposit also costs a fee. Keep the emergency margin intact.
        const spendable = state.total - reserve - MAX_FEE;
        state.spendable = spendable > 0n ? spendable : 0n;
      } else if (val.type === "trustline") {
        const line = val.trustLine;
        if (line.asset.toXdr("base64") === usdcLine) {
          state.usdc = line.balance;
          continue;
        }
        state.aqua = line.balance;
        const reserved = line.ext.type === "v1" ? line.ext.v1.liabilities.buying : 0n;
        canReceive =
          (line.flags & xdr.TrustLineFlags.authorizedFlag.value) !== 0 &&
          line.limit > line.balance + reserved;
      }
    }
    return { state, canReceive };
  }

  /** The owner's vault, or null before it is created. */
  async findVault(owner: string, id = vaultAddress(owner)): Promise<Vault | null> {
    const contract = new Contract(id);
    const { entries } = await this.rpc.getLedgerEntries(contract.getFootprint());
    const entry = entries[0];
    if (!entry) {
      const own = [canonicalVaultAddress, replacementVaultAddress, usdcVaultAddress];
      if (!own.some((addressOf) => addressOf(owner) === id))
        throw new Error("Selected vault unavailable");
      return null;
    }
    const vault = await this.readVault(contract.contractId());
    if (!trustedVault(vault, owner) || vaultAsset(vault) !== assetAt(owner, id))
      throw new Error("Untrusted vault");
    return vault;
  }

  /** Builds and simulates an action. The result still needs the owner's signature. */
  async prepare(owner: string, action: OwnerAction): Promise<string> {
    if ("vault" in action) {
      const vault = await this.readVault(action.vault);
      const asset = assetAt(owner, action.vault);
      if (!trustedVault(vault, owner) || vaultAsset(vault) !== asset)
        throw new Error("Untrusted vault");
      if (
        action.kind === "setRules" &&
        (action.rules.operator !== TESTNET.operator ||
          (asset === "USDC" && action.rules.minRate !== NO_SWAPS_RATE) ||
          action.rules.maxPerTrade * action.rules.minRate >= 1n << 127n)
      )
        throw new Error("Unsafe policy");
      if (
        action.kind === "setPayee" &&
        (!supportsPayments(vault) || !isWallet(action.payee) || action.allowance < 0n)
      )
        throw new Error("Unsafe recipient");
      if (action.kind === "replaceVault" && supportsPayments(vault))
        throw new Error("This vault needs no replacement");
    }
    if (action.kind === "deposit") {
      const { state, canReceive } = await this.#readWallet(owner);
      const inUsdc = assetAt(owner, action.vault) === "USDC";
      const available = inUsdc ? state.usdc : canReceive ? state.spendable : null;
      if (available === null) throw new ContractRefusal(13);
      if (action.amount <= 0n || action.amount > available) throw new ContractRefusal(10);
    }
    const source = await this.rpc.getAccount(owner);
    const draft = build(source, operationFor(owner, action), this.#now() + SIGNING_SECONDS);
    // Only contract calls are simulated.
    if (action.kind === "allowAqua" || action.kind === "allowUsdc") return draft.toXdr();
    const simulation = await this.simulate(draft);
    const expected =
      action.kind === "createVault"
        ? canonicalVaultAddress(owner)
        : action.kind === "replaceVault"
          ? replacementVaultAddress(owner)
          : action.kind === "createUsdcVault"
            ? usdcVaultAddress(owner)
            : null;
    if (
      expected !== null &&
      (!simulation.result || scValToNative(simulation.result.retval) !== expected)
    )
      throw new Error("Unexpected vault address");
    const unsigned = rpc.assembleTransaction(draft, simulation).build().toXdr();
    transactionId(unsigned);
    return unsigned;
  }

  /** Sends a signed transaction and returns its hash once the network confirms it. */
  async submit(signedXdr: string): Promise<string> {
    const transaction = TransactionBuilder.fromXdr(signedXdr, TESTNET.passphrase);
    const hash = transactionId(signedXdr);
    try {
      const sent = await this.rpc.sendTransaction(transaction);
      if (sent.hash !== hash) throw new UnconfirmedTransaction(hash);
      if (sent.status === "ERROR") throw new SubmissionProblem("rejected");
      if (sent.status === "TRY_AGAIN_LATER") throw new SubmissionProblem("busy");
      return this.#resolve(hash, await this.rpc.pollTransaction(hash, { attempts: 30 }));
    } catch (error) {
      if (error instanceof SubmissionProblem) throw error;
      throw new UnconfirmedTransaction(hash);
    }
  }
  async reconcile(hash: string, from: number, expires: number) {
    const result = await this.rpc.getTransaction(hash);
    if (
      result.status === rpc.Api.GetTransactionStatus.NOT_FOUND &&
      z.coerce.number().int().positive().parse(result.latestLedgerCloseTime) > expires &&
      z.coerce.number().int().positive().parse(result.oldestLedgerCloseTime) <= from
    )
      throw new SubmissionProblem("rejected");
    return this.#resolve(hash, result);
  }
  #resolve(hash: string, result: rpc.Api.GetTransactionResponse) {
    if (result.status === rpc.Api.GetTransactionStatus.NOT_FOUND || !matchesReceipt(hash, result))
      throw new UnconfirmedTransaction(hash);
    if (result.status === rpc.Api.GetTransactionStatus.FAILED)
      throw new SubmissionProblem("failed");
    return hash;
  }

  /** What happened in a vault, newest first. The RPC keeps about seven days. */
  async activity(vault: string): Promise<ActivityEvent[]> {
    const { latestLedger, oldestLedger } = await this.rpc.getHealth();
    // Refresh only ledgers we have not seen. Replace the cache on a vault switch or network reset.
    const prior =
      this.#recent?.vault === vault && this.#recent.latest <= latestLedger
        ? this.#recent
        : undefined;
    const oldest = Math.min(latestLedger, oldestLedger + 20);
    const first = Math.max(oldest, (prior?.latest ?? 0) + 1);
    const windows: number[] = [];
    // The oldest ledger may be dropped while these requests travel.
    for (let end = latestLedger; end >= first; end -= EVENT_WINDOW) {
      windows.push(Math.max(first, end - EVENT_WINDOW + 1));
    }
    const pages = await Promise.all(
      windows.map(async (startLedger, index) => {
        const endLedger = windows[index - 1] ?? latestLedger + 1;
        const filters: rpc.Api.EventFilter[] = [{ type: "contract", contractIds: [vault] }];
        const result: rpc.Api.EventResponse[] = [];
        let page = await this.rpc.getEvents({
          startLedger,
          ...(index > 0 && { endLedger }),
          filters,
          limit: 100,
        });
        const seen = new Set<string>();
        for (;;) {
          const slice = page.events.filter((event) => event.ledger < endLedger);
          result.push(...slice);
          if (slice.length < 100) break;
          if (!page.cursor || seen.has(page.cursor)) throw new Error("Invalid event cursor");
          seen.add(page.cursor);
          page = await this.rpc.getEvents({ cursor: page.cursor, filters, limit: 100 });
        }
        return result.reverse();
      }),
    );
    const events = pages.flat().concat(prior?.events.filter((e) => e.ledger >= oldest) ?? []);
    this.#recent = { vault, latest: latestLedger, events };
    return events.map(decodeEvent).filter((e) => !!e);
  }
}

export function isWallet(address: string): boolean {
  return StrKey.isValidEd25519PublicKey(address);
}

/**
 * One vault per wallet, at an address that depends only on the wallet. The
 * owner finds it again from any device and nobody has to store it.
 */
export function vaultAddress(owner: string): string {
  return owner === TESTNET.legacy.owner ? TESTNET.legacy.vault : canonicalVaultAddress(owner);
}
export function canonicalVaultAddress(owner: string): string {
  return addressFor(owner, VAULT_SALT);
}
/** Where the vault that replaces an earlier build goes. It also depends only on the wallet. */
export function replacementVaultAddress(owner: string): string {
  return addressFor(owner, REPLACEMENT_SALT);
}
export function usdcVaultAddress(owner: string): string {
  return addressFor(owner, USDC_SALT);
}
/** The token that a vault at this address must hold. */
export function assetAt(owner: string, vault: string): VaultAsset {
  return isWallet(owner) && vault === usdcVaultAddress(owner) ? "USDC" : "XLM";
}
function addressFor(owner: string, salt: string): string {
  const preimage = xdr.HashIdPreimage.envelopeTypeContractId(
    new xdr.HashIdPreimageContractId({
      networkId: hash(utf8(TESTNET.passphrase)),
      contractIdPreimage: xdr.ContractIdPreimage.contractIdPreimageFromAddress(
        new xdr.ContractIdPreimageFromAddress({
          address: new Address(owner).toScAddress(),
          salt: hash(utf8(salt)),
        }),
      ),
    }),
  );
  return StrKey.encodeContract(hash(preimage.toXdr()));
}

interface Token {
  contract: string;
}

/** The first token is the one the vault will hold. */
function newVault(owner: string, salt: string, [pool, held, other]: [string, Token, Token]) {
  return Operation.createCustomContract({
    address: new Address(owner),
    wasmHash: fromHex(TESTNET.vaultWasmHashes[0]),
    salt: hash(utf8(salt)),
    constructorArgs: [owner, pool, held.contract, other.contract].map((address) =>
      new Address(address).toScVal(),
    ),
  });
}

function operationFor(owner: string, action: OwnerAction): xdr.Operation {
  const { assets, aquarius } = TESTNET;
  const i128 = (value: bigint) => nativeToScVal(value, { type: "i128" });
  switch (action.kind) {
    case "allowAqua":
      return Operation.changeTrust({ asset: AQUA });
    case "allowUsdc":
      return Operation.changeTrust({ asset: USDC });
    case "createUsdcVault":
      return newVault(owner, USDC_SALT, [aquarius.usdcPool, assets.USDC, assets.XLM]);
    case "createVault":
    case "replaceVault":
      return newVault(owner, action.kind === "createVault" ? VAULT_SALT : REPLACEMENT_SALT, [
        aquarius.pool,
        assets.XLM,
        assets.AQUA,
      ]);
    case "setRules": {
      const { operator, maxPerTrade, budget, minRate, validUntil } = action.rules;
      // Both tokens have 7 decimals, so the rate needs no scaling.
      return new Contract(action.vault).call(
        "set_policy",
        new Address(operator).toScVal(),
        i128(maxPerTrade),
        i128(budget),
        i128(minRate),
        i128(1n),
        nativeToScVal(validUntil, { type: "u64" }),
      );
    }
    case "revoke":
      return new Contract(action.vault).call("revoke");
    case "setPayee":
      return new Contract(action.vault).call(
        "set_payee",
        new Address(action.payee).toScVal(),
        i128(action.allowance),
      );
    case "deposit":
      return new Contract(action.vault).call("deposit", i128(action.amount));
    case "withdraw":
      return new Contract(action.vault).call(
        "withdraw",
        new Address(action.token).toScVal(),
        i128(action.amount),
      );
  }
}

function decodeEvent(event: rpc.Api.EventResponse): ActivityEvent | null {
  // The third topic is a token or a recipient, depending on the event.
  const [name, , subject] = event.topic.map((topic): unknown => scValToNative(topic));
  const data = scValToNative(event.value) as object;
  // A later contract version may add events; they are left out, not guessed.
  const parsed = eventSchema.safeParse({ ...data, name, token: subject, payee: subject });
  if (!parsed.success) return null;
  return { ...parsed.data, id: event.id, at: event.ledgerClosedAt, txHash: event.txHash };
}

function utf8(text: string): Uint8Array {
  return new TextEncoder().encode(text);
}

function fromHex(hex: string): Uint8Array {
  return Uint8Array.from(hex.match(/../g) ?? [], (byte) => Number.parseInt(byte, 16));
}
