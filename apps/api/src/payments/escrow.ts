import { randomBytes } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { escrowConsent, steps, type Trial, type EscrowStep } from "@peep/shared";
import { Keypair, StrKey } from "@stellar/stellar-sdk";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { AuthStore } from "../auth/store.ts";
import { PaymentStore } from "./store.ts";
import { demoIds, type Simulator } from "./simulator.ts";
import { executeLocal, verifyReceipt, type Invocation } from "./twHost.ts";

const nonce = () => randomBytes(32).toString("hex");
const ref = z
  .string()
  .regex(/^[a-f0-9]{64}$/)
  .nullable();
const request = z.union([
  z.strictObject({ op: z.literal("read"), invite: ref }),
  z.strictObject({
    op: z.enum(steps),
    invite: ref,
    amount: z.string().regex(/^[1-9]\d{0,8}$/),
    signature: z.base64().length(88),
  }),
]);
const roles = {
  create: "303",
  fund: "303",
  accept: "202",
  assign: "303",
  approve: "101",
  claim: "202",
  release: "101",
  expire: "303",
  reset: "303",
};
const next: Record<Exclude<EscrowStep, "reset">, EscrowStep> = {
  create: "fund",
  fund: "accept",
  accept: "assign",
  assign: "approve",
  approve: "claim",
  claim: "release",
  release: "reset",
  expire: "reset",
};
interface Sandbox {
  db: DatabaseSync;
  now: () => number;
  site: string;
  sim: Simulator;
}

// One volatile sandbox per loopback server. No ledger, signer or transport is configurable by HTTP.
export function registerEscrow(
  app: FastifyInstance,
  { db, now, site, sim }: Sandbox,
  execute = executeLocal,
) {
  if (!/^http:\/\/127\.0\.0\.1:519[23]$/.test(site)) throw new Error("Local escrow only");
  const auth = new AuthStore(db, now),
    store = new PaymentStore(db, now);
  let trial: Trial | undefined;
  let snapshot: string | null = null;
  let busy = false;
  function fresh(source: string): Trial {
    const luna = store.binding("101");
    if (!luna) throw new Error("VERIFIER");
    return {
      next: "create",
      revision: nonce(),
      amount: "0",
      source,
      contract: StrKey.encodeContract(randomBytes(32)),
      verifier: luna.wallet,
      verifierVersion: luna.version,
      receiver: null,
      version: null,
      expires: now() + 604800,
      report: null,
      invite: null,
    };
  }
  function valid(t: Trial) {
    const luna = store.binding("101"),
      nico = store.binding("202");
    return (
      demoIds.get("nico_demo") === "202" &&
      luna?.wallet === t.verifier &&
      luna.version === t.verifierVersion &&
      (t.receiver
        ? nico?.wallet === t.receiver && nico.version === t.version
        : t.next === "accept" || !nico)
    );
  }
  function visible(t: Trial, id: string) {
    return { ...t, invite: id === "303" ? t.invite : null };
  }
  app.post("/local-escrow", { bodyLimit: 2048 }, async (req, reply) => {
    void reply.header("Cache-Control", "no-store");
    const deny = (status = 403) => reply.code(status).send({ error: "ESCROW" });
    if (req.headers.origin !== site) return await deny();
    const parsed = request.safeParse(req.body);
    if (!parsed.success) return await deny(400);
    const { op, invite } = parsed.data;
    const token = /(?:^|;\s*)peep_session=([^;]+)/.exec(req.headers.cookie ?? "")?.[1];
    const wallet = token && auth.findSession(token, true)?.wallet;
    if (!wallet) return await deny(401);
    if (busy) return await deny(409);
    busy = true;
    try {
      const { id } = sim.identity(wallet);
      if (!trial && id === "303" && op === "read") trial = fresh(wallet);
      const t = trial;
      if (
        !t ||
        (id === "303" && wallet !== t.source) ||
        (id === "101" && wallet !== t.verifier) ||
        (id === "202" && (t.receiver ? wallet !== t.receiver : !invite || invite !== t.invite))
      )
        return await deny();
      if (parsed.data.op === "read") return visible(t, id);
      const { signature, amount } = parsed.data;
      const action = parsed.data.op;
      if (
        roles[action] !== id ||
        (action !== t.next &&
          !(action === "expire" && ["accept", "approve", "claim", "release"].includes(t.next))) ||
        (action !== "accept" && invite !== null) ||
        BigInt(amount) > 200000000n ||
        (action !== "create" && amount !== t.amount)
      )
        return await deny();
      const msg = escrowConsent(site, wallet, t, action, amount, invite);
      if (!Keypair.fromPublicKey(wallet).verifyMessage(msg, Buffer.from(signature, "base64")))
        return await deny();
      if (action === "reset") {
        // Reset only this isolated demo's SQLite identity and in-memory ledger. Never a refund.
        const nico = store.binding("202");
        if (nico) store.unbind(nico.wallet);
        trial = fresh(t.source);
        snapshot = null;
        return visible(trial, id);
      }
      if (!valid(t) || (action !== "expire" && now() >= t.expires)) return await deny(409);
      const updated: Trial = {
        ...t,
        amount,
        next: next[action],
        revision: nonce(),
        invite: action === "fund" ? nonce() : null,
      };
      if (action === "accept") {
        const binding = store.binding("202");
        if (binding?.wallet !== wallet || invite !== t.invite) return await deny();
        updated.receiver = wallet;
        updated.version = binding.version;
      } else {
        const input: Invocation = {
          trial: updated,
          op: action,
          snapshot,
          now: action === "expire" ? Math.max(now(), t.expires + 1) : now(),
        };
        const receipt = await execute(input);
        verifyReceipt(input, receipt.report);
        if (!valid(t)) return await deny(409);
        updated.report = receipt.report;
        snapshot = receipt.snapshot;
      }
      trial = updated;
      return visible(updated, id);
    } catch {
      return await deny(503);
    } finally {
      busy = false;
    }
  });
}
