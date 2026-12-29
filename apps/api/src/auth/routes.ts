import { vaultAddress } from "@peep/stellar";
import { Keypair, StrKey } from "@stellar/stellar-sdk";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { XAccountTaken } from "../orders/store.ts";
import { newSecret, SESSION_SECONDS } from "./store.ts";
import type { XIdentity } from "./x.ts";

const COOKIE = "peep_session";

const challengeBody = z.object({
  address: z.string().refine((address) => StrKey.isValidEd25519PublicKey(address)),
});
const payeeBody = z.strictObject({
  handle: z.string().regex(/^\w{1,15}$/),
  address: z.string().refine((address) => StrKey.isValidEd25519PublicKey(address)),
});
const verifyBody = z.object({ nonce: z.string().max(100), signature: z.base64().max(100) });
const callbackQuery = z.object({
  state: z.string().max(500),
  code: z.string().max(2_000).optional(),
  error: z.string().optional(),
});

import type { AuthBackend } from "../persistence.ts";
export interface AuthDeps extends AuthBackend {
  canLink: (wallet: string) => boolean;
  generation: (wallet: string, vault: string) => Promise<number>;
  /** Null when the server has no X app. */
  x: XIdentity | null;
  /** Origin of the web app, such as https://example.com. */
  appUrl: string;
  /** The only X accounts that can be linked. */
  allowedHandles: readonly string[];
}

/** Links a wallet, proven with a signature, to an X account, proven by X. */
export function registerAuth(
  app: FastifyInstance,
  {
    link,
    canLink,
    reserveIdentity,
    auth,
    accounts,
    payments,
    x,
    appUrl,
    allowedHandles,
    generation,
  }: AuthDeps,
): void {
  const allowed = new Set(allowedHandles.map((handle) => handle.toLowerCase()));
  // Another site cannot act with the visitor's cookie.
  const sameSite = (request: FastifyRequest, reply: FastifyReply, done: () => void) => {
    if (request.headers.origin === appUrl) done();
    else void reply.code(403).send({ error: "FORBIDDEN" });
  };
  const fail = (reply: FastifyReply, status: number, error: string) =>
    reply.code(status).send({ error });

  let reset = Date.now() + 60_000,
    requests = 0;
  app.addHook("onRequest", async (request, reply) => {
    if (!request.url.startsWith("/auth/")) return;
    if (Date.now() >= reset) {
      requests = 0;
      reset = Date.now() + 60_000;
    }
    if (++requests > 60) return fail(reply, 429, "SLOW_DOWN");
  });
  app.post("/auth/logout", { preHandler: sameSite }, async (request, reply) => {
    await auth.logout(sessionToken(request));
    void reply.header("Set-Cookie", `${COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`);
    return { ok: true };
  });
  app.post("/auth/challenge", { preHandler: sameSite }, async (request, reply) => {
    const body = challengeBody.safeParse(request.body);
    if (!body.success) return fail(reply, 400, "BAD_REQUEST");
    return await auth.createChallenge(body.data.address, appUrl);
  });

  app.post("/auth/verify", { preHandler: sameSite }, async (request, reply) => {
    const body = verifyBody.safeParse(request.body);
    if (!body.success) return fail(reply, 400, "BAD_REQUEST");
    const challenge = await auth.takeChallenge(body.data.nonce);
    if (!challenge || !signed(challenge, body.data.signature)) {
      return fail(reply, 401, "BAD_SIGNATURE");
    }
    const secure = appUrl.startsWith("https:") ? "; Secure" : "";
    // Lax, because the visitor comes back from X through a link.
    void reply.header(
      "Set-Cookie",
      `${COOKIE}=${await auth.createSession(challenge.wallet)}; Path=/; HttpOnly; SameSite=Lax; ` +
        `Max-Age=${String(SESSION_SECONDS)}${secure}`,
    );
    return { ok: true };
  });

  app.get("/me/orders", async (request, reply) => {
    void reply.header("Cache-Control", "private, no-store");
    const session = await auth.findSession(sessionToken(request));
    if (!session) return fail(reply, 401, "NO_SESSION");
    const query = z
      .object({ vault: z.string().refine((id) => StrKey.isValidContract(id)) })
      .strict()
      .safeParse(request.query);
    if (!query.success) return fail(reply, 400, "BAD_REQUEST");
    const { vault } = query.data;
    return { wallet: session.wallet, vault, orders: await accounts.history(session.wallet, vault) };
  });

  // Names for the bot. They authorize nothing: the vault has its own list of addresses.
  app.get("/me/payees", async (request, reply) => {
    void reply.header("Cache-Control", "private, no-store");
    const session = await auth.findSession(sessionToken(request));
    if (!session) return fail(reply, 401, "NO_SESSION");
    if (!(await payments())) return fail(reply, 404, "NOT_AVAILABLE");
    return { wallet: session.wallet, payees: await accounts.payees(session.wallet) };
  });

  app.post("/me/payees", { preHandler: sameSite }, async (request, reply) => {
    const session = await auth.findSession(sessionToken(request));
    if (!session) return fail(reply, 401, "NO_SESSION");
    if (!(await payments())) return fail(reply, 404, "NOT_AVAILABLE");
    const body = payeeBody.safeParse(request.body);
    if (!body.success) return fail(reply, 400, "BAD_REQUEST");
    await accounts.setPayee(session.wallet, body.data);
    return { ok: true };
  });

  app.get("/me", async (request, reply) => {
    void reply.header("Cache-Control", "private, no-store");
    const session = await auth.findSession(sessionToken(request));
    return { session: session ?? null };
  });

  app.post("/auth/x/start", { preHandler: sameSite }, async (request, reply) => {
    const token = sessionToken(request);
    const session = await auth.findSession(token, true);
    if (!session) return fail(reply, 401, "NO_SESSION");
    if (!x || !canLink(session.wallet)) return fail(reply, 503, "X_NOT_CONFIGURED");
    const state = newSecret();
    const verifier = newSecret();
    const input = z
      .object({
        vault: z
          .string()
          .refine((v) => StrKey.isValidContract(v))
          .optional(),
      })
      .safeParse(request.body);
    if (!input.success) return fail(reply, 400, "BAD_REQUEST");
    const vault = input.data.vault ?? vaultAddress(session.wallet);
    try {
      const initial = await generation(session.wallet, vault);
      await auth.startXLogin(token, state, verifier, vault, initial);
    } catch {
      return fail(reply, 409, "VAULT_NOT_AUTHORIZED");
    }
    return { url: x.authorizeUrl(state, verifier) };
  });

  app.get("/auth/x/callback", async (request, reply) => {
    const back = (result: string) => reply.redirect(`${appUrl}/app?x=${result}`);
    const token = sessionToken(request);
    const session = await auth.findSession(token, true);
    const query = callbackQuery.safeParse(request.query);
    if (!x || !session || !canLink(session.wallet) || !query.success) return back("failed");
    const { state, code, error } = query.data;
    const login = await auth.takeXLogin(token, state);
    if (!login) return back("failed");
    if (!code) return back(error === "access_denied" ? "declined" : "failed");
    try {
      if ((await generation(session.wallet, login.vault)) !== login.generation)
        return await back("failed");
      await reserveIdentity();
      const user = await x.identify(code, login.verifier);
      if (!allowed.has(user.handle.toLowerCase())) return await back("not_allowed");
      const { wallet } = session;
      const gen = await generation(wallet, login.vault);
      if (gen !== login.generation) return await back("failed");
      if (!canLink(wallet)) return await back("failed");
      await link(token, state, wallet, user.id, login.vault, gen, user.handle);
      return await back("linked");
    } catch (error) {
      if (error instanceof XAccountTaken) return back("taken");
      request.log.error("Could not link the X account");
      return back("failed");
    }
  });

  app.post("/auth/x/unlink", { preHandler: sameSite }, async (request, reply) => {
    const session = await auth.findSession(sessionToken(request), true);
    if (!session) return fail(reply, 401, "NO_SESSION");
    await accounts.unlinkX(session.wallet);
    return { ok: true };
  });
}

function signed({ wallet, message }: { wallet: string; message: string }, signature: string) {
  try {
    return Keypair.fromPublicKey(wallet).verifyMessage(message, Buffer.from(signature, "base64"));
  } catch {
    return false;
  }
}

function sessionToken(request: FastifyRequest): string {
  const cookies = (request.headers.cookie ?? "").split(/;\s*/);
  return cookies.find((cookie) => cookie.startsWith(`${COOKIE}=`))?.slice(COOKIE.length + 1) ?? "";
}
