import { SubmissionProblem, UnconfirmedTransaction, type OwnerAction } from "@peep/stellar";
import { z } from "zod";
import type { Services } from "./services.ts";
import type { Stage } from "./useAccount.ts";

const key = (owner: string) => "peep:testnet:pending:" + owner;
const schema = z.object({
  hash: z.string().regex(/^[0-9a-f]{64}$/),
  from: z.number().int(),
  expires: z.number().int(),
  kind: z.string(),
});
export function pending(owner: string) {
  const value = localStorage.getItem(key(owner));
  return value === null ? null : schema.parse(JSON.parse(value));
}
function clear(owner: string, hash: string) {
  if (pending(owner)?.hash === hash) localStorage.removeItem(key(owner));
}
export async function recover(services: Services, owner: string) {
  const receipt = pending(owner);
  if (!receipt) return null;
  try {
    const result = await services.stellar.reconcile(receipt.hash, receipt.from, receipt.expires);
    if (result !== receipt.hash) throw new UnconfirmedTransaction(receipt.hash);
    clear(owner, result);
    return result;
  } catch (error) {
    if (error instanceof SubmissionProblem) {
      clear(owner, receipt.hash);
      throw error;
    }
    throw new UnconfirmedTransaction(receipt.hash);
  }
}
/** Only a public receipt is durable. A lost response never triggers a second signature. */
export function sendOnce(
  services: Services,
  owner: string,
  action: OwnerAction,
  stage: (value: Stage) => void,
) {
  return services.exclusive(key(owner), async () => {
    const prior = pending(owner);
    if (prior) throw new UnconfirmedTransaction(prior.hash);
    const from = Math.floor(Date.now() / 1000);
    const unsigned = await services.stellar.prepare(owner, action);
    const hash = services.transactionId(unsigned);
    stage("signing");
    const signed = await services.wallet.sign(unsigned, owner);
    if (services.transactionId(signed) !== hash) throw new Error("Wallet changed the transaction");
    const receipt = schema.parse({
      hash,
      from,
      expires: Math.floor(Date.now() / 1000) + 300,
      kind: action.kind,
    });
    localStorage.setItem(key(owner), JSON.stringify(receipt));
    stage("confirming");
    try {
      if ((await services.stellar.submit(signed)) !== hash) throw new UnconfirmedTransaction(hash);
      clear(owner, hash);
      return hash;
    } catch (error) {
      if (error instanceof SubmissionProblem) {
        clear(owner, hash);
        throw error;
      }
      throw new UnconfirmedTransaction(hash);
    }
  });
}
