import { spawnSync } from "node:child_process";
import { resolve } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { TrustlessWorkClient } from "@trustless-work/escrow-js";
import { z } from "zod";
import type { EscrowStep, Trial } from "@peep/shared";

const units = z.string().regex(/^\d+$/);
const result = z.object({
  snapshot: z.string().min(1),
  report: z.object({
    sender: units,
    held: units,
    net: units,
    fee: units,
    asset: z.string().regex(/^C[A-Z2-7]{55}$/),
    receiver: z.string().nullable(),
    milestones: z.int(),
    approved: z.int(),
    released: z.boolean(),
    blocked: z.array(z.int()),
    time: z.int(),
  }),
});
export interface Invocation {
  trial: Trial;
  op: Exclude<EscrowStep, "accept" | "reset">;
  now: number;
  snapshot: string | null;
}

function invoke({ trial, op, now, snapshot }: Invocation) {
  const { contract, source, verifier, receiver, amount } = trial;
  const binary = resolve(import.meta.dirname, "../../../../target/debug/peep-tw-host");
  // Serialize calls in this single-user, offline process. Never accept host state from clients.
  const child = spawnSync(binary, [], {
    input: JSON.stringify({ contract, source, verifier, receiver, amount, op, now, snapshot }),
    env: {},
    timeout: 10000,
    maxBuffer: 2000000,
    encoding: "utf8",
  });
  if (child.status !== 0) throw new Error("HOST");
  return result.parse(JSON.parse(child.stdout));
}

// Use only the integer-safe SDK requests. An injected local transport checks
// the SDK's V2 payload and calls the Wasm instead of any REST endpoint.
// No remote XDR is produced or consumed.
export async function executeLocal(input: Invocation, host = invoke) {
  const { op, trial } = input;
  if (op !== "approve" && op !== "release") return host(input);
  const baseURL = "https://offline.invalid";
  const common = { contractId: trial.contract, milestoneIndexes: [0] };
  const approval = { ...common, approver: trial.verifier };
  const release = { ...common, releaseSigner: trial.verifier };
  const path = op === "approve" ? "approve-milestones" : "release-funds";
  let receipt: ReturnType<typeof invoke> | undefined;
  const sdk = new TrustlessWorkClient({
    baseURL,
    fetch: (url, init) => {
      if (
        receipt ||
        url !== baseURL + "/escrow/multi-release/v2/" + path ||
        init?.method !== "POST" ||
        typeof init.body !== "string" ||
        !isDeepStrictEqual(JSON.parse(init.body), op === "approve" ? approval : release)
      )
        throw new Error("SDK");
      receipt = host(input);
      return Promise.resolve(new Response(null, { status: 204 }));
    },
  });
  if (op === "approve") await sdk.rest.approveMilestones(approval, "multi-release");
  else await sdk.rest.releaseFunds(release, "multi-release");
  if (!receipt) throw new Error("SDK");
  return receipt;
}

export function verifyReceipt({ trial, op, now }: Invocation, r: NonNullable<Trial["report"]>) {
  const total = BigInt(trial.amount);
  const released = op === "release";
  const fee = released ? (total * 30n) / 10000n : 0n;
  const blocked = op === "claim" ? [2] : op === "expire" ? [25, 5] : [];
  if (
    r.time !== now ||
    r.released !== released ||
    (trial.report && trial.report.asset !== r.asset) ||
    r.receiver !== trial.receiver ||
    r.milestones !== (trial.receiver ? 1 : 0) ||
    r.approved !==
      (op === "expire"
        ? trial.report?.approved
        : released || op === "approve" || op === "claim"
          ? 1
          : 0) ||
    BigInt(r.sender) !== 200000000n - (op === "create" ? 0n : total) ||
    BigInt(r.held) !== (released || op === "create" ? 0n : total) ||
    BigInt(r.fee) !== fee ||
    BigInt(r.net) !== (released ? total - fee : 0n) ||
    !isDeepStrictEqual(r.blocked, blocked)
  )
    throw new Error("RECEIPT");
}
