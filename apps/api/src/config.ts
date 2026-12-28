import { resolve } from "node:path";
import { TESTNET } from "@peep/stellar";
import { StrKey } from "@stellar/stellar-sdk";
import { z } from "zod";

const REPO_ROOT = resolve(import.meta.dirname, "../../..");

const schema = z
  .object({
    // Mainnet is out of scope: any other value stops the server at startup.
    NETWORK: z.literal("testnet").default("testnet"),
    STELLAR_RPC_URL: z.literal(TESTNET.rpcUrl).default(TESTNET.rpcUrl),
    PORT: z.coerce.number().int().min(1).max(65_535).default(3001),
    /** Relative paths start at the repository root. */
    DATABASE_PATH: z
      .string()
      .min(1)
      .default("data/peep.db")
      .transform((path) => resolve(REPO_ROOT, path)),
    X_BOT_HANDLE: z
      .string()
      .regex(/^\w{1,15}$/)
      .default("Peep_Trade"),
    /** The bot's own testnet account. Without it no swap is executed. */
    OPERATOR_SECRET_KEY: z
      .string()
      .refine((key) => StrKey.isValidEd25519SecretSeed(key), "Not a Stellar secret key")
      .optional(),
    MAX_SLIPPAGE_BPS: z.coerce.number().int().min(0).max(1_000).default(100),
    /** A post older than this is never executed. */
    ORDER_TTL_SECONDS: z.coerce.number().int().min(30).max(300).default(300),
    /** Where people open the web app. X refuses `localhost`, but accepts 127.0.0.1. */
    PUBLIC_APP_URL: z
      .url({ protocol: /^https?$/ })
      .default("http://127.0.0.1:5173")
      .transform((url) => new URL(url).origin),
    /** The X app that identifies users. Without it no X account can be linked. */
    X_OAUTH_CLIENT_ID: z.string().optional(),
    X_OAUTH_CLIENT_SECRET: z.string().optional(),
    /** Off by default: when it is on, the bot reads X and answers in public. */
    X_BOT_LIVE: z
      .enum(["true", "false"])
      .default("false")
      .transform((v) => v === "true"),
    WORKER_ENABLED: z
      .enum(["true", "false"])
      .default("false")
      .transform((v) => v === "true"),
    X_LINK_ENABLED: z
      .enum(["true", "false"])
      .default("false")
      .transform((v) => v === "true"),
    X_TRIAL_UNTIL: z.coerce.number().int().positive().optional(),
    X_TRIAL_WALLET: z
      .string()
      .refine((address) => StrKey.isValidEd25519PublicKey(address))
      .optional(),
    X_BOT_ID: z
      .string()
      .regex(/^\d{1,19}$/)
      .optional(),
    /** Starts the session of the bot's account. It works once; the next ones are stored. */
    X_BOT_REFRESH_TOKEN: z.string().optional(),
    /** Accounts that may link and give orders, by commas. Empty: nobody. It protects the X credits. */
    X_ALLOWED_HANDLES: z
      .string()
      .default("")
      .transform((list) => list.split(",").map((name) => name.trim().replace(/^@/, "")))
      .transform((names) => names.filter(Boolean))
      // X limits the length of the search that names them all.
      .pipe(z.array(z.string().regex(/^\w{1,15}$/)).max(15)),
    X_POLL_SECONDS: z.coerce.number().int().min(5).max(300).default(15),
    /** Mentions read in 24 hours. X charges for each one and for each reply. */
    X_DAILY_MENTIONS: z.coerce.number().int().min(10).max(10_000).default(100),
  })
  .refine((env) => !env.X_OAUTH_CLIENT_ID === !env.X_OAUTH_CLIENT_SECRET, {
    error: "Set both or neither",
    path: ["X_OAUTH_CLIENT_SECRET"],
  })
  .refine((env) => !env.WORKER_ENABLED || !!env.OPERATOR_SECRET_KEY, {
    error: "Worker requires an operator",
    path: ["WORKER_ENABLED"],
  })
  .refine(
    (env) =>
      (!env.X_TRIAL_UNTIL && !env.X_TRIAL_WALLET) ||
      (env.X_BOT_LIVE && !!env.X_TRIAL_UNTIL && !!env.X_TRIAL_WALLET),
    { error: "Trial requires a deadline, wallet and live bot", path: ["X_TRIAL_UNTIL"] },
  )
  .refine(
    (env) => !env.X_LINK_ENABLED || (!!env.X_OAUTH_CLIENT_ID && env.X_ALLOWED_HANDLES.length > 0),
    { error: "Linking requires OAuth and X_ALLOWED_HANDLES", path: ["X_LINK_ENABLED"] },
  )
  .refine(
    (env) =>
      !env.X_BOT_LIVE ||
      (env.WORKER_ENABLED &&
        env.X_BOT_ID &&
        env.X_OAUTH_CLIENT_ID &&
        env.X_BOT_REFRESH_TOKEN &&
        env.OPERATOR_SECRET_KEY &&
        env.X_ALLOWED_HANDLES.length > 0),
    {
      error:
        "Needs WORKER_ENABLED, X_BOT_ID, X_OAUTH_CLIENT_ID, X_BOT_REFRESH_TOKEN, X_ALLOWED_HANDLES and OPERATOR_SECRET_KEY",
      path: ["X_BOT_LIVE"],
    },
  );

export type Config = z.infer<typeof schema>;

export function loadConfig(env: NodeJS.ProcessEnv): Config {
  // An empty line in .env means "not set".
  const present = Object.fromEntries(Object.entries(env).filter(([, value]) => value !== ""));
  const result = schema.safeParse(present);
  if (!result.success) {
    throw new Error(
      `Invalid environment: ${result.error.issues.map((i) => (i.code === "custom" ? i.path.join(".") + " (" + i.message + ")" : i.path.join("."))).join(", ")}.`,
    );
  }
  return result.data;
}
