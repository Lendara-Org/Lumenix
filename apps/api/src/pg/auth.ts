import type { Sql, TransactionSql } from "postgres";
import { walletChallenge } from "@peep/shared";
import { assetAt } from "@peep/stellar";
import {
  challengeSchema,
  loginSchema,
  sessionSchema,
  hash,
  newSecret,
  CHALLENGE_SECONDS,
  SESSION_SECONDS,
  X_LOGIN_SECONDS,
} from "../auth/store.ts";
import { XAccountTaken } from "../orders/store.ts";
import type { AuthBackend } from "../persistence.ts";
import { PgMentions } from "./mentions.ts";
import { PgPayees } from "./payees.ts";

export function backend(sql: Sql, now: () => number): AuthBackend {
  const usage = new PgMentions(sql, now);
  const payees = new PgPayees(sql);
  return {
    async reserveIdentity() {
      await usage.reserve("identity", 1, 32);
    },
    auth: {
      async createChallenge(wallet, site) {
        const nonce = newSecret(),
          until = now() + CHALLENGE_SECONDS;
        const message = walletChallenge(wallet, site, nonce, until);
        await sql`WITH expired AS (DELETE FROM peep.challenges WHERE expires_at<=${now()})
  INSERT INTO peep.challenges VALUES(${hash(nonce)},${wallet},${message},${until})`;
        return { nonce, message };
      },
      async takeChallenge(nonce) {
        const [r] =
          await sql`DELETE FROM peep.challenges WHERE nonce_hash=${hash(nonce)} AND expires_at>${now()} RETURNING wallet,message`;
        return r && challengeSchema.parse(r);
      },
      async createSession(wallet) {
        const token = newSecret();
        await sql`WITH expired AS (DELETE FROM peep.sessions WHERE expires_at<=${now()})
  INSERT INTO peep.sessions VALUES(${hash(token)},${wallet},${now() + SESSION_SECONDS})`;
        return token;
      },
      async findSession(token, fresh = false) {
        if (!token) return undefined;
        const [r] =
          await sql`SELECT s.wallet,a.x_handle,a.vault AS contract_id,a.generation::float8 AS policy_generation
  FROM peep.sessions s LEFT JOIN peep.accounts a USING(wallet)
  WHERE token_hash=${hash(token)} AND expires_at>${now() + (fresh ? SESSION_SECONDS - CHALLENGE_SECONDS : 0)}`;
        return r && sessionSchema.parse(r);
      },
      async logout(token) {
        await sql`DELETE FROM peep.sessions WHERE token_hash=${hash(token)}`;
      },
      async startXLogin(token, state, verifier, vault, generation) {
        await sql.begin(async (tx) => {
          const [s] = await tx<
            { wallet: string }[]
          >`SELECT wallet FROM peep.sessions WHERE token_hash=${hash(token)} AND expires_at>${now() + SESSION_SECONDS - CHALLENGE_SECONDS} FOR UPDATE`;
          if (!s) throw new Error("Expired session");
          // One vault per wallet here: linking the USDC one would replace the XLM one.
          if (assetAt(s.wallet, vault) !== "XLM") throw new Error("USDC vaults are local only");
          await tx`INSERT INTO peep.x_logins(session_hash,wallet,state_hash,verifier,expires_at,vault,generation) VALUES
    (${hash(token)},${s.wallet},${hash(state)},${verifier},${now() + X_LOGIN_SECONDS},${vault},${generation})
    ON CONFLICT(wallet) DO UPDATE SET session_hash=excluded.session_hash,state_hash=excluded.state_hash,verifier=excluded.verifier,expires_at=excluded.expires_at,vault=excluded.vault,generation=excluded.generation,claimed=false`;
        });
      },
      async takeXLogin(token, state) {
        const [r] =
          await sql`UPDATE peep.x_logins SET claimed=true WHERE session_hash=${hash(token)} AND state_hash=${hash(state)} AND expires_at>${now()} AND NOT claimed RETURNING verifier,vault,generation::float8 AS generation`;
        return r && loginSchema.parse(r);
      },
    },
    async link(token, state, wallet, id, vault, generation, handle) {
      try {
        await sql.begin(async (tx) => {
          await tx`SELECT pg_advisory_xact_lock(8214102)`;
          const claimed =
            await tx`DELETE FROM peep.x_logins x USING peep.sessions s WHERE x.session_hash=s.token_hash AND x.wallet=s.wallet AND s.wallet=${wallet} AND s.token_hash=${hash(token)} AND x.state_hash=${hash(state)} AND x.claimed AND x.expires_at>${now()} AND s.expires_at>${now() + SESSION_SECONDS - CHALLENGE_SECONDS} AND x.vault=${vault} AND x.generation=${generation}`;
          if (claimed.count !== 1) throw new Error("Stale login");
          const [prev] = await tx`SELECT * FROM peep.accounts WHERE wallet=${wallet} FOR UPDATE`;
          if (
            prev &&
            (prev.x_user_id !== id ||
              prev.vault !== vault ||
              Number(prev.generation) !== generation)
          )
            await invalidate(tx, wallet, now());
          await tx`INSERT INTO peep.accounts(wallet,x_user_id,x_handle,vault,generation,linked_at) VALUES(${wallet},${id},${handle},${vault},${generation},${now()})
   ON CONFLICT(wallet) DO UPDATE SET x_user_id=excluded.x_user_id,x_handle=excluded.x_handle,vault=excluded.vault,generation=excluded.generation`;
        });
      } catch (error) {
        if (error instanceof Error && "code" in error && error.code === "23505")
          throw new XAccountTaken();
        throw error;
      }
    },
    payments: () => payees.ready(),
    accounts: {
      payees: (wallet) => payees.list(wallet),
      setPayee: (wallet, payee) => payees.save(wallet, payee),
      async unlinkX(wallet) {
        await sql.begin(async (tx) => {
          await tx`SELECT pg_advisory_xact_lock(8214102)`;
          await invalidate(tx, wallet, now());
          await tx`DELETE FROM peep.sessions WHERE wallet=${wallet}`;
        });
      },
      async history(wallet, vault) {
        return await sql<
          Record<string, string | number | null>[]
        >`SELECT id,status,posted_at::float8 AS "postedAt",amount_in AS "amountIn",amount_out AS "amountOut",tx_hash AS "txHash",error,to_jsonb(orders)->>'payee_handle' AS "payeeHandle" FROM peep.orders WHERE owner=${wallet} AND vault=${vault} ORDER BY id DESC LIMIT 50`;
      },
    },
  };
}
async function invalidate(tx: TransactionSql, wallet: string, time: number) {
  await tx`UPDATE peep.mentions SET reply_state='none' WHERE author_id=(SELECT x_user_id FROM peep.accounts WHERE wallet=${wallet}) AND reply_state IN ('ready','waiting')`;
  await tx`UPDATE peep.orders SET status='rejected',error='NO_PERMISSION',updated_at=${time} WHERE owner=${wallet} AND status='pending'`;
  await tx`UPDATE peep.accounts SET x_user_id=NULL,x_handle=NULL,generation=NULL,linked_at=${time},link_version=link_version+1 WHERE wallet=${wallet}`;
}
